/**
 * School-wide timetable policy: lunch period, activity periods (homeroom, scouts)
 * and Thai labels for room types. Shared by the solver, the validator and the UI.
 */
import type { RoomTypeCode, Subject } from './types';

/** Lunch is period 5 (12:00–13:00) for every student group, teacher and room. */
export const SCHOOL_LUNCH_PERIOD = 5;

export const HOMEROOM_SUBJECT_CODE = 'ACT-HR';
export const HOMEROOM_SUBJECT_NAME = 'กิจกรรมโฮมรูม';
export const SCOUT_SUBJECT_CODE = 'ACT-SC';
export const SCOUT_SUBJECT_NAME = 'กิจกรรมลูกเสือวิสามัญ';

/** Imported datasets may use their own code, so the Thai/English name also counts. */
export function isHomeroomSubject(s: Pick<Subject, 'subjectCode' | 'subjectName'> | null | undefined): boolean {
  if (!s) return false;
  return s.subjectCode === HOMEROOM_SUBJECT_CODE || /โฮมรูม|home\s*room/i.test(s.subjectName);
}

export function isScoutSubject(s: Pick<Subject, 'subjectCode' | 'subjectName'> | null | undefined): boolean {
  if (!s) return false;
  return s.subjectCode === SCOUT_SUBJECT_CODE || /ลูกเสือ/.test(s.subjectName);
}

/** Every year-1 group has scouts together in this one slot (Wednesday, last period 8: keeps periods 6–7 usable), locked so it never moves. */
export const SCOUT_SLOT = { day: 3, period: 8 } as const;

export const ROOM_TYPE_LABELS_TH: Record<RoomTypeCode, string> = {
  theory: 'ห้องเรียนทฤษฎี',
  lecture_hall: 'ห้องบรรยายรวม',
  lang_chinese: 'ห้องเรียนภาษาจีน',
  lab_com: 'ห้องปฏิบัติการคอมพิวเตอร์',
  lab_network: 'ห้องปฏิบัติการเครือข่าย',
  lab_ai: 'ห้องปฏิบัติการปัญญาประดิษฐ์',
  lab_graphic: 'ห้องปฏิบัติการกราฟิก',
  activity_yard: 'ลานกิจกรรม',
  dome: 'โดมอเนกประสงค์',
};

/** Thai label for a room-type code; unknown codes fall back to the code itself. */
export function roomTypeLabelTh(code: string): string {
  return (ROOM_TYPE_LABELS_TH as Record<string, string>)[code] ?? code;
}
