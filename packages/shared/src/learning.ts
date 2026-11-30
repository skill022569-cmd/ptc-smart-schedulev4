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
