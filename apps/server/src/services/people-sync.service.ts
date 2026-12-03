/**
 * Applies `planPeopleSync` to the database after a 7-file import (and previews it before), so the student /
 * ฝ่ายวิชาการ lists and the login accounts follow the imported data. Every removed person is kept in one
 * audit_logs row (before_data) per import.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { RowDataPacket } from 'mysql2/promise';
import { db, pool } from '../db/client';
import { accounts, auditLogs, staff } from '../db/schema';
import { LOGIN_ACCOUNTS } from '../data/login-accounts';
import { ensurePeopleTables } from './people.service';
import { planPeopleSync, summarizePlan, type PeopleSyncPlan, type PeopleSyncSummary, type PersonSource, type SyncAccount, type SyncPerson } from './people-sync';

const SOURCES: readonly string[] = ['import', 'manual', 'register'];

async function loadState(): Promise<{ people: SyncPerson[]; accounts: SyncAccount[]; staff: Array<{ id: string; code: string }> }> {
  await ensurePeopleTables();
  const [[dir], [links], accRows, staffRows] = await Promise.all([
    pool.query<RowDataPacket[]>('SELECT code, kind, full_name, group_code, position, source FROM people_directory'),
    pool.query<RowDataPacket[]>('SELECT account_id, person_code FROM account_links'),
    db.select({ id: accounts.id, username: accounts.username, role: accounts.role, staffId: accounts.staffId, studentId: accounts.studentId }).from(accounts),
    db.select({ id: staff.id, code: staff.employeeCode }).from(staff),
  ]);
  const linkOf = new Map(links.map((r) => [String(r.account_id), String(r.person_code)]));
  const loginCode = new Map(LOGIN_ACCOUNTS.map((a) => [a.username, a.staffCode]));
  return {
    people: dir.map((r) => ({
      code: String(r.code),
      kind: r.kind === 'academic' ? 'academic' : 'student',
      fullName: String(r.full_name),
      groupCode: r.group_code ?? null,
      position: r.position ?? null,
      source: SOURCES.includes(r.source) ? (r.source as PersonSource) : null,
    })),
    accounts: accRows.map((a) => ({ ...a, linkCode: linkOf.get(a.id) ?? null, loginStaffCode: loginCode.get(a.username) ?? null })),
    staff: staffRows,
  };
}

/** Import page, before the commit: who would be removed, moved out of a group or relinked. Writes nothing. */
export async function previewPeopleSync(newGroupCodes: string[], newStaffCodes: string[]): Promise<PeopleSyncSummary> {
  const s = await loadState();
  const plan = planPeopleSync({ people: s.people, accounts: s.accounts, oldStaffCodes: s.staff.map((x) => x.code), newStaffCodes, newGroupCodes });
  const codeOfStaff = new Map(s.staff.map((x) => [x.id, x.code]));
  const staffOf = new Map(s.accounts.map((a) => [a.id, a.staffId]));
  return summarizePlan(plan, (id) => codeOfStaff.get(staffOf.get(id) ?? '') ?? null);
}

const chunks = <T>(list: T[], n = 500) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/**
 * After the new tables are written: apply the plan. `oldStaff` is the staff table read before the import
 * (accounts still hold those ids here). Returns the same summary the preview showed, now as what was done.
 */
export async function syncPeopleAfterImport(params: {
  oldStaff: Array<{ id: string; code: string }>;
  newStaff: Array<{ id: string; code: string }>;
  newGroupCodes: string[];
  actorId: string | null;
  jobId: string;
}): Promise<PeopleSyncSummary> {
  const s = await loadState();
  const plan: PeopleSyncPlan = planPeopleSync({
    people: s.people,
    accounts: s.accounts,
    oldStaffCodes: params.oldStaff.map((x) => x.code),
    newStaffCodes: params.newStaff.map((x) => x.code),
    newGroupCodes: params.newGroupCodes,
  });
  const removed = [...plan.removeStudents, ...plan.removeAcademic].map((p) => p.code);
  for (const part of chunks(removed)) await pool.query('DELETE FROM people_directory WHERE code IN (?)', [part]);
  for (const part of chunks(plan.detachStudents.map((p) => p.code))) await pool.query('UPDATE people_directory SET group_code = NULL WHERE code IN (?)', [part]);

  const idOf = new Map(params.newStaff.map((x) => [x.code, x.id]));
  const current = new Map(s.accounts.map((a) => [a.id, a.staffId]));
  for (const r of plan.relinks) {
    const staffId = r.matchedCode ? (idOf.get(r.matchedCode) ?? null) : null;
    if (current.get(r.accountId) !== staffId) await db.update(accounts).set({ staffId }).where(eq(accounts.id, r.accountId));
  }

  const oldCode = new Map(params.oldStaff.map((x) => [x.id, x.code]));
  const summary = summarizePlan(plan, (id) => oldCode.get(current.get(id) ?? '') ?? null);
  if (removed.length || plan.detachStudents.length || plan.relinks.length) {
    const row = (p: SyncPerson) => ({ code: p.code, kind: p.kind, fullName: p.fullName, groupCode: p.groupCode, position: p.position, source: p.source });
    await db.insert(auditLogs).values({
      id: randomUUID(),
      accountId: params.actorId ? params.actorId.slice(0, 36) : null,
      action: 'people_sync_import',
      entity: 'people_directory',
      entityId: params.jobId.slice(0, 36),
      beforeData: { removedStudents: plan.removeStudents.map(row), detachedStudents: plan.detachStudents.map(row), removedAcademic: plan.removeAcademic.map(row) },
      afterData: {
        removedStudents: plan.removeStudents.length,
        detachedStudents: plan.detachStudents.length,
        removedAcademic: plan.removeAcademic.length,
        accounts: plan.relinks.map((r) => ({ username: r.username, code: r.code, matchedCode: r.matchedCode })),
      },
    } as never);
  }
  return summary;
}
