/** Whether a scheduled block is theory, practice or both — for colouring timetables. */
import type { CourseOffering, Subject } from './types';

export type LearningKind = 'theory' | 'practice' | 'mixed';

export const LEARNING_KIND_TH: Record<LearningKind, string> = {
  theory: 'ทฤษฎี',
  practice: 'ปฏิบัติ',
  mixed: 'ทฤษฎี+ปฏิบัติ',
};

/**
 * A subject's weekly periods are split theory-first (2-2 → [2, 2] = 2 theory then 2 practice),
 * so segment k is theory if it ends within the theory hours, practice if it starts after them,
 * and mixed if it spans both (1-3 taught as one 4-period block).
 */
export function learningKindOf(
  subject: Pick<Subject, 'theoryHours' | 'practiceHours'> | undefined,
  offering: Pick<CourseOffering, 'splitPattern' | 'periodsPerWeek'> | undefined,
  segmentIndex: number,
): LearningKind {
  const theory = subject?.theoryHours ?? 0;
  const practice = subject?.practiceHours ?? 0;
  if (!subject || (theory === 0 && practice === 0)) return 'mixed';
  if (practice === 0) return 'theory';
  if (theory === 0) return 'practice';
  const split = offering?.splitPattern?.length ? offering.splitPattern : [offering?.periodsPerWeek ?? theory + practice];
  if (split.reduce((a, b) => a + b, 0) !== theory + practice || segmentIndex >= split.length) return 'mixed';
  const start = split.slice(0, segmentIndex).reduce((a, b) => a + b, 0);
  const end = start + split[segmentIndex]!;
  return end <= theory ? 'theory' : start >= theory ? 'practice' : 'mixed';
}

/**
 * Whether a scheduled segment counts as a practice (ปฏิบัติ) class for H24: it holds practice
 * periods (practice or mixed block) of a subject with practice hours. Activity subjects
 * (homeroom, scouts, club periods) are excluded unless `includeActivities` is set.
 */
/**
 * How many of a segment's periods are practice (ปฏิบัติ) periods, theory-first: with a 1-2 subject split
 * [2, 1], segment 0 holds 1 theory + 1 practice period and segment 1 holds 1 practice period.
 * Activity subjects count only with `includeActivities`. When the split does not match the hours,
 * the whole segment counts (an unknown mix is treated as practice, never under-counted).
 */
export function practicePeriodsInSegment(
  subject: Pick<Subject, 'theoryHours' | 'practiceHours' | 'category'> | undefined,
  offering: Pick<CourseOffering, 'splitPattern' | 'periodsPerWeek'> | undefined,
  segmentIndex: number,
  duration: number,
  includeActivities = false,
): number {
  const theory = subject?.theoryHours ?? 0;
  const practice = subject?.practiceHours ?? 0;
  if (!subject || practice <= 0) return 0;
  if (!includeActivities && subject.category === 'activity') return 0;
  if (theory <= 0) return duration;
  const split = offering?.splitPattern?.length ? offering.splitPattern : [offering?.periodsPerWeek ?? theory + practice];
  if (split.reduce((a, b) => a + b, 0) !== theory + practice || segmentIndex >= split.length) return duration;
  const start = split.slice(0, segmentIndex).reduce((a, b) => a + b, 0);
  const end = start + split[segmentIndex]!;
  return Math.max(0, end - Math.max(start, theory));
}

/**
 * Weekly blocks for a theory + practice subject so that one block holds all its theory and only
 * one practice period (e.g. 1-2 → [2, 1], 1-4 → [2, 3]); the rest of the practice follows in
 * 1–3 period blocks. Keeps `split` when a block with at most one practice period already exists,
 * or when the theory alone is longer than a block (3 periods).
 */
export function singlePracticeSplit(theory: number, practice: number, split: readonly number[]): number[] {
  const total = theory + practice;
  if (theory <= 0 || practice <= 0 || split.reduce((a, b) => a + b, 0) !== total) return [...split];
  let start = 0;
  for (const len of split) {
    if (Math.max(0, start + len - Math.max(start, theory)) <= 1) return [...split];
    start += len;
  }
  if (theory + 1 > 3) return [...split];
  const out = [theory + 1];
  let left = practice - 1;
  while (left > 0) {
    const chunk = left > 4 ? 3 : left === 4 ? 2 : left;
    out.push(chunk);
    left -= chunk;
  }
  return out;
}

export function isPracticeSegment(
  subject: Pick<Subject, 'theoryHours' | 'practiceHours' | 'category'> | undefined,
  offering: Pick<CourseOffering, 'splitPattern' | 'periodsPerWeek'> | undefined,
  segmentIndex: number,
  includeActivities = false,
): boolean {
  if (!subject || (subject.practiceHours ?? 0) <= 0) return false;
  if (!includeActivities && subject.category === 'activity') return false;
  return learningKindOf(subject, offering, segmentIndex) !== 'theory';
}
