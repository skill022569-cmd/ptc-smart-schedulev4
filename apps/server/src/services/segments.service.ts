import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type { ScheduleEvaluationContext, ScheduleItem, ScheduleItemTeacher } from '@ptc/shared';
import { db } from '../db/client';
import { auditLogs, courseOfferings, scheduleItems, scheduleItemTeachers, slotOccupancy } from '../db/schema';
import { buildSlotOccupancyRows, formatMysqlTimestamp, safeUuid } from './occupancy.service';
import { invalidateWorkspaceCache } from './schedule-loader.service';

/**
 * A class block is one segment of its offering's `split_pattern` (e.g. [3] = one 3-period block).
 * Splitting replaces that segment with consecutive pieces in the same cells (so it can never add a clash);
 * joining merges a segment with the next one when they sit back to back. The pattern is updated too,
 * so the solver keeps the new split on the next auto-schedule run.
 */
export interface SegmentPlan {
  offeringId: string;
  pattern: number[];
  removeIds: string[];
  addItems: ScheduleItem[];
  addTeachers: ScheduleItemTeacher[];
  renumber: Array<{ id: string; segmentIndex: number }>;
  label: string;
}

const placed = (i: ScheduleItem) => i.status !== 'unplaced_tray' && i.dayOfWeek != null && i.startPeriod != null;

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

export function planSplit(ctx: ScheduleEvaluationContext, versionId: string, itemId: string, sizes: number[]): SegmentPlan {
  const { item, pattern, s, siblings, teachersOf } = context(ctx, versionId, itemId);
  if (sizes.length < 2 || sizes.some((n) => !Number.isInteger(n) || n < 1) || sizes.reduce((a, b) => a + b, 0) !== item.duration) {
    throw new Error(`แบ่งได้เฉพาะจำนวนคาบเต็มที่รวมกันได้ ${item.duration} คาบ`);
  }
  const tracks = siblings.filter((i) => i.segmentIndex === s); // one per subgroup track
  const addItems: ScheduleItem[] = [];
  const addTeachers: ScheduleItemTeacher[] = [];
  for (const t of tracks) {
    let offset = 0;
    sizes.forEach((n, j) => {
      const piece = fresh(t, { segmentIndex: s + j, duration: n, startPeriod: placed(t) ? t.startPeriod! + offset : null });
      addItems.push(piece);
      for (const staffId of teachersOf(t.id)) addTeachers.push({ itemId: piece.id, staffId });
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
    label: `แบ่งเป็น ${sizes.join('+')} คาบ`,
  };
}

export function planJoin(ctx: ScheduleEvaluationContext, versionId: string, itemId: string): SegmentPlan {
  const { item, pattern, s, siblings, teachersOf } = context(ctx, versionId, itemId);
  if (s + 1 >= pattern.length) throw new Error('ไม่มีช่วงถัดไปให้รวม');
  const tracks = siblings.filter((i) => i.segmentIndex === s);
  const addItems: ScheduleItem[] = [];
  const addTeachers: ScheduleItemTeacher[] = [];
  const removeIds: string[] = [];
  for (const t of tracks) {
    const next = siblings.find((i) => i.segmentIndex === s + 1 && i.subgroupId === t.subgroupId);
    const sameTeachers = next && teachersOf(t.id).sort().join() === teachersOf(next.id).sort().join();
    const backToBack =
      next &&
      ((placed(t) && placed(next) && next.dayOfWeek === t.dayOfWeek && next.startPeriod === t.startPeriod! + t.duration && next.roomId === t.roomId) ||
        (!placed(t) && !placed(next)));
    if (!next || !sameTeachers || !backToBack) {
      throw new Error('รวมได้เฉพาะช่วงที่ต่อกันทันที วันเดียวกัน ห้องเดียวกัน และครูชุดเดียวกัน — ย้ายให้ติดกันก่อน');
    }
    const merged = fresh(t, { duration: t.duration + next.duration });
    addItems.push(merged);
    for (const staffId of teachersOf(t.id)) addTeachers.push({ itemId: merged.id, staffId });
    removeIds.push(t.id, next.id);
  }
  return {
    offeringId: item.offeringId,
    pattern: [...pattern.slice(0, s), pattern[s]! + pattern[s + 1]!, ...pattern.slice(s + 2)],
    removeIds,
    addItems,
    addTeachers,
    renumber: siblings.filter((i) => i.segmentIndex > s + 1).map((i) => ({ id: i.id, segmentIndex: i.segmentIndex - 1 })),
    label: `รวมเป็น ${pattern[s]! + pattern[s + 1]!} คาบติดกัน`,
  };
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
    await tx.delete(slotOccupancy).where(inArray(slotOccupancy.itemId, plan.removeIds));
    await tx.delete(scheduleItemTeachers).where(inArray(scheduleItemTeachers.itemId, plan.removeIds));
    await tx.delete(scheduleItems).where(inArray(scheduleItems.id, plan.removeIds));
    for (const r of plan.renumber) await tx.update(scheduleItems).set({ segmentIndex: r.segmentIndex }).where(eq(scheduleItems.id, r.id));
    await tx.insert(scheduleItems).values(addItems as never);
    if (plan.addTeachers.length > 0) await tx.insert(scheduleItemTeachers).values(plan.addTeachers as never);
    if (occRows.length > 0) await tx.insert(slotOccupancy).values(occRows as never);
    await tx.update(courseOfferings).set({ splitPattern: plan.pattern }).where(eq(courseOfferings.id, plan.offeringId));
    await tx.insert(auditLogs).values({
      id: randomUUID(),
      accountId: safeUuid(params.updatedBy),
      action: 'split_join_segment',
      entity: 'course_offerings',
      entityId: plan.offeringId,
      beforeData: { removed: plan.removeIds },
      afterData: { pattern: plan.pattern, added: addItems.map((i) => i.id) },
    });
  });
  invalidateWorkspaceCache();
}
