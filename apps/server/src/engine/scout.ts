import { isScoutSubject, SCOUT_SLOT, type ScheduleEvaluationContext, type ScheduleItem, type ScheduleItemTeacher } from '@ptc/shared';
import { stableId } from '../db/scenario-builder';

/** True when the item is a scout period of year-1 groups (pinned to SCOUT_SLOT and never moved). */
export function isPinnedScoutItem(ctx: Pick<ScheduleEvaluationContext, 'offerings' | 'subjects' | 'offeringGroups' | 'studentGroups'>, item: Pick<ScheduleItem, 'offeringId'>): boolean {
  const offering = ctx.offerings.find((o) => o.id === item.offeringId);
  if (!offering || !isScoutSubject(ctx.subjects.find((s) => s.id === offering.subjectId))) return false;
  const groupIds = ctx.offeringGroups.filter((og) => og.offeringId === offering.id).map((og) => og.groupId);
  return groupIds.length > 0 && groupIds.every((g) => ctx.studentGroups.find((x) => x.id === g)?.yearNo === 1);
}

/**
 * Place every year-1 scout offering of the term at SCOUT_SLOT (same day and period for all departments),
 * locked, in the college dome or another shared room. The solvers keep locked items where they are.
 */
export function pinScoutPeriods(ctx: ScheduleEvaluationContext, versionId: string): ScheduleEvaluationContext {
  const pinned = ctx.offerings.filter((o) => o.termId === ctx.term.id && isPinnedScoutItem(ctx, { offeringId: o.id }));
  if (pinned.length === 0) return ctx;

  const typeCode = new Map(ctx.roomTypes.map((t) => [t.id, t.code]));
  // Shared rooms (dome first, then by size) filled up to capacity, since all year-1 groups meet at once.
  const shared = ctx.rooms
    .filter((r) => r.allowMultiGroup)
    .sort((a, b) => Number(typeCode.get(b.roomTypeId) === 'dome') - Number(typeCode.get(a.roomTypeId) === 'dome') || b.capacity - a.capacity);
  const left = new Map(shared.map((r) => [r.id, r.capacity]));
  const studentsOf = (offeringId: string) =>
    ctx.offeringGroups.filter((og) => og.offeringId === offeringId).reduce((n, og) => n + (ctx.studentGroups.find((g) => g.id === og.groupId)?.studentCount ?? 0), 0);
  // shortcut: with no shared room (dome / yard) the pins get no room and the solver places scouts freely.
  const roomFor = (n: number) => {
    const r = shared.find((x) => left.get(x.id)! >= n) ?? shared[0] ?? null;
    if (r) left.set(r.id, left.get(r.id)! - n);
    return r;
  };

  const pinnedIds = new Set(pinned.map((o) => o.id));
  const items: ScheduleItem[] = ctx.items.filter((i) => !pinnedIds.has(i.offeringId));
  const keptIds = new Set(items.map((i) => i.id));
  const itemTeachers: ScheduleItemTeacher[] = ctx.itemTeachers.filter((t) => keptIds.has(t.itemId));
  for (const o of pinned) {
    const id = stableId('scout-pin', versionId, o.id);
    const room = roomFor(studentsOf(o.id));
    items.push({
      id,
      versionId,
      offeringId: o.id,
      segmentIndex: 0,
      subgroupId: null,
      roomId: room?.id ?? null,
      dayOfWeek: SCOUT_SLOT.day,
      startPeriod: SCOUT_SLOT.period,
      duration: Math.max(1, o.periodsPerWeek),
      status: 'scheduled',
      isLocked: true,
      explanation: null,
      rowVersion: 1,
      updatedBy: null,
      updatedAt: null,
    });
    const groupId = ctx.offeringGroups.find((og) => og.offeringId === o.id)?.groupId;
    const teachers = ctx.offeringTeachers.filter((t) => t.offeringId === o.id).map((t) => t.staffId);
    const advisor = ctx.studentGroups.find((g) => g.id === groupId)?.advisorStaffId;
    for (const staffId of teachers.length > 0 ? teachers : advisor ? [advisor] : []) itemTeachers.push({ itemId: id, staffId });
  }
  return { ...ctx, items, itemTeachers };
}
