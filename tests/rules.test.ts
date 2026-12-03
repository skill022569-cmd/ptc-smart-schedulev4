import { describe, expect, it } from 'vitest';
import { evaluateSchedule, isPracticeSegment, practicePeriodsInSegment, singlePracticeSplit, type ChallengeRule } from '../packages/shared/src';
import { applyChallengeRules, builtinSchedulingRules, hasChallengeRulesApplied, overloadedTeachers, runAgenticPipeline } from '../apps/server/src/engine';
import { ev, keysOf, withHomeroom, world } from './constraints/fixtures';

const rule = (ruleType: string, target: ChallengeRule['target'], params: ChallengeRule['params']): ChallengeRule => ({
  id: `r-${ruleType}`,
  termId: 'term1',
  category: 'subject',
  ruleType,
  target,
  params,
  mode: 'hard',
  description: ruleType,
  isActive: true,
  createdAt: null,
});

/** G1 with two practice subjects (programming lab + a second lab subject) and one theory subject. */
function practiceWorld() {
  const w = world().only('O_TH_G1', 'O_LAB_G1');
  w.ctx.subjects.push({ ...w.ctx.subjects.find((s) => s.id === 'SUB_LAB')!, id: 'SUB_NET', subjectCode: 'SUB_NET', subjectName: 'เครือข่าย' });
  w.offering({ id: 'O_NET_G1', subject: 'SUB_NET', groups: ['G1'], ppw: 3, roomType: 'RT_LAB', teachers: ['T4'] });
  w.ctx.eligibilities.push({ staffId: 'T4', subjectId: 'SUB_NET', groupId: null });
  return w;
}

describe('H24 PRACTICE_DAILY_MAX', () => {
  it('counts practice / mixed segments only, not theory or activity subjects', () => {
    const w = world();
    const sub = (id: string) => w.ctx.subjects.find((s) => s.id === id);
    expect(isPracticeSegment(sub('SUB_LAB'), undefined, 0)).toBe(true);
    expect(isPracticeSegment(sub('SUB_TH'), undefined, 0)).toBe(false);
    expect(isPracticeSegment(sub('SUB_PE'), undefined, 0)).toBe(false);
    expect(isPracticeSegment(sub('SUB_PE'), undefined, 0, true)).toBe(true);
    // practice periods per block, theory-first
    const tp = { theoryHours: 1, practiceHours: 2, category: 'core' as const };
    expect(practicePeriodsInSegment(tp, { splitPattern: [3], periodsPerWeek: 3 }, 0, 3)).toBe(2);
    expect(practicePeriodsInSegment(tp, { splitPattern: [2, 1], periodsPerWeek: 3 }, 0, 2)).toBe(1);
    expect(practicePeriodsInSegment(tp, { splitPattern: [2, 1], periodsPerWeek: 3 }, 1, 1)).toBe(1);
    expect(practicePeriodsInSegment({ theoryHours: 2, practiceHours: 2, category: 'core' }, { splitPattern: [2, 2], periodsPerWeek: 4 }, 0, 2)).toBe(0);
    expect(practicePeriodsInSegment(sub('SUB_PE'), undefined, 0, 2)).toBe(0);
    expect(practicePeriodsInSegment(sub('SUB_PE'), undefined, 0, 2, true)).toBe(2);
  });

  it('splits theory + practice subjects into a theory + 1 practice block', () => {
    expect(singlePracticeSplit(1, 2, [3])).toEqual([2, 1]);
    expect(singlePracticeSplit(1, 4, [3, 2])).toEqual([2, 3]);
    expect(singlePracticeSplit(2, 2, [2, 2])).toEqual([2, 2]); // block 0 is all theory already
    expect(singlePracticeSplit(0, 4, [2, 2])).toEqual([2, 2]); // practice only: unchanged
    expect(singlePracticeSplit(3, 3, [3, 3])).toEqual([3, 3]); // block 0 all theory
    expect(singlePracticeSplit(1, 8, [3, 3, 3])).toEqual([2, 3, 2, 2]);
  });

  it('fails when a group has two practice subjects on a ruled day, passes on other days', () => {
    const w = practiceWorld()
      .place({ id: 'lab', offering: 'O_LAB_G1', day: 1, start: 1, duration: 3, room: 'LAB1' })
      .place({ id: 'net', offering: 'O_NET_G1', day: 1, start: 6, duration: 3, room: 'LAB1' })
      .place({ id: 'th', offering: 'O_TH_G1', day: 1, start: 4, duration: 1 });
    const v = ev(w, 'H24', { params: { days: [1], maxSubjects: 1 } });
    expect(keysOf(v)).toEqual(['H24.violation']);
    expect(v[0]).toMatchObject({ resourceId: 'G1', day: 1, params: { count: 2, max: 1 } });
    expect(v[0]!.itemIds).toEqual(['lab', 'net']);
    expect(ev(w, 'H24', { params: { days: [2], maxSubjects: 1 } })).toEqual([]);
    expect(ev(w, 'H24', { params: { days: [1], maxSubjects: 2 } })).toEqual([]);
  });

  it('is off in the competition profile until a rule turns it on', () => {
    const w = practiceWorld()
      .place({ id: 'lab', offering: 'O_LAB_G1', day: 1, start: 1, duration: 3, room: 'LAB1' })
      .place({ id: 'net', offering: 'O_NET_G1', day: 1, start: 6, duration: 3, room: 'LAB1' });
    expect(evaluateSchedule(w.ctx).hardCountsByCode.H24 ?? 0).toBe(0);
    const ruled = applyChallengeRules(w.ctx, [rule('practice_daily_max', { all: true }, { days: [1], max_subjects: 1 })]);
    expect(evaluateSchedule(ruled).hardCountsByCode.H24).toBe(1);
  });

  it('the solver keeps a group to one practice subject on the ruled day', () => {
    const w = practiceWorld();
    w.ctx.studentGroups = w.ctx.studentGroups.map((g) => (g.id === 'G1' ? { ...g, allowedDays: [1, 2] } : g));
    const ruled = applyChallengeRules(w.ctx, [rule('practice_daily_max', { all: true }, { days: [1], max_subjects: 1 })]);
    const out = runAgenticPipeline({ ctx: ruled, algorithm: 'greedy', seed: 7, maxIterations: 2, versionId: 'v1' });
    const report = evaluateSchedule({ ...ruled, items: out.items, itemTeachers: out.itemTeachers });
    expect(report.hardCountsByCode.H24 ?? 0).toBe(0);
    const mondayPractice = new Set(
      out.items.filter((i) => i.dayOfWeek === 1 && (i.offeringId === 'O_LAB_G1' || i.offeringId === 'O_NET_G1')).map((i) => i.offeringId),
    );
    expect(mondayPractice.size).toBeLessThanOrEqual(1);
  });
});

describe('H24 by practice periods', () => {
  it('counts practice periods per day, so one 3-period practice block already breaks a 1-period limit', () => {
    const w = practiceWorld().place({ id: 'lab', offering: 'O_LAB_G1', day: 1, start: 1, duration: 3, room: 'LAB1' });
    const v = ev(w, 'H24', { params: { days: [1], unit: 'periods', maxPeriods: 1 } });
    expect(keysOf(v)).toEqual(['H24.periods']);
    expect(v[0]).toMatchObject({ resourceId: 'G1', params: { count: 3, max: 1 } });
    expect(ev(w, 'H24', { params: { days: [1], maxSubjects: 1 } })).toEqual([]);
  });

  it('the solver keeps every group to at most 1 practice period on Monday', () => {
    const w = practiceWorld();
    const ruled = applyChallengeRules(w.ctx, [
      rule('practice_daily_max', { all: true }, { days: [1], max_periods: 1, include_activities: true, single_practice_split: true }),
    ]);
    const out = runAgenticPipeline({ ctx: ruled, algorithm: 'csp_ga', seed: 7, maxIterations: 5, versionId: 'v1' });
    const report = evaluateSchedule({ ...ruled, items: out.items, itemTeachers: out.itemTeachers });
    expect(report.hardCountsByCode.H24 ?? 0).toBe(0);
  });
});

describe('Saved scheduling rules', () => {
  it('combine_same_subject merges one teacher’s same-subject offerings into a combined class', () => {
    const w = world().only('O_TH_G1', 'O_TH_G2', 'O_MATH_G1').place({ id: 'old', offering: 'O_TH_G2', day: 2, start: 1 });
    const ruled = applyChallengeRules(w.ctx, [rule('combine_same_subject', { staff_ids: ['T1'] }, {})]);
    const th = ruled.offerings.filter((o) => o.subjectId === 'SUB_TH');
    expect(th).toHaveLength(1);
    expect(th[0]!.offeringType).toBe('combined');
    expect(ruled.offeringGroups.filter((og) => og.offeringId === th[0]!.id).map((og) => og.groupId).sort()).toEqual(['G1', 'G2']);
    expect(ruled.offerings.some((o) => o.id === 'O_MATH_G1')).toBe(true);
    expect(ruled.items.some((i) => i.id === 'old')).toBe(false);
    // the caller's context is untouched
    expect(w.ctx.offerings.filter((o) => o.subjectId === 'SUB_TH')).toHaveLength(2);
  });

  it('keeps homeroom per group even when one advisor has several groups', () => {
    const w = withHomeroom(world().only('O_TH_G1', 'O_TH_G2'));
    w.offering({ id: 'O_HR_G2', subject: 'SUB_HR', groups: ['G2'], ppw: 1, type: 'activity', teachers: ['T1'] });
    w.group('G2').advisorStaffId = 'T1';
    const ruled = applyChallengeRules(w.ctx, [rule('combine_same_subject', { staff_ids: ['T1'] }, {})]);
    expect(ruled.offerings.filter((o) => o.subjectId === 'SUB_HR')).toHaveLength(2);
    expect(ruled.offerings.filter((o) => o.subjectId === 'SUB_TH')).toHaveLength(1);
  });

  it('uses teach.csv eligibility when offerings have no assigned teacher', () => {
    const w = world().only('O_TH_G1', 'O_TH_G2');
    w.ctx.offeringTeachers = [];
    const ruled = applyChallengeRules(w.ctx, [rule('combine_same_subject', { staff_ids: ['T1'] }, {})]);
    expect(ruled.offerings).toHaveLength(1);
    expect(ruled.offeringGroups.map((og) => og.groupId).sort()).toEqual(['G1', 'G2']);
  });

  it('only merges offerings of the targeted teacher', () => {
    const w = world().only('O_TH_G1', 'O_TH_G2');
    const ruled = applyChallengeRules(w.ctx, [rule('combine_same_subject', { staff_ids: ['T2'] }, {})]);
    expect(ruled.offerings).toHaveLength(2);
  });

  it('teacher_leave and room_closed accept codes and block the solver', () => {
    const w = world().only('O_TH_G1');
    const ruled = applyChallengeRules(w.ctx, [
      { ...rule('teacher_leave', { staff_ids: ['T1'] }, { days: [1, 2, 3, 4], periods: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] }), id: 'a' },
      { ...rule('room_closed', { room_ids: ['R1'] }, { days: [1, 2, 3, 4, 5, 6, 7], periods: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] }), id: 'b' },
    ]);
    const out = runAgenticPipeline({ ctx: ruled, algorithm: 'greedy', seed: 7, maxIterations: 2, versionId: 'v1' });
    const placed = out.items.filter((i) => i.status === 'scheduled');
    expect(placed.length).toBeGreaterThan(0);
    for (const i of placed) {
      expect(i.dayOfWeek).toBe(5);
      expect(i.roomId).not.toBe('R1');
    }
  });

  it('applying the rules twice is a no-op (no duplicate fixed blocks)', () => {
    const w = world();
    const rules = [rule('block_slots', { all: true }, { days: [3], periods: [7, 8] })];
    const once = applyChallengeRules(w.ctx, rules);
    expect(hasChallengeRulesApplied(once)).toBe(true);
    const twice = applyChallengeRules(once, rules);
    expect(twice).toBe(once);
    expect(twice.fixedBlocks).toHaveLength(1);
  });
});

describe('Built-in scheduling rules', () => {
  it('apply the 4 rules by imported code: T05 Friday afternoon, R422 closed, practice on Monday, TX06 Thursday 1–2', () => {
    const w = world();
    w.ctx.staff = w.ctx.staff.map((s) => (s.id === 'T1' ? { ...s, employeeCode: 'T05' } : s.id === 'T2' ? { ...s, employeeCode: 'TX06' } : s));
    w.ctx.rooms = w.ctx.rooms.map((r) => (r.id === 'R1' ? { ...r, roomCode: 'R422' } : r));
    const ruled = applyChallengeRules(w.ctx, builtinSchedulingRules(w.ctx));
    const afternoon = w.ctx.timeSlots.filter((s) => s.startTime >= '13:00').map((s) => s.period).sort((a, b) => a - b);
    expect(afternoon.length).toBeGreaterThan(0);
    const t05 = ruled.staff.find((s) => s.id === 'T1')!;
    expect(t05.unavailableSlots).toEqual(afternoon.map((period) => ({ day: 5, period })));
    expect(ruled.staff.find((s) => s.id === 'T2')!.unavailableSlots).toEqual([{ day: 4, period: 1 }, { day: 4, period: 2 }]);
    const r422 = ruled.rooms.find((r) => r.id === 'R1')!;
    for (const ts of w.ctx.timeSlots) for (const day of [1, 2, 3, 4, 5]) expect(r422.unavailableSlots).toContainEqual({ day, period: ts.period });
    expect(ruled.overrides?.H24).toMatchObject({ mode: 'hard', params: { days: [1], unit: 'periods', maxPeriods: 1, excludeActivities: false } });
  });

  it('leave a dataset without those codes unchanged apart from the Monday practice limit', () => {
    const w = world();
    const ruled = applyChallengeRules(w.ctx, builtinSchedulingRules(w.ctx));
    expect(ruled.staff.every((s) => !s.unavailableSlots?.length)).toBe(true);
    expect(ruled.rooms.every((r) => !r.unavailableSlots?.length)).toBe(true);
    expect(ruled.offerings).toHaveLength(w.ctx.offerings.length);
  });
});

describe('Combined classes for overloaded teachers', () => {
  it('combines a teacher’s same-subject classes only when their load exceeds their free slots', () => {
    const w = world().only('O_TH_G1', 'O_TH_G2', 'O_MATH_G1');
    expect(overloadedTeachers(w.ctx)).toEqual([]);
    const fine = applyChallengeRules(w.ctx, [rule('combine_overloaded', { all: true }, {})]);
    expect(fine.offerings).toHaveLength(w.ctx.offerings.length);

    // T1 is free only on Monday periods 1–3: 3 slots for 4 SUB_TH periods → the two classes study together.
    const allSlots = w.ctx.timeSlots.flatMap((ts) => [1, 2, 3, 4, 5].map((day) => ({ day, period: ts.period })));
    const blocked = allSlots.filter((sl) => !(sl.day === 1 && sl.period <= 3));
    w.ctx.staff = w.ctx.staff.map((st) => (st.id === 'T1' ? { ...st, unavailableSlots: blocked } : st));
    const thLoad = w.ctx.offerings.filter((o) => o.subjectId === 'SUB_TH').reduce((a, o) => a + o.periodsPerWeek, 0);
    expect(thLoad).toBeGreaterThan(3);
    expect(overloadedTeachers(w.ctx).map((o) => o.code)).toEqual(['T1']);
    const ruled = applyChallengeRules(w.ctx, [rule('combine_overloaded', { all: true }, {})]);
    const th = ruled.offerings.filter((o) => o.subjectId === 'SUB_TH');
    expect(th).toHaveLength(1);
    expect(th[0]!.offeringType).toBe('combined');
    expect(ruled.offeringGroups.filter((og) => og.offeringId === th[0]!.id).map((og) => og.groupId).sort()).toEqual(['G1', 'G2']);
  });
});
