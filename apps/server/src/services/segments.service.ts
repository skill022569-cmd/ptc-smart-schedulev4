import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { evaluateSchedule, type ScheduleEvaluationContext, type ScheduleException, type ScheduleItem, type ScheduleItemTeacher } from '@ptc/shared';
import { db } from '../db/client';
import { auditLogs, courseOfferings, scheduleExceptions, scheduleItems, scheduleItemTeachers, slotOccupancy } from '../db/schema';
import { buildSlotOccupancyRows, formatMysqlTimestamp, safeUuid } from './occupancy.service';
import { invalidateWorkspaceCache } from './schedule-loader.service';

/**
 * A class block is one segment of its offering's `split_pattern` (e.g. [3] = one 3-period block).
 * Splitting replaces that segment with consecutive pieces in the same cells (so it can never add a clash);
 * joining merges a segment with the next one into one block, wherever the joined block fits.
 * The pattern is updated too, so the solver keeps the new split on the next auto-schedule run.
 * Weekly changes (moves, cancellations, room changes) follow the pieces so no week loses its edits.
 */
export interface SegmentPlan {
  offeringId: string;
  pattern: number[];
  removeIds: string[];
  addItems: ScheduleItem[];
  addTeachers: ScheduleItemTeacher[];
  renumber: Array<{ id: string; segmentIndex: number }>;
  dropExceptionIds: string[];
  addExceptions: ScheduleException[];
  label: string;
}

const placed = (i: ScheduleItem) => i.status !== 'unplaced_tray' && i.dayOfWeek != null && i.startPeriod != null;
const DAY_TH = ['', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'];

function context(ctx: ScheduleEvaluationContext, versionId: string, itemId: string) {
  const item = ctx.items.find((i) => i.id === itemId && i.versionId === versionId);
  if (!item) throw new Error('ไม่พบคาบนี้ในตารางหลัก');
  const off = ctx.offerings.find((o) => o.id === item.offeringId);
  if (!off) throw new Error('ไม่พบรายวิชาของคาบนี้');
  const pattern = off.splitPattern?.length ? [...off.splitPattern] : [off.periodsPerWeek];
  const s = item.segmentIndex;
  const siblings = ctx.items.filter((i) => i.versionId === versionId && i.offeringId === item.offeringId);
  if (pattern[s] !== item.duration) throw new Error('จำนวนคาบของช่วงนี้ไม่ตรงกับโครงสร้างรายวิชา');
  const teachersOf = (id: string) => ctx.itemTeachers.filter((t) => t.itemId === id).map((t) => t.staffId);
  return { item, pattern, s, siblings, teachersOf };
}

const fresh = (from: ScheduleItem, patch: Partial<ScheduleItem>): ScheduleItem => ({
  ...from,
  ...patch,
  id: randomUUID(),
  explanation: null,
  rowVersion: 1,
  updatedAt: formatMysqlTimestamp(),
});
const copyException = (e: ScheduleException, itemId: string, shift = 0): ScheduleException => ({
  ...e,
  id: randomUUID(),
  itemId,
  makeupPeriod: e.makeupPeriod == null ? null : e.makeupPeriod + shift,
});

export function planSplit(
  ctx: ScheduleEvaluationContext,
  versionId: string,
  itemId: string,
  sizes: number[],
  exceptions: readonly ScheduleException[] = [],
): SegmentPlan {
  const { item, pattern, s, siblings, teachersOf } = context(ctx, versionId, itemId);
  if (sizes.length < 2 || sizes.some((n) => !Number.isInteger(n) || n < 1) || sizes.reduce((a, b) => a + b, 0) !== item.duration) {
    throw new Error(`แบ่งได้เฉพาะจำนวนคาบเต็มที่รวมกันได้ ${item.duration} คาบ`);
  }
  const tracks = siblings.filter((i) => i.segmentIndex === s); // one per subgroup track
  const addItems: ScheduleItem[] = [];
  const addTeachers: ScheduleItemTeacher[] = [];
  const addExceptions: ScheduleException[] = [];
  for (const t of tracks) {
    let offset = 0;
    sizes.forEach((n, j) => {
      const piece = fresh(t, { segmentIndex: s + j, duration: n, startPeriod: placed(t) ? t.startPeriod! + offset : null });
      addItems.push(piece);
      for (const staffId of teachersOf(t.id)) addTeachers.push({ itemId: piece.id, staffId });
      // A moved/cancelled block moves/cancels each of its pieces the same way (same day, same offset).
      for (const e of exceptions.filter((x) => x.itemId === t.id)) addExceptions.push(copyException(e, piece.id, offset));
      offset += n;
    });
  }
  return {
    offeringId: item.offeringId,
    pattern: [...pattern.slice(0, s), ...sizes, ...pattern.slice(s + 1)],
    removeIds: tracks.map((t) => t.id),
    addItems,
    addTeachers,
    renumber: siblings.filter((i) => i.segmentIndex > s).map((i) => ({ id: i.id, segmentIndex: i.segmentIndex + sizes.length - 1 })),
    dropExceptionIds: exceptions.filter((e) => tracks.some((t) => t.id === e.itemId)).map((e) => e.id),
    addExceptions,
    label: `แบ่งเป็น ${sizes.join('+')} คาบ`,
  };
}

/**
 * Every way to join the selected piece with the next one, best first: in place when they already touch,
 * otherwise starting where either piece is (or ending where either ends). The caller keeps the first that
 * adds no Hard violation.
 */
export function planJoinOptions(
  ctx: ScheduleEvaluationContext,
  versionId: string,
  itemId: string,
  exceptions: readonly ScheduleException[] = [],
  today = new Date().toISOString().slice(0, 10),
): SegmentPlan[] {
  const { item, pattern, s, siblings, teachersOf } = context(ctx, versionId, itemId);
  if (s + 1 >= pattern.length) throw new Error('ไม่มีช่วงถัดไปให้รวม');
  const tracks = siblings.filter((i) => i.segmentIndex === s);
  const pairs = tracks.map((a) => {
    const b = siblings.find((i) => i.segmentIndex === s + 1 && i.subgroupId === a.subgroupId);
    if (!b) throw new Error('ไม่พบช่วงถัดไปของวิชานี้');
    if (teachersOf(a.id).sort().join() !== teachersOf(b.id).sort().join()) throw new Error('รวมได้เฉพาะช่วงที่ครูชุดเดียวกัน');
    if (placed(a) !== placed(b)) throw new Error('ช่วงหนึ่งอยู่ในถาดรอจัด — ลงตารางให้ครบทั้งสองช่วงก่อนรวม');
    return { a, b };
  });
  const total = item.duration + (pairs[0]!.b.duration);

  // Weekly changes from this week on: they must line up (same day, back to back) to carry over to one block.
  const monday = (() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  })();
  const live = (e: ScheduleException) => e.exceptionDate >= monday;
  const exOf = (id: string) => exceptions.filter((e) => e.itemId === id);

  type Spot = { pick: (p: { a: ScheduleItem; b: ScheduleItem }) => { day: number | null; start: number | null; roomId: string | null; base: 'a' | 'b' } };
  const spots: Spot[] = [
    { pick: ({ a }) => ({ day: a.dayOfWeek, start: a.startPeriod, roomId: a.roomId, base: 'a' }) },
    { pick: ({ a, b }) => ({ day: b.dayOfWeek, start: b.startPeriod == null ? null : b.startPeriod + b.duration - total, roomId: b.roomId, base: 'b' }) },
    { pick: ({ b }) => ({ day: b.dayOfWeek, start: b.startPeriod, roomId: b.roomId, base: 'b' }) },
    { pick: ({ a }) => ({ day: a.dayOfWeek, start: a.startPeriod == null ? null : a.startPeriod + a.duration - total, roomId: a.roomId, base: 'a' }) },
  ];

  const lastPeriod = Math.max(...ctx.timeSlots.map((t) => t.period));
  const fits = (at: { start: number | null }) => at.start == null || (at.start >= 1 && at.start + total - 1 <= lastPeriod);
  const plans: SegmentPlan[] = [];
  const seen = new Set<string>();
  for (const spot of spots) {
    if (!pairs.every((pr) => fits(spot.pick(pr)))) continue;
    const addItems: ScheduleItem[] = [];
    const addTeachers: ScheduleItemTeacher[] = [];
    const addExceptions: ScheduleException[] = [];
    let key = '';
    for (const pr of pairs) {
      const at = spot.pick(pr);
      const merged = fresh(pr.a, { duration: total, dayOfWeek: at.day, startPeriod: at.start, roomId: at.roomId });
      key += `${at.day}:${at.start}:${at.roomId}|`;
      addItems.push(merged);
      for (const staffId of teachersOf(pr.a.id)) addTeachers.push({ itemId: merged.id, staffId });

      const sameDay = pr.a.dayOfWeek === pr.b.dayOfWeek;
      const keep = at.base === 'a' ? pr.a : pr.b;
      // Past weeks: keep the history of the piece the block now sits on.
      for (const e of exOf(keep.id).filter((x) => !live(x))) addExceptions.push(copyException(e, merged.id));
      const liveA = exOf(pr.a.id).filter(live);
      const liveB = exOf(pr.b.id).filter(live);
      if (liveA.length + liveB.length === 0) continue;
      const dates = [...new Set([...liveA, ...liveB].map((e) => e.exceptionDate))].sort();
      for (const d of dates) {
        const ea = liveA.find((e) => e.exceptionDate === d);
        const eb = liveB.find((e) => e.exceptionDate === d);
        const lineUp =
          sameDay &&
          ea &&
          eb &&
          ea.action === eb.action &&
          ea.makeupDate === eb.makeupDate &&
          ea.newRoomId === eb.newRoomId &&
          ea.substituteStaffId === eb.substituteStaffId &&
          (ea.action === 'cancel' || (ea.makeupPeriod != null && eb.makeupPeriod === ea.makeupPeriod + pr.a.duration));
        if (!lineUp) {
          const th = dates.map((x) => new Date(`${x}T00:00:00Z`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', timeZone: 'UTC' })).join(', ');
          throw new Error(`ช่วงนี้มีการย้าย งดสอน หรือเปลี่ยนห้องรายสัปดาห์ (${th}) ที่รวมกันไม่ได้ — ไปสัปดาห์นั้นแล้วกด "คืนตามตารางหลัก" ก่อน`);
        }
        addExceptions.push(copyException(ea!, merged.id));
      }
    }
    if (seen.has(key)) continue;
    seen.add(key);
    const first = addItems[0]!;
    plans.push({
      offeringId: item.offeringId,
      pattern: [...pattern.slice(0, s), pattern[s]! + pattern[s + 1]!, ...pattern.slice(s + 2)],
      removeIds: pairs.flatMap((p) => [p.a.id, p.b.id]),
      addItems,
      addTeachers,
      renumber: siblings.filter((i) => i.segmentIndex > s + 1).map((i) => ({ id: i.id, segmentIndex: i.segmentIndex - 1 })),
      dropExceptionIds: exceptions.filter((e) => pairs.some((p) => p.a.id === e.itemId || p.b.id === e.itemId)).map((e) => e.id),
      addExceptions,
      label: `รวมเป็น ${total} คาบติดกัน${first.dayOfWeek ? ` (${DAY_TH[first.dayOfWeek]} คาบ ${first.startPeriod}–${first.startPeriod! + total - 1})` : ''}`,
    });
  }
  return plans;
}

/** Join, choosing the first spot that adds no Hard violation. */
export function planJoin(
  ctx: ScheduleEvaluationContext,
  versionId: string,
  itemId: string,
  exceptions: readonly ScheduleException[] = [],
  today?: string,
): SegmentPlan {
  const options = planJoinOptions(ctx, versionId, itemId, exceptions, today);
  const before = evaluateSchedule(ctx, { includePassedExplanations: false }).hardCount;
  const ok = options.find((p) => evaluateSchedule(withPlan(ctx, p), { includePassedExplanations: false }).hardCount <= before);
  if (!ok) throw new Error('ไม่มีช่องว่างพอให้รวมเป็นบล็อกเดียว (ครู ห้อง หรือกลุ่มเรียนไม่ว่าง) — ย้ายช่วงใดช่วงหนึ่งไปไว้ติดกันก่อน');
  return ok;
}

/** The context as it would be after the plan (for evaluation and tests). */
export function withPlan(ctx: ScheduleEvaluationContext, plan: SegmentPlan): ScheduleEvaluationContext {
  const gone = new Set(plan.removeIds);
  const seg = new Map(plan.renumber.map((r) => [r.id, r.segmentIndex]));
  return {
    ...ctx,
    offerings: ctx.offerings.map((o) => (o.id === plan.offeringId ? { ...o, splitPattern: plan.pattern } : o)),
    items: [...ctx.items.filter((i) => !gone.has(i.id)).map((i) => (seg.has(i.id) ? { ...i, segmentIndex: seg.get(i.id)! } : i)), ...plan.addItems],
    itemTeachers: [...ctx.itemTeachers.filter((t) => !gone.has(t.itemId)), ...plan.addTeachers],
  };
}

export async function loadExceptionsFor(itemIds: string[]): Promise<ScheduleException[]> {
  if (itemIds.length === 0) return [];
  return (await db.select().from(scheduleExceptions).where(inArray(scheduleExceptions.itemId, itemIds))) as unknown as ScheduleException[];
}

export async function applySegmentPlan(params: {
  ctx: ScheduleEvaluationContext;
  versionId: string;
  plan: SegmentPlan;
  updatedBy?: string | null;
}): Promise<void> {
  const { plan, versionId } = params;
  const addItems = plan.addItems.map((i) => ({ ...i, updatedBy: safeUuid(params.updatedBy) }));
  const occRows = buildSlotOccupancyRows(versionId, params.ctx, addItems, plan.addTeachers);
  await db.transaction(async (tx) => {
    if (plan.dropExceptionIds.length > 0) await tx.delete(scheduleExceptions).where(inArray(scheduleExceptions.id, plan.dropExceptionIds));
    await tx.delete(slotOccupancy).where(inArray(slotOccupancy.itemId, plan.removeIds));
    await tx.delete(scheduleItemTeachers).where(inArray(scheduleItemTeachers.itemId, plan.removeIds));
    await tx.delete(scheduleItems).where(inArray(scheduleItems.id, plan.removeIds));
    for (const r of plan.renumber) await tx.update(scheduleItems).set({ segmentIndex: r.segmentIndex }).where(eq(scheduleItems.id, r.id));
    await tx.insert(scheduleItems).values(addItems as never);
    if (plan.addTeachers.length > 0) await tx.insert(scheduleItemTeachers).values(plan.addTeachers as never);
    if (occRows.length > 0) await tx.insert(slotOccupancy).values(occRows as never);
    if (plan.addExceptions.length > 0) await tx.insert(scheduleExceptions).values(plan.addExceptions as never);
    await tx.update(courseOfferings).set({ splitPattern: plan.pattern }).where(eq(courseOfferings.id, plan.offeringId));
    await tx.insert(auditLogs).values({
      id: randomUUID(),
      accountId: safeUuid(params.updatedBy),
      action: 'split_join_segment',
      entity: 'course_offerings',
      entityId: plan.offeringId,
      beforeData: { removed: plan.removeIds, droppedExceptions: plan.dropExceptionIds },
      afterData: { pattern: plan.pattern, added: addItems.map((i) => i.id), exceptions: plan.addExceptions.length },
    });
  });
  invalidateWorkspaceCache();
}
