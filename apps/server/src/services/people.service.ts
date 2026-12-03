/**
 * People who are not in the 7-file teaching data (students, ฝ่ายวิชาการ), self-registration with admin approval,
 * and account ↔ person links. Everything is keyed by code (student code / employee code), not by the ids of
 * the scheduling tables, because a 7-file re-import recreates groups and staff with new ids.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import type { AccountRole } from '@ptc/shared';
import { db, pool } from '../db/client';
import { accounts, auditLogs, staff, studentGroups } from '../db/schema';
import { hashPassword } from '../lib/password';
import { MIN_PASSWORD, RETIRED_USERNAMES, USERNAME_RULE } from './accounts.service';
import { matchStaffCode, type PersonSource } from './people-sync';

let ensured: Promise<unknown> | null = null;
export const ensurePeopleTables = () =>
  (ensured ??= Promise.all([
    pool.query(`CREATE TABLE IF NOT EXISTS people_directory (
      code VARCHAR(20) NOT NULL PRIMARY KEY,
      kind VARCHAR(10) NOT NULL,
      full_name VARCHAR(150) NOT NULL,
      group_code VARCHAR(30) NULL,
      position VARCHAR(100) NULL,
      source VARCHAR(10) NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) DEFAULT CHARSET=utf8mb4`),
    pool.query(`CREATE TABLE IF NOT EXISTS account_links (
      account_id VARCHAR(36) NOT NULL PRIMARY KEY,
      person_code VARCHAR(20) NOT NULL
    ) DEFAULT CHARSET=utf8mb4`),
    pool.query(`CREATE TABLE IF NOT EXISTS registration_requests (
      id VARCHAR(36) NOT NULL PRIMARY KEY,
      role VARCHAR(12) NOT NULL,
      username VARCHAR(30) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      full_name VARCHAR(150) NOT NULL,
      person_code VARCHAR(20) NULL,
      group_code VARCHAR(30) NULL,
      status VARCHAR(10) NOT NULL DEFAULT 'pending',
      decided_by VARCHAR(36) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decided_at TIMESTAMP NULL
    ) DEFAULT CHARSET=utf8mb4`),
  ])
    .then(addSourceColumn)
    .catch((e) => {
      ensured = null;
      throw e;
    }));

/**
 * Where a directory row came from (import / manual / register), so a new 7-file import removes only what an
 * earlier import brought in. Tables created before this column get it here (1060 = it is already there).
 */
async function addSourceColumn(): Promise<void> {
  try {
    await pool.query('ALTER TABLE people_directory ADD COLUMN source VARCHAR(10) NULL');
  } catch (e) {
    if ((e as { errno?: number }).errno !== 1060) throw e;
  }
}

/** A row keeps the stronger source: a self-registration stays one, and an import never turns a hand-added row into an imported one. */
const SOURCE_ON_UPDATE = `source = CASE WHEN source = 'register' THEN source WHEN source = 'manual' AND VALUES(source) = 'import' THEN source ELSE VALUES(source) END`;

export type DirectoryKind = 'student' | 'academic';
export interface DirectoryEntry {
  code: string;
  kind: DirectoryKind;
  fullName: string;
  groupCode: string | null;
  position: string | null;
}
const toEntry = (r: RowDataPacket): DirectoryEntry => ({
  code: String(r.code),
  kind: r.kind as DirectoryKind,
  fullName: String(r.full_name),
  groupCode: r.group_code ?? null,
  position: r.position ?? null,
});

export async function listDirectory(kind: DirectoryKind): Promise<DirectoryEntry[]> {
  await ensurePeopleTables();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM people_directory WHERE kind = ? ORDER BY group_code, code', [kind]);
  return rows.map(toEntry);
}

export async function findPerson(code: string): Promise<DirectoryEntry | null> {
  await ensurePeopleTables();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM people_directory WHERE code = ?', [code]);
  return rows[0] ? toEntry(rows[0]) : null;
}

export const DirectoryInput = z.object({
  code: z.string().trim().min(3).max(20).regex(/^[A-Za-z0-9._-]+$/, 'รหัสใช้ได้เฉพาะ A–Z 0–9 . _ -'),
  kind: z.enum(['student', 'academic']),
  fullName: z.string().trim().min(2).max(150),
  groupCode: z.string().trim().max(30).nullable().optional(),
  position: z.string().trim().max(100).nullable().optional(),
});

export async function upsertPerson(input: z.infer<typeof DirectoryInput>, source: PersonSource = 'manual'): Promise<void> {
  await ensurePeopleTables();
  if (input.kind === 'student') {
    if (!input.groupCode) throw new Error('นักเรียนต้องมีกลุ่มเรียน');
    const [g] = await db.select({ id: studentGroups.id }).from(studentGroups).where(eq(studentGroups.groupCode, input.groupCode)).limit(1);
    if (!g) throw new Error('ไม่พบกลุ่มเรียนนี้');
  }
  await pool.query(
    `INSERT INTO people_directory (code, kind, full_name, group_code, position, source) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE kind = VALUES(kind), full_name = VALUES(full_name), group_code = VALUES(group_code), position = VALUES(position), ${SOURCE_ON_UPDATE}`,
    [input.code, input.kind, input.fullName, input.kind === 'student' ? input.groupCode : null, input.position ?? null, source],
  );
}

/** Admin removes one student / ฝ่ายวิชาการ row; the row is kept in audit_logs. Accounts linked to the code stay. */
export async function deletePerson(code: string, actorId: string): Promise<void> {
  await ensurePeopleTables();
  const [[row]] = await pool.query<RowDataPacket[]>('SELECT * FROM people_directory WHERE code = ?', [code]);
  if (!row) throw new Error('ไม่พบรหัสนี้');
  await pool.query('DELETE FROM people_directory WHERE code = ?', [code]);
  await db.insert(auditLogs).values({
    id: randomUUID(),
    accountId: actorId.slice(0, 36),
    action: 'delete_person',
    entity: 'people_directory',
    entityId: code.slice(0, 36),
    beforeData: { ...toEntry(row), source: row.source ?? null },
    afterData: null,
  } as never);
}

/** Admin removes several students / ฝ่ายวิชาการ of one kind at once; each removed row is kept in audit_logs. */
export async function deletePeople(kind: DirectoryKind, codes: string[], actorId: string): Promise<{ deleted: number }> {
  await ensurePeopleTables();
  const wanted = [...new Set(codes.map((c) => c.trim()).filter(Boolean))];
  if (wanted.length === 0) throw new Error('ไม่ได้เลือกรายชื่อ');
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM people_directory WHERE kind = ? AND code IN (?)', [kind, wanted]);
  if (rows.length === 0) throw new Error('ไม่พบรหัสที่เลือก');
  const found = rows.map((r) => String(r.code));
  await pool.query('DELETE FROM people_directory WHERE kind = ? AND code IN (?)', [kind, found]);
  for (let i = 0; i < rows.length; i += 500) {
    await db.insert(auditLogs).values(
      rows.slice(i, i + 500).map((row) => ({
        id: randomUUID(),
        accountId: actorId.slice(0, 36),
        action: 'delete_person',
        entity: 'people_directory',
        entityId: String(row.code).slice(0, 36),
        beforeData: { ...toEntry(row), source: row.source ?? null },
        afterData: null,
      })) as never,
    );
  }
  return { deleted: rows.length };
}

/** A simple CSV (no quoted commas, as the sample files): `col(...names)` finds a header, `rows` are trimmed cells. */
export function csvTable(csv: string) {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const head = (lines.shift() ?? '').split(',').map((h) => h.trim().toLowerCase());
  return {
    col: (...names: string[]) => head.findIndex((h) => names.includes(h)),
    rows: lines.map((l) => l.split(',').map((x) => x.trim())),
  };
}

/**
 * Bulk add/update from a CSV (student_code|code, full_name, group_code | position). Every row is checked first;
 * nothing is written if any row is wrong, so a bad file cannot half-load.
 */
export async function importDirectory(kind: DirectoryKind, csv: string, source: PersonSource = 'manual'): Promise<{ count: number }> {
  await ensurePeopleTables();
  const { col, rows: lines } = csvTable(csv);
  const iCode = col('student_code', 'code', 'staff_code');
  const iName = col('full_name', 'name');
  const iExtra = kind === 'student' ? col('group_code') : col('position');
  if (iCode < 0 || iName < 0 || iExtra < 0) throw new Error(kind === 'student' ? 'หัวตารางต้องมี student_code,full_name,group_code' : 'หัวตารางต้องมี code,full_name,position');
  if (lines.length > 5000) throw new Error('ไฟล์ใหญ่เกิน 5,000 แถว');
  const groups = new Set((await db.select({ code: studentGroups.groupCode }).from(studentGroups)).map((g) => g.code));
  const rows = lines.map((c, n) => {
    const parsed = DirectoryInput.safeParse({
      code: c[iCode],
      kind,
      fullName: c[iName],
      groupCode: kind === 'student' ? c[iExtra] : null,
      position: kind === 'academic' ? c[iExtra] || 'ฝ่ายวิชาการ' : null,
    });
    if (!parsed.success) throw new Error(`แถว ${n + 2}: ${parsed.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง'}`);
    if (kind === 'student' && !groups.has(parsed.data.groupCode ?? '')) throw new Error(`แถว ${n + 2}: ไม่พบกลุ่มเรียน ${parsed.data.groupCode}`);
    return [parsed.data.code, kind, parsed.data.fullName, parsed.data.groupCode ?? null, parsed.data.position ?? null, source];
  });
  for (let i = 0; i < rows.length; i += 500) {
    await pool.query(
      `INSERT INTO people_directory (code, kind, full_name, group_code, position, source) VALUES ?
       ON DUPLICATE KEY UPDATE kind = VALUES(kind), full_name = VALUES(full_name), group_code = VALUES(group_code), position = VALUES(position), ${SOURCE_ON_UPDATE}`,
      [rows.slice(i, i + 500)],
    );
  }
  return { count: rows.length };
}

export async function linkAccount(accountId: string, personCode: string): Promise<void> {
  await ensurePeopleTables();
  await pool.query('INSERT INTO account_links (account_id, person_code) VALUES (?, ?) ON DUPLICATE KEY UPDATE person_code = VALUES(person_code)', [
    accountId,
    personCode,
  ]);
}

export async function linkedCode(accountId: string): Promise<string | null> {
  await ensurePeopleTables();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT person_code FROM account_links WHERE account_id = ?', [accountId]);
  return rows[0] ? String(rows[0].person_code) : null;
}

export async function listLinks(): Promise<Map<string, string>> {
  await ensurePeopleTables();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT account_id, person_code FROM account_links');
  return new Map(rows.map((r) => [String(r.account_id), String(r.person_code)]));
}

/**
 * At login: point the account at today's staff row (teachers) or its student code (students), since a
 * re-import gives staff new ids. Returns the values to put in the token.
 */
export async function resolveLinks(acc: { id: string; role: string; staffId: string | null; studentId: string | null }) {
  const code = await linkedCode(acc.id);
  if (!code) return { staffId: acc.staffId, studentId: acc.studentId };
  if (acc.role === 'student') {
    if (acc.studentId !== code) await db.update(accounts).set({ studentId: code }).where(eq(accounts.id, acc.id));
    return { staffId: null, studentId: code };
  }
  // Same matching as the import sync (T001 → T01), so a login does not undo the link the import made.
  const all = await db.select({ id: staff.id, code: staff.employeeCode }).from(staff);
  const matched = matchStaffCode(code, all.map((s) => s.code));
  const staffId = all.find((s) => s.code === matched)?.id ?? null;
  if (staffId !== acc.staffId) await db.update(accounts).set({ staffId }).where(eq(accounts.id, acc.id));
  return { staffId, studentId: null };
}

// ---- self-registration (approved by an admin) ----
export const RegisterInput = z.object({
  role: z.enum(['teacher', 'student', 'scheduler']),
  username: z.string().trim().toLowerCase().regex(USERNAME_RULE, 'ชื่อผู้ใช้ใช้ได้เฉพาะ a–z 0–9 . _ - ยาว 3–30 ตัว'),
  password: z.string().min(MIN_PASSWORD, `รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัว`).max(100),
  fullName: z.string().trim().min(2, 'กรอกชื่อ-นามสกุล').max(150),
  personCode: z.string().trim().max(20).optional().default(''),
  groupCode: z.string().trim().max(30).optional().default(''),
});

export async function register(input: z.infer<typeof RegisterInput>): Promise<void> {
  await ensurePeopleTables();
  if (RETIRED_USERNAMES.includes(input.username)) throw new Error('ชื่อผู้ใช้นี้สงวนไว้ เลือกชื่ออื่น');
  const [taken] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.username, input.username)).limit(1);
  const [[pending]] = await pool.query<RowDataPacket[]>("SELECT id FROM registration_requests WHERE username = ? AND status = 'pending'", [input.username]);
  if (taken || pending) throw new Error('ชื่อผู้ใช้นี้ถูกใช้แล้ว');
  if (input.role === 'teacher') {
    if (!input.personCode) throw new Error('กรอกรหัสครู');
    const [s] = await db.select({ id: staff.id }).from(staff).where(eq(staff.employeeCode, input.personCode)).limit(1);
    if (!s) throw new Error('ไม่พบรหัสครูนี้ในข้อมูลวิทยาลัย');
  }
  if (input.role === 'student') {
    if (!/^[A-Za-z0-9._-]{3,20}$/.test(input.personCode)) throw new Error('กรอกรหัสนักเรียน (3–20 ตัว)');
    const [g] = await db.select({ id: studentGroups.id }).from(studentGroups).where(eq(studentGroups.groupCode, input.groupCode)).limit(1);
    if (!g) throw new Error('เลือกกลุ่มเรียน');
  }
  await pool.query(
    'INSERT INTO registration_requests (id, role, username, password_hash, full_name, person_code, group_code) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [randomUUID(), input.role, input.username, hashPassword(input.password), input.fullName, input.personCode || null, input.groupCode || null],
  );
}

export interface RegistrationView {
  id: string;
  role: AccountRole;
  username: string;
  fullName: string;
  personCode: string | null;
  groupCode: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string | null;
}
export async function listRegistrations(): Promise<RegistrationView[]> {
  await ensurePeopleTables();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM registration_requests ORDER BY created_at DESC LIMIT 200');
  return rows.map((r) => ({
    id: String(r.id),
    role: r.role,
    username: String(r.username),
    fullName: String(r.full_name),
    personCode: r.person_code ?? null,
    groupCode: r.group_code ?? null,
    status: r.status,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
  }));
}

/** Approve: create the account (password the person chose), link it, and add students / ฝ่ายวิชาการ to the directory. */
export async function decideRegistration(id: string, approve: boolean, actorId: string): Promise<void> {
  await ensurePeopleTables();
  const [[r]] = await pool.query<RowDataPacket[]>("SELECT * FROM registration_requests WHERE id = ? AND status = 'pending'", [id]);
  if (!r) throw new Error('ไม่พบคำขอนี้ หรือถูกตัดสินแล้ว');
  if (approve) {
    const [taken] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.username, String(r.username))).limit(1);
    if (taken) throw new Error('ชื่อผู้ใช้นี้ถูกใช้แล้ว');
    const accountId = randomUUID();
    let code: string | null = r.person_code ?? null;
    let staffId: string | null = null;
    if (r.role === 'teacher' && code) {
      const [s] = await db.select({ id: staff.id }).from(staff).where(eq(staff.employeeCode, code)).limit(1);
      staffId = s?.id ?? null;
    }
    if (r.role === 'student') await upsertPerson({ code: code!, kind: 'student', fullName: String(r.full_name), groupCode: r.group_code }, 'register');
    if (r.role === 'scheduler') {
      code = code || `AC-${accountId.slice(0, 6).toUpperCase()}`;
      await upsertPerson({ code, kind: 'academic', fullName: String(r.full_name), position: 'ฝ่ายวิชาการ' }, 'register');
    }
    await db.insert(accounts).values({
      id: accountId,
      username: String(r.username),
      passwordHash: String(r.password_hash),
      role: r.role,
      staffId,
      studentId: r.role === 'student' ? code : null,
    } as never);
    if (code) await linkAccount(accountId, code);
  }
  await pool.query('UPDATE registration_requests SET status = ?, decided_by = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?', [
    approve ? 'approved' : 'rejected',
    actorId.slice(0, 36),
    id,
  ]);
}

/** Group codes open to the public registration form. */
export async function registerOptions(): Promise<{ groups: string[] }> {
  const rows = await db.select({ code: studentGroups.groupCode }).from(studentGroups);
  return { groups: rows.map((r) => r.code).sort() };
}
