/**
 * Add teachers one at a time or from a CSV in the same layout as the 7-file `teacher.csv`
 * (teacher_code, full_name, department, max_weekly_periods, unavailable_slots[, position]).
 * An existing code is updated in place, so its timetable and account links stay attached.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client';
import { departments, staff } from '../db/schema';
import { parseSlotList } from './import';
import { csvTable } from './people.service';
import { invalidateWorkspaceCache } from './schedule-loader.service';

export const TeacherInput = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9._-]{2,20}$/, 'รหัสครูใช้ได้เฉพาะ A–Z 0–9 . _ - ยาว 2–20 ตัว'),
  fullName: z.string().trim().min(2, 'กรอกชื่อ-นามสกุล').max(150),
  departmentCode: z.string().trim().max(20).optional().default(''),
  position: z.string().trim().max(100).optional().default(''),
  maxWeeklyPeriods: z.coerce.number().int().min(1, 'ภาระสอนต้องอยู่ระหว่าง 1–60 คาบ').max(60, 'ภาระสอนต้องอยู่ระหว่าง 1–60 คาบ').optional().default(24),
  unavailableSlots: z.string().trim().max(500).optional().default(''),
});
export type TeacherRow = z.infer<typeof TeacherInput>;

/** Checks every row first (department exists, slots readable); writes nothing if any row is wrong. */
export async function upsertTeachers(rows: TeacherRow[]): Promise<{ added: number; updated: number }> {
  const [depts, existing] = await Promise.all([
    db.select({ id: departments.id, code: departments.code, name: departments.name }).from(departments),
    db.select({ id: staff.id, code: staff.employeeCode }).from(staff),
  ]);
  const deptId = new Map(depts.flatMap((d) => [[(d.code ?? '').toLowerCase(), d.id], [d.name.toLowerCase(), d.id]]));
  const seen = new Set<string>();
  const prepared = rows.map((r, n) => {
    const where = rows.length > 1 ? `แถว ${n + 2}: ` : '';
    if (seen.has(r.code)) throw new Error(`${where}รหัส ${r.code} ซ้ำในไฟล์`);
    seen.add(r.code);
    const departmentId = r.departmentCode ? deptId.get(r.departmentCode.toLowerCase()) : null;
    if (departmentId === undefined) throw new Error(`${where}ไม่พบแผนก ${r.departmentCode} (ใช้รหัสแผนก เช่น ${depts[0]?.code ?? 'IT'})`);
    const { slots, invalid } = parseSlotList(r.unavailableSlots);
    if (invalid.length) throw new Error(`${where}ช่วงเวลาไม่ว่างอ่านไม่ได้: ${invalid.join(' ')} (ใช้รูปแบบ วัน:คาบ เช่น 1:1;1:2)`);
    return {
      code: r.code,
      values: {
        fullName: r.fullName,
        departmentId,
        position: r.position || 'ครู',
        maxWeeklyPeriods: r.maxWeeklyPeriods,
        unavailableSlots: slots.length ? slots : null,
      },
    };
  });
  const ids = new Map(existing.map((s) => [s.code, s.id]));
  let added = 0;
  await db.transaction(async (tx) => {
    for (const p of prepared) {
      const id = ids.get(p.code);
      if (id) await tx.update(staff).set(p.values).where(eq(staff.id, id));
      else {
        added++;
        await tx.insert(staff).values({ id: randomUUID(), employeeCode: p.code, staffType: 'teacher', ...p.values } as never);
      }
    }
  });
  invalidateWorkspaceCache();
  return { added, updated: prepared.length - added };
}

export function parseTeacherCsv(csv: string): TeacherRow[] {
  const { col, rows } = csvTable(csv);
  const iCode = col('teacher_code', 'code', 'employee_code');
  const iName = col('full_name', 'name');
  if (iCode < 0 || iName < 0) throw new Error('หัวตารางต้องมี teacher_code,full_name (และ department,max_weekly_periods,unavailable_slots,position ถ้ามี)');
  if (rows.length > 2000) throw new Error('ไฟล์ใหญ่เกิน 2,000 แถว');
  const iDept = col('department', 'department_code');
  const iMax = col('max_weekly_periods');
  const iSlots = col('unavailable_slots');
  const iPos = col('position');
  return rows.map((c, n) => {
    const parsed = TeacherInput.safeParse({
      code: c[iCode],
      fullName: c[iName],
      departmentCode: iDept >= 0 ? c[iDept] : '',
      position: iPos >= 0 ? c[iPos] : '',
      maxWeeklyPeriods: iMax >= 0 && c[iMax] ? c[iMax] : undefined,
      unavailableSlots: iSlots >= 0 ? c[iSlots] : '',
    });
    if (!parsed.success) throw new Error(`แถว ${n + 2}: ${parsed.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง'}`);
    return parsed.data;
  });
}
