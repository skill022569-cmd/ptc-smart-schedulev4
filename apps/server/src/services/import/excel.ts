/**
 * The 7 import files as one Excel workbook (one sheet per file) and back, so data can be prepared in Excel.
 * Sheets are named "ชื่อไทย (key)"; on import a sheet is matched by that key, its bare key or its Thai name.
 * Two optional extra sheets hold the people directory (students, academic office), loaded after the commit.
 */
import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';
import { DATASET7_FILE_KEYS, type Dataset7FileKey } from '@ptc/shared';
import { detectDataset7FileKey } from './dataset7';
import { normalizeHeader } from './mapping';

export const SHEET_TH: Record<Dataset7FileKey, string> = {
  timeslot: 'คาบเรียนและเวลา',
  student_group: 'กลุ่มเรียน',
  register: 'การลงทะเบียนเรียน',
  subject: 'รายวิชา',
  teacher: 'ครูผู้สอน',
  teach: 'ครูที่สอนแต่ละวิชา',
  room: 'ห้องเรียน',
};

/** Optional people-directory sheets (not part of the 7 scheduling files). */
export const PEOPLE_SHEET_TH = { student: 'นักเรียน', academic: 'ฝ่ายวิชาการ' } as const;
export type PeopleSheetKey = keyof typeof PEOPLE_SHEET_TH;
const PEOPLE_KEYS = Object.keys(PEOPLE_SHEET_TH) as PeopleSheetKey[];

const csvCell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

function addCsvSheet(wb: ExcelJS.Workbook, title: string, text: string): number {
  const rows = parse(text.replace(/^﻿/, ''), { skip_empty_lines: true, relax_column_count: true }) as string[][];
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
  for (const r of rows) ws.addRow(r.map(String));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF84181C' } };
  ws.columns.forEach((c, i) => {
    c.numFmt = '@';
    c.width = Math.min(40, Math.max(10, ...rows.slice(0, 200).map((r) => (r[i] ?? '').length + 2)));
  });
  return rows.length - 1;
}

/** CSV text per file → .xlsx (every cell as text, so codes such as 001 keep their zeros). */
export async function dataset7ToXlsx(
  files: Partial<Record<string, string>>,
  people: Partial<Record<PeopleSheetKey, string>> = {},
  /** Read-only sheets (e.g. the timetable in a backup), skipped when the workbook is imported again. */
  extra: Array<[title: string, csv: string]> = [],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PTC Smart Schedule';
  const guide = wb.addWorksheet('คำอธิบาย');
  guide.columns = [{ width: 28 }, { width: 26 }, { width: 12 }];
  guide.addRow(['ชีต', 'ไฟล์ CSV', 'จำนวนแถว']).font = { bold: true };
  for (const key of DATASET7_FILE_KEYS) {
    const text = files[key] ?? files[`${key}.csv`];
    if (!text) continue;
    const title = `${SHEET_TH[key]} (${key})`;
    guide.addRow([title, `${key}.csv`, addCsvSheet(wb, title, text)]);
  }
  for (const key of PEOPLE_KEYS) {
    const text = people[key];
    if (!text) continue;
    const title = `${PEOPLE_SHEET_TH[key]} (${key})`;
    guide.addRow([title, 'รายชื่อ (ไม่ใช้จัดตาราง)', addCsvSheet(wb, title, text)]);
  }
  for (const [title, text] of extra) guide.addRow([title, 'ดูอย่างเดียว (ไม่นำเข้า)', addCsvSheet(wb, title, text)]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const parenKey = (name: string) => /\(([a-z_]+)\)\s*$/.exec(name.trim().toLowerCase())?.[1];

const keyOfSheet = (name: string): Dataset7FileKey | undefined => {
  const n = name.trim().toLowerCase();
  const inParens = parenKey(name);
  return (
    DATASET7_FILE_KEYS.find((k) => k === inParens || k === n || `${k}.csv` === n || SHEET_TH[k] === name.trim()) ??
    // Same names a CSV file may have: groups, subjects, timeslots, group_subjects, teacher_subjects …
    detectDataset7FileKey(name) ??
    undefined
  );
};

/**
 * A sheet whose name is not known is matched by its header row (the columns of the competition files),
 * e.g. group_id + subject_id = register, teacher_id + subject_id = teach.
 */
export const keyOfHeaders = (headers: string[]): Dataset7FileKey | undefined => {
  // group_code / subject_code / teacher_code / room_code count as the *_id column.
  const h = new Set(headers.map((x) => normalizeHeader(x).replace(/^(group|subject|teacher|room)code$/, '$1id')).filter(Boolean));
  const has = (...cols: string[]) => cols.every((c) => h.has(c));
  if (has('timeslotid') || has('day', 'period', 'starttime')) return 'timeslot';
  // register = group + subject with hours / periods; teach = teacher + subject (a group column is optional).
  const registerCols = ['theoryhours', 'practicehours', 'periodsperweek', 'credit', 'credits', 'offeringcode'].some((c) => h.has(c));
  if (has('groupid', 'subjectid') && (registerCols || !h.has('teacherid'))) return 'register';
  if (has('teacherid', 'subjectid')) return 'teach';
  if (has('teacherid') && (h.has('teachername') || h.has('fullname') || h.has('name'))) return 'teacher';
  if (has('roomid')) return 'room';
  if (has('subjectid') && (h.has('subjectname') || h.has('theoryhours'))) return 'subject';
  if (has('groupid')) return 'student_group';
  return undefined;
};

const keyOfPeopleSheet = (name: string): PeopleSheetKey | undefined => {
  const n = name.trim().toLowerCase();
  const inParens = parenKey(name);
  return PEOPLE_KEYS.find((k) => k === inParens || k === n || PEOPLE_SHEET_TH[k] === name.trim());
};

/** .xlsx → CSV text per file it contains, plus the optional people sheets (other sheets are ignored). */
export async function xlsxToDataset7(
  data: Buffer,
): Promise<{ files: Partial<Record<Dataset7FileKey, string>>; people: Partial<Record<PeopleSheetKey, string>>; ignored: string[] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new Error('อ่านไฟล์ Excel ไม่ได้ — ต้องเป็นไฟล์ .xlsx');
  }
  const files: Partial<Record<Dataset7FileKey, string>> = {};
  const people: Partial<Record<PeopleSheetKey, string>> = {};
  const ignored: string[] = [];
  wb.eachSheet((ws) => {
    // The guide and the read-only timetable of a backup are never data.
    if (ws.name === 'คำอธิบาย' || ws.name.trim().endsWith('(output)')) return;
    const width = ws.getRow(1).cellCount;
    const headers = Array.from({ length: width }, (_, i) => ws.getRow(1).getCell(i + 1).text.trim());
    const personKey0 = keyOfPeopleSheet(ws.name);
    let key = keyOfSheet(ws.name) ?? (personKey0 ? undefined : keyOfHeaders(headers));
    if (key && files[key]) key = undefined; // the first sheet of a kind wins
    const personKey = key ? undefined : personKey0;
    if (!key && !personKey) {
      ignored.push(ws.name);
      return;
    }
    const lines: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells = Array.from({ length: width }, (_, i) => row.getCell(i + 1).text.trim());
      if (cells.some(Boolean)) lines.push(cells.map(csvCell).join(','));
    });
    if (lines.length === 0) return;
    if (key) files[key] = `${lines.join('\n')}\n`;
    else if (personKey) people[personKey] = `${lines.join('\n')}\n`;
  });
  if (Object.keys(files).length === 0) {
    throw new Error(`ไม่พบชีตข้อมูลในไฟล์ — ตั้งชื่อชีตเป็น ${DATASET7_FILE_KEYS.join(', ')}`);
  }
  return { files, people, ignored };
}

/**
 * One people list from an .xlsx (staff-list page): the sheet named for `kind` (teacher / student / academic,
 * by key or Thai name), else the first sheet that is not the guide. Every cell is read as text.
 */
export async function xlsxSheetToCsv(data: Buffer, kind: 'teacher' | PeopleSheetKey): Promise<{ csv: string; sheet: string }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new Error('อ่านไฟล์ Excel ไม่ได้ — ต้องเป็นไฟล์ .xlsx');
  }
  const sheets = wb.worksheets.filter((ws) => ws.name !== 'คำอธิบาย');
  const ws =
    sheets.find((s) => (kind === 'teacher' ? keyOfSheet(s.name) === 'teacher' : keyOfPeopleSheet(s.name) === kind)) ?? sheets[0];
  if (!ws) throw new Error('ไม่พบชีตข้อมูลในไฟล์ Excel');
  const width = ws.getRow(1).cellCount;
  const lines: string[] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells = Array.from({ length: width }, (_, i) => row.getCell(i + 1).text.trim());
    if (cells.some(Boolean)) lines.push(cells.map(csvCell).join(','));
  });
  if (lines.length < 2) throw new Error(`ชีต "${ws.name}" ไม่มีข้อมูล (ต้องมีหัวตารางและอย่างน้อย 1 แถว)`);
  return { csv: `${lines.join('\n')}\n`, sheet: ws.name };
}
