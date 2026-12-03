import type { ScheduleEvaluationContext, Subject } from '@ptc/shared';

/**
 * Built-in rule "each subject studies only in its kind of room".
 *
 * subject.csv in the competition format has no room-type column, so without this rule the solver could put any
 * subject in any room. A subject whose file (or offering) names no room type gets one here, from the room types
 * that the imported rooms actually have:
 *  - a Chinese-language subject (name has "จีน") → ห้องเรียนภาษาจีน (`lang_chinese`)
 *  - a computer / IT subject → ห้องปฏิบัติการคอมพิวเตอร์ (`lab_com`)
 *    (IT field codes x19xx / x09xx such as 21901-…, 31900-…, 30901-…, or a computer word in the name)
 *  - every other subject (วิชาสามัญ) → ห้องเรียนทฤษฎี (`theory`)
 * (Competition briefing: วิชาคอมพิวเตอร์ ห้องคอมเท่านั้น, วิชาภาษาจีน ห้องภาษาจีนเท่านั้น, วิชาสามัญ ห้องทฤษฎี.)
 * A room type set in the file always wins. With H05 made hard, the solver, the checker and manual moves only use
 * rooms of that type, so a theory subject never takes a lab or the Chinese room either.
 */

const CHINESE = /จีน|chinese|mandarin/i;
const IT_CODE = /^[23](19|09)\d\d-/;
const COMPUTER_WORDS =
  /คอมพิวเตอร์|ซอฟต์แวร์|โปรแกรม|เว็บ|ฐานข้อมูล|เครือข่าย|อัลกอริทึม|ระบบสารสนเทศ|แอปพลิเคชัน|computer|software|program|web|database|network|devops/i;

export function isComputerSubject(s: Pick<Subject, 'subjectCode' | 'subjectName'>): boolean {
  return IT_CODE.test(s.subjectCode) || COMPUTER_WORDS.test(s.subjectName);
}

/** Room-type code a subject should use, from the codes that have rooms; null = leave it free. */
export function inferRoomTypeCode(
  s: Pick<Subject, 'subjectCode' | 'subjectName' | 'practiceHours' | 'category'>,
  available: ReadonlySet<string>,
  hasSharedSpace: boolean,
): string | null {
  // Activities go to the dome / activity yard when the college has one (see engine/scout.ts).
  if (s.category === 'activity' && hasSharedSpace) return null;
  if (CHINESE.test(s.subjectName) && available.has('lang_chinese')) return 'lang_chinese';
  if (isComputerSubject(s) && available.has('lab_com')) return 'lab_com';
  if (available.has('theory')) return 'theory';
  return null;
}

/**
 * Fill `requiredRoomTypeId` on subjects (in the given, already cloned context) that have none and whose offerings
 * name none. Returns how many subjects got a type.
 */
export function assignSubjectRoomTypes(ctx: ScheduleEvaluationContext): number {
  const typeById = new Map(ctx.roomTypes.map((t) => [t.id, t]));
  const idByCode = new Map<string, string>();
  for (const r of ctx.rooms) {
    const code = typeById.get(r.roomTypeId)?.code;
    if (code && !idByCode.has(code)) idByCode.set(code, r.roomTypeId);
  }
  if (idByCode.size === 0) return 0;
  const available = new Set(idByCode.keys());
  const hasSharedSpace = ctx.rooms.some((r) => r.allowMultiGroup);
  const typedBySubject = new Set(ctx.offerings.filter((o) => o.roomTypeId).map((o) => o.subjectId));

  let n = 0;
  for (const s of ctx.subjects) {
    if (s.requiredRoomTypeId || typedBySubject.has(s.id)) continue;
    const code = inferRoomTypeCode(s, available, hasSharedSpace);
    const id = code ? idByCode.get(code) : undefined;
    if (!id) continue;
    s.requiredRoomTypeId = id;
    n++;
  }
  return n;
}
