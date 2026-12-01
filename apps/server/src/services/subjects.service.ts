import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { ROOM_TYPE_LABELS_TH, roomTypeLabelTh, type ScheduleEvaluationContext } from '@ptc/shared';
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
    groupIds: z.array(z.string().min(1)).min(1).max(20),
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
): Promise<{ subjectId: string; offeringId: string; itemId: string | null }> {
  const year = mostCommon(ctx.subjects.map((s) => s.curriculumYear)) ?? ctx.term.academicYear;
  if (ctx.subjects.some((s) => s.subjectCode === input.subjectCode && s.curriculumYear === year)) {
    throw new Error(`มีรายวิชารหัส ${input.subjectCode} (หลักสูตร ${year}) อยู่แล้ว`);
  }
  const unknownGroup = input.groupIds.find((g) => !ctx.studentGroups.some((x) => x.id === g));
  if (unknownGroup) throw new Error('ไม่พบกลุ่มเรียนที่เลือก');
  if (!ctx.staff.some((s) => s.id === input.staffId)) throw new Error('ไม่พบครูผู้สอนที่เลือก');
  if (input.roomTypeId && !ctx.roomTypes.some((r) => r.id === input.roomTypeId)) throw new Error('ไม่พบประเภทห้องที่เลือก');

  // Standard room type picked by code: reuse the existing row, or create it with its Thai name.
  const existingType = input.roomTypeCode ? ctx.roomTypes.find((r) => r.code === input.roomTypeCode) : undefined;
  const newRoomType =
    input.roomTypeCode && !existingType
      ? { id: randomUUID(), code: input.roomTypeCode, name: roomTypeLabelTh(input.roomTypeCode), isLab: input.roomTypeCode.startsWith('lab_') }
      : null;
  const roomTypeId = input.roomTypeId ?? existingType?.id ?? newRoomType?.id ?? null;

  const periods = input.theoryHours + input.practiceHours;
  const subjectId = randomUUID();
  const offeringId = randomUUID();
  const itemId = versionId ? randomUUID() : null;
  await db.transaction(async (tx) => {
    if (newRoomType) await tx.insert(roomTypes).values(newRoomType as never);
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
    await tx.insert(courseOfferings).values({
      id: offeringId,
      termId: ctx.term.id,
      subjectId,
      offeringType: 'regular',
      periodsPerWeek: periods,
      splitPattern: [periods],
      roomTypeId,
      sectionNo: null,
      maxStudents: null,
    } as never);
    await tx.insert(offeringGroups).values(input.groupIds.map((groupId) => ({ offeringId, groupId })) as never);
    await tx.insert(offeringTeachers).values({ offeringId, staffId: input.staffId, subgroupCode: null, role: 'main' } as never);
    await tx.insert(teacherSubjectEligibility).values({ staffId: input.staffId, subjectId, groupId: null } as never);
    if (itemId && versionId) {
      await tx.insert(scheduleItems).values({
        id: itemId,
        versionId,
        offeringId,
        segmentIndex: 0,
        subgroupId: null,
        roomId: null,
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
      afterData: { subjectCode: input.subjectCode, groups: input.groupIds.length, periods },
    });
  });
  invalidateWorkspaceCache();
  return { subjectId, offeringId, itemId };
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
