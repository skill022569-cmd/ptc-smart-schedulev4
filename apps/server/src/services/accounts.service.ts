import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db/client';
import { accounts, consentRecords, staff } from '../db/schema';
import { LOGIN_ACCOUNTS } from '../data/login-accounts';

/** Old demo logins whose passwords are published in the test datasets: removed and never accepted. */
export const RETIRED_USERNAMES: readonly string[] = ['scheduler', 'teacher', 'student', 'viewer'];

/** Make sure the college login accounts exist with their current password hash, role and teacher link. */
async function syncLoginAccounts(): Promise<void> {
  const retired = await db.select({ id: accounts.id }).from(accounts).where(inArray(accounts.username, [...RETIRED_USERNAMES]));
  if (retired.length > 0) {
    const ids = retired.map((r) => r.id);
    await db.delete(consentRecords).where(inArray(consentRecords.accountId, ids));
    await db.delete(accounts).where(inArray(accounts.id, ids));
  }
  const codes = LOGIN_ACCOUNTS.map((a) => a.staffCode).filter((c): c is string => !!c);
  const [staffRows, existing] = await Promise.all([
    codes.length ? db.select({ id: staff.id, code: staff.employeeCode }).from(staff).where(inArray(staff.employeeCode, codes)) : [],
    db.select().from(accounts).where(inArray(accounts.username, LOGIN_ACCOUNTS.map((a) => a.username))),
  ]);
  for (const a of LOGIN_ACCOUNTS) {
    const staffId = staffRows.find((s) => s.code === a.staffCode)?.id ?? null;
    const row = existing.find((e) => e.username === a.username);
    if (!row) {
      await db.insert(accounts).values({ id: randomUUID(), username: a.username, passwordHash: a.passwordHash, role: a.role, staffId, studentId: null } as never);
    } else if (row.passwordHash !== a.passwordHash || row.role !== a.role || row.staffId !== staffId) {
      await db.update(accounts).set({ passwordHash: a.passwordHash, role: a.role, staffId }).where(eq(accounts.id, row.id));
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
