import type { ChallengeRule, ScheduleEvaluationContext } from '@ptc/shared';

/**
 * Scheduling rules built into the automatic timetable (no rules page): every run, check and manual move
 * uses them. Targets are imported codes (teacher_id / room_id), so a dataset without that code is unaffected.
 *  1. T05 does not teach on Friday from 13:00 on.
 *  2. Room R422 cannot be used all term.
 *  3. Each group has at most 1 practice period on Monday (all groups). Practice periods are counted
 *     theory-first from subject.csv (activities included); a theory + practice subject gets one block of all
 *     its theory + 1 practice period, so it can still be taught on Monday.
 *  4. TX06 does not teach on Thursday periods 1–2.
 *  5. A teacher whose load is more than their free slots (T05 in the competition data) teaches the groups that
 *     registered the same subject together in one room (combined class), so nothing is left in the tray.
 *     Applied last, after the other rules have taken slots away.
 *  0. Every subject studies only in its kind of room (theory / computer lab / Chinese room), see room-match.ts.
 */
const MON = 1;
const THU = 4;
const FRI = 5;

const minutesOf = (t: string): number => {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

const rule = (
  id: string,
  category: ChallengeRule['category'],
  ruleType: string,
  target: Record<string, unknown>,
  params: Record<string, unknown>,
  description: string,
  termId: string,
): ChallengeRule => ({
  id: `builtin:${id}`,
  termId,
  category,
  ruleType,
  target: target as ChallengeRule['target'],
  params: params as ChallengeRule['params'],
  mode: 'hard',
  description,
  isActive: true,
  createdAt: null,
});

export function builtinSchedulingRules(ctx: ScheduleEvaluationContext): ChallengeRule[] {
  const termId = ctx.term.id;
  const periods = [...new Set(ctx.timeSlots.map((s) => s.period))].sort((a, b) => a - b);
  const afternoon = ctx.timeSlots
    .filter((s) => minutesOf(s.startTime) >= 13 * 60)
    .map((s) => s.period)
    .filter((p, i, a) => a.indexOf(p) === i)
    .sort((a, b) => a - b);
  return [
    // First, so combined classes made below keep the subject's room type.
    rule('room-by-subject', 'room', 'room_by_subject', { all: true }, {},
      'ทุกวิชาเรียนในห้องประเภทที่ตรงกับวิชา: ห้องเรียนทฤษฎี / ห้องปฏิบัติการคอมพิวเตอร์ / ห้องเรียนภาษาจีน', termId),
    rule('t05-fri-pm', 'teacher', 'teacher_leave', { staff_ids: ['T05'] }, { days: [FRI], periods: afternoon },
      'ครู T05 ไม่สอนวันศุกร์ตั้งแต่ 13.00 น.', termId),
    rule('r422-closed', 'room', 'room_closed', { room_ids: ['R422'] }, { days: [1, 2, 3, 4, 5, 6, 7], periods },
      'ห้อง R422 ใช้งานไม่ได้ตลอดเทอม', termId),
    rule('practice-mon', 'subject', 'practice_daily_max', { all: true }, { days: [MON], max_periods: 1, include_activities: true, single_practice_split: true },
      'ทุกกลุ่มเรียนมีคาบปฏิบัติได้ไม่เกิน 1 คาบในวันจันทร์', termId),
    rule('tx06-thu-am', 'teacher', 'teacher_leave', { staff_ids: ['TX06'] }, { days: [THU], periods: [1, 2] },
      'ครู TX06 ไม่สอนวันพฤหัสบดีคาบ 1–2', termId),
    rule('combine-overloaded', 'teacher', 'combine_overloaded', { all: true }, {},
      'ครูที่ภาระสอนเกินช่องเวลาที่สอนได้ สอนกลุ่มที่ลงวิชาเดียวกันรวมห้อง', termId),
  ];
}
