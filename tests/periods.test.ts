import { describe, expect, it } from 'vitest';
import { MAX_PERIOD, periodsAfter } from '../apps/server/src/services/import';

describe('evening periods', () => {
  it('adds one-hour periods after 16:00 up to 21:00', () => {
    expect(MAX_PERIOD).toBe(13);
    expect(periodsAfter({ period: 8, endTime: '16:00:00' })).toEqual([
      { period: 9, startTime: '16:00:00', endTime: '17:00:00' },
      { period: 10, startTime: '17:00:00', endTime: '18:00:00' },
      { period: 11, startTime: '18:00:00', endTime: '19:00:00' },
      { period: 12, startTime: '19:00:00', endTime: '20:00:00' },
      { period: 13, startTime: '20:00:00', endTime: '21:00:00' },
    ]);
  });
  it('adds nothing when the day already ends at the last period', () => {
    expect(periodsAfter({ period: 13, endTime: '21:00:00' })).toEqual([]);
  });
});
