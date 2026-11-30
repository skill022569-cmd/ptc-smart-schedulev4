import { describe, expect, it } from 'vitest';
import { learningKindOf } from '../packages/shared/src';

const subj = (theoryHours: number, practiceHours: number) => ({ theoryHours, practiceHours });
const off = (splitPattern: number[]) => ({ splitPattern, periodsPerWeek: splitPattern.reduce((a, b) => a + b, 0) });

describe('learningKindOf', () => {
  it('theory-only and practice-only subjects', () => {
    expect(learningKindOf(subj(2, 0), off([2]), 0)).toBe('theory');
    expect(learningKindOf(subj(0, 4), off([4]), 0)).toBe('practice');
  });

  it('2-2 split into two blocks: theory first, then practice', () => {
    expect(learningKindOf(subj(2, 2), off([2, 2]), 0)).toBe('theory');
    expect(learningKindOf(subj(2, 2), off([2, 2]), 1)).toBe('practice');
  });

  it('a block spanning both is mixed (1-3 as one 4-period block)', () => {
    expect(learningKindOf(subj(1, 3), off([4]), 0)).toBe('mixed');
    expect(learningKindOf(subj(1, 2), off([3]), 0)).toBe('mixed');
  });

  it('unknown subject or a split that does not match the hours is mixed', () => {
    expect(learningKindOf(undefined, off([2]), 0)).toBe('mixed');
    expect(learningKindOf(subj(2, 2), off([3, 3]), 0)).toBe('mixed');
  });
});
