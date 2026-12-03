import { groupDisplayName, roomDisplayName, type ScheduleItem, type Staff, type StudentGroup, type Subject } from '@ptc/shared';
import type { ScheduleWorkspacePayload } from '../types/ui';

export type SheetKind = 'group' | 'teacher' | 'room';

export const COLLEGE_NAME = 'วิทยาลัยการอาชีพโพนทอง';

/** Lookup maps over one schedule payload (built once per payload). */
export function indexSchedule(data: ScheduleWorkspacePayload) {
  const c = data.context;
  const offById = new Map(c.offerings.map((o) => [o.id, o]));
  const subjById = new Map(c.subjects.map((s) => [s.id, s]));
  const roomById = new Map(c.rooms.map((r) => [r.id, r]));
  const staffById = new Map(c.staff.map((s) => [s.id, s]));
  const groupById = new Map(c.studentGroups.map((g) => [g.id, g]));
  const deptById = new Map(c.departments.map((d) => [d.id, d]));
  const roomTypeById = new Map(c.roomTypes.map((t) => [t.id, t]));
  const buildingById = new Map(c.buildings.map((b) => [b.id, b]));
  const subgroupById = new Map(c.subgroups.map((s) => [s.id, s]));
  const groupsByOffering = new Map<string, string[]>();
  for (const og of c.offeringGroups) groupsByOffering.set(og.offeringId, [...(groupsByOffering.get(og.offeringId) ?? []), og.groupId]);
  const teachersByItem = new Map<string, string[]>();
  for (const it of c.itemTeachers) teachersByItem.set(it.itemId, [...(teachersByItem.get(it.itemId) ?? []), it.staffId]);

  const subjectOf = (item: ScheduleItem): Subject | undefined => {
    const o = offById.get(item.offeringId);
    return o ? subjById.get(o.subjectId) : undefined;
  };
  /** Groups whose timetable shows this item (split items: only their subgroup's group). */
  const groupsOf = (item: ScheduleItem): string[] =>
    item.subgroupId ? [subgroupById.get(item.subgroupId)?.groupId ?? ''] : (groupsByOffering.get(item.offeringId) ?? []);
  const placed = c.items.filter((i) => i.status === 'scheduled' && i.dayOfWeek != null && i.startPeriod != null);

  const itemsFor = (kind: SheetKind, id: string) =>
    placed.filter((i) =>
      kind === 'group' ? groupsOf(i).includes(id) : kind === 'teacher' ? (teachersByItem.get(i.id) ?? []).includes(id) : i.roomId === id,
    );

  const advisorOf = (g: StudentGroup): Staff | undefined => (g.advisorStaffId ? staffById.get(g.advisorStaffId) : undefined);
  /** "สทส.2/2" from the imported group name (the id when the file had no name). */
  const groupName = (id: string) => groupDisplayName(groupById.get(id), c.displayNames) || id;
  /** "ห้อง 401 (R401)". */
  const roomName = (id: string) => roomDisplayName(roomById.get(id), c.displayNames) || id;

  return {
    c,
    offById,
    subjById,
    roomById,
    staffById,
    groupById,
    deptById,
    roomTypeById,
    buildingById,
    subgroupById,
    groupsByOffering,
    teachersByItem,
    subjectOf,
    groupsOf,
    placed,
    itemsFor,
    advisorOf,
    groupName,
    roomName,
  };
}

export type ScheduleIndex = ReturnType<typeof indexSchedule>;

/** `ปวช. ปี 1` style label of a group. */
export const groupLevelLabel = (g: StudentGroup) => `${g.level} ปี ${g.yearNo}`;

/** `08:00:00` → `08:00`. */
export const hhmm = (t: string) => t.slice(0, 5);
