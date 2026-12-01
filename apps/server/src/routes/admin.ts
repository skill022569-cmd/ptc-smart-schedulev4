import { eq } from 'drizzle-orm';
import type { Request, Response, Router } from 'express';
import { z } from 'zod';
import { db } from '../db/client';
import { staff as staffTable } from '../db/schema';
import { changeOwnPassword, createAccount, isRealAdmin, listAccounts, setAccountPassword } from '../services/accounts.service';
import { invalidateWorkspaceCache, loadContextFromDb } from '../services/schedule-loader.service';
import { listPrivateData, PrivateDataSchema, savePrivateData } from '../services/staff-private.service';
import { addSubject, NewSubjectSchema } from '../services/subjects.service';

const ROLES = ['admin', 'scheduler', 'teacher', 'student', 'viewer'] as const;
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
        staff: ws.ctx.staff
          .map((s) => ({ code: s.employeeCode, name: s.fullName, position: s.position, department: s.departmentId ? (dept.get(s.departmentId) ?? null) : null }))
          .sort((a, b) => a.code.localeCompare(b.code)),
        private: await listPrivateData(),
      });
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
      invalidateWorkspaceCache();
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, 500);
    }
  });

  router.get('/admin/accounts', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    res.json({ accounts: await listAccounts() });
  });

  router.post('/admin/accounts', async (req: Request, res: Response) => {
    if (!(await adminOnly(req, res))) return;
    const parsed = z
      .object({ username: z.string().min(1).max(30), role: z.enum(ROLES), staffCode: z.string().max(20).nullable().optional(), password: z.string().max(100) })
      .safeParse(req.body);
    if (!parsed.success) return void fail(res, new Error('ข้อมูลบัญชีไม่ถูกต้อง'));
    try {
      res.json({ account: await createAccount(req.user!.accountId, { ...parsed.data, staffCode: parsed.data.staffCode || null }) });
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
