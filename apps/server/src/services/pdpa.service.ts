/**
 * PDPA (พ.ร.บ.คุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562): consent per account and policy version, the data-subject
 * export of "my data", and the log of who looked at staff personal data.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../db/client';
import { accounts, auditLogs, consentRecords, staff } from '../db/schema';
import { getStaffProfile } from './staff-profile.service';
import { listPrivateData } from './staff-private.service';

/** Bump when the privacy notice changes in substance: every account is asked again. */
export const POLICY_VERSION = 'PDPA-2569-v2';
export const PII_ACTIONS = ['view_private_data', 'update_private_data', 'export_my_data', 'consent_given', 'consent_withdrawn'] as const;

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

export async function logPdpa(accountId: string, action: (typeof PII_ACTIONS)[number], entityId: string | null, after: Record<string, unknown> = {}) {
  await db.insert(auditLogs).values({ id: randomUUID(), accountId: accountId.slice(0, 36), action, entity: 'pdpa', entityId, beforeData: null, afterData: after });
}

/** The account's live consent to the current notice (not withdrawn), if any. */
export async function currentConsent(accountId: string) {
  const [row] = await db
    .select()
    .from(consentRecords)
    .where(and(eq(consentRecords.accountId, accountId), eq(consentRecords.policyVersion, POLICY_VERSION), isNull(consentRecords.withdrawnAt)))
    .orderBy(desc(consentRecords.consentedAt))
    .limit(1);
  return row ?? null;
}

export async function giveConsent(accountId: string) {
  if (await currentConsent(accountId)) return;
  await db.insert(consentRecords).values({ id: randomUUID(), accountId, policyVersion: POLICY_VERSION, consentedAt: now(), withdrawnAt: null } as never);
  await logPdpa(accountId, 'consent_given', accountId, { version: POLICY_VERSION });
}

export async function withdrawConsent(accountId: string) {
  await db
    .update(consentRecords)
    .set({ withdrawnAt: now() } as never)
    .where(and(eq(consentRecords.accountId, accountId), isNull(consentRecords.withdrawnAt)));
  await logPdpa(accountId, 'consent_withdrawn', accountId, { version: POLICY_VERSION });
}

/** Everything the system holds about the signed-in account (never the password hash). */
export async function exportMyData(accountId: string) {
  const [acc] = await db.select().from(accounts).where(eq(accounts.id, accountId)).limit(1);
  if (!acc) throw new Error('ไม่พบบัญชีนี้');
  const [person] = acc.staffId ? await db.select().from(staff).where(eq(staff.id, acc.staffId)).limit(1) : [];
  const consents = await db.select().from(consentRecords).where(eq(consentRecords.accountId, accountId));
  const code = person?.employeeCode ?? null;
  await logPdpa(accountId, 'export_my_data', accountId);
  return {
    exportedAt: new Date().toISOString(),
    policyVersion: POLICY_VERSION,
    account: { username: acc.username, role: acc.role, lastLoginAt: acc.lastLoginAt },
    staff: person
      ? {
          employeeCode: person.employeeCode,
          fullName: person.fullName,
          position: person.position,
          maxDailyPeriods: person.maxDailyPeriods,
          maxWeeklyPeriods: person.maxWeeklyPeriods,
          dayOff: person.dayOff,
          unavailableSlots: person.unavailableSlots,
        }
      : null,
    profile: code ? await getStaffProfile(code) : null,
    personalData: code ? ((await listPrivateData())[code] ?? null) : null,
    consents: consents.map((c) => ({ version: c.policyVersion, consentedAt: c.consentedAt, withdrawnAt: c.withdrawnAt })),
  };
}

/** Admin overview: consent status of every account and the recent personal-data log. */
export async function pdpaOverview() {
  const [accs, consents, logs] = await Promise.all([
    db.select({ id: accounts.id, username: accounts.username, role: accounts.role }).from(accounts),
    db.select().from(consentRecords),
    db
      .select()
      .from(auditLogs)
      .where(inArray(auditLogs.action, [...PII_ACTIONS]))
      .orderBy(desc(auditLogs.createdAt))
      .limit(60),
  ]);
  const nameOf = new Map(accs.map((a) => [a.id, a.username]));
  return {
    policyVersion: POLICY_VERSION,
    accounts: accs
      .map((a) => {
        const mine = consents.filter((c) => c.accountId === a.id && c.policyVersion === POLICY_VERSION).sort((x, y) => String(y.consentedAt).localeCompare(String(x.consentedAt)))[0];
        return { username: a.username, role: a.role, consentedAt: mine?.consentedAt ?? null, withdrawnAt: mine?.withdrawnAt ?? null };
      })
      .sort((a, b) => a.username.localeCompare(b.username)),
    log: logs.map((l) => ({ at: l.createdAt, by: nameOf.get(l.accountId ?? '') ?? l.accountId, action: l.action, subject: l.entityId })),
  };
}

/** "081-234-5678" → "081-xxx-5678": enough to tell records apart without exposing them in a list. */
export const maskPhone = (v: string) => (v.replace(/\D/g, '').length >= 7 ? `${v.slice(0, 3)}-xxx-${v.slice(-4)}` : v ? 'xxx' : '');
