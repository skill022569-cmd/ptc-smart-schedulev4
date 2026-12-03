/**
 * Pure rules (no DB) that keep the people directory and the login accounts in step with a new 7-file import.
 * `people-sync.service.ts` loads the state, applies the plan and writes the audit log.
 *
 * Students in a group the new data no longer has:
 *  - removed when they came from a file (the 7-file import or a student list file) and no account uses them
 *    (the audit log keeps every removed row, so nothing is lost; the backup .zip/.xlsx also has them);
 *  - kept with no group ("ไม่มีกลุ่มเรียน") when a login account points at them or an admin added them one by one
 *    / self-registered, so no account is left pointing at nobody and an admin can move them to a new group.
 * ฝ่ายวิชาการ: rows that came from the previous import (or, for rows saved before the source was recorded, whose
 * code was a teacher.csv staff code) leave with it, unless the new teacher.csv still has the code or an account
 * points at them. People added on the ฝ่ายวิชาการ page or by self-registration always stay.
 * An import with no groups (or no teachers) leaves the students (or ฝ่ายวิชาการ) as they are: an empty file
 * is far more likely a mistake than a college with nobody in it.
 * Accounts: each non-student account follows its person code to the new staff row (exact code, or the same
 * prefix and number, e.g. T001 → T01, when exactly one new teacher fits). No account or password is created.
 */

export type PersonSource = 'import' | 'manual' | 'register';
export type DirectoryKind = 'student' | 'academic';

export interface SyncPerson {
  code: string;
  kind: DirectoryKind;
  fullName: string;
  groupCode: string | null;
  position: string | null;
  /** null = saved before the source was recorded. */
  source: PersonSource | null;
}

export interface SyncAccount {
  id: string;
  username: string;
  role: string;
  staffId: string | null;
  studentId: string | null;
  /** account_links.person_code, if any. */
  linkCode: string | null;
  /** Staff code from the built-in college login list, if any. */
  loginStaffCode: string | null;
}

export interface AccountRelink {
  accountId: string;
  username: string;
  role: string;
  /** The person code the account stands for (null = none). */
  code: string | null;
  /** The new teacher code it now points at (null = none fits). */
  matchedCode: string | null;
}

export interface PeopleSyncPlan {
  removeStudents: SyncPerson[];
  detachStudents: SyncPerson[];
  removeAcademic: SyncPerson[];
  relinks: AccountRelink[];
}

/** `T001` / `t01` / `T1` → `T#1`; codes that are not letters + digits have no loose form. */
const looseKey = (code: string): string | null => {
  const m = /^([A-Za-z]*)(\d+)$/.exec(code.trim());
  return m ? `${m[1]!.toUpperCase()}#${Number(m[2])}` : null;
};

/** The staff code `code` stands for: same code (any case), else the only code with the same prefix and number. */
export function matchStaffCode(code: string | null | undefined, staffCodes: readonly string[]): string | null {
  if (!code?.trim()) return null;
  const want = code.trim().toUpperCase();
  const exact = staffCodes.find((c) => c.toUpperCase() === want);
  if (exact) return exact;
  const key = looseKey(code);
  if (!key) return null;
  const hits = staffCodes.filter((c) => looseKey(c) === key);
  return hits.length === 1 ? hits[0]! : null;
}

/** The person code an account stands for: its link, its college-login staff code, or (teachers) its username. */
export const accountPersonCode = (a: Pick<SyncAccount, 'role' | 'username' | 'linkCode' | 'loginStaffCode'>): string | null =>
  a.linkCode ?? a.loginStaffCode ?? (a.role === 'teacher' ? a.username : null);

export function planPeopleSync(input: {
  people: readonly SyncPerson[];
  accounts: readonly SyncAccount[];
  /** Staff codes before the import (teacher.csv of the old data). */
  oldStaffCodes: readonly string[];
  newStaffCodes: readonly string[];
  newGroupCodes: readonly string[];
}): PeopleSyncPlan {
  const groups = new Set(input.newGroupCodes);
  const oldStaff = new Set(input.oldStaffCodes.map((c) => c.toUpperCase()));
  const newStaff = new Set(input.newStaffCodes.map((c) => c.toUpperCase()));
  const linked = new Set<string>();
  for (const a of input.accounts) {
    if (a.linkCode) linked.add(a.linkCode.toUpperCase());
    if (a.studentId) linked.add(a.studentId.toUpperCase());
  }
  const isLinked = (p: SyncPerson) => linked.has(p.code.toUpperCase());
  const addedByHand = (p: SyncPerson) => p.source === 'manual' || p.source === 'register';

  const plan: PeopleSyncPlan = { removeStudents: [], detachStudents: [], removeAcademic: [], relinks: [] };
  for (const p of input.people) {
    if (p.kind === 'student') {
      if (groups.size === 0 || p.groupCode == null || groups.has(p.groupCode)) continue;
      (isLinked(p) || addedByHand(p) ? plan.detachStudents : plan.removeStudents).push(p);
    } else {
      if (newStaff.size === 0 || addedByHand(p) || isLinked(p) || newStaff.has(p.code.toUpperCase())) continue;
      const fromImport = p.source === 'import' || (p.source == null && oldStaff.has(p.code.toUpperCase()));
      if (fromImport) plan.removeAcademic.push(p);
    }
  }

  for (const a of input.accounts) {
    if (a.role === 'student') continue;
    const code = accountPersonCode(a);
    if (!code && !a.staffId) continue;
    plan.relinks.push({ accountId: a.id, username: a.username, role: a.role, code, matchedCode: matchStaffCode(code, input.newStaffCodes) });
  }
  return plan;
}

/** What the import page shows before the commit. */
export interface PeopleSyncSummary {
  students: { remove: number; detach: number; oldGroups: string[] };
  academic: { remove: number; codes: string[] };
  accounts: { linked: number; unlinked: number; unlinkedUsernames: string[]; changes: Array<{ username: string; from: string | null; to: string | null }> };
}

export function summarizePlan(plan: PeopleSyncPlan, currentCodeOf: (accountId: string) => string | null = () => null): PeopleSyncSummary {
  const teacherish = plan.relinks.filter((r) => r.code);
  const unlinked = teacherish.filter((r) => !r.matchedCode);
  return {
    students: {
      remove: plan.removeStudents.length,
      detach: plan.detachStudents.length,
      oldGroups: [...new Set([...plan.removeStudents, ...plan.detachStudents].map((p) => p.groupCode ?? ''))].filter(Boolean).sort(),
    },
    academic: { remove: plan.removeAcademic.length, codes: plan.removeAcademic.map((p) => p.code).sort() },
    accounts: {
      linked: teacherish.length - unlinked.length,
      unlinked: unlinked.length,
      unlinkedUsernames: unlinked.map((r) => r.username).sort(),
      changes: plan.relinks
        .map((r) => ({ username: r.username, from: currentCodeOf(r.accountId), to: r.matchedCode }))
        .filter((c) => c.from !== c.to)
        .sort((a, b) => a.username.localeCompare(b.username)),
    },
  };
}
