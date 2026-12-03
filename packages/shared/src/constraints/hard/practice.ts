/** H24 PRACTICE_DAILY_MAX — a group studies at most `maxSubjects` practice subjects per day. */
import { dayNameTh } from '../../explain/messages.th';
import { isPracticeSegment } from '../../learning';
import type { ConstraintEvaluator, ViolationDraft } from '../types';

export interface PracticeDailyParams {
  maxSubjects: number;
  /** Days the rule applies to (1 = Monday … 7 = Sunday); empty = every day. */
  days: number[];
  excludeActivities: boolean;
}

export function practiceDailyParams(params: Record<string, unknown> | undefined): PracticeDailyParams {
  const p = params ?? {};
  const rawMax = Number(p.maxSubjects ?? p.max_subjects ?? p.max ?? 1);
  const rawDays = Array.isArray(p.days) ? p.days : [];
  return {
    maxSubjects: Number.isFinite(rawMax) && rawMax >= 0 ? Math.floor(rawMax) : 1,
    days: rawDays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7),
    excludeActivities: (p.excludeActivities ?? p.exclude_activities) !== false,
  };
}

export const evaluateH24: ConstraintEvaluator = ({ index, params }) => {
  const { maxSubjects, days, excludeActivities } = practiceDailyParams(params);
  // group -> day -> subject offering ids (distinct) with a practice segment that day
  const byGroupDay = new Map<string, Map<number, Map<string, string[]>>>();
  for (const p of index.placed) {
    if (days.length > 0 && !days.includes(p.day)) continue;
    if (!isPracticeSegment(p.subject, p.offering, p.item.segmentIndex, !excludeActivities)) continue;
    const subjectKey = index.subjectLabel(p.item.offeringId);
    for (const g of p.audienceGroupIds) {
      const dayMap = byGroupDay.get(g) ?? new Map<number, Map<string, string[]>>();
      const subjects = dayMap.get(p.day) ?? new Map<string, string[]>();
      const items = subjects.get(subjectKey) ?? [];
      items.push(p.item.id);
      subjects.set(subjectKey, items);
      dayMap.set(p.day, subjects);
      byGroupDay.set(g, dayMap);
    }
  }
  const out: ViolationDraft[] = [];
  for (const [groupId, dayMap] of [...byGroupDay].sort(([a], [b]) => a.localeCompare(b))) {
    for (const [day, subjects] of [...dayMap].sort(([a], [b]) => a - b)) {
      if (subjects.size <= maxSubjects) continue;
      const itemIds = [...subjects.values()].flat().sort();
      const names = [...subjects.keys()];
      out.push({
        messageKey: 'H24.violation',
        params: { group: index.groupLabel(groupId), day: dayNameTh(day), count: subjects.size, max: maxSubjects, subjects: names.join(', ') },
        itemIds,
        severity: subjects.size - maxSubjects,
        resourceType: 'group',
        resourceId: groupId,
        day,
      });
    }
  }
  return out;
};
