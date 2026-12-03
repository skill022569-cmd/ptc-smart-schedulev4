import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autoPlaceTray,
  createEvaluationContext,
  groupDisplayName,
  groupNumber,
  isClosedRoom,
  placementProblem,
  planCellActions,
  roomDisplayName,
  type ScenarioDataset,
} from '../packages/shared/src';
import { runAgenticPipeline } from '../apps/server/src/engine';
import { extractExportRows } from '../apps/server/src/services/export/shared';

const q01 = JSON.parse(readFileSync(path.resolve('scenarios', 'Q01.json'), 'utf8')) as ScenarioDataset;
const base = createEvaluationContext({ ...q01.tables, constraint_configs: [] }, { profileName: 'competition' });
const solved = runAgenticPipeline({ ctx: base, algorithm: 'csp_ga', seed: 2026, maxIterations: 8, timeLimitSec: 20, versionId: 'ver:nc' });
const ctx = { ...base, items: solved.items, itemTeachers: solved.itemTeachers };

describe('group and room names from the imported files', () => {
  const names = { groups: { G04: 'สทส.2/2 (683190102)' }, rooms: { R401: 'ห้อง 401', R7: 'R7' } };
  it('shows the group name without its number, and the number on its own', () => {
    expect(groupDisplayName({ groupCode: 'G04' }, names)).toBe('สทส.2/2');
    expect(groupNumber({ groupCode: 'G04' }, names)).toBe('683190102');
    expect(groupDisplayName({ groupCode: 'G99' }, names)).toBe('G99');
    expect(groupDisplayName({ groupCode: 'G04' }, undefined)).toBe('G04');
  });
  it('shows the room name and number', () => {
    expect(roomDisplayName({ roomCode: 'R401' }, names)).toBe('ห้อง 401 (R401)');
    expect(roomDisplayName({ roomCode: 'R7' }, names)).toBe('R7');
    expect(roomDisplayName({ roomCode: 'R8' }, null)).toBe('R8');
  });
  it('exports (PDF / Excel / CSV rows) use the names', () => {
    const g = ctx.studentGroups[0]!;
    const r = ctx.rooms[0]!;
    const named = { ...ctx, displayNames: { groups: { [g.groupCode]: 'สทส.2/2 (683190102)' }, rooms: { [r.roomCode]: 'ห้องทดสอบ' } } };
    const rows = extractExportRows(named, { view: 'group', targetId: g.id });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.groupCodes.includes('สทส.2/2') && !x.groupCodes.includes('683190102'))).toBe(true);
    const roomRows = extractExportRows(named, { view: 'room', targetId: r.id });
    expect(roomRows.every((x) => x.roomCode === `ห้องทดสอบ (${r.roomCode})`)).toBe(true);
  });
});

describe('room R422 is never used', () => {
  it('is recognised as closed (any letter case)', () => {
    expect(isClosedRoom({ roomCode: 'R422' })).toBe(true);
    expect(isClosedRoom({ roomCode: 'r422 ' })).toBe(true);
    expect(isClosedRoom({ roomCode: 'R421' })).toBe(false);
  });

  // Rename one real room to R422 so every planner path has a chance to pick it.
  const victim = ctx.rooms.find((r) => !r.allowMultiGroup)!;
  const withClosed = { ...ctx, rooms: ctx.rooms.map((r) => (r.id === victim.id ? { ...r, roomCode: 'R422' } : r)) };

  it('a manual move into R422 is refused, and R422 is never offered as a free room', () => {
    const it0 = withClosed.items.find((i) => i.status === 'scheduled' && !i.isLocked && i.dayOfWeek && i.startPeriod)!;
    expect(placementProblem(withClosed, it0.id, it0.dayOfWeek!, it0.startPeriod!, victim.id)).toMatch(/R422/);
    for (const item of withClosed.items.filter((i) => i.status === 'scheduled' && !i.isLocked).slice(0, 15)) {
      const plan = planCellActions(withClosed, item.id);
      expect(plan.rooms.some((r) => r.id === victim.id)).toBe(false);
      for (const m of plan.moves) expect((m.altRooms ?? []).some((r) => r.id === victim.id)).toBe(false);
    }
  });

  it('auto-place never puts a tray block in R422, and prefers the room chosen when the subject was added', () => {
    const out = withClosed.items.filter((i) => i.status === 'scheduled' && !i.isLocked && i.roomId !== victim.id).slice(0, 8);
    const trayed = {
      ...withClosed,
      items: withClosed.items.map((i) => (out.some((o) => o.id === i.id) ? { ...i, status: 'unplaced_tray' as const, dayOfWeek: null, startPeriod: null } : i)),
    };
    const { placed } = autoPlaceTray(trayed);
    expect(placed.length).toBeGreaterThan(0);
    expect(placed.some((p) => p.roomId === victim.id)).toBe(false);

    // The first tray block "chose" its original room: it lands there when that room is free somewhere.
    const first = out[0]!;
    const preferred = { ...trayed, items: trayed.items.map((i) => (i.id === first.id ? { ...i, roomId: first.roomId } : i)) };
    const p = autoPlaceTray(preferred, [first.id]).placed[0];
    expect(p?.roomId).toBe(first.roomId);
  });
});
