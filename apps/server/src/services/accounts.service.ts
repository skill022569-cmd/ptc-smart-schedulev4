import { createHash, randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type { AccountRole } from '@ptc/shared';
import { db } from '../db/client';
import { accounts, auditLogs, consentRecords, staff } from '../db/schema';
import { LOGIN_ACCOUNTS } from '../data/login-accounts';
import { hashPassword, verifyPassword } from '../lib/password';
import { matchStaffCode } from './people-sync';

/** Old demo logins whose passwords are published in the test datasets: removed and never accepted. */
export const RETIRED_USERNAMES: readonly string[] = ['scheduler', 'teacher', 'student', 'viewer'];

/** True when a hash uses the fixed demo salt of `username`, i.e. its password is published in the repo. */
const isDemoHash = (hash: string, username: string) =>
  hash.split('$')[4] === createHash('sha256').update(`ptc-smart-schedulev4|demo-salt|${username}`).digest().subarray(0, 16).toString('base64');

/**
 * Make sure the college logins exist. Existing accounts keep their password (an admin may have changed it);
 * only a published demo password is replaced. Teacher links are kept in step with the staff table.
 */
async function syncLoginAccounts(): Promise<void> {
  const retired = await db.select({ id: accounts.id }).from(accounts).where(inArray(accounts.username, [...RETIRED_USERNAMES]));
  if (retired.length > 0) {
    const ids = retired.map((r) => r.id);
    await db.delete(consentRecords).where(inArray(consentRecords.accountId, ids));
    await db.delete(accounts).where(inArray(accounts.id, ids));
  }
  const [staffRows, existing] = await Promise.all([
    db.select({ id: staff.id, code: staff.employeeCode }).from(staff),
    db.select().from(accounts).where(inArray(accounts.username, LOGIN_ACCOUNTS.map((a) => a.username))),
  ]);
  const staffCodes = staffRows.map((s) => s.code);
  for (const a of LOGIN_ACCOUNTS) {
    // Same matching as the import sync (e.g. t001 → T01 when the new teacher.csv numbers T01…).
    const code = matchStaffCode(a.staffCode, staffCodes);
    const staffId = staffRows.find((s) => s.code === code)?.id ?? null;
    const row = existing.find((e) => e.username === a.username);
    if (!row) {
      await db.insert(accounts).values({ id: randomUUID(), username: a.username, passwordHash: a.passwordHash, role: a.role, staffId, studentId: null } as never);
      continue;
    }
    const demo = isDemoHash(row.passwordHash, row.username);
    if (demo || row.staffId !== staffId) {
      await db
        .update(accounts)
        .set({ ...(demo ? { passwordHash: a.passwordHash, role: a.role } : {}), staffId })
        .where(eq(accounts.id, row.id));
    }
  }
}

let synced: Promise<void> | null = null;
/** Runs once per server instance (first login); a failure is retried on the next login. */
export const ensureLoginAccounts = (): Promise<void> =>
  (synced ??= syncLoginAccounts().catch((e) => {
    synced = null;
    throw e;
  }));

// ---- admin account management -------------------------------------------------------------------
export const USERNAME_RULE = /^[a-z0-9._-]{3,30}$/;
export const MIN_PASSWORD = 8;

export interface AccountView {
  id: string;
  username: string;
  role: AccountRole;
  staffCode: string | null;
  staffName: string | null;
  lastLoginAt: string | null;
}

export async function listAccounts(): Promise<AccountView[]> {
  const [rows, people] = await Promise.all([
    db.select().from(accounts),
    db.select({ id: staff.id, code: staff.employeeCode, name: staff.fullName }).from(staff),
  ]);
  return rows
    .map((r) => {
      const p = people.find((x) => x.id === r.staffId);
      return {
        id: r.id,
        username: r.username,
        role: r.role as AccountRole,
        staffCode: p?.code ?? null,
        staffName: p?.name ?? null,
        lastLoginAt: r.lastLoginAt ? String(r.lastLoginAt) : null,
      };
    })
    .sort((a, b) => a.username.localeCompare(b.username));
}

async function audit(actorId: string, action: string, entityId: string, after: Record<string, unknown>) {
  await db.insert(auditLogs).values({ id: randomUUID(), accountId: actorId.slice(0, 36), action, entity: 'accounts', entityId, beforeData: null, afterData: after });
}

export async function createAccount(
  actorId: string,
  input: { username: string; role: AccountRole; staffCode: string | null; password: string },
): Promise<AccountView> {
  const username = input.username.trim().toLowerCase();
  if (!USERNAME_RULE.test(username)) throw new Error('ชื่อผู้ใช้ใช้ได้เฉพาะ a–z 0–9 . _ - ยาว 3–30 ตัว');
  if (RETIRED_USERNAMES.includes(username)) throw new Error('ชื่อผู้ใช้นี้สงวนไว้ เลือกชื่ออื่น');
  if (input.password.length < MIN_PASSWORD) throw new Error(`รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัว`);
  const [dupe] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.username, username)).limit(1);
  if (dupe) throw new Error('มีชื่อผู้ใช้นี้อยู่แล้ว');
  let staffId: string | null = null;
  if (input.staffCode) {
    const [p] = await db.select({ id: staff.id }).from(staff).where(eq(staff.employeeCode, input.staffCode)).limit(1);
    if (!p) throw new Error('ไม่พบบุคลากรรหัสนี้');
    staffId = p.id;
  }
  const id = randomUUID();
  await db.insert(accounts).values({ id, username, passwordHash: hashPassword(input.password), role: input.role, staffId, studentId: null } as never);
  await audit(actorId, 'create_account', id, { username, role: input.role, staffCode: input.staffCode });
  return (await listAccounts()).find((a) => a.id === id)!;
}

export async function setAccountPassword(actorId: string, accountId: string, password: string): Promise<void> {
  if (password.length < MIN_PASSWORD) throw new Error(`รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัว`);
  const [row] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).limit(1);
  if (!row) throw new Error('ไม่พบบัญชีนี้');
  await db.update(accounts).set({ passwordHash: hashPassword(password) }).where(eq(accounts.id, accountId));
  await audit(actorId, 'reset_password', accountId, {});
}

export async function changeOwnPassword(accountId: string, current: string, next: string): Promise<void> {
  const [row] = await db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
  if (!row || !verifyPassword(current, row.passwordHash)) throw new Error('รหัสผ่านปัจจุบันไม่ถูกต้อง');
  if (next.length < MIN_PASSWORD) throw new Error(`รหัสผ่านใหม่ต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัว`);
  await db.update(accounts).set({ passwordHash: hashPassword(next) }).where(eq(accounts.id, accountId));
  await audit(accountId, 'change_own_password', accountId, {});
}

/** The caller is a logged-in admin account that still exists as admin (a demo role or a stale token is not enough). */
export async function isRealAdmin(user: { accountId: string; role: string; isPublicGuest: boolean } | undefined): Promise<boolean> {
  if (!user || user.isPublicGuest || user.role !== 'admin') return false;
  const [row] = await db.select({ role: accounts.role }).from(accounts).where(eq(accounts.id, user.accountId)).limit(1);
  return row?.role === 'admin';
}
