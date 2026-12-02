/**
 * Builds the downloadable demo workbook of a mid-size college (`demo-data/ptc-demo-college.xlsx`):
 * the 7 scheduling sheets + students + academic office, with Thai department names and every division
 * of staff (executives, academic office, support staff, teachers). Import it on the import page.
 * Usage: pnpm.cmd --filter @ptc/server gen:demo-workbook
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { dataset7ToXlsx } from '../services/import/excel';
import { resolveProjectFile } from './env';
import { buildMidCollege, createRng, MID_COLLEGE_DEPARTMENTS, personName, scenarioToDataset7Files } from './scenario-builder';

/** Department code → the Thai division name written in the workbook. */
const DEPT_TH: Record<string, string> = {
  ACC: 'การบัญชี',
  AUTO: 'ช่างยนต์',
  BCT: 'คอมพิวเตอร์ธุรกิจ',
  ELEC: 'ช่างไฟฟ้ากำลัง',
  WELD: 'ช่างเชื่อมโลหะ',
  GEN: 'สามัญสัมพันธ์',
};

/** Non-teaching staff: no teach rows, so they appear in the staff list but are never scheduled. */
const OFFICE_STAFF: Array<{ code: string; dept: string; position: string; academic?: boolean }> = [
  { code: 'D001', dept: 'ฝ่ายบริหาร', position: 'ผู้อำนวยการวิทยาลัยการอาชีพโพนทอง' },
  { code: 'D002', dept: 'ฝ่ายบริหาร', position: 'รองผู้อำนวยการฝ่ายวิชาการ' },
  { code: 'D003', dept: 'ฝ่ายบริหาร', position: 'รองผู้อำนวยการฝ่ายบริหารทรัพยากร' },
  { code: 'D004', dept: 'ฝ่ายบริหาร', position: 'รองผู้อำนวยการฝ่ายแผนงานและความร่วมมือ' },
  { code: 'D005', dept: 'ฝ่ายบริหาร', position: 'รองผู้อำนวยการฝ่ายพัฒนากิจการนักเรียนนักศึกษา' },
  { code: 'A001', dept: 'ฝ่ายวิชาการ', position: 'หัวหน้างานพัฒนาหลักสูตรการเรียนการสอน', academic: true },
  { code: 'A002', dept: 'ฝ่ายวิชาการ', position: 'หัวหน้างานวัดผลและประเมินผล', academic: true },
  { code: 'A003', dept: 'ฝ่ายวิชาการ', position: 'เจ้าหน้าที่งานทะเบียน', academic: true },
  { code: 'A004', dept: 'ฝ่ายวิชาการ', position: 'หัวหน้างานวิทยบริการและห้องสมุด', academic: true },
  { code: 'S001', dept: 'ฝ่ายบริหารทรัพยากร', position: 'เจ้าหน้าที่งานบุคลากร' },
  { code: 'S002', dept: 'ฝ่ายบริหารทรัพยากร', position: 'เจ้าหน้าที่งานการเงิน' },
  { code: 'S003', dept: 'ฝ่ายบริหารทรัพยากร', position: 'เจ้าหน้าที่งานพัสดุ' },
];

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows: string[][]) => `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`;
const readCsv = (text: string) => parse(text, { skip_empty_lines: true, relax_column_count: true }) as string[][];

/** Replace department codes in one column by their Thai division names. */
function thaiDepartments(text: string, column = 'department'): string {
  const [header, ...rows] = readCsv(text);
  const i = header!.indexOf(column);
  return toCsv([header!, ...rows.map((r) => r.map((v, j) => (j === i ? (DEPT_TH[v] ?? v) : v)))]);
}

export async function buildDemoWorkbook(): Promise<{ buffer: Buffer; counts: Record<string, number> }> {
  const q = buildMidCollege();
  const files = scenarioToDataset7Files(q);
  files.student_group = thaiDepartments(files.student_group);
  // The 7 files have no activity blocks: keep Wednesday 7–8 as normal periods so homeroom/scouts still fit.
  files.timeslot = files.timeslot.replace(/,break\n/g, ',class\n');

  const rng = createRng(0x7f4a7c15);
  const office = OFFICE_STAFF.map((p) => ({ ...p, name: personName(rng, true) }));
  const [tHeader, ...tRows] = readCsv(thaiDepartments(files.teacher));
  files.teacher = toCsv([
    tHeader!,
    ...office.map((p) => [p.code, p.name, p.dept, '', '', p.position]),
    ...tRows,
  ]);

  const groupCode = new Map(q.tables.student_groups.map((g) => [g.id, g.groupCode]));
  const students = toCsv([['student_code', 'full_name', 'group_code'], ...q.tables.students.map((s) => [s.studentCode, s.fullName, groupCode.get(s.groupId) ?? ''])]);
  const academic = toCsv([['code', 'full_name', 'position'], ...office.filter((p) => p.academic).map((p) => [p.code, p.name, p.position])]);

  const buffer = await dataset7ToXlsx(files, { student: students, academic });
  return {
    buffer,
    counts: {
      departments: MID_COLLEGE_DEPARTMENTS.length + 1,
      staff: q.tables.staff.length + office.length,
      teachers: q.tables.staff.length,
      groups: q.tables.student_groups.length,
      students: q.tables.students.length,
      rooms: q.tables.rooms.length,
      subjects: q.tables.subjects.length,
      offerings: q.tables.course_offerings.length,
    },
  };
}

async function main(): Promise<void> {
  const { buffer, counts } = await buildDemoWorkbook();
  // demo-data/ for the repo, and the web app's public/downloads/ so the import page can link to it.
  for (const out of [resolveProjectFile('demo-data', 'ptc-demo-college.xlsx'), resolveProjectFile('apps', 'web', 'public', 'downloads', 'ptc-demo-college.xlsx')]) {
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, buffer);
    console.log(`✔ ${out}`);
  }
  console.log(counts);
}

if (process.argv[1] && /generate-demo-workbook/.test(process.argv[1])) {
  main().catch((err) => {
    console.error('✖ demo workbook failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
