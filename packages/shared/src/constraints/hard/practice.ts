/**
 * H24 PRACTICE_DAILY_MAX — a group studies at most `max` practice periods (unit 'periods') or practice
 * subjects (unit 'subjects') per day, optionally on chosen days only.
 */
import { dayNameTh } from '../../explain/messages.th';
import { isPracticeSegment, practicePeriodsInSegment } from '../../learning';
import type { ConstraintEvaluator, ViolationDraft } from '../types';

export interface PracticeDailyParams {
  /** 'periods' = practice periods per day (theory periods of a mixed block do not count); 'subjects' = subjects. */
  unit: 'periods' | 'subjects';
  max: number;
  /** Kept for older callers: same as `max` when unit is 'subjects'. */
  maxSubjects: number;
  /** Days the rule applies to (1 = Monday … 7 = Sunday); empty = every day. */
  days: number[];
  excludeActivities: boolean;
}

export function practiceDailyParams(params: Record<string, unknown> | undefined): PracticeDailyParams {
  const p = params ?? {};
  const unit = p.unit === 'periods' || p.maxPeriods != null || p.max_periods != null ? 'periods' : 'subjects';
  const raw = Number(
    unit === 'periods' ? (p.maxPeriods ?? p.max_periods ?? p.max ?? 1) : (p.maxSubjects ?? p.max_subjects ?? p.max ?? 1),
  );
  const max = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 1;
  const rawDays = Array.isArray(p.days) ? p.days : [];
  return {
    unit,
    max,
    maxSubjects: max,
    days: rawDays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7),
    excludeActivities: (p.excludeActivities ?? p.exclude_activities) !== false,
  };
}

export const evaluateH24: ConstraintEvaluator = ({ index, params }) => {
  const { unit, max, days, excludeActivities } = practiceDailyParams(params);
  // group -> day -> subject label -> { practice periods, item ids }
  const byGroupDay = new Map<string, Map<number, Map<string, { periods: number; items: string[] }>>>();
  for (const p of index.placed) {
    if (days.length > 0 && !days.includes(p.day)) continue;
    const periods =
      unit === 'periods'
        ? practicePeriodsInSegment(p.subject, p.offering, p.item.segmentIndex, p.item.duration, !excludeActivities)
        : isPracticeSegment(p.subject, p.offering, p.item.segmentIndex, !excludeActivities)
          ? 1
          : 0;
    if (periods <= 0) continue;
    const subjectKey = index.subjectLabel(p.item.offeringId);
    for (const g of p.audienceGroupIds) {
      const dayMap = byGroupDay.get(g) ?? new Map<number, Map<string, { periods: number; items: string[] }>>();
      const subjects = dayMap.get(p.day) ?? new Map<string, { periods: number; items: string[] }>();
      const entry = subjects.get(subjectKey) ?? { periods: 0, items: [] };
      entry.periods += periods;
      entry.items.push(p.item.id);
      subjects.set(subjectKey, entry);
      dayMap.set(p.day, subjects);
      byGroupDay.set(g, dayMap);
    }
  }
  const out: ViolationDraft[] = [];
  for (const [groupId, dayMap] of [...byGroupDay].sort(([a], [b]) => a.localeCompare(b))) {
    for (const [day, subjects] of [...dayMap].sort(([a], [b]) => a - b)) {
      const count = unit === 'periods' ? [...subjects.values()].reduce((a, s) => a + s.periods, 0) : subjects.size;
      if (count <= max) continue;
      const itemIds = [...subjects.values()].flatMap((s) => s.items).sort();
      const names = [...subjects.keys()];
      out.push({
        messageKey: unit === 'periods' ? 'H24.periods' : 'H24.violation',
        params: { group: index.groupLabel(groupId), day: dayNameTh(day), count, max, subjects: names.join(', ') },
        itemIds,
        severity: count - max,
        resourceType: 'group',
        resourceId: groupId,
        day,
      });
    }
  }
  return out;
};
