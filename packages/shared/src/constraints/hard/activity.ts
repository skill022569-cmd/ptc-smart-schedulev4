/** H22 HOMEROOM_REQUIRED · H23 HOMEROOM_ADVISOR */
import { isHomeroomSubject } from '../../activity';
import type { ConstraintEvaluator, ViolationDraft } from '../types';

/** H22: every group that studies this term has at least one homeroom period on the grid. */
export const evaluateH22: ConstraintEvaluator = ({ index }) => {
  const covered = new Set<string>();
  for (const p of index.placed) {
    if (isHomeroomSubject(p.subject)) for (const g of p.audienceGroupIds) covered.add(g);
  }
  // Only groups the data gives a homeroom subject to: the system never adds one by itself.
  const groupsThisTerm = new Set<string>();
  for (const o of index.termOfferings) {
    if (!isHomeroomSubject(index.subjectById.get(o.subjectId))) continue;
    for (const g of index.groupIdsByOffering.get(o.id) ?? []) groupsThisTerm.add(g);
  }

  const out: ViolationDraft[] = [];
  for (const groupId of [...groupsThisTerm].sort()) {
    if (covered.has(groupId)) continue;
    out.push({
      messageKey: 'H22.missing',
      params: { group: index.groupLabel(groupId) },
      itemIds: [],
      resourceType: 'group',
      resourceId: groupId,
    });
  }
  return out;
};

/** H23: a homeroom period is taught only by the advisor (ครูที่ปรึกษา) of the group(s) it serves. */
export const evaluateH23: ConstraintEvaluator = ({ index }) => {
  const out: ViolationDraft[] = [];
  for (const p of index.placed) {
    if (!isHomeroomSubject(p.subject)) continue;
    const advisors = p.audienceGroupIds.map((g) => index.groupById.get(g)?.advisorStaffId ?? null);
    const base = { itemIds: [p.item.id], offeringId: p.item.offeringId, day: p.day, period: p.start };
    const slot = index.placedSlotText(p);
    p.audienceGroupIds.forEach((groupId, i) => {
      const advisor = advisors[i];
      const group = index.groupLabel(groupId);
      if (!advisor) {
        out.push({ ...base, messageKey: 'H23.no_advisor', params: { group, slot }, resourceType: 'group', resourceId: groupId });
        return;
      }
      const strangers = p.teacherIds.filter((t) => !advisors.includes(t));
      if (p.teacherIds.includes(advisor) && strangers.length === 0) return;
      out.push({
        ...base,
        messageKey: 'H23.wrong_teacher',
        params: {
          group,
          slot,
          advisor: index.teacherLabel(advisor),
          teachers: p.teacherIds.length > 0 ? p.teacherIds.map((t) => index.teacherLabel(t)).join(', ') : 'ยังไม่กำหนด',
        },
        resourceType: 'teacher',
        resourceId: advisor,
      });
    });
  }
  return out;
};
