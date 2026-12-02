import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEvaluationContext, evaluateSchedule, SCOUT_SLOT, type ScenarioDataset, type ScheduleEvaluationContext } from '../packages/shared/src';
import { runAgenticPipeline } from '../apps/server/src/engine';
import { isTogetherActivity } from '../apps/server/src/engine/scout';

/** The scenario plus one "เรียนพร้อมกันทุกห้อง" activity (2 periods, every group, one teacher). */
function withActivity(code: string): { ctx: ScheduleEvaluationContext; offeringId: string } {
  const q = JSON.parse(readFileSync(path.resolve('scenarios', `${code}.json`), 'utf8')) as ScenarioDataset;
  const t = q.tables;
  const subjectId = 'subj-together';
  const offeringId = 'off-together';
  const tables = {
    ...t,
    subjects: [...t.subjects, { ...t.subjects[0]!, id: subjectId, subjectCode: 'ACT-ALL', subjectName: 'กิจกรรมหน้าเสาธงรวม', theoryHours: 0, practiceHours: 2, category: 'activity', requiredRoomTypeId: null }],
    course_offerings: [
      ...t.course_offerings,
      { ...t.course_offerings[0]!, id: offeringId, subjectId, offeringType: 'activity', periodsPerWeek: 2, splitPattern: [2], roomTypeId: null, sectionNo: null },
    ],
    offering_groups: [...t.offering_groups, ...t.student_groups.map((g) => ({ offeringId, groupId: g.id }))],
    offering_teachers: [...t.offering_teachers, { offeringId, staffId: t.staff[0]!.id, subgroupCode: null, role: 'main' as const }],
  };
  return { ctx: createEvaluationContext({ ...tables, constraint_configs: [] } as never, { profileName: 'competition' }), offeringId };
}

describe('"เรียนพร้อมกันทุกห้อง" activity on a full re-schedule', () => {
  for (const code of ['Q01', 'Q21']) {
    it(`${code}: every group gets it in the same locked slot, off lunch, without adding Hard violations`, () => {
      const { ctx, offeringId } = withActivity(code);
      expect(isTogetherActivity(ctx, offeringId)).toBe(true);
      const run = runAgenticPipeline({ ctx, algorithm: 'csp_ga', seed: 2026, maxIterations: 6, timeLimitSec: 40, versionId: `ver:${code}` });
      const items = run.items.filter((i) => i.offeringId === offeringId);
      expect(items).toHaveLength(1);
      const it0 = items[0]!;
      expect([it0.status, it0.isLocked]).toEqual(['scheduled', true]);
      expect(it0.dayOfWeek! <= 5).toBe(true);
      const periods = [it0.startPeriod!, it0.startPeriod! + 1];
      for (const g of ctx.studentGroups) expect(periods).not.toContain(g.lunchPeriod);
      expect(it0.dayOfWeek === SCOUT_SLOT.day && periods.includes(SCOUT_SLOT.period)).toBe(false);
      const solved = { ...ctx, items: run.items, itemTeachers: run.itemTeachers };
      const clashes = evaluateSchedule(solved, { includePassedExplanations: false }).hardViolations.filter((v) => ['H01', 'H02', 'H03'].includes(v.code));
      expect(clashes).toEqual([]);
    }, 120_000);
  }
});
