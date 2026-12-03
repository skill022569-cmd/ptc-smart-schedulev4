import { readFileSync } from 'node:fs';
import path from 'node:path';
import ExcelJS from '../apps/server/node_modules/exceljs'; // exceljs is a server dependency
import { describe, expect, it } from 'vitest';
import { createEvaluationContext, type ScenarioDataset } from '../packages/shared/src';
import { contextToDataset7Files, scenarioToDataset7Files } from '../apps/server/src/db/scenario-builder';
import { buildDataset7Tables } from '../apps/server/src/services/import/to-tables';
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

  it('reads a workbook with other sheet names (groups, group_subjects, teacher_subjects …) or none known, by name or headers', async () => {
    const files = scenarioToDataset7Files(q01) as Record<string, string>;
    const named: Record<string, string> = {
      timeslot: 'timeslots',
      student_group: 'groups',
      register: 'group_subjects',
      subject: 'subjects',
      teacher: 'teachers',
      teach: 'teacher_subjects',
      room: 'rooms',
    };
    const workbook = async (title: (key: string, i: number) => string) => {
      const wb = new ExcelJS.Workbook();
      Object.entries(files).forEach(([k, csv], i) => {
        const ws = wb.addWorksheet(title(k, i));
        for (const line of csv.trim().split(String.fromCharCode(10))) ws.addRow(line.split(','));
      });
      return xlsxToDataset7(Buffer.from(await wb.xlsx.writeBuffer()));
    };
    for (const out of [await workbook((k) => named[k]!), await workbook((_k, i) => `Sheet${i + 1}`)]) {
      expect(out.ignored).toEqual([]);
      expect(Object.keys(out.files).sort()).toEqual(Object.keys(files).sort());
      for (const [k, v] of Object.entries(files)) expect(rowsOf(out.files[k as keyof typeof out.files]!)).toBe(rowsOf(v));
    }
  });

  it('downloads the data in the system as the 7 files, which import again unchanged (backup + extra sheet too)', async () => {
    // "In the system" = the sample after it went through the import (as the database holds it).
    const inSystem = (files: Record<string, string>) =>
      contextToDataset7Files(createEvaluationContext(buildTables(files), { profileName: 'competition' })) as Record<string, string>;
    const out = inSystem(scenarioToDataset7Files(q01));
    expect(validateDataset7(parseDataset7(out)).valid).toBe(true);
    const again = inSystem(out);
    for (const [k, v] of Object.entries(out)) expect(rowsOf(again[k]!)).toBe(rowsOf(v));

    const students = ['student_code,full_name,group_code', '6901,นายตัวอย่าง ดี,G1'].join(String.fromCharCode(10));
    const timetable = ['group_id,period', 'G1,1'].join(String.fromCharCode(10));
    const back = await xlsxToDataset7(await dataset7ToXlsx(out, { student: students }, [['ตารางเรียน (output)', timetable]]));
    expect(back.ignored).toEqual([]);
    expect(back.people.student).toContain('6901');
    expect(Object.keys(back.files)).toHaveLength(7);
  });
});

function buildTables(files: Record<string, string>) {
  const t = buildDataset7Tables(parseDataset7(files), 'backup');
  return {
    terms: [t.term],
    time_slots: t.timeSlots,
    departments: t.departments,
    buildings: t.buildings,
    room_types: t.roomTypes,
    rooms: t.rooms,
    staff: t.staff,
    student_groups: t.studentGroups,
    subjects: t.subjects,
    course_offerings: t.offerings,
    offering_groups: t.offeringGroups,
    offering_teachers: t.offeringTeachers,
    teacher_subject_eligibility: t.eligibilities,
    constraint_configs: [],
  };
}
