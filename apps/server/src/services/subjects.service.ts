import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { ROOM_TYPE_LABELS_TH, isClosedRoom, roomTypeLabelTh, type ScheduleEvaluationContext } from '@ptc/shared';
import { db } from '../db/client';
import {
  auditLogs,
  courseOfferings,
  electiveEnrollments,
  offeringGroups,
  offeringTeachers,
  roomTypes,
  scheduleExceptions,
  scheduleItems,
  scheduleItemTeachers,
  slotOccupancy,
  subjects,
  teacherSubjectEligibility,
} from '../db/schema';
import { formatMysqlTimestamp, safeUuid } from './occupancy.service';
import { invalidateWorkspaceCache } from './schedule-loader.service';

export const NewSubjectSchema = z
  .object({
    subjectCode: z.string().trim().min(3).max(30),
    subjectName: z.string().trim().min(2).max(200),
    theoryHours: z.number().int().min(0).max(12),
    practiceHours: z.number().int().min(0).max(12),
    credits: z.number().int().min(0).max(10),
    category: z.enum(['general', 'core', 'elective', 'activity']),
    roomTypeId: z.string().min(1).nullable().optional(),
    /** A standard type not yet in the database (e.g. `dome`): created on save. */
    roomTypeCode: z.enum(Object.keys(ROOM_TYPE_LABELS_TH) as [string, ...string[]]).nullable().optional(),
    /** One room from the imported rooms: the subject uses that room's type and the tray block starts in it. */
    roomId: z.string().min(1).nullable().optional(),
    groupIds: z.array(z.string().min(1)).min(1).max(300),
    /** true = each group gets its own class (own block in the tray); false = the groups study together. */
    separate: z.boolean().optional().default(false),
    /** "เรียนพร้อมกันทุกห้อง": one activity for all the chosen groups in the same slot, locked in place on every re-schedule. */
    together: z.boolean().optional().default(false),
    staffId: z.string().min(1),
  })
  .refine((v) => v.theoryHours + v.practiceHours >= 1, { message: 'ต้องมีชั่วโมงเรียนอย่างน้อย 1 คาบต่อสัปดาห์' });
export type NewSubject = z.infer<typeof NewSubjectSchema>;

/**
 * Add a subject the way the 7-file import would (subject + this term's offering + groups + teacher), and put
 * its weekly block in the active timetable's unplaced tray so it can be placed straight away.
 */
export async function addSubject(
  ctx: ScheduleEvaluationContext,
  versionId: string | null,
  input: NewSubject,
  actorId: string | null,
): Promise<{ subjectId: string; offeringIds: string[]; itemIds: string[] }> {
  const year = mostCommon(ctx.subjects.map((s) => s.curriculumYear)) ?? ctx.term.academicYear;
  // A subject taken out of the timetable (no offering left) may be added again: its row is reused and rewritten.
  const existing = ctx.subjects.find((s) => s.subjectCode === input.subjectCode && s.curriculumYear === year);
  if (existing) {
    const [stillOffered] = await db.select({ id: courseOfferings.id }).from(courseOfferings).where(eq(courseOfferings.subjectId, existing.id)).limit(1);
    if (stillOffered) throw new Error(`มีรายวิชารหัส ${input.subjectCode} (หลักสูตร ${year}) อยู่แล้ว`);
  }
  const unknownGroup = input.groupIds.find((g) => !ctx.studentGroups.some((x) => x.id === g));
  if (unknownGroup) throw new Error('ไม่พบกลุ่มเรียนที่เลือก');
  if (!ctx.staff.some((s) => s.id === input.staffId)) throw new Error('ไม่พบครูผู้สอนที่เลือก');
  if (input.roomTypeId && !ctx.roomTypes.some((r) => r.id === input.roomTypeId)) throw new Error('ไม่พบประเภทห้องที่เลือก');
  const room = input.roomId ? ctx.rooms.find((r) => r.id === input.roomId) : null;
  if (input.roomId && !room) throw new Error('ไม่พบห้องที่เลือก');
  if (room && isClosedRoom(room)) throw new Error(`ห้อง ${room.roomCode} ปิดใช้งาน เลือกห้องอื่น`);

  // Standard room type picked by code: reuse the existing row, or create it with its Thai name.
  const existingType = input.roomTypeCode ? ctx.roomTypes.find((r) => r.code === input.roomTypeCode) : undefined;
  const newRoomType =
    input.roomTypeCode && !existingType
      ? { id: randomUUID(), code: input.roomTypeCode, name: roomTypeLabelTh(input.roomTypeCode), isLab: input.roomTypeCode.startsWith('lab_') }
      : null;
  const roomTypeId = room?.roomTypeId ?? input.roomTypeId ?? existingType?.id ?? newRoomType?.id ?? null;

  const periods = input.theoryHours + input.practiceHours;
  const subjectId = existing?.id ?? randomUUID();
  // One offering (and one tray block) per class: every group on its own, or all groups together.
  const classes = (input.separate && !input.together ? input.groupIds.map((g) => [g]) : [input.groupIds]).map((groupIds) => ({
    groupIds,
    offeringId: randomUUID(),
    itemId: versionId ? randomUUID() : null,
  }));
  await db.transaction(async (tx) => {
    if (newRoomType) await tx.insert(roomTypes).values(newRoomType as never);
    if (existing) {
      await tx.delete(teacherSubjectEligibility).where(eq(teacherSubjectEligibility.subjectId, subjectId));
      await tx.delete(subjects).where(eq(subjects.id, subjectId));
    }
    await tx.insert(subjects).values({
      id: subjectId,
      subjectCode: input.subjectCode,
      curriculumYear: year,
      subjectName: input.subjectName,
      theoryHours: input.theoryHours,
      practiceHours: input.practiceHours,
      credits: input.credits,
      category: input.category,
      requiredRoomTypeId: roomTypeId,
      defaultSplit: null,
      mustBeConsecutive: false,
      timePreference: 'any',
    } as never);
    await tx.insert(courseOfferings).values(
      classes.map((c, i) => ({
        id: c.offeringId,
        termId: ctx.term.id,
        subjectId,
        offeringType: input.together && c.groupIds.length > 1 ? 'activity' : 'regular',
        periodsPerWeek: periods,
        splitPattern: [periods],
        roomTypeId,
        sectionNo: classes.length > 1 ? i + 1 : null,
        maxStudents: null,
      })) as never,
    );
    await tx.insert(offeringGroups).values(classes.flatMap((c) => c.groupIds.map((groupId) => ({ offeringId: c.offeringId, groupId }))) as never);
    await tx.insert(offeringTeachers).values(classes.map((c) => ({ offeringId: c.offeringId, staffId: input.staffId, subgroupCode: null, role: 'main' })) as never);
    await tx.insert(teacherSubjectEligibility).values({ staffId: input.staffId, subjectId, groupId: null } as never);
    for (const { offeringId, itemId } of classes) {
      if (!itemId || !versionId) continue;
      await tx.insert(scheduleItems).values({
        id: itemId,
        versionId,
        offeringId,
        segmentIndex: 0,
        subgroupId: null,
        roomId: room?.id ?? null,
        dayOfWeek: null,
        startPeriod: null,
        duration: periods,
        status: 'unplaced_tray',
        isLocked: false,
        explanation: null,
        rowVersion: 1,
        updatedBy: safeUuid(actorId),
        updatedAt: formatMysqlTimestamp(),
      } as never);
      await tx.insert(scheduleItemTeachers).values({ itemId, staffId: input.staffId } as never);
    }
    await tx.insert(auditLogs).values({
      id: randomUUID(),
      accountId: safeUuid(actorId),
      action: 'add_subject',
      entity: 'subjects',
      entityId: subjectId,
      beforeData: null,
      afterData: { subjectCode: input.subjectCode, groups: input.groupIds.length, classes: classes.length, periods },
    });
  });
  invalidateWorkspaceCache();
  return { subjectId, offeringIds: classes.map((c) => c.offeringId), itemIds: classes.flatMap((c) => (c.itemId ? [c.itemId] : [])) };
}

/**
 * Take one subject offering (a subject taught to its groups this term) out of every timetable version, with its
 * dated changes, occupancy and teacher links. The subject itself stays in the catalogue so it can be offered again.
 */
export async function deleteOffering(offeringId: string, actorId: string | null, dryRun = false): Promise<{ subjectCode: string }> {
  const [o] = await db
    .select({ id: courseOfferings.id, code: subjects.subjectCode, name: subjects.subjectName })
    .from(courseOfferings)
    .innerJoin(subjects, eq(subjects.id, courseOfferings.subjectId))
    .where(eq(courseOfferings.id, offeringId))
    .limit(1);
  if (!o) throw new Error('ไม่พบวิชานี้ในตาราง (อาจถูกลบไปแล้ว)');
  if (dryRun) return { subjectCode: o.code };
  await db.transaction(async (tx) => {
    const items = (await tx.select({ id: scheduleItems.id }).from(scheduleItems).where(eq(scheduleItems.offeringId, offeringId))).map((r) => r.id);
    if (items.length) {
      await tx.delete(slotOccupancy).where(inArray(slotOccupancy.itemId, items));
      await tx.delete(scheduleItemTeachers).where(inArray(scheduleItemTeachers.itemId, items));
      await tx.delete(scheduleExceptions).where(inArray(scheduleExceptions.itemId, items));
      await tx.delete(scheduleItems).where(inArray(scheduleItems.id, items));
    }
    await tx.update(electiveEnrollments).set({ offeringId: null }).where(eq(electiveEnrollments.offeringId, offeringId));
    await tx.delete(offeringGroups).where(eq(offeringGroups.offeringId, offeringId));
    await tx.delete(offeringTeachers).where(eq(offeringTeachers.offeringId, offeringId));
    await tx.delete(courseOfferings).where(eq(courseOfferings.id, offeringId));
    await tx.insert(auditLogs).values({
      id: randomUUID(),
      accountId: safeUuid(actorId),
      action: 'delete_offering',
      entity: 'course_offerings',
      entityId: offeringId,
      beforeData: { subjectCode: o.code, subjectName: o.name, items: items.length },
      afterData: null,
    });
  });
  invalidateWorkspaceCache();
  return { subjectCode: o.code };
}

function mostCommon(xs: number[]): number | undefined {
  const n = new Map<number, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}
