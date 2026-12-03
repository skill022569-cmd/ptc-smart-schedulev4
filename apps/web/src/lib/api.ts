import type { AccountRole, ScheduleException, XaiExplanationEntry } from '@ptc/shared';
import type {
  AuthSession,
  BenchmarkResultRow,
  ChallengeApplyResponse,
  ChallengeCategory,
  ChallengeImpactResponse,
  ChallengeMode,
  ChallengeRule,
  DashboardData,
  Dataset7ValidationResult,
  FixOption,
  IssueCategory,
  IssueReport,
  RunResponse,
  ScenarioCatalogItem,
  ScheduleWorkspacePayload,
  SchedulingAlgorithm,
} from '../types/ui';

const TOKEN_KEY = 'ptc_v4_token';
const DEMO_ROLE_KEY = 'ptc_v4_demo_role';
const CACHE_TTL_MS = 30_000;
const GET_TIMEOUT_MS = 25_000;
const MUTATE_TIMEOUT_MS = 55_000;

interface CacheEntry {
  data: unknown;
  ts: number;
}

const responseCache = new Map<string, CacheEntry>();
const inFlightGets = new Map<string, Promise<unknown>>();
let cacheEpoch = 0;

export interface StaffProfile {
  employeeCode: string;
  nickname: string | null;
  email: string | null;
  education: string | null;
  workHistory: string | null;
  expertise: string | null;
  bio: string | null;
  /** Small image data URL, or null. */
  photo: string | null;
  updatedAt: string | null;
}
type SlotSnapshot = { dayOfWeek: number | null; startPeriod: number | null; status?: string; isLocked?: boolean } | null;
export interface StaffHistoryEntry {
  itemId: string;
  action: string;
  before: SlotSnapshot;
  after: SlotSnapshot;
  at: string | null;
}

/** One item's new position for the batch move endpoint (null day/period + unplaced_tray = put in the tray). */
export interface ItemChange {
  itemId: string;
  dayOfWeek: number | null;
  startPeriod: number | null;
  status: 'scheduled' | 'unplaced_tray';
  roomId?: string | null;
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  invalidateApiCache();
}

export function getDemoRole(): AccountRole {
  return (localStorage.getItem(DEMO_ROLE_KEY) as AccountRole | null) ?? 'admin';
}

export function setDemoRole(role: AccountRole): void {
  localStorage.setItem(DEMO_ROLE_KEY, role);
  invalidateApiCache();
}

/** Public demo: which teacher (employee code) the "teacher" role acts as. */
const DEMO_STAFF_KEY = 'ptc-demo-staff';
export const getDemoStaff = (): string => localStorage.getItem(DEMO_STAFF_KEY) ?? '';
export const setDemoStaff = (code: string) => localStorage.setItem(DEMO_STAFF_KEY, code);

export type Dated = { itemId: string; date: string };
export interface ChangeRequest {
  id: string;
  kind: 'move_week' | 'cancel_week' | 'remove_week' | 'swap_week' | 'move_permanent' | 'delete_offering';
  status: 'pending_peer' | 'pending_admin' | 'approved' | 'rejected';
  payload: {
    offeringId?: string;
    a?: Dated;
    b?: Dated;
    itemId?: string;
    date?: string;
    to?: { date: string; period: number };
    roomId?: string | null;
    day?: number;
    period?: number;
  };
  requestedBy: string;
  peerCode: string | null;
  note: string | null;
  decidedBy: string | null;
  createdAt: string | null;
  decidedAt: string | null;
}
/** A timetable change a teacher asks an admin / scheduler to approve. */
export type RequestChange =
  | { kind: 'move_week'; itemId: string; date: string; to: { date: string; period: number }; roomId?: string | null }
  | { kind: 'cancel_week'; itemId: string; date: string }
  | { kind: 'remove_week'; itemId: string; date: string }
  | { kind: 'swap_week'; a: Dated; b: Dated }
  | { kind: 'move_permanent'; itemId: string; day: number; period: number; roomId?: string | null }
  | { kind: 'delete_offering'; offeringId: string };
export interface WeekActivity {
  id: string;
  name: string;
  date: string;
  startPeriod: number;
  duration: number;
  groupIds: string[];
  roomId: string | null;
  note: string | null;
}
export interface WeeklyData {
  versionId: string;
  termStart: string;
  exceptions: ScheduleException[];
  requests: ChangeRequest[];
  lessonPlans: Array<{ subjectCode: string; weekNo: number; unit: string }>;
  /** One-week activities (e.g. ประชุมสี) that pull classes of their groups out of their slot that week. */
  activities: WeekActivity[];
}

function authScopeKey(): string {
  return `${getDemoRole()}|${getStoredToken() ? 'jwt' : 'anon'}`;
}

function makeCacheKey(url: string): string {
  return `${cacheEpoch}|${authScopeKey()}|${url}`;
}

export function invalidateApiCache(): void {
  cacheEpoch++;
  responseCache.clear();
  inFlightGets.clear();
}

/**
 * People lists (teachers, students, ฝ่ายวิชาการ, accounts) changed — after an import, a directory import or an
 * edit. Open pages reload at once, in this tab and in other tabs of the same browser (BroadcastChannel).
 */
const PEOPLE_EVENT = 'ptc:people-changed';
const peopleChannel: BroadcastChannel | null = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('ptc-people');
peopleChannel?.addEventListener('message', () => {
  invalidateApiCache();
  window.dispatchEvent(new Event(PEOPLE_EVENT));
});
export function notifyPeopleChanged(): void {
  invalidateApiCache();
  window.dispatchEvent(new Event(PEOPLE_EVENT));
  peopleChannel?.postMessage('changed');
}
/** Run `cb` whenever the people lists change; returns the unsubscribe function (for a useEffect cleanup). */
export function onPeopleChanged(cb: () => void): () => void {
  window.addEventListener(PEOPLE_EVENT, cb);
  return () => window.removeEventListener(PEOPLE_EVENT, cb);
}

export function getCachedValue<T>(url: string): T | null {
  const entry = responseCache.get(makeCacheKey(url));
  return entry ? (entry.data as T) : null;
}

function isRetryableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function rawRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const isGet = method === 'GET';
  const timeoutMs = isGet ? GET_TIMEOUT_MS : MUTATE_TIMEOUT_MS;
  const maxAttempts = isGet ? 2 : 1;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-demo-role': getDemoRole(),
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };
    const token = getStoredToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    try {
      const res = await fetchWithTimeout(url, { ...init, headers }, timeoutMs);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = (data as { error?: string }).error || `HTTP ${res.status}`;
        if (isGet && isRetryableStatus(res.status) && attempt < maxAttempts) {
          await sleep(350);
          continue;
        }
        throw new Error(errMsg);
      }
      return data as T;
    } catch (err) {
      lastError = err;
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) {
        lastError = new Error('คำขอใช้เวลานานเกินกำหนด กรุณาลองใหม่อีกครั้ง');
      }
      if (isGet && attempt < maxAttempts) {
        await sleep(350);
        continue;
      }
      throw lastError;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed');
}

async function cachedGet<T>(url: string, options: { force?: boolean } = {}): Promise<T> {
  const key = makeCacheKey(url);
  if (!options.force) {
    const hit = responseCache.get(key);
    if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
      return hit.data as T;
    }
  }

  const inflight = inFlightGets.get(key);
  if (inflight) return inflight as Promise<T>;

  const startEpoch = cacheEpoch;
  const p = rawRequest<T>(url)
    .then((data) => {
      if (cacheEpoch === startEpoch) {
        responseCache.set(`${startEpoch}|${authScopeKey()}|${url}`, { data, ts: Date.now() });
      }
      return data;
    })
    .finally(() => {
      inFlightGets.delete(key);
    });

  inFlightGets.set(key, p);
  return p;
}

async function mutateRequest<T>(url: string, init: RequestInit, skipInvalidate = false): Promise<T> {
  const result = await rawRequest<T>(url, init);
  if (!skipInvalidate) invalidateApiCache();
  return result;
}

/** A change to who is in the system: clears the cache and tells every open people page to reload. */
async function peopleMutate<T>(url: string, init: RequestInit): Promise<T> {
  const result = await rawRequest<T>(url, init);
  notifyPeopleChanged();
  return result;
}

const PREFETCHED_CHUNKS = new Set<string>();

/** A stored backup: one auto round (1 = from 05:00, 2 = from 22:00) or one made by hand, each as .xlsx and CSV .zip. */
export interface BackupEntry {
  slot: string;
  kind: 'auto' | 'manual';
  round: number | null;
  createdAt: string;
  files: Array<{ id: string; format: 'xlsx' | 'zip'; fileName: string; size: number }>;
}
export interface BackupList {
  backups: BackupEntry[];
  schedule: { roundHours: number[]; keepAuto: number; keepManual: number };
  autoError: string | null;
}

/** Admin-only views (staff personal data and login accounts). */
export interface PrivateData {
  phone: string;
  address: string;
  birthDate: string;
  startDate: string;
  emergencyName: string;
  emergencyPhone: string;
  note: string;
}
/** What the staff list shows: masked, so a full record is only seen (and logged) on purpose. */
export interface MaskedPrivate {
  phone: string;
  startDate: string;
  emergencyName: string;
  hasData: boolean;
  updatedAt: string | null;
}
export interface PdpaOverview {
  policyVersion: string;
  accounts: Array<{ username: string; role: AccountRole; consentedAt: string | null; withdrawnAt: string | null }>;
  log: Array<{ at: string | null; by: string | null; action: string; subject: string | null }>;
}
export interface AdminStaff {
  code: string;
  name: string;
  position: string | null;
  department: string | null;
}
export interface AccountView {
  id: string;
  username: string;
  role: AccountRole;
  staffCode: string | null;
  staffName: string | null;
  /** Teacher / student / ฝ่ายวิชาการ code the account is linked to. */
  personCode: string | null;
  lastLoginAt: string | null;
}
export interface DirectoryPerson {
  code: string;
  kind: 'student' | 'academic';
  fullName: string;
  groupCode: string | null;
  position: string | null;
}
/** What a 7-file import does to the people lists (preview before the commit, result after it). */
export interface PeopleSyncSummary {
  students: { remove: number; detach: number; oldGroups: string[] };
  academic: { remove: number; codes: string[] };
  accounts: { linked: number; unlinked: number; unlinkedUsernames: string[]; changes: Array<{ username: string; from: string | null; to: string | null }> };
}
export interface Registration {
  id: string;
  role: AccountRole;
  username: string;
  fullName: string;
  personCode: string | null;
  groupCode: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string | null;
}
export interface ActivityRow {
  id: string;
  at: string | null;
  username: string | null;
  role: string | null;
  action: string;
  entity: string | null;
  detail: Record<string, unknown> | null;
}
export interface RegisterBody {
  role: 'teacher' | 'student' | 'scheduler';
  username: string;
  password: string;
  fullName: string;
  personCode: string;
  groupCode: string;
}
export interface NewSubject {
  subjectCode: string;
  subjectName: string;
  theoryHours: number;
  practiceHours: number;
  credits: number;
  category: 'general' | 'core' | 'elective' | 'activity';
  roomTypeId: string | null;
  /** Standard room type not yet in the database (e.g. dome): created on save. */
  roomTypeCode?: string | null;
  /** One imported room (never a closed room such as R422); the subject then uses that room's type. */
  roomId?: string | null;
  groupIds: string[];
  /** Each group gets its own class instead of studying together. */
  separate: boolean;
  /** "เรียนพร้อมกันทุกห้อง": one activity for all the groups at the same time, kept in one slot on re-schedule. */
  together: boolean;
  staffId: string;
}

/** Save a file from an authenticated GET (exports need the login token, so a plain link would get 401). */
async function downloadFile(url: string, fallbackName: string, body?: unknown): Promise<void> {
  const token = getStoredToken();
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'x-demo-role': getDemoRole(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${res.status}`);
  const name = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get('content-disposition') ?? '')?.[1];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = name ? decodeURIComponent(name) : fallbackName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const api = {
  download: downloadFile,
  registerOptions: () => rawRequest<{ groups: string[] }>('/api/auth/register-options'),
  register: (body: RegisterBody) => mutateRequest<{ ok: true }>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }, true),
  logout: () => rawRequest<{ ok: true }>('/api/auth/logout', { method: 'POST', body: '{}' }),
  adminLogs: (q = '') => rawRequest<{ logs: ActivityRow[] }>(`/api/admin/logs?q=${encodeURIComponent(q)}`),
  adminRegistrations: () => rawRequest<{ registrations: Registration[] }>('/api/admin/registrations'),
  decideRegistration: (id: string, approve: boolean) =>
    peopleMutate<{ ok: true }>(`/api/admin/registrations/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ approve }) }),
  adminDirectory: (kind: 'student' | 'academic') =>
    rawRequest<{ people: DirectoryPerson[]; private: Record<string, MaskedPrivate> }>(`/api/admin/directory?kind=${kind}`),
  saveDirectoryPerson: (code: string, body: Omit<DirectoryPerson, 'code'> & { private: PrivateData }) =>
    peopleMutate<{ ok: true }>(`/api/admin/directory/${encodeURIComponent(code)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDirectoryPerson: (code: string) => peopleMutate<{ ok: true }>(`/api/admin/directory/${encodeURIComponent(code)}`, { method: 'DELETE' }),
  /** Remove teachers (with their links in the timetable data) or students / ฝ่ายวิชาการ, one or many (admin only). */
  deletePeople: (kind: 'teacher' | 'student' | 'academic', codes: string[]) =>
    peopleMutate<{ deleted: number; periods: number }>('/api/admin/people/delete', { method: 'POST', body: JSON.stringify({ kind, codes }) }),
  /** One people sheet of an .xlsx (base64) as CSV text, for the staff-list page import. */
  excelSheetCsv: (data: string, kind: 'teacher' | 'student' | 'academic') =>
    mutateRequest<{ csv: string; sheet: string }>('/api/import/excel/sheet', { method: 'POST', body: JSON.stringify({ data, kind }) }, true),
  /** `source: 'import'` = people sheets of the 7-file import (they follow the next import); default = added by hand. */
  importDirectory: (kind: 'student' | 'academic', csv: string, source: 'import' | 'manual' = 'manual') =>
    peopleMutate<{ count: number }>('/api/admin/directory/import', { method: 'POST', body: JSON.stringify({ kind, csv, source }) }),
  deleteOffering: (offeringId: string) =>
    mutateRequest<{ ok: true; subjectCode: string }>(`/api/schedule/offerings/${encodeURIComponent(offeringId)}/delete`, { method: 'POST', body: '{}' }),
  adminPeople: () =>
    rawRequest<{ departments: Array<{ code: string | null; name: string }>; staff: AdminStaff[]; private: Record<string, MaskedPrivate> }>('/api/admin/people'),
  addTeacher: (body: { code: string; fullName: string; departmentCode: string; position: string; maxWeeklyPeriods: number }) =>
    peopleMutate<{ added: number; updated: number }>('/api/admin/teachers', { method: 'POST', body: JSON.stringify(body) }),
  importTeachers: (csv: string) => peopleMutate<{ added: number; updated: number }>('/api/admin/teachers/import', { method: 'POST', body: JSON.stringify({ csv }) }),
  personPrivate: (code: string) => rawRequest<{ private: PrivateData | null }>(`/api/admin/people/${encodeURIComponent(code)}/private`),
  adminPdpa: () => rawRequest<PdpaOverview>('/api/admin/pdpa'),
  pdpaConsent: () => rawRequest<{ version: string; consentedAt: string | null }>('/api/pdpa/consent'),
  giveConsent: () => mutateRequest<{ ok: true; version: string }>('/api/pdpa/consent', { method: 'POST', body: '{}' }, true),
  withdrawConsent: () => mutateRequest<{ ok: true }>('/api/pdpa/withdraw', { method: 'POST', body: '{}' }, true),
  myData: () => rawRequest<Record<string, unknown>>('/api/pdpa/my-data'),
  saveAdminPerson: (code: string, body: { fullName: string; position: string | null; private: PrivateData }) =>
    peopleMutate<{ ok: true }>(`/api/admin/people/${encodeURIComponent(code)}`, { method: 'PUT', body: JSON.stringify(body) }),
  adminAccounts: () => rawRequest<{ accounts: AccountView[] }>('/api/admin/accounts'),
  createAccount: (body: { username: string; role: AccountRole; staffCode: string | null; password: string }) =>
    peopleMutate<{ account: AccountView }>('/api/admin/accounts', { method: 'POST', body: JSON.stringify(body) }),
  deleteAccount: (accountId: string) => peopleMutate<{ ok: true; username: string }>(`/api/admin/accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' }),
  resetPassword: (accountId: string, password: string) =>
    mutateRequest<{ ok: true }>(`/api/admin/accounts/${encodeURIComponent(accountId)}/password`, { method: 'POST', body: JSON.stringify({ password }) }, true),
  changeOwnPassword: (current: string, next: string) =>
    mutateRequest<{ ok: true }>('/api/auth/password', { method: 'POST', body: JSON.stringify({ current, next }) }, true),
  addSubject: (body: NewSubject) =>
    mutateRequest<{ subjectId: string; offeringIds: string[]; itemIds: string[] }>('/api/subjects', { method: 'POST', body: JSON.stringify(body) }),
  getCachedDashboard: (profile = 'competition') =>
    getCachedValue<DashboardData>(`/api/dashboard?profile=${encodeURIComponent(profile)}`),
  getCachedScheduleLatest: (profile = 'competition') =>
    getCachedValue<ScheduleWorkspacePayload>(`/api/schedule/latest?profile=${encodeURIComponent(profile)}`),
  getCachedScenarios: () =>
    getCachedValue<{ scenarios: ScenarioCatalogItem[]; currentCounts: Record<string, number> }>('/api/scenarios'),
  getCachedChallengeRules: () => getCachedValue<{ rules: ChallengeRule[] }>('/api/challenge/rules'),
  getCachedIssues: () => getCachedValue<{ issues: IssueReport[] }>('/api/issues'),

  prefetchTab: (tab: string, profile = 'competition') => {
    if (!PREFETCHED_CHUNKS.has(tab)) {
      PREFETCHED_CHUNKS.add(tab);
      switch (tab) {
        case 'import':
          void import('../pages/ImportPage');
          break;
        case 'scenarios':
          void import('../pages/ScenariosPage');
          break;
        case 'quality':
          void import('../pages/QualitySummaryPage');
          break;
        case 'views':
          void import('../pages/TimetableViewsPage');
          break;
        case 'challenge':
          void import('../pages/ChallengeLabPage');
          break;
        case 'benchmark':
          void import('../pages/BenchmarkPage');
          break;
        case 'issues':
          void import('../pages/IssueReportPage');
          break;
      }
    }
    switch (tab) {
      case 'dashboard':
        void api.dashboard(profile).catch(() => undefined);
        break;
      case 'scenarios':
        void api.scenarios().catch(() => undefined);
        break;
      case 'quality':
      case 'workspace':
      case 'views':
        void api.scheduleLatest(profile).catch(() => undefined);
        break;
      case 'challenge':
        void api.challengeRules().catch(() => undefined);
        break;
      case 'issues':
        void api.issues().catch(() => undefined);
        void api.scheduleLatest(profile).catch(() => undefined);
        break;
    }
  },

  health: (force = false) =>
    cachedGet<{ ok: boolean; app: string; database: string; dbVersion: string; tableCount: number }>(
      '/api/health',
      { force },
    ),
  me: (force = false) => cachedGet<AuthSession>('/api/auth/me', { force }),
  login: (username: string, password: string) =>
    mutateRequest<{ token: string; user: AuthSession['user'] }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  dashboard: (profile = 'competition', force = false) =>
    cachedGet<DashboardData>(`/api/dashboard?profile=${encodeURIComponent(profile)}`, { force }),
  scenarios: (force = false) =>
    cachedGet<{ scenarios: ScenarioCatalogItem[]; currentCounts: Record<string, number> }>('/api/scenarios', { force }),
  loadScenario: (code: string, autoRun = true, profileName = 'competition') =>
    peopleMutate<{ ok: boolean; requestedCode: string; loadedDataset: string; totalRows: number; durationMs: number }>(
      `/api/scenarios/${encodeURIComponent(code)}/load`,
      { method: 'POST', body: JSON.stringify({ autoRun, profileName }) },
    ),
  importTemplates: (set: 'small' | 'full' = 'small') =>
    cachedGet<{
      set: 'small' | 'full';
      files: Record<string, string>;
      people: { students: string; academic: string };
      defaultMapping: Record<string, Record<string, string[]>>;
    }>(`/api/import/templates?set=${set}`),
  /** The loaded 7 files as one .xlsx (one sheet per file). */
  exportImportExcel: (files: Record<string, string>, name = 'ptc-import-7-files') => downloadFile('/api/import/excel/export', `${name}.xlsx`, { files, name }),
  /** The data now in the system, as the 7 import files plus the student / ฝ่ายวิชาการ lists (CSV text). */
  importCurrent: () => rawRequest<{ files: Record<string, string>; people: { student: string; academic: string } }>('/api/import/current'),
  /** Everything (7 files, people lists, timetable) as one .xlsx or a .zip of CSV files. */
  backup: (format: 'xlsx' | 'zip') => downloadFile(`/api/import/backup?format=${format}`, format === 'zip' ? 'ptc-backup-csv.zip' : 'ptc-backup.xlsx'),
  /** Backups kept in the system (auto rounds twice a day + made by hand); listing also makes a missed round. */
  listBackups: () => rawRequest<BackupList>('/api/backups'),
  backupNow: () => mutateRequest<{ ok: true; slot: string }>('/api/backups/now', { method: 'POST', body: '{}' }, true),
  downloadBackupFile: (id: string, name: string) => downloadFile(`/api/backups/files/${encodeURIComponent(id)}`, name),
  /** An .xlsx (base64) → the 7 files as CSV text. */
  importExcel: (data: string) =>
    mutateRequest<{ files: Record<string, string>; people?: { student?: string; academic?: string }; ignored: string[] }>('/api/import/excel/import', { method: 'POST', body: JSON.stringify({ data }) }, true),
  importPreview: (files: Record<string, string>, mapping?: Record<string, Record<string, string[]>>) =>
    mutateRequest<{ validation: Dataset7ValidationResult; people: PeopleSyncSummary | null }>(
      '/api/import/preview',
      { method: 'POST', body: JSON.stringify({ files, mapping }) },
      true,
    ),
  importCommit: (files: Record<string, string>, mapping?: Record<string, Record<string, string[]>>, force = false) =>
    peopleMutate<{ ok: boolean; jobId: string; counts: Record<string, number>; people: PeopleSyncSummary | null; peopleError?: string }>('/api/import/commit', {
      method: 'POST',
      body: JSON.stringify({ files, mapping, force }),
    }),
  runSolver: (body: {
    algorithm: SchedulingAlgorithm;
    profileName: string;
    seed: number;
    maxIterations: number;
    timeLimitSec: number;
  }) => mutateRequest<RunResponse>('/api/runs', { method: 'POST', body: JSON.stringify(body) }),
  scheduleLatest: (profile = 'competition', force = false) =>
    cachedGet<ScheduleWorkspacePayload>(`/api/schedule/latest?profile=${encodeURIComponent(profile)}`, { force }),
  scheduleByVersion: (versionId: string, profile = 'competition') =>
    cachedGet<ScheduleWorkspacePayload>(
      `/api/schedule/${encodeURIComponent(versionId)}?profile=${encodeURIComponent(profile)}`,
    ),
  explainItem: (versionId: string, itemId: string, profile = 'competition') =>
    cachedGet<{ itemId: string; explanations: XaiExplanationEntry[] }>(
      `/api/schedule/${encodeURIComponent(versionId)}/items/${encodeURIComponent(itemId)}/explain?profile=${encodeURIComponent(profile)}`,
    ),
  moveItem: (
    versionId: string,
    itemId: string,
    patch: { dayOfWeek?: number | null; startPeriod?: number | null; roomId?: string | null; isLocked?: boolean; status?: 'scheduled' | 'unplaced_tray' },
  ) =>
    mutateRequest<{ item: unknown; report: ScheduleWorkspacePayload['report']; qualitySummary: ScheduleWorkspacePayload['qualitySummary'] }>(
      `/api/schedule/${encodeURIComponent(versionId)}/items/${encodeURIComponent(itemId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    ),
  directoryList: (kind: 'student' | 'academic') =>
    cachedGet<{ people: Array<{ code: string; fullName: string; groupCode: string | null; position: string | null }> }>(`/api/directory/list?kind=${kind}`),
  staffCards: () =>
    cachedGet<{ profiles: Record<string, { nickname: string | null; expertise: string | null; education: string | null; photo: string | null }> }>('/api/staff/cards'),
  setAdvisor: (groupId: string, staffId: string | null) =>
    mutateRequest<{ ok: true; createdOffering: boolean; messageTh: string }>(`/api/groups/${encodeURIComponent(groupId)}/advisor`, {
      method: 'PUT',
      body: JSON.stringify({ staffId }),
    }),
  staffProfile: (employeeCode: string) =>
    rawRequest<{ profile: StaffProfile | null; history: StaffHistoryEntry[] }>(`/api/staff/${encodeURIComponent(employeeCode)}/profile`),
  saveStaffPhoto: (employeeCode: string, photo: string | null) =>
    mutateRequest<{ profile: StaffProfile }>(`/api/staff/${encodeURIComponent(employeeCode)}/photo`, { method: 'PUT', body: JSON.stringify({ photo }) }),
  saveStaffProfile: (employeeCode: string, profile: Omit<StaffProfile, 'employeeCode' | 'updatedAt' | 'photo'>) =>
    mutateRequest<{ profile: StaffProfile }>(
      `/api/staff/${encodeURIComponent(employeeCode)}/profile`,
      { method: 'PUT', body: JSON.stringify(profile) },
      true,
    ),
  weeklyData: () => rawRequest<WeeklyData>('/api/weekly/data'),
  setDatedSlot: (itemId: string, date: string, to: { date: string; period: number } | null, roomId?: string | null) =>
    mutateRequest<{ ok: true }>('/api/weekly/exceptions', { method: 'POST', body: JSON.stringify({ itemId, date, to, roomId }) }, true),
  createWeekActivity: (body: Omit<WeekActivity, 'id' | 'roomId' | 'note'> & { roomId: string | null; note: string }) =>
    mutateRequest<{ ok: true; id: string; displaced: number }>('/api/weekly/activities', { method: 'POST', body: JSON.stringify(body) }, true),
  deleteWeekActivity: (id: string) => mutateRequest<{ ok: true }>(`/api/weekly/activities/${encodeURIComponent(id)}`, { method: 'DELETE' }, true),
  /** Delete one dated class for its week only (shown struck through; nothing owed). */
  removeDated: (itemId: string, date: string) =>
    mutateRequest<{ ok: true }>('/api/weekly/exceptions', { method: 'POST', body: JSON.stringify({ itemId, date, to: null, remove: true }) }, true),
  addRoom: (roomCode: string, capacity: number, shared: boolean) =>
    mutateRequest<{ ok: true; id: string }>('/api/rooms', { method: 'POST', body: JSON.stringify({ roomCode, capacity, shared }) }),
  restoreDated: (itemId: string, date: string) =>
    mutateRequest<{ ok: true }>(
      `/api/weekly/exceptions?itemId=${encodeURIComponent(itemId)}&date=${date}`,
      { method: 'DELETE' },
      true,
    ),
  swapDated: (a: Dated, b: Dated) =>
    mutateRequest<{ ok: true }>('/api/weekly/swap', { method: 'POST', body: JSON.stringify({ a, b }) }, true),
  createRequest: (
    body: RequestChange & { requestedBy: string; note?: string },
  ) => mutateRequest<{ ok: true; id: string }>('/api/weekly/requests', { method: 'POST', body: JSON.stringify(body) }, true),
  decideRequest: (id: string, accept: boolean, by: string) =>
    mutateRequest<{ ok: true }>(`/api/weekly/requests/${encodeURIComponent(id)}/decide`, { method: 'POST', body: JSON.stringify({ accept, by }) }),
  saveLessonPlan: (subjectCode: string, weeks: Array<{ weekNo: number; unit: string }>) =>
    mutateRequest<{ ok: true }>(
      `/api/weekly/lesson-plans/${encodeURIComponent(subjectCode)}`,
      { method: 'PUT', body: JSON.stringify({ weeks }) },
      true,
    ),
  moveItems: (versionId: string, changes: ItemChange[]) =>
    mutateRequest<{ items: unknown[] }>(
      `/api/schedule/${encodeURIComponent(versionId)}/items-batch`,
      { method: 'POST', body: JSON.stringify({ changes }) },
    ),
  /** Put tray blocks (all, or `itemIds`) into the master timetable automatically; the rest stays put. */
  autoPlace: (versionId: string, itemIds?: string[]) =>
    mutateRequest<{ placed: Array<{ itemId: string; day: number; period: number; roomId: string | null }>; failed: string[]; hardCount: number }>(
      `/api/schedule/${encodeURIComponent(versionId)}/auto-place`,
      { method: 'POST', body: JSON.stringify(itemIds ? { itemIds } : {}) },
    ),
  /** Cut a class block into whole-period pieces (sizes add up to its length) or join it with its next piece. */
  splitItem: (versionId: string, itemId: string, sizes: number[]) =>
    mutateRequest<{ ok: true; label: string; pattern: number[] }>(
      `/api/schedule/${encodeURIComponent(versionId)}/items/${encodeURIComponent(itemId)}/split`,
      { method: 'POST', body: JSON.stringify({ sizes }) },
    ),
  joinItem: (versionId: string, itemId: string) =>
    mutateRequest<{ ok: true; label: string; pattern: number[] }>(
      `/api/schedule/${encodeURIComponent(versionId)}/items/${encodeURIComponent(itemId)}/join`,
      { method: 'POST', body: '{}' },
    ),
  fixOptions: (versionId: string, itemId: string, profileName = 'competition') =>
    mutateRequest<{ options: FixOption[] }>(
      `/api/schedule/${encodeURIComponent(versionId)}/items/${encodeURIComponent(itemId)}/fix-options`,
      { method: 'POST', body: JSON.stringify({ profileName }) },
      true,
    ),
  challengeRules: (force = false) => cachedGet<{ rules: ChallengeRule[] }>('/api/challenge/rules', { force }),
  addChallengeRule: (body: {
    category: ChallengeCategory;
    ruleType: string;
    target: Record<string, unknown>;
    params: Record<string, unknown>;
    mode: ChallengeMode;
    description: string;
  }) => mutateRequest<{ rule: ChallengeRule }>('/api/challenge/rules', { method: 'POST', body: JSON.stringify(body) }),
  deleteChallengeRule: (id: string) =>
    mutateRequest<{ ok: boolean }>(`/api/challenge/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  evaluateChallenge: (profileName = 'competition') =>
    mutateRequest<ChallengeImpactResponse>(
      '/api/challenge/evaluate',
      { method: 'POST', body: JSON.stringify({ profileName }) },
      true,
    ),
  applyChallenge: (strategy: 'repair' | 'full_resolve', profileName = 'competition') =>
    mutateRequest<ChallengeApplyResponse>('/api/challenge/apply', {
      method: 'POST',
      body: JSON.stringify({ strategy, profileName }),
    }),
  issues: (force = false) => cachedGet<{ issues: IssueReport[] }>('/api/issues', { force }),
  createIssue: (body: {
    category: IssueCategory;
    affectedDate: string;
    affectedStaffId?: string | null;
    affectedRoomId?: string | null;
    description: string;
  }) => mutateRequest<{ issue: IssueReport; proposal: unknown }>('/api/issues', { method: 'POST', body: JSON.stringify(body) }),
  rejectIssue: (id: string) => mutateRequest<{ ok: true }>(`/api/issues/${encodeURIComponent(id)}/reject`, { method: 'POST' }),
  applyIssue: (id: string, optionIndex = 0) =>
    mutateRequest<{ ok: boolean; appliedCount: number; action: string }>(
      `/api/issues/${encodeURIComponent(id)}/apply`,
      { method: 'POST', body: JSON.stringify({ optionIndex }) },
    ),
  runBenchmark: (body: { algorithms: string[]; profiles: string[]; seeds: number[]; maxIterations: number; timeLimitSec?: number }) =>
    mutateRequest<{ results: BenchmarkResultRow[] }>(
      '/api/benchmark',
      { method: 'POST', body: JSON.stringify(body) },
      true,
    ),
  exportUrl: (versionId: string, format: 'output' | 'csv' | 'excel' | 'pdf', view = 'master', targetId?: string) => {
    const q = new URLSearchParams({ view });
    if (targetId) q.set('targetId', targetId);
    return `/api/export/${encodeURIComponent(versionId)}/${format}?${q.toString()}`;
  },
};
