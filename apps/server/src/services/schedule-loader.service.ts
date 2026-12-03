import { desc, eq } from 'drizzle-orm';
import {
  TABLE_NAMES,
  buildQualitySummary4D,
  evaluateSchedule,
  type ChallengeRule,
  type EvaluationReport,
  type QualitySummary4D,
  type ConstraintOverride,
  type ConstraintCode,
  type Dataset7Bundle,
  type FixedBlock,
  type ImportJob,
  type IssueReport,
  type ScheduleEvaluationContext,
  type ScheduleItem,
  type ScheduleItemTeacher,
  type ScheduleVersion,
  type SchedulingRun,
  type Student,
  type Term,
  type TimeSlot,
} from '@ptc/shared';
import type { RowDataPacket } from 'mysql2/promise';
import { db, pool } from '../db/client';
import {
  buildings,
  challengeRules,
  constraintConfigs,
  courseOfferings,
  departments,
  electiveEnrollments,
  fixedBlocks,
  importJobs,
  issueReports,
  offeringGroups,
  offeringTeachers,
  roomTypes,
  rooms,
  scheduleItemTeachers,
  scheduleItems,
  scheduleVersions,
  schedulingRuns,
  staff,
  studentGroups,
  students,
  subgroups,
  subjects,
  teacherSubjectEligibility,
  terms,
  timeSlots,
} from '../db/schema';
import { buildCanonicalConstraintConfigs } from '../db/seed';
import { applyChallengeRules, builtinSchedulingRules } from '../engine/challenge';
import { buildDataset7Tables } from './import/to-tables';
import type { PeopleSyncSummary } from './people-sync';
import { syncPeopleAfterImport } from './people-sync.service';
import { loadDisplayNames, saveDisplayNames } from './display-names.service';
import { SCHEMA_TABLES } from '../db/schema';

export interface LoadedWorkspace {
  ctx: ScheduleEvaluationContext;
  versions: ScheduleVersion[];
  activeVersion: ScheduleVersion | null;
  runs: SchedulingRun[];
  challengeRules: ChallengeRule[];
  issues: IssueReport[];
}

function toStr(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return v == null ? '' : String(v);
}

function toTimestampStr(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().replace('T', ' ').slice(0, 19);
  return String(v);
}

// ---- Warm in-memory workspace + evaluation cache ---------------------------

const WORKSPACE_TTL_MS = 30_000;
const VERSIONS_LIMIT = 50;
const RUNS_LIMIT = 50;
const ISSUES_LIMIT = 100;

/** Profile-independent snapshot of everything `loadContextFromDb` reads from TiDB. */
type BaseSnapshot = Omit<LoadedWorkspace, 'ctx'> & {
  ctx: Omit<ScheduleEvaluationContext, 'profileName' | 'overrides'>;
};

let cacheEpoch = 0;
const snapshotCache = new Map<string, { snapshot: BaseSnapshot; expiresAt: number }>();
const snapshotInFlight = new Map<string, { epoch: number; promise: Promise<BaseSnapshot> }>();
const evaluationCache = new Map<
  string,
  { report: EvaluationReport; qualitySummary: QualitySummary4D; expiresAt: number }
>();
/** Contexts built by `loadContextFromDb` → the version + epoch they were loaded at. */
const loadedCtxMeta = new WeakMap<ScheduleEvaluationContext, { versionId: string | null; epoch: number }>();

function clearLocalCache(): void {
  cacheEpoch += 1;
  snapshotCache.clear();
  snapshotInFlight.clear();
  evaluationCache.clear();
}

/*
 * Several server instances run at once (Vercel), each with its own cache. A change made on one must not
 * leave another serving the old timetable (e.g. a class split here, then moved there: "class not found").
 * So every change bumps a counter in the database before its response is sent (`cacheStampWritten`),
 * and every load compares that counter with the one its cache was built from.
 */
let stampTable: Promise<unknown> | null = null;
const ensureStampTable = () =>
  (stampTable ??= pool
    .query('CREATE TABLE IF NOT EXISTS app_cache_stamp (id INT NOT NULL PRIMARY KEY, stamp BIGINT NOT NULL)')
    .then(() => pool.query('INSERT IGNORE INTO app_cache_stamp (id, stamp) VALUES (1, 0)'))
    .catch((e) => {
      stampTable = null;
      throw e;
    }));
let knownStamp: number | null = null;
let stampWrite: Promise<void> = Promise.resolve();

/** Resolves once the last change's counter bump is in the database (never rejects). */
export const cacheStampWritten = (): Promise<void> => stampWrite;

async function syncCacheStamp(): Promise<void> {
  await ensureStampTable();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT stamp FROM app_cache_stamp WHERE id = 1');
  const stamp = Number(rows[0]?.stamp ?? 0);
  if (knownStamp !== null && stamp !== knownStamp) clearLocalCache(); // changed by another instance
  knownStamp = stamp;
}

/** Drop every cached workspace snapshot / evaluation, here and on every other instance. Call after any DB mutation. */
export function invalidateWorkspaceCache(): void {
  clearLocalCache();
  if (process.env.NODE_ENV === 'test') return; // unit tests have no shared database to tell
  stampWrite = ensureStampTable()
    .then(() => pool.query('UPDATE app_cache_stamp SET stamp = stamp + 1 WHERE id = 1'))
    .then(
      () => undefined,
      (e) => console.error('[cache stamp]', e),
    );
}

/**
 * `evaluateSchedule` + `buildQualitySummary4D`, memoised for contexts that came straight from
 * `loadContextFromDb` (no overrides, not mutated). Any other context is evaluated fresh.
 */
export function evaluateWorkspaceCached(
  ctx: ScheduleEvaluationContext,
  options: { includePassedExplanations?: boolean } = {},
): { report: EvaluationReport; qualitySummary: QualitySummary4D } {
  const includePassed = options.includePassedExplanations === true;
  const compute = () => {
    const report = evaluateSchedule(ctx, { includePassedExplanations: includePassed });
    return { report, qualitySummary: buildQualitySummary4D(ctx, report) };
  };

  const meta = loadedCtxMeta.get(ctx);
  const hasOverrides = ctx.overrides != null && Object.keys(ctx.overrides).length > 0;
  if (!meta || meta.epoch !== cacheEpoch || hasOverrides) return compute();

  const key = [
    cacheEpoch,
    meta.versionId ?? 'none',
    ctx.profileName ?? 'competition',
    includePassed ? 1 : 0,
    ctx.items.length,
  ].join('|');
  const now = Date.now();
  const hit = evaluationCache.get(key);
  if (hit && hit.expiresAt > now) return { report: hit.report, qualitySummary: hit.qualitySummary };

  const result = compute();
  evaluationCache.set(key, { ...result, expiresAt: now + WORKSPACE_TTL_MS });
  return result;
}

async function getBaseSnapshot(versionId: string | undefined): Promise<BaseSnapshot> {
  const key = versionId ?? '__latest__';
  if (process.env.NODE_ENV !== 'test') await syncCacheStamp();
  const now = Date.now();
  const cached = snapshotCache.get(key);
  if (cached && cached.expiresAt > now) return cached.snapshot;

  const pending = snapshotInFlight.get(key);
  if (pending && pending.epoch === cacheEpoch) return pending.promise;

  const epoch = cacheEpoch;
  const promise = fetchBaseSnapshot(versionId)
    .then((snapshot) => {
      // Only keep the result if nothing was invalidated while the queries were running.
      if (epoch === cacheEpoch) {
        snapshotCache.set(key, { snapshot, expiresAt: Date.now() + WORKSPACE_TTL_MS });
      }
      return snapshot;
    })
    .finally(() => {
      if (snapshotInFlight.get(key)?.promise === promise) snapshotInFlight.delete(key);
    });
  snapshotInFlight.set(key, { epoch, promise });
  return promise;
}

/**
 * Load all active term data + optional `versionId` solution from TiDB Serverless
 * into a `@ptc/shared` `ScheduleEvaluationContext`.
 *
 * Served from a 30 s warm snapshot (single-flight); every call gets fresh top-level arrays,
 * so callers may push/filter/replace without corrupting the shared cache.
 */
export async function loadContextFromDb(options: {
  versionId?: string;
  profileName?: string;
  overrides?: Partial<Record<ConstraintCode, ConstraintOverride>>;
  /** Skip the built-in and saved scheduling rules (raw imported data). */
  withoutRules?: boolean;
} = {}): Promise<LoadedWorkspace> {
  const epoch = cacheEpoch;
  const snap = await getBaseSnapshot(options.versionId);
  const c = snap.ctx;
  const ctx: ScheduleEvaluationContext = {
    term: { ...c.term },
    timeSlots: [...c.timeSlots],
    departments: [...c.departments],
    buildings: [...c.buildings],
    roomTypes: [...c.roomTypes],
    rooms: [...c.rooms],
    staff: [...c.staff],
    studentGroups: [...c.studentGroups],
    subgroups: [...c.subgroups],
    students: [...c.students],
    subjects: [...c.subjects],
    offerings: [...c.offerings],
    offeringGroups: [...c.offeringGroups],
    offeringTeachers: [...c.offeringTeachers],
    eligibilities: [...c.eligibilities],
    electiveEnrollments: [...c.electiveEnrollments],
    fixedBlocks: [...c.fixedBlocks],
    items: [...c.items],
    itemTeachers: [...c.itemTeachers],
    profileName: options.profileName ?? 'competition',
    constraintConfigs: c.constraintConfigs ? [...c.constraintConfigs] : [],
    displayNames: c.displayNames,
    overrides: options.overrides,
  };
  // The built-in scheduling rules (see engine/challenge/builtin.ts) and any saved rules are part of the
  // problem: every run, check and manual move sees them, not only the rule lab's what-if preview.
  const ruled = options.withoutRules
    ? ctx
    : applyChallengeRules(ctx, [...builtinSchedulingRules(ctx), ...snap.challengeRules]);
  loadedCtxMeta.set(ruled, { versionId: snap.activeVersion?.id ?? null, epoch });

  return {
    ctx: ruled,
    versions: [...snap.versions],
    activeVersion: snap.activeVersion,
    runs: [...snap.runs],
    challengeRules: [...snap.challengeRules],
    issues: [...snap.issues],
  };
}

async function fetchBaseSnapshot(versionId: string | undefined): Promise<BaseSnapshot> {
  const options = { versionId };
  const [
    termRows,
    slotRows,
    deptRows,
    bldgRows,
    rtRows,
    roomRows,
    staffRows,
    groupRows,
    subRows,
    { enrollRows, studentRows },
    subjRows,
    offRows,
    ogRows,
    otRows,
    eligRows,
    fbRows,
    versionRows,
    runRows,
    ruleRows,
    issueRows,
    names,
  ] = await Promise.all([
    db.select().from(terms),
    db.select().from(timeSlots),
    db.select().from(departments),
    db.select().from(buildings),
    db.select().from(roomTypes),
    db.select().from(rooms),
    db.select().from(staff),
    db.select().from(studentGroups),
    db.select().from(subgroups),
    // Students are only needed to resolve elective enrollments (H17); skip the large
    // `students` table entirely when there are none (Q01/Q21).
    db
      .select()
      .from(electiveEnrollments)
      .then(async (enrolls) => ({
        enrollRows: enrolls,
        studentRows: (enrolls.length > 0 ? await db.select().from(students) : []) as Student[],
      })),
    db.select().from(subjects),
    db.select().from(courseOfferings),
    db.select().from(offeringGroups),
    db.select().from(offeringTeachers),
    db.select().from(teacherSubjectEligibility),
    db.select().from(fixedBlocks),
    db.select().from(scheduleVersions).orderBy(desc(scheduleVersions.createdAt)).limit(VERSIONS_LIMIT),
    db.select().from(schedulingRuns).orderBy(desc(schedulingRuns.startedAt)).limit(RUNS_LIMIT),
    db.select().from(challengeRules).orderBy(desc(challengeRules.createdAt)),
    db.select().from(issueReports).orderBy(desc(issueReports.createdAt)).limit(ISSUES_LIMIT),
    loadDisplayNames(),
  ]);

  const rawTerm = termRows[0];
  const term: Term = rawTerm
    ? {
        id: rawTerm.id,
        academicYear: rawTerm.academicYear,
        semester: rawTerm.semester,
        startDate: toStr(rawTerm.startDate),
        endDate: toStr(rawTerm.endDate),
      }
    : { id: 'term-empty', academicYear: 2569, semester: 2, startDate: '2026-11-02', endDate: '2027-03-12' };

  const mappedVersions: ScheduleVersion[] = versionRows.map((v) => ({
    ...v,
    createdAt: toTimestampStr(v.createdAt),
  }));

  // `versions` is capped at VERSIONS_LIMIT; fall back to a direct lookup so an older
  // requested / published version still resolves exactly as before.
  const lookupVersion = async (
    where: ReturnType<typeof eq>,
  ): Promise<ScheduleVersion | undefined> => {
    const rows = await db
      .select()
      .from(scheduleVersions)
      .where(where)
      .orderBy(desc(scheduleVersions.createdAt))
      .limit(1);
    const v = rows[0];
    return v ? { ...v, createdAt: toTimestampStr(v.createdAt) } : undefined;
  };
  const truncatedVersions = versionRows.length >= VERSIONS_LIMIT;
  let requested: ScheduleVersion | undefined;
  if (options.versionId) {
    requested = mappedVersions.find((v) => v.id === options.versionId);
    if (!requested && truncatedVersions) requested = await lookupVersion(eq(scheduleVersions.id, options.versionId));
  }
  let published: ScheduleVersion | undefined;
  if (!requested) {
    published = mappedVersions.find((v) => v.status === 'published');
    if (!published && truncatedVersions) published = await lookupVersion(eq(scheduleVersions.status, 'published'));
  }
  const activeVersion = requested ?? published ?? mappedVersions[0] ?? null;

  let items: ScheduleItem[] = [];
  let itemTeachers: ScheduleItemTeacher[] = [];

  if (activeVersion) {
    const [rawItems, rawIt] = await Promise.all([
      db.select().from(scheduleItems).where(eq(scheduleItems.versionId, activeVersion.id)),
      db
        .select({ itemId: scheduleItemTeachers.itemId, staffId: scheduleItemTeachers.staffId })
        .from(scheduleItemTeachers)
        .innerJoin(scheduleItems, eq(scheduleItemTeachers.itemId, scheduleItems.id))
        .where(eq(scheduleItems.versionId, activeVersion.id)),
    ]);
    items = rawItems.map((i) => ({
      ...i,
      updatedAt: toTimestampStr(i.updatedAt),
    }));
    itemTeachers = rawIt;
  }

  const mappedTimeSlots: TimeSlot[] = slotRows.map((s) => ({
    ...s,
    startTime: String(s.startTime),
    endTime: String(s.endTime),
    openDays: s.openDays ?? [],
  }));

  const mappedRuns: SchedulingRun[] = runRows.map((r) => ({
    ...r,
    softScore: r.softScore != null ? Number(r.softScore) : null,
    fitness: r.fitness != null ? Number(r.fitness) : null,
    startedAt: toTimestampStr(r.startedAt),
    finishedAt: toTimestampStr(r.finishedAt),
  }));

  const mappedRules: ChallengeRule[] = ruleRows.map((r) => ({
    ...r,
    createdAt: toTimestampStr(r.createdAt),
  }));

  const mappedIssues: IssueReport[] = issueRows.map((i) => ({
    ...i,
    affectedDate: toStr(i.affectedDate),
    createdAt: toTimestampStr(i.createdAt),
  }));

  const ctx: BaseSnapshot['ctx'] = {
    term,
    timeSlots: mappedTimeSlots,
    departments: deptRows,
    buildings: bldgRows,
    roomTypes: rtRows,
    rooms: roomRows,
    staff: staffRows.map((s) => ({
      ...s,
      phoneEncrypted: s.phoneEncrypted ? new Uint8Array(s.phoneEncrypted) : null,
    })),
    studentGroups: groupRows,
    subgroups: subRows,
    students: studentRows,
    subjects: subjRows,
    offerings: offRows,
    offeringGroups: ogRows,
    offeringTeachers: otRows,
    eligibilities: eligRows,
    electiveEnrollments: enrollRows,
    fixedBlocks: fbRows,
    items,
    itemTeachers,
    // constraint_configs rows are only ever written as canonical copies of the built-in
    // profiles, so read the profiles themselves: a stale copy would hide preset changes.
    constraintConfigs: [],
    displayNames: { groups: Object.fromEntries(names.group), rooms: Object.fromEntries(names.room) },
  };

  return {
    ctx,
    versions: mappedVersions,
    activeVersion,
    runs: mappedRuns,
    challengeRules: mappedRules,
    issues: mappedIssues,
  };
}

/**
 * Commit a validated `Dataset7Bundle` into TiDB tables (replacing active term/dataset cleanly).
 */
export async function commitDataset7ToDb(params: {
  bundle: Dataset7Bundle;
  fileName: string;
  issues: ImportJob['issues'];
  stats: ImportJob['stats'];
  createdBy?: string | null;
}): Promise<{ jobId: string; counts: Record<string, number>; people: PeopleSyncSummary | null; peopleError?: string }> {
  const scope = `import:${Date.now()}`;
  // Read before the tables are replaced: the people sync needs the old teacher codes (and the ids accounts hold).
  const oldStaff = await db.select({ id: staff.id, code: staff.employeeCode }).from(staff);
  const t = buildDataset7Tables(params.bundle, scope);
  const termRow = t.term;
  const [slotRows, roomRows, staffRows, groupRows, subjectRows, offeringRows, ogRows, otRows, eligRows] = [
    t.timeSlots, t.rooms, t.staff, t.studentGroups, t.subjects, t.offerings, t.offeringGroups, t.offeringTeachers, t.eligibilities,
  ];
  const fbRows: FixedBlock[] = [];
  const ccRows = buildCanonicalConstraintConfigs(scope);
  const jobId = `job:${Date.now()}`;

  await db.transaction(async (tx) => {
    for (const name of [...TABLE_NAMES].reverse()) {
      // A new import replaces all old data (saved rules too); only login accounts and PDPA consents stay.
      if (name === 'accounts' || name === 'consent_records') continue;
      await tx.delete(SCHEMA_TABLES[name]);
    }
    await tx.insert(terms).values(termRow as never);
    if (slotRows.length) await tx.insert(timeSlots).values(slotRows as never);
    const depts = t.departments;
    if (depts.length) await tx.insert(departments).values(depts as never);
    const bldgs = t.buildings;
    if (bldgs.length) await tx.insert(buildings).values(bldgs as never);
    const rts = t.roomTypes;
    if (rts.length) await tx.insert(roomTypes).values(rts as never);
    if (roomRows.length) await tx.insert(rooms).values(roomRows as never);
    if (staffRows.length) await tx.insert(staff).values(staffRows as never);
    if (groupRows.length) await tx.insert(studentGroups).values(groupRows as never);
    if (subjectRows.length) await tx.insert(subjects).values(subjectRows as never);
    if (offeringRows.length) await tx.insert(courseOfferings).values(offeringRows as never);
    if (ogRows.length) await tx.insert(offeringGroups).values(ogRows as never);
    if (otRows.length) await tx.insert(offeringTeachers).values(otRows as never);
    if (eligRows.length) await tx.insert(teacherSubjectEligibility).values(eligRows as never);
    if (fbRows.length) await tx.insert(fixedBlocks).values(fbRows as never);
    if (ccRows.length) await tx.insert(constraintConfigs).values(ccRows as never);
    await tx.insert(importJobs).values({
      id: jobId,
      fileName: params.fileName,
      status: 'committed',
      stats: params.stats ? { ...params.stats, timeslotIds: t.timeslotIds } : null,
      issues: params.issues,
      createdBy: params.createdBy ?? null,
    } as never);
  });

  // Group and room names from the files (shown instead of the ids). Not part of the transaction: a failure
  // here only leaves the old names.
  await saveDisplayNames(params.bundle).catch((e) => console.error('display names not saved:', e));

  invalidateWorkspaceCache();

  // Students / ฝ่ายวิชาการ / accounts follow the new data. The tables above are already committed, so a failure
  // here is reported with the result instead of failing the import.
  let people: PeopleSyncSummary | null = null;
  let peopleError: string | undefined;
  try {
    people = await syncPeopleAfterImport({
      oldStaff,
      newStaff: staffRows.map((x) => ({ id: x.id, code: x.employeeCode })),
      newGroupCodes: groupRows.map((g) => g.groupCode),
      actorId: params.createdBy ?? null,
      jobId,
    });
  } catch (e) {
    peopleError = e instanceof Error ? e.message : String(e);
  }

  return {
    jobId,
    people,
    ...(peopleError ? { peopleError } : {}),
    counts: {
      timeSlots: slotRows.length,
      rooms: roomRows.length,
      staff: staffRows.length,
      studentGroups: groupRows.length,
      subjects: subjectRows.length,
      offerings: offeringRows.length,
      eligibilities: eligRows.length,
    },
  };
}
