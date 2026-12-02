import { describe, expect, it } from 'vitest';
import { createEvaluationContext } from '../packages/shared/src';
import { buildMidCollege } from '../apps/server/src/db/scenario-builder';
import { runAgenticPipeline } from '../apps/server/src/engine';

describe('mid-size demo college (downloadable Excel workbook)', () => {
  it('has every department, a homeroom advisor per group, and solves with Hard = 0 and nothing unplaced', () => {
    const q = buildMidCollege();
    expect(q.tables.student_groups).toHaveLength(25);
    expect(q.tables.staff).toHaveLength(51);
    expect(q.tables.student_groups.every((g) => g.advisorStaffId && g.lunchPeriod === 5)).toBe(true);
    expect(q.tables.room_types.some((t) => t.code === 'dome')).toBe(true);

    const ctx = createEvaluationContext({ ...q.tables, constraint_configs: [] }, { profileName: 'competition' });
    const r = runAgenticPipeline({ ctx, algorithm: 'csp_ga', seed: 2026, maxIterations: 12, timeLimitSec: 45, versionId: 'ver:mid' });
    expect(r.report.hardCount).toBe(0);
    expect(r.qualitySummary.scheduleCompleteness.unplacedCount).toBe(0);

    // Year-1 scouts of every department: one shared slot, locked.
    const scoutSubject = q.tables.subjects.find((s) => s.subjectCode === 'ACT-SC')!;
    const scoutOfferings = new Set(q.tables.course_offerings.filter((o) => o.subjectId === scoutSubject.id).map((o) => o.id));
    const scouts = r.items.filter((i) => scoutOfferings.has(i.offeringId));
    expect(scouts).toHaveLength(q.tables.student_groups.filter((g) => g.level === 'ปวช.' && g.yearNo === 1).length);
    expect(new Set(scouts.map((i) => `${i.dayOfWeek}:${i.startPeriod}`))).toEqual(new Set(['3:8']));
    expect(scouts.every((i) => i.isLocked && i.status === 'scheduled' && i.roomId)).toBe(true);
  }, 120_000);
});

describe('demo-data/ptc-demo-college.xlsx round trip (what the import page does)', () => {
  it('reads every sheet, passes Data Check, keeps positions and Thai departments, and schedules with Hard = 0', async () => {
    const { buildDemoWorkbook } = await import('../apps/server/src/db/generate-demo-workbook');
    const { xlsxToDataset7 } = await import('../apps/server/src/services/import/excel');
    const { parseDataset7, validateDataset7 } = await import('../apps/server/src/services/import');
    const { buildDataset7Tables } = await import('../apps/server/src/services/import/to-tables');

    const { buffer } = await buildDemoWorkbook();
    const book = await xlsxToDataset7(buffer);
    expect(Object.keys(book.files).sort()).toEqual(['register', 'room', 'student_group', 'subject', 'teach', 'teacher', 'timeslot']);
    expect(book.people.student?.split('\n')[0]).toBe('student_code,full_name,group_code');
    expect(book.people.academic?.split('\n').filter(Boolean)).toHaveLength(5);

    const bundle = parseDataset7(book.files);
    const validation = validateDataset7(bundle);
    // Clean pass: no errors and no warnings (e.g. a teacher whose sole-teacher load is over the weekly limit).
    expect(validation.issues.filter((i) => i.severity !== 'info')).toEqual([]);

    const t = buildDataset7Tables(bundle, 'demo');
    expect(t.staff).toHaveLength(63);
    expect(t.staff.find((s) => s.employeeCode === 'D001')?.position).toBe('ผู้อำนวยการวิทยาลัยการอาชีพโพนทอง');
    expect(t.departments.map((d) => d.name)).toEqual(expect.arrayContaining(['ฝ่ายบริหาร', 'ฝ่ายวิชาการ', 'แผนกวิชา การบัญชี']));
    expect(t.studentGroups.every((g) => g.advisorStaffId)).toBe(true);

    const ctx = createEvaluationContext(
      {
        terms: [t.term],
        time_slots: t.timeSlots,
        departments: t.departments,
        buildings: t.buildings,
        room_types: t.roomTypes,
        rooms: t.rooms,
        staff: t.staff,
        student_groups: t.studentGroups,
        subjects: t.subjects,
        course_offerings: t.offerings,
        offering_groups: t.offeringGroups,
        offering_teachers: t.offeringTeachers,
        teacher_subject_eligibility: t.eligibilities,
        constraint_configs: [],
      },
      { profileName: 'competition' },
    );
    const r = runAgenticPipeline({ ctx, algorithm: 'csp_ga', seed: 2026, maxIterations: 12, timeLimitSec: 45, versionId: 'ver:demo' });
    expect(r.report.hardViolations.map((v) => v.messageTh)).toEqual([]);
    expect(r.qualitySummary.scheduleCompleteness.unplacedCount).toBe(0);
  }, 120_000);
});

describe('scouts are for year 1 only (import)', () => {
  it('drops scout registrations of other years; every group keeps its homeroom', async () => {
    const { buildDemoWorkbook } = await import('../apps/server/src/db/generate-demo-workbook');
    const { xlsxToDataset7 } = await import('../apps/server/src/services/import/excel');
    const { parseDataset7 } = await import('../apps/server/src/services/import');
    const { buildDataset7Tables } = await import('../apps/server/src/services/import/to-tables');
    const { files } = await xlsxToDataset7((await buildDemoWorkbook()).buffer);
    // An older file registered scouts for year 2 and 3 as well (one of them combined with a year-1 group).
    files.register += 'RX01,ACT-SC,ACC-ปวช.2/1,1,\nRX02,ACT-SC,AUTO-ปวช.3/1;AUTO-ปวช.1/1,1,\n';
    const t = buildDataset7Tables(parseDataset7(files), 'scout-rule');
    const year = new Map(t.studentGroups.map((g) => [g.id, g.yearNo]));
    const scoutSubject = t.subjects.find((s) => s.subjectCode === 'ACT-SC')!;
    const scoutOfferings = new Set(t.offerings.filter((o) => o.subjectId === scoutSubject.id).map((o) => o.id));
    const scoutGroups = t.offeringGroups.filter((og) => scoutOfferings.has(og.offeringId)).map((og) => year.get(og.groupId));
    expect(scoutGroups.length).toBeGreaterThan(0);
    expect(scoutGroups.every((y) => y === 1)).toBe(true);
    const homeroomSubject = t.subjects.find((s) => s.subjectCode === 'ACT-HR')!;
    const homeroomOfferings = new Set(t.offerings.filter((o) => o.subjectId === homeroomSubject.id).map((o) => o.id));
    expect(new Set(t.offeringGroups.filter((og) => homeroomOfferings.has(og.offeringId)).map((og) => og.groupId)).size).toBe(t.studentGroups.length);
  });
});

describe('staff-list Excel import (one sheet per tab)', () => {
  it('reads the teacher / student / academic sheet of a workbook as CSV', async () => {
    const { buildDemoWorkbook } = await import('../apps/server/src/db/generate-demo-workbook');
    const { xlsxSheetToCsv } = await import('../apps/server/src/services/import/excel');
    const { buffer } = await buildDemoWorkbook();
    const head = async (kind: 'teacher' | 'student' | 'academic') => (await xlsxSheetToCsv(buffer, kind)).csv.split('\n')[0];
    expect(await head('teacher')).toBe('teacher_code,full_name,department,max_weekly_periods,unavailable_slots,position');
    expect(await head('student')).toBe('student_code,full_name,group_code');
    expect(await head('academic')).toBe('code,full_name,position');
    await expect(xlsxSheetToCsv(Buffer.from('not a workbook'), 'student')).rejects.toThrow('.xlsx');
  });
});
