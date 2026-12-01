/**
 * The 7 import files as one Excel workbook (one sheet per file) and back, so data can be prepared in Excel.
 * Sheets are named "ชื่อไทย (key)"; on import a sheet is matched by that key, its bare key or its Thai name.
 */
import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';
import { DATASET7_FILE_KEYS, type Dataset7FileKey } from '@ptc/shared';

export const SHEET_TH: Record<Dataset7FileKey, string> = {
  timeslot: 'คาบเรียนและเวลา',
  student_group: 'กลุ่มเรียน',
  register: 'การลงทะเบียนเรียน',
  subject: 'รายวิชา',
  teacher: 'ครูผู้สอน',
  teach: 'ครูที่สอนแต่ละวิชา',
  room: 'ห้องเรียน',
};

const csvCell = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV text per file → .xlsx (every cell as text, so codes such as 001 keep their zeros). */
export async function dataset7ToXlsx(files: Partial<Record<string, string>>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PTC Smart Schedule';
  const guide = wb.addWorksheet('คำอธิบาย');
  guide.columns = [{ width: 28 }, { width: 18 }, { width: 12 }];
  guide.addRow(['ชีต', 'ไฟล์ CSV', 'จำนวนแถว']).font = { bold: true };
  for (const key of DATASET7_FILE_KEYS) {
    const text = files[key] ?? files[`${key}.csv`];
    if (!text) continue;
    const rows = parse(text.replace(/^﻿/, ''), { skip_empty_lines: true, relax_column_count: true }) as string[][];
    const ws = wb.addWorksheet(`${SHEET_TH[key]} (${key})`, { views: [{ state: 'frozen', ySplit: 1 }] });
    for (const r of rows) ws.addRow(r.map(String));
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF84181C' } };
    ws.columns.forEach((c, i) => {
      c.numFmt = '@';
      c.width = Math.min(40, Math.max(10, ...rows.slice(0, 200).map((r) => (r[i] ?? '').length + 2)));
    });
    guide.addRow([`${SHEET_TH[key]} (${key})`, `${key}.csv`, rows.length - 1]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const keyOfSheet = (name: string): Dataset7FileKey | undefined => {
  const n = name.trim().toLowerCase();
  const inParens = /\(([a-z_]+)\)\s*$/.exec(n)?.[1];
  return DATASET7_FILE_KEYS.find((k) => k === inParens || k === n || `${k}.csv` === n || SHEET_TH[k] === name.trim());
};

/** .xlsx → CSV text per file it contains (other sheets are ignored). */
export async function xlsxToDataset7(data: Buffer): Promise<{ files: Partial<Record<Dataset7FileKey, string>>; ignored: string[] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new Error('อ่านไฟล์ Excel ไม่ได้ — ต้องเป็นไฟล์ .xlsx');
  }
  const files: Partial<Record<Dataset7FileKey, string>> = {};
  const ignored: string[] = [];
  wb.eachSheet((ws) => {
    const key = keyOfSheet(ws.name);
    if (!key) {
      if (ws.name !== 'คำอธิบาย') ignored.push(ws.name);
      return;
    }
    const width = ws.getRow(1).cellCount;
    const lines: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells = Array.from({ length: width }, (_, i) => row.getCell(i + 1).text.trim());
      if (cells.some(Boolean)) lines.push(cells.map(csvCell).join(','));
    });
    if (lines.length > 0) files[key] = `${lines.join('\n')}\n`;
  });
  if (Object.keys(files).length === 0) {
    throw new Error(`ไม่พบชีตข้อมูลในไฟล์ — ตั้งชื่อชีตเป็น ${DATASET7_FILE_KEYS.join(', ')} (ดาวน์โหลดไฟล์ Excel ตัวอย่างไปแก้ได้)`);
  }
  return { files, ignored };
}
