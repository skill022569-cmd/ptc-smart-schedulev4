import { readFileSync } from 'node:fs';
import path from 'node:path';
import ExcelJS from '../apps/server/node_modules/exceljs'; // exceljs is a server dependency
import { describe, expect, it } from 'vitest';
import type { ScenarioDataset } from '../packages/shared/src';
import { scenarioToDataset7Files } from '../apps/server/src/db/scenario-builder';
import { parseDataset7, validateDataset7 } from '../apps/server/src/services/import';
import { dataset7ToXlsx, xlsxToDataset7 } from '../apps/server/src/services/import/excel';

const q01 = JSON.parse(readFileSync(path.resolve('scenarios', 'Q01.json'), 'utf8')) as ScenarioDataset;
const rowsOf = (csv: string) => csv.trim().split(String.fromCharCode(10)).length - 1;

describe('7 import files as one Excel workbook', () => {
  it('round-trips the sample: same rows per file and it still passes the data check', async () => {
    const files = scenarioToDataset7Files(q01) as Record<string, string>;
    const back = await xlsxToDataset7(await dataset7ToXlsx(files));
    expect(back.ignored).toEqual([]);
    for (const [k, v] of Object.entries(files)) expect(rowsOf(back.files[k as keyof typeof back.files]!)).toBe(rowsOf(v));
    expect(validateDataset7(parseDataset7(back.files)).valid).toBe(true);
  });

  it('accepts a workbook whose sheets are named by the bare file key, and says when none match', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('room');
    ws.addRow(['room_code', 'room_name', 'building', 'capacity', 'room_type']);
    ws.addRow(['1-101', 'ห้อง, ทฤษฎี', '1', 40, 'theory']);
    wb.addWorksheet('Sheet9').addRow(['x']);
    const out = await xlsxToDataset7(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(out.files.room).toContain('"ห้อง, ทฤษฎี"');
    expect(out.files.room).toContain(',40,');
    expect(out.ignored).toEqual(['Sheet9']);
    const empty = new ExcelJS.Workbook();
    empty.addWorksheet('Sheet1').addRow(['a']);
    await expect(xlsxToDataset7(Buffer.from(await empty.xlsx.writeBuffer()))).rejects.toThrow(/ชื่อชีต/);
  });
});
