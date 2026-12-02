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

/**
 * A "เรียนพร้อมกันทุกห้อง" activity: an activity offering shared by two or more groups, so every one of those
 * groups has it in the same slot. (Homeroom and scouts are one offering per group, so they never match.)
 */
export function isTogetherActivity(ctx: Pick<ScheduleEvaluationContext, 'offerings' | 'offeringGroups'>, offeringId: string): boolean {
  const o = ctx.offerings.find((x) => x.id === offeringId);
  return o?.offeringType === 'activity' && ctx.offeringGroups.filter((og) => og.offeringId === offeringId).length > 1;
}

/**
 * Before solving, lock every together-activity into one slot all its groups and teachers share, so it can
 * always be placed and every other class is scheduled around it. A slot it already holds is kept when still
 * valid; otherwise the latest free period of the day is used (activities usually close the day), avoiding
 * lunch, the scout slot and earlier pins, days a group may not study and times a teacher is unavailable.
 * Room: the largest shared space (dome / yard), else the largest room. Runs after `pinScoutPeriods`.
 */
export function pinTogetherActivities(ctx: ScheduleEvaluationContext, versionId: string): ScheduleEvaluationContext {
  const offerings = ctx.offerings.filter((o) => o.termId === ctx.term.id && isTogetherActivity(ctx, o.id));
  if (offerings.length === 0) return ctx;

  const groupsOf = (offeringId: string) => ctx.offeringGroups.filter((og) => og.offeringId === offeringId).map((og) => og.groupId);
  const groupById = new Map(ctx.studentGroups.map((g) => [g.id, g]));
  const staffById = new Map(ctx.staff.map((s) => [s.id, s]));
  const open = new Set(ctx.timeSlots.flatMap((t) => (t.openDays ?? []).map((d) => `${d}:${t.period}`)));
  const days = [...new Set(ctx.timeSlots.flatMap((t) => t.openDays ?? []))].filter((d) => d <= 5).sort((a, b) => a - b);
  const periods = [...new Set(ctx.timeSlots.map((t) => t.period))].sort((a, b) => b - a);

  // Cells already taken by locked items (scouts, earlier pins): `${who}:${day}:${period}`.
  const taken = new Set<string>();
  const teachersOfItem = (itemId: string) => ctx.itemTeachers.filter((t) => t.itemId === itemId).map((t) => t.staffId);
  const take = (who: string[], day: number, start: number, duration: number) => {
    for (const w of who) for (let k = 0; k < duration; k++) taken.add(`${w}:${day}:${start + k}`);
  };
  for (const it of ctx.items) {
    if (!it.isLocked || it.dayOfWeek == null || it.startPeriod == null) continue;
    take([...groupsOf(it.offeringId), ...teachersOfItem(it.id)], it.dayOfWeek, it.startPeriod, it.duration);
  }

  const typeCode = new Map(ctx.roomTypes.map((t) => [t.id, t.code]));
  const bigRoom =
    [...ctx.rooms].sort(
      (a, b) =>
        Number(Boolean(b.allowMultiGroup)) - Number(Boolean(a.allowMultiGroup)) ||
        Number(typeCode.get(b.roomTypeId) === 'dome') - Number(typeCode.get(a.roomTypeId) === 'dome') ||
        b.capacity - a.capacity,
    )[0] ?? null;

  const pinnedIds = new Set(offerings.map((o) => o.id));
  const items: ScheduleItem[] = ctx.items.filter((i) => !pinnedIds.has(i.offeringId));
  const keptIds = new Set(items.map((i) => i.id));
  const itemTeachers: ScheduleItemTeacher[] = ctx.itemTeachers.filter((t) => keptIds.has(t.itemId));

  for (const o of offerings) {
    const groups = groupsOf(o.id);
    const teachers = ctx.offeringTeachers.filter((t) => t.offeringId === o.id).map((t) => t.staffId);
    const duration = Math.max(1, o.periodsPerWeek);
    const fits = (day: number, start: number) => {
      for (let k = 0; k < duration; k++) {
        const p = start + k;
        if (!open.has(`${day}:${p}`)) return false;
        if (p === SCOUT_SLOT.period && day === SCOUT_SLOT.day) return false;
        for (const g of groups) {
          const grp = groupById.get(g);
          if (grp?.lunchPeriod === p || (grp?.allowedDays?.length && !grp.allowedDays.includes(day)) || taken.has(`${g}:${day}:${p}`)) return false;
        }
        for (const t of teachers) {
          if (taken.has(`${t}:${day}:${p}`) || staffById.get(t)?.unavailableSlots?.some((s) => s.day === day && s.period === p)) return false;
        }
      }
      return true;
    };
    const current = ctx.items.find((i) => i.offeringId === o.id && i.status === 'scheduled' && i.dayOfWeek != null && i.startPeriod != null);
    const slot =
      current && fits(current.dayOfWeek!, current.startPeriod!)
        ? { day: current.dayOfWeek!, period: current.startPeriod! }
        : periods.flatMap((period) => days.map((day) => ({ day, period }))).find((s) => fits(s.day, s.period));
    if (!slot) {
      // shortcut: no shared free slot at all (very full week) — leave it to the solver, unpinned.
      const left = ctx.items.filter((i) => i.offeringId === o.id);
      items.push(...left);
      itemTeachers.push(...ctx.itemTeachers.filter((t) => left.some((i) => i.id === t.itemId)));
      continue;
    }
    const id = stableId('together-pin', versionId, o.id);
    items.push({
      id,
      versionId,
      offeringId: o.id,
      segmentIndex: 0,
      subgroupId: null,
      roomId: bigRoom?.id ?? null,
      dayOfWeek: slot.day,
      startPeriod: slot.period,
      duration,
      status: 'scheduled',
      isLocked: true,
      explanation: null,
      rowVersion: 1,
      updatedBy: null,
      updatedAt: null,
    });
    for (const staffId of teachers) itemTeachers.push({ itemId: id, staffId });
    take([...groups, ...teachers], slot.day, slot.period, duration);
  }
  return { ...ctx, items, itemTeachers };
}
