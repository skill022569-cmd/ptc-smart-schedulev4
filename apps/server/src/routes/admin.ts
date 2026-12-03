import { eq } from 'drizzle-orm';
import type { Request, Response, Router } from 'express';
import { z } from 'zod';
import { db } from '../db/client';
import { staff as staffTable } from '../db/schema';
import { changeOwnPassword, createAccount, deleteAccount, isRealAdmin, listAccounts, setAccountPassword } from '../services/accounts.service';
import { invalidateWorkspaceCache, loadContextFromDb } from '../services/schedule-loader.service';
import { listPrivateData, PrivateDataSchema, savePrivateData } from '../services/staff-private.service';
import { addSubject, NewSubjectSchema } from '../services/subjects.service';
import { deleteTeachers, parseTeacherCsv, TeacherInput, upsertTeachers } from '../services/teachers.service';
import { deletePeople, deletePerson, DirectoryInput, findPerson, importDirectory, linkAccount, listDirectory, listLinks, upsertPerson } from '../services/people.service';
import { currentConsent, exportMyData, giveConsent, logPdpa, maskPhone, pdpaOverview, POLICY_VERSION, withdrawConsent } from '../services/pdpa.service';

const ROLES = ['admin', 'scheduler', 'teacher', 'student'] as const;
const fail = (res: Response, e: unknown, status = 400) => res.status(status).json({ error: e instanceof Error ? e.message : String(e) });

/** Staff personal data and login accounts: only a logged-in admin account (never a demo role). Subjects: admin / ฝ่ายวิชาการ. */
export function registerAdminRoutes(router: Router, strParam: (v: string | string[] | undefined) => string) {
  const adminOnly = async (req: Request, res: Response) => {
    if (await isRealAdmin(req.user)) return true;
    res.status(403).json({ error: 'เฉพาะบัญชีผู้ดูแลระบบเท่านั้น — กรุณาเข้าสู่ระบบด้วยบัญชี admin' });
    return false;
  };

  router.get('/admin/people', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    try {
      const ws = await loadContextFromDb({});
      const dept = new Map(ws.ctx.departments.map((d) => [d.id, d.name]));
      res.json({
        departments: ws.ctx.departments.map((d) => ({ code: d.code, name: d.name })),
        staff: ws.ctx.staff
          .map((s) => ({ code: s.employeeCode, name: s.fullName, position: s.position, department: s.departmentId ? (dept.get(s.departmentId) ?? null) : null }))
          .sort((a, b) => a.code.localeCompare(b.code)),
        // Masked in the list (PDPA data minimisation); the full record comes from /admin/people/:code/private and is logged.
        private: Object.fromEntries(
          Object.entries(await listPrivateData()).map(([code, p]) => [
            code,
            { phone: maskPhone(p.phone), startDate: p.startDate, emergencyName: p.emergencyName ? `${p.emergencyName.slice(0, 1)}…` : '', hasData: true, updatedAt: p.updatedAt },
          ]),
        ),
      });
    } catch (e) {
      fail(res, e, 500);
    }
  });

  router.get('/admin/people/:code/private', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const code = strParam(req.params.code);
    try {
      await logPdpa(req.user!.accountId, 'view_private_data', code);
      res.json({ private: (await listPrivateData())[code] ?? null });
    } catch (e) {
      fail(res, e, 500);
    }
  });

  router.put('/admin/people/:code', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const parsed = z
      .object({ fullName: z.string().trim().min(2).max(150), position: z.string().trim().max(100).nullable(), private: PrivateDataSchema })
      .safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('ข้อมูลไม่ถูกต้อง (ตรวจรูปแบบวันที่และความยาวข้อความ)'));
    const code = strParam(req.params.code);
    try {
      const [row] = await db.select({ id: staffTable.id }).from(staffTable).where(eq(staffTable.employeeCode, code)).limit(1);
      if (!row) return void fail(res, new Error('ไม่พบบุคลากรรหัสนี้'), 404);
      await db.update(staffTable).set({ fullName: parsed.data.fullName, position: parsed.data.position || null }).where(eq(staffTable.id, row.id));
      await savePrivateData(code, parsed.data.private);
      await logPdpa(req.user!.accountId, 'update_private_data', code);
      invalidateWorkspaceCache();
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, 500);
    }
  });

  // Add one teacher, or many from a CSV in the 7-file teacher.csv layout (an existing code is updated).
  router.post('/admin/teachers', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const parsed = TeacherInput.safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error(parsed.error.issues[0]?.message ?? 'ข้อมูลครูไม่ถูกต้อง'));
    try {
      res.json(await upsertTeachers([parsed.data]));
    } catch (e) {
      fail(res, e);
    }
  });
  router.post('/admin/teachers/import', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const parsed = z.object({ csv: z.string().max(1_000_000) }).safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('ข้อมูลไม่ถูกต้อง'));
    try {
      res.json(await upsertTeachers(parseTeacherCsv(parsed.data.csv)));
    } catch (e) {
      fail(res, e);
    }
  });

  router.get('/admin/accounts', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const [list, links] = await Promise.all([listAccounts(), listLinks()]);
    res.json({ accounts: list.filter((a) => a.role !== 'viewer').map((a) => ({ ...a, personCode: links.get(a.id) ?? a.staffCode })) });
  });

  router.post('/admin/accounts', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const parsed = z
      .object({ username: z.string().min(1).max(30), role: z.enum(ROLES), staffCode: z.string().max(20).nullable().optional(), password: z.string().max(100) })
      .safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('ข้อมูลบัญชีไม่ถูกต้อง'));
    const code = parsed.data.staffCode || null;
    // Teachers link to the staff table; students / ฝ่ายวิชาการ to the people directory (by code).
    const viaDirectory = !!code && (parsed.data.role === 'student' || parsed.data.role === 'scheduler');
    try {
      if (viaDirectory && !(await findPerson(code))) throw new Error('ไม่พบรหัสนี้ในทะเบียนนักเรียน/ฝ่ายวิชาการ — เพิ่มข้อมูลบุคคลก่อน');
      const account = await createAccount(req.user!.accountId, { ...parsed.data, staffCode: viaDirectory ? null : code });
      if (code) await linkAccount(account.id, code);
      res.json({ account });
    } catch (e) {
      fail(res, e);
    }
  });

  router.delete('/admin/accounts/:id', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    try {
      res.json({ ok: true, ...(await deleteAccount(req.user!.accountId, strParam(req.params.id))) });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post('/admin/accounts/:id/password', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const parsed = z.object({ password: z.string().max(100) }).safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('รหัสผ่านไม่ถูกต้อง'));
    try {
      await setAccountPassword(req.user!.accountId, strParam(req.params.id), parsed.data.password);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // ---- students and ฝ่ายวิชาการ (people outside the 7-file teaching data) ----
  router.get('/admin/directory', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const kind = req.query.kind === 'academic' ? 'academic' : 'student';
    try {
      const [people, priv] = await Promise.all([listDirectory(kind), listPrivateData()]);
      res.json({
        people,
        private: Object.fromEntries(
          people
            .filter((p) => priv[p.code])
            .map((p) => {
              const d = priv[p.code]!;
              return [p.code, { phone: maskPhone(d.phone), startDate: d.startDate, emergencyName: d.emergencyName ? `${d.emergencyName.slice(0, 1)}…` : '', hasData: true, updatedAt: d.updatedAt }];
            }),
        ),
      });
    } catch (e) {
      fail(res, e, 500);
    }
  });

  // Names only (no private data) for the staff-list page: students and the academic office.
  router.get('/directory/list', async (req: Request, res: Response) => {
    if (!req.user || req.user.isPublicGuest || !['admin', 'scheduler'].includes(req.user.role)) {
      return void fail(res, new Error('เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้น'), 403);
    }
    const kind = req.query.kind === 'academic' ? 'academic' : 'student';
    try {
      const people = await listDirectory(kind);
      res.json({ people: people.map((p) => ({ code: p.code, fullName: p.fullName, groupCode: p.groupCode, position: p.position })) });
    } catch (e) {
      fail(res, e, 500);
    }
  });

  router.put('/admin/directory/:code', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const code = strParam(req.params.code);
    const parsed = DirectoryInput.extend({ private: PrivateDataSchema.optional() }).safeParse({ ...req.body, code });
    if (!parsed.success) return void fail(res, new Error(parsed.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง'));
    try {
      const { private: priv, ...person } = parsed.data;
      await upsertPerson(person);
      if (priv) {
        await savePrivateData(code, priv);
        await logPdpa(req.user!.accountId, 'update_private_data', code);
      }
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  router.delete('/admin/directory/:code', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    try {
      await deletePerson(strParam(req.params.code), req.user!.accountId);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // Several at once: teachers (staff table) or students / ฝ่ายวิชาการ (people directory).
  router.post('/admin/people/delete', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const parsed = z.object({ kind: z.enum(['teacher', 'student', 'academic']), codes: z.array(z.string().max(20)).min(1).max(5000) }).safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('ข้อมูลไม่ถูกต้อง'));
    try {
      const { kind, codes } = parsed.data;
      if (kind === 'teacher') return void res.json(await deleteTeachers(codes, req.user!.accountId));
      res.json({ ...(await deletePeople(kind, codes, req.user!.accountId)), periods: 0 });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post('/admin/directory/import', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    // source 'import' = the people sheets of the 7-file import page (they follow the next import); else added by hand.
    const parsed = z
      .object({ kind: z.enum(['student', 'academic']), csv: z.string().max(2_000_000), source: z.enum(['import', 'manual']).optional().default('manual') })
      .safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('ข้อมูลไม่ถูกต้อง'));
    try {
      res.json(await importDirectory(parsed.data.kind, parsed.data.csv, parsed.data.source));
    } catch (e) {
      fail(res, e);
    }
  });

  // ---- PDPA: consent, data-subject export, admin overview ----
  const signedIn = (req: Request, res: Response) => {
    if (req.user && !req.user.isPublicGuest) return true;
    fail(res, new Error('กรุณาเข้าสู่ระบบก่อน'), 401);
    return false;
  };
  router.get('/pdpa/consent', async (req: Request, res: Response) => {
    if (!signedIn(req, res)) return;
    const c = await currentConsent(req.user!.accountId);
    res.json({ version: POLICY_VERSION, consentedAt: c?.consentedAt ?? null });
  });
  router.post('/pdpa/consent', async (req: Request, res: Response) => {
    if (!signedIn(req, res)) return;
    await giveConsent(req.user!.accountId);
    res.json({ ok: true, version: POLICY_VERSION });
  });
  router.post('/pdpa/withdraw', async (req: Request, res: Response) => {
    if (!signedIn(req, res)) return;
    await withdrawConsent(req.user!.accountId);
    res.json({ ok: true });
  });
  router.get('/pdpa/my-data', async (req: Request, res: Response) => {
    if (!signedIn(req, res)) return;
    try {
      res.json(await exportMyData(req.user!.accountId));
    } catch (e) {
      fail(res, e);
    }
  });
  router.get('/admin/pdpa', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    res.json(await pdpaOverview());
  });

  // Any logged-in account changes its own password (needs the current one).
  router.post('/auth/password', async (req: Request, res: Response) => {
    if (!req.user || req.user.isPublicGuest) return void fail(res, new Error('กรุณาเข้าสู่ระบบก่อน'), 401);
    const parsed = z.object({ current: z.string().max(100), next: z.string().max(100) }).safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('ข้อมูลไม่ถูกต้อง'));
    try {
      await changeOwnPassword(req.user.accountId, parsed.data.current, parsed.data.next);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post('/subjects', async (req: Request, res: Response) => {
    if (!['admin', 'scheduler'].includes(req.user?.role ?? '')) return void fail(res, new Error('เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้น'), 403);
    const parsed = NewSubjectSchema.safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error(parsed.error.issues[0]?.message ?? 'ข้อมูลรายวิชาไม่ถูกต้อง'));
    try {
      const ws = await loadContextFromDb({});
      res.json(await addSubject(ws.ctx, ws.activeVersion?.id ?? null, parsed.data, req.user?.accountId ?? null));
    } catch (e) {
      fail(res, e);
    }
  });
}
