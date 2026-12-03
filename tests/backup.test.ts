import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dueAutoSlot, KEEP_AUTO, ROUND_HOURS } from '../apps/server/src/services/backup.service';

/** A moment given in Bangkok time (UTC+7). */
const bkk = (iso: string) => new Date(`${iso}+07:00`);

describe('auto backup rounds (twice a day, Asia/Bangkok)', () => {
  it('round 1 from 05:00, round 2 from 22:00', () => {
    expect(ROUND_HOURS).toEqual([5, 22]);
    expect(dueAutoSlot(bkk('2026-12-03T05:00:00'))).toBe('2026-12-03-1');
    expect(dueAutoSlot(bkk('2026-12-03T14:30:00'))).toBe('2026-12-03-1');
    expect(dueAutoSlot(bkk('2026-12-03T21:59:59'))).toBe('2026-12-03-1');
    expect(dueAutoSlot(bkk('2026-12-03T22:00:00'))).toBe('2026-12-03-2');
    expect(dueAutoSlot(bkk('2026-12-03T23:59:00'))).toBe('2026-12-03-2');
  });
  it('before 05:00 is still the previous day round 2 (also across month and year ends)', () => {
    expect(dueAutoSlot(bkk('2026-12-04T00:10:00'))).toBe('2026-12-03-2');
    expect(dueAutoSlot(bkk('2026-12-04T04:59:00'))).toBe('2026-12-03-2');
    expect(dueAutoSlot(bkk('2027-01-01T03:00:00'))).toBe('2026-12-31-2');
  });
  it('gives exactly two rounds per day', () => {
    const slots = new Set<string>();
    for (let m = 0; m < 24 * 60; m += 15) slots.add(dueAutoSlot(new Date(bkk('2026-12-05T05:00:00').getTime() + m * 60_000)));
    expect([...slots]).toEqual(['2026-12-05-1', '2026-12-05-2']);
    expect(KEEP_AUTO).toBe(14);
  });
  it('the Vercel cron calls both rounds just after they are due', () => {
    const crons = (JSON.parse(readFileSync('vercel.json', 'utf8')) as { crons: Array<{ path: string; schedule: string }> }).crons;
    expect(crons).toHaveLength(2);
    for (const c of crons) {
      expect(c.path).toMatch(/^\/api\/backups\/auto/);
      const [min, hourUtc] = c.schedule.split(' ').map(Number);
      const at = new Date(Date.UTC(2026, 11, 3, hourUtc!, min!));
      expect(dueAutoSlot(at)).toMatch(/-(1|2)$/);
    }
    const rounds = crons.map((c) => {
      const [min, hourUtc] = c.schedule.split(' ').map(Number);
      return dueAutoSlot(new Date(Date.UTC(2026, 11, 3, hourUtc!, min!))).slice(-1);
    });
    expect(rounds.sort()).toEqual(['1', '2']);
  });
});
