/**
 * Dated weekly timetable API: date-specific moves / cancellations / makeups (schedule_exceptions),
 * swap & permanent-move requests with approval (change_requests), and weekly lesson units (lesson_plans).
 * The two new tables are created on first use. Every placement is re-checked here with the same
 * shared planner the page uses, so a request cannot create a clash. Exceptions live outside the
 * cached master snapshot, so writing them does not invalidate it.
 */
import { randomUUID } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import { and, eq } from 'drizzle-orm';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import {
  datedPlacementProblem,
  isClosedRoom,
  mondayOf,
  placementProblem,
  planCellActions,
  weekOccurrences,
  weekPlanningContext,
  type Occurrence,
  type ScheduleException,
} from '@ptc/shared';
import { db, pool } from '../db/client';
import { MAX_PERIOD } from '../services/import';
import { rooms as roomsTable, scheduleExceptions } from '../db/schema';
import { updateScheduleItemsAtomic } from '../services/occupancy.service';
import { invalidateWorkspaceCache, loadContextFromDb } from '../services/schedule-loader.service';
import { deleteOffering } from '../services/subjects.service';

const ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

let ensured: Promise<unknown> | null = null;
const ensureTables = () =>
  (ensured ??= Promise.all([
    pool.query(`CREATE TABLE IF NOT EXISTS change_requests (
      id VARCHAR(36) NOT NULL PRIMARY KEY,
      kind VARCHAR(20) NOT NULL,
      status VARCHAR(20) NOT NULL,
      payload JSON NOT NULL,
      requested_by VARCHAR(60) NOT NULL,
      peer_code VARCHAR(20) NULL,
      note TEXT NULL,
      decided_by VARCHAR(60) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decided_at TIMESTAMP NULL
    ) DEFAULT CHARSET=utf8mb4`),
    // Older databases: allow the 'removed' action (one class deleted for one week).
    pool
      .query<RowDataPacket[]>("SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schedule_exceptions' AND COLUMN_NAME = 'action'")
      .then(([rows]) =>
        rows[0] && !String(rows[0].t).includes('removed')
          ? pool.query("ALTER TABLE schedule_exceptions MODIFY COLUMN action ENUM('substitute','room_change','makeup','cancel','removed') NOT NULL")
          : null,
      ),
    // One-week activities (e.g. ประชุมสี): classes of their groups in that slot are pulled out for that week only.
    pool.query(`CREATE TABLE IF NOT EXISTS week_activities (
      id VARCHAR(36) NOT NULL PRIMARY KEY,
      version_id VARCHAR(60) NOT NULL,
      name VARCHAR(150) NOT NULL,
      activity_date VARCHAR(10) NOT NULL,
      start_period INT NOT NULL,
      duration INT NOT NULL,
      group_ids JSON NOT NULL,
      room_id VARCHAR(36) NULL,
      note VARCHAR(300) NULL,
      created_by VARCHAR(60) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) DEFAULT CHARSET=utf8mb4`),
    pool.query(`CREATE TABLE IF NOT EXISTS lesson_plans (
      subject_code VARCHAR(30) NOT NULL,
      week_no INT NOT NULL,
      unit VARCHAR(300) NOT NULL,
      PRIMARY KEY (subject_code, week_no)
    ) DEFAULT CHARSET=utf8mb4`),
  ]).catch((e) => {
    ensured = null;
    throw e;
  }));

export interface WeekActivity {
  id: string;
  name: string;
  date: string;
  startPeriod: number;
  duration: number;
  groupIds: string[];
  roomId: string | null;
  note: string | null;
}

async function loadWeekState() {
  await ensureTables();
  const ws = await loadContextFromDb({});
  const versionId = ws.activeVersion?.id;
  if (!versionId) throw Object.assign(new Error('ยังไม่มีตารางหลักที่เผยแพร่'), { status: 400 });
  const [rows, [actRows]] = await Promise.all([
    db.select().from(scheduleExceptions).where(eq(scheduleExceptions.versionId, versionId)),
    pool.query<RowDataPacket[]>('SELECT * FROM week_activities WHERE version_id = ? ORDER BY activity_date, start_period', [versionId]),
  ]);
  const exceptions = rows as unknown as ScheduleException[];
  const activities: WeekActivity[] = actRows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    date: String(r.activity_date),
    startPeriod: Number(r.start_period),
    duration: Number(r.duration),
    groupIds: typeof r.group_ids === 'string' ? JSON.parse(r.group_ids) : r.group_ids,
    roomId: r.room_id ?? null,
    note: r.note ?? null,
  }));
  return { ws, ctx: ws.ctx, versionId, exceptions, activities };
}

/** The one-week activity that takes `date` periods [start, start+duration) from any of `groupIds`, if one does. */
const activityOver = (s: { activities: WeekActivity[] }, groupIds: string[], date: string, start: number, duration: number) =>
  s.activities.find((a) => a.date === date && a.startPeriod < start + duration && start < a.startPeriod + a.duration && a.groupIds.some((g) => groupIds.includes(g)));

type State = Awaited<ReturnType<typeof loadWeekState>>;
/** The class as it belongs to its original date (listed in that week even if moved/made up elsewhere). */
const occurrenceOf = (s: State, itemId: string, date: string) =>
  weekOccurrences(s.ctx.items, s.ctx.itemTeachers, s.exceptions, mondayOf(date)).find((o) => o.id === `${itemId}@${date}`);

/** Replace the move/cancel exception of one dated class (inside a transaction). */
async function putException(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  versionId: string,
  itemId: string,
  date: string,
  slot: { date: string; period: number } | null,
  roomId: string | null = null,
  masterPeriod: number | null = null,
  remove = false,
  /** One-week activity that pulled this class out (set on its cancel exceptions, so deleting it restores them). */
  activityId: string | null = null,
) {
  // Same date & period with another room = a room change for that day only.
  const roomOnly = !!slot && !!roomId && slot.date === date && slot.period === masterPeriod;
  await tx
    .delete(scheduleExceptions)
    .where(and(eq(scheduleExceptions.versionId, versionId), eq(scheduleExceptions.itemId, itemId), eq(scheduleExceptions.exceptionDate, date)));
  await tx.insert(scheduleExceptions).values({
    id: randomUUID(),
    versionId,
    issueId: activityId,
    itemId,
    exceptionDate: date,
    action: remove ? 'removed' : roomOnly ? 'room_change' : slot ? 'makeup' : 'cancel',
    substituteStaffId: null,
    newRoomId: slot ? roomId : null,
    makeupDate: roomOnly ? null : (slot?.date ?? null),
    makeupPeriod: roomOnly ? null : (slot?.period ?? null),
  } as never);
}

const fail = (res: Response, e: unknown) => {
  const status = (e as { status?: number }).status ?? 400;
  res.status(status).json({ error: e instanceof Error ? e.message : String(e) });
};

/** Only admin / scheduler change the timetable directly; teachers send requests they approve. */
const MANAGERS = ['admin', 'scheduler'];
const isManager = (req: Request) => MANAGERS.includes(req.user?.role ?? '');
const deny = (res: Response, message: string) => res.status(403).json({ error: message });
const MANAGER_ONLY = 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้น — ครูโปรดส่งคำขอให้ฝ่ายวิชาการอนุมัติ';

/** Move one dated class (or cancel it when `to` is null) after checking the target is free. */
async function applyDatedMove(
  s: State,
  itemId: string,
  date: string,
  to: { date: string; period: number } | null,
  roomId: string | null = null,
  dryRun = false,
  remove = false,
) {
  const occ = occurrenceOf(s, itemId, date);
  if (!occ) throw new Error('ไม่พบคาบเรียนนี้ในวันที่ระบุ');
  if (occ.item.isLocked) throw new Error('คาบนี้ถูกล็อกไว้ ย้ายหรืองดไม่ได้');
  if (to) {
    const groups = s.ctx.offeringGroups.filter((og) => og.offeringId === occ.item.offeringId).map((og) => og.groupId);
    const act = activityOver(s, groups, to.date, to.period, occ.item.duration);
    if (act) throw new Error(`ช่วงนี้มีกิจกรรม "${act.name}" ของกลุ่มเรียนนี้`);
    const others = s.exceptions.filter((e) => !(e.itemId === itemId && e.exceptionDate === date));
    const problem = datedPlacementProblem(s.ctx, others, occ, to.date, to.period, roomId);
    if (problem) throw new Error(problem);
  }
  // A class pulled out by a one-week activity stays linked to it when made up, so deleting the activity restores it.
  const fromActivity = occ.exception?.issueId && s.activities.some((x) => x.id === occ.exception!.issueId) ? occ.exception.issueId : null;
  if (!dryRun) await db.transaction((tx) => putException(tx, s.versionId, itemId, date, remove ? null : to, roomId, occ.item.startPeriod, remove, fromActivity));
}

/** Apply a same-week swap of two dated classes after checking both sides are free. */
async function applySwap(s: State, a: { itemId: string; date: string }, b: { itemId: string; date: string }, dryRun = false) {
  if (mondayOf(a.date) !== mondayOf(b.date)) throw new Error('สลับได้เฉพาะคาบในสัปดาห์เดียวกัน');
  const week = weekOccurrences(s.ctx.items, s.ctx.itemTeachers, s.exceptions, mondayOf(a.date));
  const oa = week.find((o) => o.id === `${a.itemId}@${a.date}`);
  const ob = week.find((o) => o.id === `${b.itemId}@${b.date}`);
  if (!oa?.date || !ob?.date || !oa.period || !ob.period) throw new Error('คาบที่จะสลับไม่ได้อยู่ในตารางสัปดาห์นี้แล้ว');
  const swap = planCellActions(weekPlanningContext(s.ctx, week), oa.id).swaps.find((x) => x.otherItemId === ob.id);
  if (!swap?.ok) throw new Error(swap?.reason ?? 'สลับไม่ได้');
  if (dryRun) return;
  await db.transaction(async (tx) => {
    await putException(tx, s.versionId, a.itemId, a.date, { date: ob.date!, period: ob.period! });
    await putException(tx, s.versionId, b.itemId, b.date, { date: oa.date!, period: oa.period! });
  });
}

/** Apply a permanent move in the master timetable after re-checking it. */
async function applyPermanentMove(s: State, itemId: string, day: number, period: number, roomId: string | null = null, dryRun = false) {
  const problem = placementProblem(s.ctx, itemId, day, period, roomId ?? undefined);
  if (problem) throw new Error(problem);
  if (dryRun) return;
  await updateScheduleItemsAtomic({
    versionId: s.versionId,
    ctx: s.ctx,
    changes: [{ itemId, patch: { dayOfWeek: day, startPeriod: period, status: 'scheduled', ...(roomId ? { roomId } : {}) } }],
  });
}

export function registerWeeklyRoutes(router: Router, strParam: (v: string | string[] | undefined) => string) {
  router.get('/weekly/data', async (_req: Request, res: Response) => {
    try {
      await ensureTables();
      const [s, [reqRows], [planRows]] = await Promise.all([
        loadWeekState(),
        pool.query<RowDataPacket[]>('SELECT * FROM change_requests ORDER BY created_at DESC LIMIT 200'),
        pool.query<RowDataPacket[]>('SELECT * FROM lesson_plans'),
      ]);
      res.json({
        versionId: s.versionId,
        termStart: s.ctx.term.startDate,
        exceptions: s.exceptions,
        requests: reqRows.map((r) => ({
          id: r.id,
          kind: r.kind,
          status: r.status,
          payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload,
          requestedBy: r.requested_by,
          peerCode: r.peer_code,
          note: r.note,
          decidedBy: r.decided_by,
          createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
          decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        })),
        lessonPlans: planRows.map((r) => ({ subjectCode: r.subject_code, weekNo: Number(r.week_no), unit: r.unit })),
        activities: s.activities,
      });
    } catch (e) {
      fail(res, e);
    }
  });

  // Move one dated class to another date/period (weekend allowed), or cancel it (owed until made up).
  router.post('/weekly/exceptions', async (req: Request, res: Response) => {
    const parsed = z
      .object({
        itemId: z.string().min(1),
        date: ISO,
        to: z.object({ date: ISO, period: z.number().int().min(1).max(MAX_PERIOD) }).nullable(),
        roomId: z.string().min(1).nullable().optional(),
        /** Delete this one class for this week (struck through, nothing owed). */
        remove: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    if (!isManager(req)) return void deny(res, MANAGER_ONLY);
    const { itemId, date, to, roomId, remove } = parsed.data;
    try {
      await ensureTables();
      await applyDatedMove(await loadWeekState(), itemId, date, remove ? null : to, roomId ?? null, false, !!remove);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // Back to the master timetable for that date.
  router.delete('/weekly/exceptions', async (req: Request, res: Response) => {
    if (!isManager(req)) return void deny(res, MANAGER_ONLY);
    const itemId = strParam(req.query.itemId as string | undefined);
    const date = strParam(req.query.date as string | undefined);
    try {
      const s = await loadWeekState();
      const occ = occurrenceOf(s, itemId, date);
      if (!occ) throw new Error('ไม่พบคาบเรียนนี้ในวันที่ระบุ');
      const groups = s.ctx.offeringGroups.filter((og) => og.offeringId === occ.item.offeringId).map((og) => og.groupId);
      const act = activityOver(s, groups, occ.originalDate, occ.item.startPeriod!, occ.item.duration);
      if (act) throw new Error(`คืนตามตารางหลักไม่ได้: ช่วงนี้มีกิจกรรม "${act.name}" — ลบกิจกรรมเพื่อคืนทุกคาบ หรือลงชดเชยช่องอื่น`);
      // Restoring must not collide with what now sits in the original slot. If a class that was itself
      // moved (e.g. the other half of a swap) sits there, restore it too — all in one go.
      const restore = [occ];
      const keyOf = (o: Occurrence) => `${o.item.id}@${o.originalDate}`;
      for (;;) {
        const keys = new Set(restore.map(keyOf));
        const others = s.exceptions.filter((e) => !keys.has(`${e.itemId}@${e.exceptionDate}`));
        const blocked = restore
          .map((o) => ({ o, problem: datedPlacementProblem(s.ctx, others, o, o.originalDate, o.item.startPeriod!) }))
          .find((x) => x.problem);
        if (!blocked) break;
        const { o } = blocked;
        const end = o.item.startPeriod! + o.item.duration;
        const blocker = weekOccurrences(s.ctx.items, s.ctx.itemTeachers, others, mondayOf(o.originalDate)).find(
          (w) =>
            w.exception &&
            !keys.has(keyOf(w)) &&
            w.date === o.originalDate &&
            w.period! < end &&
            o.item.startPeriod! < w.period! + w.item.duration,
        );
        if (!blocker || restore.length >= 6) throw new Error(`คืนตามตารางหลักไม่ได้: ${blocked.problem}`);
        restore.push(blocker);
      }
      await db.transaction(async (tx) => {
        for (const o of restore) {
          await tx
            .delete(scheduleExceptions)
            .where(and(eq(scheduleExceptions.versionId, s.versionId), eq(scheduleExceptions.itemId, o.item.id), eq(scheduleExceptions.exceptionDate, o.originalDate)));
        }
      });
      res.json({ ok: true, restored: restore.map(keyOf) });
    } catch (e) {
      fail(res, e);
    }
  });

  const Dated = z.object({ itemId: z.string().min(1), date: ISO });
  router.post('/weekly/swap', async (req: Request, res: Response) => {
    if (!isManager(req)) return void deny(res, MANAGER_ONLY);
    const parsed = z.object({ a: Dated, b: Dated }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
      return;
    }
    try {
      await applySwap(await loadWeekState(), parsed.data.a, parsed.data.b);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // Requests: every timetable change a teacher wants (move / makeup / cancel / swap this week, or a
  // permanent move) waits for an admin or scheduler. Checked now so nobody approves something impossible,
  // and checked again on approval because the timetable may have changed meanwhile.
  const To = z.object({ date: ISO, period: z.number().int().min(1).max(MAX_PERIOD) });
  const RequestBody = z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('move_week'), itemId: z.string().min(1), date: ISO, to: To, roomId: z.string().min(1).nullable().optional() }),
      z.object({ kind: z.literal('cancel_week'), itemId: z.string().min(1), date: ISO }),
      z.object({ kind: z.literal('remove_week'), itemId: z.string().min(1), date: ISO }),
      z.object({ kind: z.literal('swap_week'), a: Dated, b: Dated }),
      z.object({
        kind: z.literal('move_permanent'),
        itemId: z.string().min(1),
        day: z.number().int().min(1).max(7),
        period: z.number().int().min(1).max(MAX_PERIOD),
        roomId: z.string().min(1).nullable().optional(),
      }),
      // Taking a subject out of the timetable: only an admin approves it.
      z.object({ kind: z.literal('delete_offering'), offeringId: z.string().min(1) }),
    ])
    .and(z.object({ requestedBy: z.string().min(1).max(60), note: z.string().max(500).optional() }));
  type Payload = {
    itemId?: string;
    date?: string;
    to?: { date: string; period: number };
    roomId?: string | null;
    a?: { itemId: string; date: string };
    b?: { itemId: string; date: string };
    day?: number;
    period?: number;
    offeringId?: string;
  };
  const applyRequest = (s: State, kind: string, p: Payload, dryRun: boolean, actorId: string | null = null) => {
    if (kind === 'move_week') return applyDatedMove(s, p.itemId!, p.date!, p.to!, p.roomId ?? null, dryRun);
    if (kind === 'cancel_week') return applyDatedMove(s, p.itemId!, p.date!, null, null, dryRun);
    if (kind === 'remove_week') return applyDatedMove(s, p.itemId!, p.date!, null, null, dryRun, true);
    if (kind === 'swap_week') return applySwap(s, p.a!, p.b!, dryRun);
    if (kind === 'delete_offering') return deleteOffering(p.offeringId!, actorId, dryRun);
    return applyPermanentMove(s, p.itemId!, p.day!, p.period!, p.roomId ?? null, dryRun); // invalidates the cache itself
  };

  router.post('/weekly/requests', async (req: Request, res: Response) => {
    if (!['admin', 'scheduler', 'teacher'].includes(req.user?.role ?? '')) return void deny(res, 'บัญชีนี้ส่งคำขอปรับตารางไม่ได้');
    const parsed = RequestBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลคำขอไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    const { kind, requestedBy, note, ...payload } = parsed.data;
    const needsReason = kind === 'delete_offering' ? req.user?.role !== 'admin' : !isManager(req);
    if (needsReason && !note?.trim()) return void res.status(400).json({ error: 'กรุณาระบุเหตุผลของคำขอ' });
    try {
      await ensureTables();
      await applyRequest(await loadWeekState(), kind, payload, true);
      const id = randomUUID();
      await pool.query(
        'INSERT INTO change_requests (id, kind, status, payload, requested_by, peer_code, note) VALUES (?, ?, ?, ?, ?, NULL, ?)',
        [id, kind, 'pending_admin', JSON.stringify(payload), requestedBy, note ?? null],
      );
      res.json({ ok: true, id });
    } catch (e) {
      fail(res, e);
    }
  });

  router.post('/weekly/requests/:id/decide', async (req: Request, res: Response) => {
    if (!isManager(req)) return void deny(res, 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้นที่อนุมัติคำขอได้');
    const parsed = z.object({ accept: z.boolean(), by: z.string().min(1).max(60) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
      return;
    }
    const id = strParam(req.params.id);
    try {
      await ensureTables();
      const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM change_requests WHERE id = ?', [id]);
      const r = rows[0];
      if (!r) throw Object.assign(new Error('ไม่พบคำขอ'), { status: 404 });
      if (!String(r.status).startsWith('pending')) throw new Error('คำขอนี้ถูกตัดสินแล้ว');
      if (r.kind === 'delete_offering' && req.user?.role !== 'admin') return void deny(res, 'คำขอลบวิชาต้องให้ผู้ดูแลระบบอนุมัติ');
      const payload = typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload;
      if (parsed.data.accept) await applyRequest(await loadWeekState(), String(r.kind), payload, false, req.user?.accountId ?? null);
      await pool.query('UPDATE change_requests SET status = ?, decided_by = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?', [
        parsed.data.accept ? 'approved' : 'rejected',
        parsed.data.by,
        id,
      ]);
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // An admin takes a subject out of the timetable straight away; everyone else sends a delete_offering request.
  router.post('/schedule/offerings/:id/delete', async (req: Request, res: Response) => {
    if (req.user?.role !== 'admin') return void deny(res, 'เฉพาะผู้ดูแลระบบลบวิชาได้ทันที — บัญชีอื่นโปรดส่งคำขอลบพร้อมเหตุผล');
    try {
      res.json({ ok: true, ...(await deleteOffering(strParam(req.params.id), req.user.accountId)) });
    } catch (e) {
      fail(res, e);
    }
  });

  // One-week activity (e.g. ประชุมสี): every class of its groups in that slot is pulled out for that week only
  // (owed, shown struck through as waiting to be placed). The next week is normal; deleting it restores them.
  router.post('/weekly/activities', async (req: Request, res: Response) => {
    if (!isManager(req)) return void deny(res, 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้นที่เพิ่มกิจกรรมได้');
    const parsed = z
      .object({
        name: z.string().trim().min(2, 'กรอกชื่อกิจกรรม').max(150),
        date: ISO,
        startPeriod: z.number().int().min(1).max(MAX_PERIOD),
        duration: z.number().int().min(1).max(4),
        groupIds: z.array(z.string().min(1)).max(500).default([]),
        roomId: z.string().min(1).nullable().optional(),
        note: z.string().trim().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'ข้อมูลกิจกรรมไม่ถูกต้อง' });
    const a = parsed.data;
    try {
      const s = await loadWeekState();
      const groupIds = a.groupIds.length ? a.groupIds : s.ctx.studentGroups.map((g) => g.id);
      if (groupIds.some((g) => !s.ctx.studentGroups.some((x) => x.id === g))) throw new Error('ไม่พบกลุ่มเรียนที่เลือก');
      if (a.roomId && !s.ctx.rooms.some((r) => r.id === a.roomId)) throw new Error('ไม่พบสถานที่ที่เลือก');
      if (a.roomId && isClosedRoom(s.ctx.rooms.find((r) => r.id === a.roomId))) throw new Error('ห้องนี้ปิดใช้งาน เลือกสถานที่อื่น');
      for (let p = a.startPeriod; p < a.startPeriod + a.duration; p++) {
        if (!s.ctx.timeSlots.some((t) => t.period === p)) throw new Error(`ไม่มีคาบ ${p} ในตาราง`);
      }
      const clash = activityOver(s, groupIds, a.date, a.startPeriod, a.duration);
      if (clash) throw new Error(`ช่วงนี้มีกิจกรรม "${clash.name}" อยู่แล้ว`);
      const wanted = new Set(groupIds);
      const end = a.startPeriod + a.duration;
      const hit = weekOccurrences(s.ctx.items, s.ctx.itemTeachers, s.exceptions, mondayOf(a.date)).filter(
        (o) =>
          o.date === a.date &&
          o.period! < end &&
          a.startPeriod < o.period! + o.item.duration &&
          s.ctx.offeringGroups.some((og) => og.offeringId === o.item.offeringId && wanted.has(og.groupId)),
      );
      const id = randomUUID();
      await pool.query(
        'INSERT INTO week_activities (id, version_id, name, activity_date, start_period, duration, group_ids, room_id, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, s.versionId, a.name, a.date, a.startPeriod, a.duration, JSON.stringify(groupIds), a.roomId ?? null, a.note || null, (req.user?.username ?? '').slice(0, 60)],
      );
      await db.transaction(async (tx) => {
        for (const o of hit) await putException(tx, s.versionId, o.item.id, o.originalDate, null, null, null, false, id);
      });
      res.json({ ok: true, id, displaced: hit.length });
    } catch (e) {
      fail(res, e);
    }
  });

  router.delete('/weekly/activities/:id', async (req: Request, res: Response) => {
    if (!isManager(req)) return void deny(res, 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้นที่ลบกิจกรรมได้');
    const id = strParam(req.params.id);
    try {
      await ensureTables();
      const [[row]] = await pool.query<RowDataPacket[]>('SELECT id FROM week_activities WHERE id = ?', [id]);
      if (!row) throw Object.assign(new Error('ไม่พบกิจกรรมนี้'), { status: 404 });
      // Every class it pulled out goes back to its usual slot (including any makeup set for it meanwhile).
      const restored = await db.delete(scheduleExceptions).where(eq(scheduleExceptions.issueId, id));
      await pool.query('DELETE FROM week_activities WHERE id = ?', [id]);
      res.json({ ok: true, restored: (restored as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? null });
    } catch (e) {
      fail(res, e);
    }
  });

  // Add a classroom or a shared space (hall / the college dome) so classes can be moved there.
  router.post('/rooms', async (req: Request, res: Response) => {
    if (!isManager(req)) return void deny(res, 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้นที่เพิ่มห้องได้');
    const parsed = z
      .object({ roomCode: z.string().trim().min(1).max(30), capacity: z.number().int().min(1).max(5000), shared: z.boolean() })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลห้องไม่ถูกต้อง (ชื่อห้อง 1–30 ตัวอักษร, ความจุ 1–5000)' });
      return;
    }
    const { roomCode, capacity, shared } = parsed.data;
    try {
      const { ctx } = await loadWeekState();
      if (ctx.rooms.some((r) => r.roomCode === roomCode)) throw new Error(`มีห้อง "${roomCode}" อยู่แล้ว`);
      const type = ctx.roomTypes.find((t) => t.code === (shared ? 'activity_yard' : 'theory')) ?? ctx.roomTypes[0];
      const building = ctx.buildings[0];
      if (!type || !building) throw new Error('ยังไม่มีข้อมูลอาคารหรือประเภทห้องในระบบ');
      const id = randomUUID();
      await db.insert(roomsTable).values({
        id,
        roomCode,
        buildingId: building.id,
        roomTypeId: type.id,
        capacity,
        allowMultiGroup: shared,
        features: null,
        unavailableSlots: null,
      } as never);
      invalidateWorkspaceCache();
      res.json({ ok: true, id });
    } catch (e) {
      fail(res, e);
    }
  });

  // Weekly lesson units of one subject (shared by every group taking it).
  router.put('/weekly/lesson-plans/:subjectCode', async (req: Request, res: Response) => {
    if (!['admin', 'scheduler', 'teacher'].includes(req.user?.role ?? '')) return void deny(res, 'บัญชีนี้แก้แผนการสอนไม่ได้');
    const parsed = z
      .object({ weeks: z.array(z.object({ weekNo: z.number().int().min(1).max(40), unit: z.string().max(300) })).max(40) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลแผนการสอนไม่ถูกต้อง' });
      return;
    }
    const code = strParam(req.params.subjectCode);
    try {
      await ensureTables();
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query('DELETE FROM lesson_plans WHERE subject_code = ?', [code]);
        const weeks = parsed.data.weeks.filter((w) => w.unit.trim());
        if (weeks.length) {
          await conn.query('INSERT INTO lesson_plans (subject_code, week_no, unit) VALUES ?', [weeks.map((w) => [code, w.weekNo, w.unit.trim()])]);
        }
        await conn.commit();
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });
}
