import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEvaluationContext, evaluateSchedule, type ScenarioDataset } from '../packages/shared/src';
import { runAgenticPipeline } from '../apps/server/src/engine';
import { planJoin, planSplit, withPlan } from '../apps/server/src/services/segments.service';

describe('Split / join a class block into whole periods', () => {
  const q01 = JSON.parse(readFileSync(path.resolve(process.cwd(), 'scenarios', 'Q01.json'), 'utf8')) as ScenarioDataset;
  const base = createEvaluationContext({ ...q01.tables, constraint_configs: [] }, { profileName: 'competition' });
  const run = runAgenticPipeline({ ctx: base, algorithm: 'csp_ga', seed: 42, maxIterations: 8, versionId: 'v-seg' });
  const ctx = { ...base, items: run.items, itemTeachers: run.itemTeachers };
  const hours = (c: typeof ctx) => c.items.reduce((n, i) => n + i.duration, 0);
  // A whole-group block (a subgroup block splits every track, giving twice the pieces).
  const block = ctx.items.find((i) => i.status === 'scheduled' && i.duration >= 3 && !i.subgroupId)!;

  it('splits a 3+ period block into consecutive pieces in place without adding a Hard violation', () => {
    const sizes = [1, block.duration - 1];
    const plan = planSplit(ctx, 'v-seg', block.id, sizes);
    const after = withPlan(ctx, plan);
    const pieces = after.items.filter((i) => i.offeringId === block.offeringId && plan.addItems.some((a) => a.id === i.id));

    expect(pieces.map((p) => [p.dayOfWeek, p.startPeriod, p.duration, p.roomId])).toEqual([
      [block.dayOfWeek, block.startPeriod, 1, block.roomId],
      [block.dayOfWeek, block.startPeriod! + 1, block.duration - 1, block.roomId],
    ]);
    expect(plan.pattern.reduce((a, b) => a + b, 0)).toBe(after.offerings.find((o) => o.id === block.offeringId)!.periodsPerWeek);
    expect(hours(after)).toBe(hours(ctx));
    expect(evaluateSchedule(after).hardCount).toBe(evaluateSchedule(ctx).hardCount);

    // Joining the first piece with the next restores one block and the original pattern.
    const join = planJoin(after, 'v-seg', pieces[0]!.id);
    const back = withPlan(after, join);
    const merged = join.addItems[0]!;
    expect([merged.dayOfWeek, merged.startPeriod, merged.duration]).toEqual([block.dayOfWeek, block.startPeriod, block.duration]);
    expect(join.pattern).toEqual(back.offerings.find((o) => o.id === block.offeringId)!.splitPattern);
    const off = ctx.offerings.find((o) => o.id === block.offeringId)!;
    expect(join.pattern).toEqual(off.splitPattern?.length ? off.splitPattern : [off.periodsPerWeek]);
    expect(evaluateSchedule(back).hardCount).toBe(evaluateSchedule(ctx).hardCount);
  });

  it('refuses sizes that do not add up, and rejoins pieces that were moved apart', () => {
    expect(() => planSplit(ctx, 'v-seg', block.id, [1, 1])).toThrow();
    expect(() => planSplit(ctx, 'v-seg', block.id, [block.duration])).toThrow();
    const plan = planSplit(ctx, 'v-seg', block.id, [1, block.duration - 1]);
    const after = withPlan(ctx, plan);
    const [first, second] = plan.addItems;
    const moved = { ...after, items: after.items.map((i) => (i.id === second!.id ? { ...i, dayOfWeek: (i.dayOfWeek! % 5) + 1 } : i)) };
    const join = planJoin(moved, 'v-seg', first!.id);
    expect(join.addItems[0]!.duration).toBe(block.duration);
    expect(evaluateSchedule(withPlan(moved, join)).hardCount).toBeLessThanOrEqual(evaluateSchedule(moved).hardCount);
  });

  it('carries a weekly move of the block over to every piece', () => {
    const ex = {
      id: 'ex1', versionId: 'v-seg', issueId: null, itemId: block.id, exceptionDate: '2030-01-07', action: 'makeup' as const,
      substituteStaffId: null, newRoomId: null, makeupDate: '2030-01-12', makeupPeriod: 2,
    };
    const plan = planSplit(ctx, 'v-seg', block.id, [1, block.duration - 1], [ex]);
    expect(plan.dropExceptionIds).toEqual(['ex1']);
    expect(plan.addExceptions.map((e) => [e.itemId, e.exceptionDate, e.makeupDate, e.makeupPeriod])).toEqual([
      [plan.addItems[0]!.id, '2030-01-07', '2030-01-12', 2],
      [plan.addItems[1]!.id, '2030-01-07', '2030-01-12', 3],
    ]);
    // Joining back merges the two lined-up moves into one again.
    const join = planJoin(withPlan(ctx, plan), 'v-seg', plan.addItems[0]!.id, plan.addExceptions, '2030-01-01');
    expect(join.addExceptions.map((e) => [e.exceptionDate, e.makeupPeriod])).toEqual([['2030-01-07', 2]]);
  });
});
