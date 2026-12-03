import { describe, expect, it } from 'vitest';
import { accountPersonCode, matchStaffCode, planPeopleSync, summarizePlan, type SyncAccount, type SyncPerson } from '../apps/server/src/services/people-sync';

const student = (code: string, groupCode: string | null, source: SyncPerson['source'] = null): SyncPerson => ({
  code,
  kind: 'student',
  fullName: `นักเรียน ${code}`,
  groupCode,
  position: null,
  source,
});
const academic = (code: string, source: SyncPerson['source'] = null): SyncPerson => ({
  code,
  kind: 'academic',
  fullName: `ฝ่ายวิชาการ ${code}`,
  groupCode: null,
  position: 'ฝ่ายวิชาการ',
  source,
});
const account = (id: string, username: string, role: string, extra: Partial<SyncAccount> = {}): SyncAccount => ({
  id,
  username,
  role,
  staffId: null,
  studentId: null,
  linkCode: null,
  loginStaffCode: null,
  ...extra,
});

// Old data: groups ACC-ปวช.1/1…, teachers T001… plus A001–A004 (ฝ่ายวิชาการ in teacher.csv). New data: G01–G05, T01–T05, TX01–TX09.
const OLD_STAFF = ['T001', 'T002', 'T017', 'A001', 'A002', 'A003', 'A004'];
const NEW_STAFF = ['T01', 'T02', 'T03', 'T04', 'T05', ...Array.from({ length: 9 }, (_, i) => `TX0${i + 1}`)];
const NEW_GROUPS = ['G01', 'G02', 'G03', 'G04', 'G05'];

describe('People sync after a 7-file import', () => {
  it('matches staff codes exactly, then by the same prefix and number when only one fits', () => {
    expect(matchStaffCode('t01', NEW_STAFF)).toBe('T01');
    expect(matchStaffCode('T001', NEW_STAFF)).toBe('T01');
    expect(matchStaffCode('tx1', NEW_STAFF)).toBe('TX01');
    expect(matchStaffCode('T017', NEW_STAFF)).toBeNull();
    expect(matchStaffCode('A001', NEW_STAFF)).toBeNull();
    expect(matchStaffCode('T-01', NEW_STAFF)).toBeNull();
    expect(matchStaffCode(null, NEW_STAFF)).toBeNull();
    // Two loose matches (T1 and T01) → no guess; an exact code still wins.
    expect(matchStaffCode('T001', ['T1', 'T01'])).toBeNull();
    expect(matchStaffCode('T01', ['T1', 'T01'])).toBe('T01');
  });

  it('removes imported students of groups that are gone, keeps students whose group stays', () => {
    const plan = planPeopleSync({
      people: [student('692010101', 'ACC-ปวช.1/1'), student('692010102', 'ACC-ปวช.1/1', 'import'), student('S1', 'G01', 'import'), student('S2', null)],
      accounts: [],
      oldStaffCodes: OLD_STAFF,
      newStaffCodes: NEW_STAFF,
      newGroupCodes: NEW_GROUPS,
    });
    expect(plan.removeStudents.map((p) => p.code)).toEqual(['692010101', '692010102']);
    expect(plan.detachStudents).toEqual([]);
  });

  it('keeps students with a login, or added by hand / self-registration, but without the old group', () => {
    const plan = planPeopleSync({
      people: [student('L1', 'ACC-ปวช.1/1'), student('L2', 'ACC-ปวช.1/1'), student('M1', 'ACC-ปวช.1/1', 'manual'), student('R1', 'ELEC-ปวช.1/1', 'register')],
      accounts: [account('a1', 'std1', 'student', { studentId: 'L1' }), account('a2', 'std2', 'student', { linkCode: 'l2' })],
      oldStaffCodes: OLD_STAFF,
      newStaffCodes: NEW_STAFF,
      newGroupCodes: NEW_GROUPS,
    });
    expect(plan.removeStudents).toEqual([]);
    expect(plan.detachStudents.map((p) => p.code)).toEqual(['L1', 'L2', 'M1', 'R1']);
  });

  it('drops every ฝ่ายวิชาการ row not in the new teacher.csv, except one a login account points at', () => {
    const plan = planPeopleSync({
      people: [academic('A001'), academic('A004'), academic('AC001'), academic('AC009', 'import'), academic('AC010', 'manual'), academic('AC-1A2B3C', 'register'), academic('A002')],
      accounts: [account('s1', 'acad2', 'scheduler', { linkCode: 'A002' })],
      oldStaffCodes: OLD_STAFF,
      newStaffCodes: NEW_STAFF,
      newGroupCodes: NEW_GROUPS,
    });
    // A002 has a login → kept; all the others are not in the new teacher.csv → removed.
    expect(plan.removeAcademic.map((p) => p.code)).toEqual(['A001', 'A004', 'AC001', 'AC009', 'AC010', 'AC-1A2B3C']);
  });

  it('keeps a ฝ่ายวิชาการ row whose code is still in the new teacher.csv', () => {
    const plan = planPeopleSync({ people: [academic('T01', 'import')], accounts: [], oldStaffCodes: OLD_STAFF, newStaffCodes: NEW_STAFF, newGroupCodes: NEW_GROUPS });
    expect(plan.removeAcademic).toEqual([]);
  });

  it('changes nobody when the new data has no groups or no teachers (an empty file is a mistake)', () => {
    const plan = planPeopleSync({ people: [student('S1', 'OLD'), academic('A001')], accounts: [], oldStaffCodes: OLD_STAFF, newStaffCodes: [], newGroupCodes: [] });
    expect(plan.removeStudents).toEqual([]);
    expect(plan.removeAcademic).toEqual([]);
  });

  it('relinks teacher accounts to the new teachers by code and never creates accounts', () => {
    const accounts = [
      account('a-admin', 'admin', 'admin'),
      account('a-t001', 't001', 'teacher', { loginStaffCode: 'T001', staffId: 'old-T001' }),
      account('a-t017', 't017', 'teacher', { loginStaffCode: 'T017', staffId: 'old-T017' }),
      account('a-t01', 't01', 'teacher'),
      account('a-reg', 'somchai', 'teacher', { linkCode: 'TX03' }),
      account('a-std', 'std1', 'student', { studentId: 'S1' }),
    ];
    const plan = planPeopleSync({ people: [], accounts, oldStaffCodes: OLD_STAFF, newStaffCodes: NEW_STAFF, newGroupCodes: NEW_GROUPS });
    expect(Object.fromEntries(plan.relinks.map((r) => [r.username, r.matchedCode]))).toEqual({ t001: 'T01', t017: null, t01: 'T01', somchai: 'TX03' });
    expect(plan.relinks.some((r) => r.username === 'admin' || r.username === 'std1')).toBe(false);
    expect(accountPersonCode(accounts[3]!)).toBe('t01');

    const summary = summarizePlan(plan, (id) => ({ 'a-t001': 'T001', 'a-t017': 'T017' })[id] ?? null);
    expect(summary.accounts).toMatchObject({ linked: 3, unlinked: 1, unlinkedUsernames: ['t017'] });
    expect(summary.accounts.changes).toEqual([
      { username: 'somchai', from: null, to: 'TX03' },
      { username: 't001', from: 'T001', to: 'T01' },
      { username: 't01', from: null, to: 'T01' },
      { username: 't017', from: 'T017', to: null },
    ]);
  });

  it('summarises the counts the import page shows before the commit', () => {
    const plan = planPeopleSync({
      people: [student('1', 'ACC-ปวช.1/1'), student('2', 'ACC-ปวช.2/1'), student('3', 'ACC-ปวช.2/1', 'manual'), student('4', 'G01'), academic('A001'), academic('AC001', 'manual')],
      accounts: [],
      oldStaffCodes: OLD_STAFF,
      newStaffCodes: NEW_STAFF,
      newGroupCodes: NEW_GROUPS,
    });
    expect(summarizePlan(plan)).toMatchObject({
      students: { remove: 2, detach: 1, oldGroups: ['ACC-ปวช.1/1', 'ACC-ปวช.2/1'] },
      academic: { remove: 2, codes: ['A001', 'AC001'] },
    });
  });
});
