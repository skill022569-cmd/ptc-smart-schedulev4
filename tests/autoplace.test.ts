import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoPlaceTray, createEvaluationContext, evaluateSchedule, type ScenarioDataset } from '../packages/shared/src';
import { runAgenticPipeline } from '../apps/server/src/engine';

const q01 = JSON.parse(readFileSync(path.resolve('scenarios', 'Q01.json'), 'utf8')) as ScenarioDataset;
const base = createEvaluationContext({ ...q01.tables, constraint_configs: [] }, { profileName: 'competition' });
const solved = runAgenticPipeline({ ctx: base, algorithm: 'csp_ga', seed: 2026, maxIterations: 8, timeLimitSec: 20, versionId: 'ver:ap' });
const ctx = { ...base, items: solved.items, itemTeachers: solved.itemTeachers };

describe('auto-place tray blocks', () => {
  it('puts blocks taken out of the timetable back without clashes, leaving the rest where it was', () => {
    const out = ctx.items.filter((i) => i.status === 'scheduled' && !i.isLocked).slice(0, 4).map((i) => i.id);
    const trayed = { ...ctx, items: ctx.items.map((i) => (out.includes(i.id) ? { ...i, status: 'unplaced_tray' as const, dayOfWeek: null, startPeriod: null } : i)) };
    const { placed, failed } = autoPlaceTray(trayed);
    expect(placed.length + failed.length).toBe(out.length);
    expect(placed.length).toBeGreaterThan(0);
    const at = new Map(placed.map((p) => [p.itemId, p]));
    const after = {
      ...trayed,
      items: trayed.items.map((i) => {
        const p = at.get(i.id);
        return p ? { ...i, status: 'scheduled' as const, dayOfWeek: p.day, startPeriod: p.period, roomId: p.roomId } : i;
      }),
    };
    // Every block lands on a weekday, and nothing else moved.
    expect(placed.every((p) => p.day >= 1 && p.day <= 5 && p.roomId)).toBe(true);
    for (const i of ctx.items.filter((x) => !out.includes(x.id))) expect(after.items.find((x) => x.id === i.id)).toEqual(i);
    const clashCodes = ['H01', 'H02', 'H03'];
    const clashes = evaluateSchedule(after, { includePassedExplanations: false }).hardViolations.filter((v) => clashCodes.includes(v.code));
    expect(clashes).toEqual([]);
  });

  it('only touches the blocks it is given', () => {
    const [a, b] = ctx.items.filter((i) => i.status === 'scheduled' && !i.isLocked);
    const trayed = { ...ctx, items: ctx.items.map((i) => (i.id === a!.id || i.id === b!.id ? { ...i, status: 'unplaced_tray' as const, dayOfWeek: null, startPeriod: null } : i)) };
    const { placed, failed } = autoPlaceTray(trayed, [a!.id]);
    expect([...placed.map((p) => p.itemId), ...failed]).toEqual([a!.id]);
  });
});
