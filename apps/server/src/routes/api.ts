import { readFile } from 'node:fs/promises';
import { Router, type Request, type Response } from 'express';
import { desc, eq, inArray } from 'drizzle-orm';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import {
  autoPlaceTray,
  BUILT_IN_PROFILES,
  CONSTRAINT_CATALOG,
  HOMEROOM_SUBJECT_CODE,
  HOMEROOM_SUBJECT_NAME,
  buildQualitySummary4D,
  isHomeroomSubject,
  roomTypeLabelTh,
  evaluateSchedule,
  getProfileConfigs,
  type ChallengeRule,
  type Dataset7ColumnMappingOverrides,
  type Dataset7Files,
  type IssueReport,
  type ScenarioDataset,
  type ScheduleEvaluationContext,
  type ScheduleException,
  type ScheduleVersion,
  type SchedulingAlgorithm,
  type SchedulingRun,
} from '@ptc/shared';
import { db, pool, testConnection } from '../db/client';
import { resolveProjectFile } from '../db/env';
import { contextToDataset7Files, scenarioToDataset7Files, stableId, toCsv } from '../db/scenario-builder';
import JSZip from 'jszip';
import {
  accounts,
  challengeRules,
  importJobs,
  courseOfferings,
  issueReports,
  offeringGroups,
  offeringTeachers,
  roomTypes,
  scheduleExceptions,
  scheduleVersions,
  schedulingRuns,
  studentGroups,
  students,
  subgroups,
  subjects,
  teacherSubjectEligibility,
  timeSlots,
} from '../db/schema';
import { seedScenarioIntoDb, type SeedScenarioCode } from '../db/seed';
import {
  diffScheduleVersions,
  evaluateChallengeImpact,
  proposeEmergencyFix,
  proposeFixOptions,
  runAgenticPipeline,
  runRepair,
} from '../engine';
import { verifyPassword } from '../lib/password';
import { requireRole, signAuthToken } from '../middleware/auth';
import { activityLogger, listActivity, logActivity } from '../services/activity.service';
import { decideRegistration, findPerson, listDirectory, listRegistrations, register, RegisterInput, registerOptions, resolveLinks } from '../services/people.service';
import { isRealAdmin } from '../services/accounts.service';
import { exportCompetitionOutputCsv, exportTimetableCsv } from '../services/export/csv';
import { exportTimetableExcel } from '../services/export/excel';
import { exportTimetablePdf } from '../services/export/pdf';
import type { ExportViewMode } from '../services/export/shared';
import { DEFAULT_COLUMN_MAPPING, MAX_PERIOD, parseDataset7, periodsAfter, validateDataset7 } from '../services/import';
import { dataset7ToXlsx, xlsxSheetToCsv, xlsxToDataset7 } from '../services/import/excel';
import { saveScheduleVersionAtomic, updateScheduleItemsAtomic } from '../services/occupancy.service';
import { getItemHistory, getStaffProfile, listStaffCardProfiles, saveStaffPhoto, saveStaffProfile } from '../services/staff-profile.service';
import { registerWeeklyRoutes } from './weekly';
import { registerAdminRoutes } from './admin';
import {
  commitDataset7ToDb,
  evaluateWorkspaceCached,
  invalidateWorkspaceCache,
  loadContextFromDb,
  type LoadedWorkspace,
} from '../services/schedule-loader.service';
import { applySegmentPlan, loadExceptionsFor, planJoin, planSplit, withPlan, type SegmentPlan } from '../services/segments.service';
import { ensureLoginAccounts, RETIRED_USERNAMES } from '../services/accounts.service';
import type { PeopleSyncSummary } from '../services/people-sync';
import { previewPeopleSync } from '../services/people-sync.service';
import { SCENARIOS_CATALOG_25 } from '../data/scenarios-catalog';

/** Fictional ฝ่ายวิชาการ staff for the sample people list. */
const SAMPLE_ACADEMIC = [
  'code,full_name,position',
  'AC001,นางสาวกมลวรรณ ศรีสุข,รองผู้อำนวยการฝ่ายวิชาการ',
  'AC002,นายธีรวัฒน์ ใจดี,หัวหน้างานพัฒนาหลักสูตรการเรียนการสอน',
  'AC003,นางพรทิพย์ บุญมา,หัวหน้างานทะเบียน',
  'AC004,นายสุรเชษฐ์ แก้วมณี,หัวหน้างานวัดผลและประเมินผล',
  'AC005,นางสาวอรอุมา ทองดี,หัวหน้างานวิทยบริการและห้องสมุด',
  'AC006,นายณัฐพล รุ่งเรือง,เจ้าหน้าที่งานตารางสอน',
  'AC007,นางสาวปิยนุช พรหมมา,เจ้าหน้าที่งานทะเบียน',
  'AC008,นายวีระพงษ์ สายทอง,หัวหน้างานสื่อการเรียนการสอน',
].join('\n');

function strParam(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

/** Same timestamp/date normalisation as `schedule-loader.service`. */
function toTimestampStr(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().replace('T', ' ').slice(0, 19);
  return String(v);
}

function toDateStr(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return v == null ? '' : String(v);
}

/**
 * Slim `context` payload for schedule views: no per-item XAI (fetch on demand via
 * `/items/:itemId/explain`), no encrypted phones, no `students`.
 */
function serializeScheduleContext(ctx: ScheduleEvaluationContext) {
  return {
    term: ctx.term,
    timeSlots: ctx.timeSlots,
    departments: ctx.departments,
    buildings: ctx.buildings,
    roomTypes: ctx.roomTypes,
    rooms: ctx.rooms,
    staff: ctx.staff.map((s) => ({ ...s, phoneEncrypted: null })),
    studentGroups: ctx.studentGroups,
    subgroups: ctx.subgroups,
    subjects: ctx.subjects,
    offerings: ctx.offerings,
    offeringGroups: ctx.offeringGroups,
    offeringTeachers: [],
    eligibilities: [],
    fixedBlocks: ctx.fixedBlocks,
    items: ctx.items.map((i) => ({ ...i, explanation: null })),
    itemTeachers: ctx.itemTeachers,
  };
}

function serializeScheduleReport(
  report: ReturnType<typeof evaluateWorkspaceCached>['report'],
  fullXai: boolean,
) {
  if (fullXai) return report;
  const hardItemIds = new Set<string>();
  for (const v of report.hardViolations) {
    for (const id of v.itemIds) hardItemIds.add(id);
  }
  const compactExplanations: typeof report.itemExplanations = {};
  for (const id of hardItemIds) {
    if (report.itemExplanations[id]) compactExplanations[id] = report.itemExplanations[id];
  }
  return {
    ...report,
    softPenalties: report.softPenalties.map((s) => ({ ...s, details: [] })),
    itemExplanations: compactExplanations,
  };
}

function parseTimestamp(d = new Date()): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

const RunSchema = z.object({
  algorithm: z.enum(['greedy', 'csp_ga', 'csp_sa', 'cpsat']).default('csp_ga'),
  profileName: z.string().default('competition'),
  seed: z.coerce.number().int().default(2026),
  maxIterations: z.coerce.number().int().min(1).max(200).default(16),
  timeLimitSec: z.coerce.number().int().min(2).max(180).default(45),
  scenarioCode: z.string().nullable().optional(),
  versionName: z.string().optional(),
});

const LoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const MoveItemSchema = z.object({
  dayOfWeek: z.number().int().min(1).max(7).nullable().optional(),
  startPeriod: z.number().int().min(1).max(MAX_PERIOD).nullable().optional(),
  roomId: z.string().nullable().optional(),
  isLocked: z.boolean().optional(),
  status: z.enum(['scheduled', 'unplaced_tray']).optional(),
  teacherIds: z.array(z.string()).optional(),
});

const AdvisorSchema = z.object({ staffId: z.string().min(1).nullable() });

const ChallengeRuleSchema = z.object({
  category: z.enum(['time', 'room', 'subject', 'teacher']),
  ruleType: z.string().min(1),
  target: z.record(z.string(), z.unknown()).default({ all: true }),
  params: z.record(z.string(), z.unknown()).default({}),
  mode: z.enum(['hard', 'soft']).default('hard'),
  description: z.string().default(''),
});

const IssueSchema = z.object({
  category: z.enum(['teacher_leave', 'room_outage', 'schedule_conflict', 'system_bug']),
  affectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  affectedStaffId: z.string().nullable().optional(),
  affectedRoomId: z.string().nullable().optional(),
  description: z.string().default(''),
});

const BenchmarkSchema = z.object({
  algorithms: z.array(z.enum(['greedy', 'csp_ga', 'csp_sa'])).default(['greedy', 'csp_ga', 'csp_sa']),
  profiles: z.array(z.string()).default(['competition', 'teacher_first', 'room_first']),
  seeds: z.array(z.number().int()).default([101, 202, 303]),
  maxIterations: z.number().int().min(2).max(50).default(10),
  timeLimitSec: z.coerce.number().int().min(2).max(30).default(10),
});

function summarizeStd(nums: number[]): { mean: number; sd: number } {
  if (nums.length === 0) return { mean: 0, sd: 0 };
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((s, x) => s + (x - mean) ** 2, 0) / nums.length;
  return {
    mean: Math.round(mean * 100) / 100,
    sd: Math.round(Math.sqrt(variance) * 100) / 100,
  };
}

export function createApiRouter(): Router {
  const router = Router();

  // ---- Health & Auth -------------------------------------------------------
  router.get('/health', async (_req: Request, res: Response) => {
    try {
      const dbInfo = await testConnection();
      res.json({
        ok: true,
        app: 'PTC Smart Schedule V4',
        database: dbInfo.database,
        dbVersion: dbInfo.version,
        tableCount: dbInfo.tableCount,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // A student's own group (from the people directory) lets the timetable open on it.
  router.get('/auth/me', async (req: Request, res: Response) => {
    const u = req.user;
    const person = u?.studentId ? await findPerson(u.studentId).catch(() => null) : null;
    res.json({ user: u ? { ...u, groupCode: person?.groupCode ?? null, fullName: person?.fullName ?? null } : null });
  });

  router.get('/auth/register-options', async (_req: Request, res: Response) => {
    res.json(await registerOptions());
  });

  // Self-registration for ครู / นักเรียน / ฝ่ายวิชาการ (never admin): waits for an admin to approve.
  router.post('/auth/register', async (req: Request, res: Response) => {
    const parsed = RegisterInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'ข้อมูลไม่ถูกต้อง' });
    try {
      await register(parsed.data);
      await logActivity(req, 'register_request', { username: parsed.data.username, role: parsed.data.role }, null);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid credentials payload', issues: parsed.error.issues });
      return;
    }
    const { username, password } = parsed.data;
    await ensureLoginAccounts();
    const found = RETIRED_USERNAMES.includes(username) ? [] : await db.select().from(accounts).where(eq(accounts.username, username)).limit(1);
    const acc = found[0];
    if (!acc || acc.role === 'viewer' || !verifyPassword(password, acc.passwordHash)) {
      await logActivity(req, 'login_failed', { username: username.slice(0, 50) }, acc?.id ?? null);
      res.status(401).json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
      return;
    }
    const links = await resolveLinks(acc);
    const userPayload = {
      accountId: acc.id,
      username: acc.username,
      role: acc.role,
      staffId: links.staffId,
      studentId: links.studentId,
    };
    await logActivity(req, 'login', { username: acc.username, role: acc.role }, acc.id);
    await db.update(accounts).set({ lastLoginAt: parseTimestamp() } as never).where(eq(accounts.id, acc.id));
    const token = signAuthToken(userPayload);
    res.json({ token, user: { ...userPayload, isPublicGuest: false } });
  });

  // Everything below needs a signed-in account.
  router.use((req: Request, res: Response, next) => {
    if (!req.user) return void res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
    next();
  });
  router.use(activityLogger);

  router.post('/auth/logout', async (req: Request, res: Response) => {
    await logActivity(req, 'logout', { username: req.user!.username });
    res.json({ ok: true });
  });

  // Who may change what. Auto-scheduling, imports and publishing are admin-only; timetable edits admin / ฝ่ายวิชาการ.
  const adminOnly = requireRole('admin');
  const managers = requireRole('admin', 'scheduler');
  router.get(['/import/templates', '/import/current', '/import/backup'], adminOnly);
  router.post(
    ['/runs', '/benchmark', '/scenarios/:code/load', '/import/preview', '/import/commit', '/timeslots/extend', '/import/excel/export', '/import/excel/import', '/versions/:id/publish', '/challenge/rules', '/challenge/evaluate', '/challenge/apply'],
    adminOnly,
  );
  router.delete('/challenge/rules/:id', adminOnly);
  router.post('/schedule/:versionId/auto-place', adminOnly);
  router.patch('/schedule/:versionId/items/:itemId', managers);
  router.post(
    ['/schedule/:versionId/items-batch', '/schedule/:versionId/items/:itemId/split', '/schedule/:versionId/items/:itemId/join', '/schedule/:versionId/items/:itemId/fix-options'],
    managers,
  );

  // ---- Dashboard & Reference Catalog --------------------------------------
  router.get('/dashboard', async (req: Request, res: Response) => {
    const profileName = strParam(req.query.profile as string | undefined) || 'competition';
    const ws = await loadContextFromDb({ profileName });
    const { report, qualitySummary: summary } = evaluateWorkspaceCached(ws.ctx, { includePassedExplanations: false });
    res.json({
      term: ws.ctx.term,
      activeVersion: ws.activeVersion,
      versionsCount: ws.versions.length,
      runsCount: ws.runs.length,
      latestRun: ws.runs[0] ?? null,
      counts: {
        departments: ws.ctx.departments.length,
        groups: ws.ctx.studentGroups.length,
        staff: ws.ctx.staff.length,
        rooms: ws.ctx.rooms.length,
        subjects: ws.ctx.subjects.length,
        offerings: ws.ctx.offerings.length,
        scheduledItems: ws.ctx.items.filter((i) => i.status === 'scheduled').length,
        unplacedItems: ws.ctx.items.filter((i) => i.status === 'unplaced_tray').length,
      },
      report: {
        profileName: report.profileName,
        hardCount: report.hardCount,
        totalPenalty: report.totalPenalty,
        fitness: report.fitness,
        multiObjective: report.multiObjective,
      },
      qualitySummary: summary,
      catalog: CONSTRAINT_CATALOG,
      profiles: BUILT_IN_PROFILES,
    });
  });

  // ---- Scenarios (Q01–Q25 catalog + 1-click load Q01/Q21) ------------------
  router.get('/scenarios', async (_req: Request, res: Response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         (SELECT COUNT(*) FROM departments) AS departments,
         (SELECT COUNT(*) FROM student_groups) AS student_groups,
         (SELECT COUNT(*) FROM staff) AS staff,
         (SELECT COUNT(*) FROM rooms) AS rooms,
         (SELECT COUNT(*) FROM subjects) AS subjects,
         (SELECT COUNT(*) FROM course_offerings) AS course_offerings`,
    );
    const c = rows[0] ?? {};
    res.json({
      scenarios: SCENARIOS_CATALOG_25,
      currentCounts: {
        departments: Number(c.departments ?? 0),
        groups: Number(c.student_groups ?? 0),
        staff: Number(c.staff ?? 0),
        rooms: Number(c.rooms ?? 0),
        offerings: Number(c.course_offerings ?? 0),
      },
    });
  });

  router.post('/scenarios/:code/load', async (req: Request, res: Response) => {
    const rawCode = strParam(req.params.code).toUpperCase();
    const item = SCENARIOS_CATALOG_25.find((s) => s.code === rawCode);
    const target: SeedScenarioCode = rawCode === 'Q21' ? 'Q21' : item?.loadableDataset ?? 'Q01';
    const seeded = await seedScenarioIntoDb(target);
    invalidateWorkspaceCache();
    const autoRun = req.body?.autoRun === true;
    let runResult = null;
    if (autoRun) {
      const ws = await loadContextFromDb({ profileName: String(req.body?.profileName ?? 'competition') });
      const pipe = runAgenticPipeline({
        ctx: ws.ctx,
        algorithm: 'csp_ga',
        seed: Number(req.body?.seed ?? 2026),
        maxIterations: target === 'Q21' ? 6 : 12,
        timeLimitSec: 40,
        versionId: `ver:${target}:${Date.now()}`,
      });
      await saveScheduleVersionAtomic({
        version: {
          id: pipe.versionId,
          termId: ws.ctx.term.id,
          name: `${target}_auto_${new Date().toISOString().slice(11, 19)}`,
          source: 'run',
          status: 'published',
          parentVersionId: null,
          createdBy: req.user?.accountId ?? null,
          createdAt: parseTimestamp(),
        },
        ctx: ws.ctx,
        items: pipe.items,
        itemTeachers: pipe.itemTeachers,
        auditAccountId: req.user?.accountId ?? null,
      });
      await db.insert(schedulingRuns).values({
        id: `run:${Date.now()}`,
        termId: ws.ctx.term.id,
        scenarioCode: rawCode,
        algorithm: pipe.algorithm,
        profileName: pipe.report.profileName,
        seed: pipe.seed,
        maxIterations: target === 'Q21' ? 6 : 12,
        timeLimitSec: 40,
        status: 'done',
        progressPct: 100,
        startedAt: parseTimestamp(),
        finishedAt: parseTimestamp(),
        durationMs: pipe.durationMs,
        hardViolations: pipe.report.hardCount,
        softScore: pipe.report.totalPenalty.toFixed(2),
        fitness: pipe.report.fitness.toFixed(4),
        unplacedCount: pipe.qualitySummary.scheduleCompleteness.unplacedCount,
        metrics: pipe.report.multiObjective as unknown as Record<string, unknown>,
        agentLog: pipe.agentLog,
        versionId: pipe.versionId,
      } as never);
      invalidateWorkspaceCache();
      runResult = { versionId: pipe.versionId, report: pipe.report, qualitySummary: pipe.qualitySummary };
    }
    res.json({
      ok: true,
      requestedCode: rawCode,
      loadedDataset: target,
      totalRows: seeded.totalRows,
      durationMs: seeded.durationMs,
      runResult,
    });
  });

  // ---- Data Import & Data Check --------------------------------------------
  // Sample data: `small` = one department (Q01), `full` = the whole college (Q21: 10 departments, 60 groups,
  // 120 teachers, 70 rooms). Also sample student and ฝ่ายวิชาการ lists for the people directory.
  router.get('/import/templates', async (req: Request, res: Response) => {
    const full = req.query.set === 'full';
    const q = JSON.parse(await readFile(resolveProjectFile('scenarios', full ? 'Q21.json' : 'Q01.json'), 'utf8')) as ScenarioDataset;
    const groupCode = new Map(q.tables.student_groups.map((g) => [g.id, g.groupCode]));
    const students = ['student_code,full_name,group_code', ...q.tables.students.map((s) => `${s.studentCode},${s.fullName},${groupCode.get(s.groupId) ?? ''}`)].join('\n');
    res.json({
      set: full ? 'full' : 'small',
      files: scenarioToDataset7Files(q),
      people: { students, academic: SAMPLE_ACADEMIC },
      defaultMapping: DEFAULT_COLUMN_MAPPING,
    });
  });

  // The 7 files as one Excel workbook (one sheet each) and back.
  router.post('/import/excel/export', async (req: Request, res: Response) => {
    const parsed = z
      .object({ files: z.record(z.string(), z.string()), name: z.string().regex(/^[\w.-]{1,60}$/).optional() })
      .safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
    try {
      const buf = await dataset7ToXlsx(parsed.data.files);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${parsed.data.name ?? 'ptc-import-7-files'}.xlsx"`);
      res.send(buf);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
  router.post('/import/excel/import', async (req: Request, res: Response) => {
    const parsed = z.object({ data: z.string().min(1).max(14_000_000) }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'ไฟล์ใหญ่เกินไปหรือไม่ถูกต้อง' });
    try {
      res.json(await xlsxToDataset7(Buffer.from(parsed.data.data, 'base64')));
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  // The data now in the system: the 7 files plus the student / ฝ่ายวิชาการ lists, in the import format,
  // so it can be downloaded, edited in Excel and imported again.
  const currentData = async () => {
    const [ws, students, academic] = await Promise.all([loadContextFromDb({}), listDirectory('student'), listDirectory('academic')]);
    return {
      ws,
      files: contextToDataset7Files(ws.ctx),
      people: {
        student: toCsv(['student_code', 'full_name', 'group_code'], students.map((p) => [p.code, p.fullName, p.groupCode])),
        academic: toCsv(['code', 'full_name', 'position'], academic.map((p) => [p.code, p.fullName, p.position])),
      },
    };
  };
  router.get('/import/current', async (_req: Request, res: Response) => {
    try {
      const { files, people } = await currentData();
      res.json({ files, people });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
  // Back up everything: one .xlsx (re-importable with "นำเข้าไฟล์ Excel") or a .zip of CSV files; both add the timetable.
  router.get('/import/backup', async (req: Request, res: Response) => {
    const zip = req.query.format === 'zip';
    try {
      const { ws, files, people } = await currentData();
      const [job] = await db.select().from(importJobs).orderBy(desc(importJobs.createdAt)).limit(1);
      const timetable = exportCompetitionOutputCsv(ws.ctx, (job?.stats as { timeslotIds?: Record<string, string> } | null)?.timeslotIds);
      const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
      await logActivity(req, 'backup', { format: zip ? 'zip' : 'xlsx' });
      if (zip) {
        const z = new JSZip();
        const bom = '﻿';
        for (const [key, text] of Object.entries(files)) z.file(`${key}.csv`, bom + text);
        z.file('students.csv', bom + people.student);
        z.file('academic.csv', bom + people.academic);
        z.file('output.csv', timetable);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="ptc-backup-${date}-csv.zip"`);
        return void res.send(await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      }
      const buf = await dataset7ToXlsx(files, people, [['ตารางเรียน (output)', timetable.toString('utf8')]]);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="ptc-backup-${date}.xlsx"`);
      res.send(buf);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  // Staff-list page: one people sheet of an .xlsx as CSV, then imported like a CSV file (admin only).
  router.post('/import/excel/sheet', async (req: Request, res: Response) => {
    if (!req.user || req.user.isPublicGuest || req.user.role !== 'admin') return void res.status(403).json({ error: 'เฉพาะบัญชีผู้ดูแลระบบเท่านั้น' });
    const parsed = z.object({ data: z.string().min(1).max(14_000_000), kind: z.enum(['teacher', 'student', 'academic']) }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'ไฟล์ใหญ่เกินไปหรือไม่ถูกต้อง' });
    try {
      res.json(await xlsxSheetToCsv(Buffer.from(parsed.data.data, 'base64'), parsed.data.kind));
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post('/import/preview', async (req: Request, res: Response) => {
    const files = (req.body?.files ?? {}) as Dataset7Files;
    const mapping = req.body?.mapping as Dataset7ColumnMappingOverrides | undefined;
    const bundle = parseDataset7(files, mapping);
    const validation = validateDataset7(bundle);
    // Who the commit would remove / move out of a group / relink (students, ฝ่ายวิชาการ, accounts). Only when
    // groups and teachers were read, since a missing file would look like "everyone leaves".
    let people: PeopleSyncSummary | null = null;
    if (bundle.studentGroups.length > 0 && bundle.teachers.length > 0) {
      try {
        people = await previewPeopleSync(
          bundle.studentGroups.map((g) => g.groupCode),
          bundle.teachers.map((t) => t.teacherCode),
        );
      } catch {
        people = null;
      }
    }
    res.json({ validation, people, defaultMapping: DEFAULT_COLUMN_MAPPING });
  });

  /** Add one-hour periods after the last one up to MAX_PERIOD (open on the same days), keeping every other row. */
  router.post('/timeslots/extend', async (req: Request, res: Response) => {
    const rows = await db.select().from(timeSlots);
    const last = rows.reduce<(typeof rows)[number] | null>((a, r) => (!a || r.period > a.period ? r : a), null);
    if (!last) {
      res.status(400).json({ error: 'ยังไม่มีคาบเรียนในระบบ' });
      return;
    }
    const added = periodsAfter({ period: last.period, endTime: String(last.endTime) }).map((p) => ({
      ...p,
      id: crypto.randomUUID(),
      termId: last.termId,
      shift: 'day' as const, // every group may be scheduled until the last period
      openDays: last.openDays,
    }));
    if (added.length) await db.insert(timeSlots).values(added);
    invalidateWorkspaceCache();
    await logActivity(req, 'extend_periods', { added: added.map((a) => a.period), max: MAX_PERIOD });
    res.json({ ok: true, added: added.map(({ period, startTime, endTime }) => ({ period, startTime, endTime })) });
  });

  router.post('/import/commit', async (req: Request, res: Response) => {
    const files = (req.body?.files ?? {}) as Dataset7Files;
    const mapping = req.body?.mapping as Dataset7ColumnMappingOverrides | undefined;
    const bundle = parseDataset7(files, mapping);
    const validation = validateDataset7(bundle);
    if (!validation.valid && !req.body?.force) {
      res.status(400).json({ error: 'พบข้อผิดพลาดในข้อมูล กรุณาแก้ไขก่อนนำเข้า', validation });
      return;
    }
    const committed = await commitDataset7ToDb({
      bundle,
      fileName: String(req.body?.fileName ?? 'dataset7.zip'),
      issues: validation.issues,
      stats: validation.stats,
      createdBy: req.user?.accountId ?? null,
    });
    res.json({ ok: true, ...committed, validation });
  });

  // ---- Solver Runs & Agentic Pipeline --------------------------------------
  router.get('/runs', async (_req: Request, res: Response) => {
    const rows = await db.select().from(schedulingRuns).orderBy(desc(schedulingRuns.startedAt)).limit(50);
    const runs: SchedulingRun[] = rows.map((r) => ({
      ...r,
      softScore: r.softScore != null ? Number(r.softScore) : null,
      fitness: r.fitness != null ? Number(r.fitness) : null,
      startedAt: toTimestampStr(r.startedAt),
      finishedAt: toTimestampStr(r.finishedAt),
    }));
    res.json({ runs, profiles: BUILT_IN_PROFILES, catalog: getProfileConfigs('competition') });
  });

  router.post('/runs', async (req: Request, res: Response) => {
    const parsed = RunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'พารามิเตอร์ไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    const opts = parsed.data;
    const ws = await loadContextFromDb({ profileName: opts.profileName });
    const runId = `run:${Date.now()}`;
    const versionId = `ver:${Date.now()}`;
    const pipe = runAgenticPipeline({
      ctx: ws.ctx,
      algorithm: opts.algorithm as SchedulingAlgorithm,
      seed: opts.seed,
      maxIterations: opts.maxIterations,
      timeLimitSec: opts.timeLimitSec,
      versionId,
    });

    const versionName =
      opts.versionName?.trim() || `${opts.algorithm.toUpperCase()} (${opts.profileName}) #${opts.seed}`;

    await saveScheduleVersionAtomic({
      version: {
        id: versionId,
        termId: ws.ctx.term.id,
        name: versionName,
        source: 'run',
        status: pipe.report.hardCount === 0 ? 'published' : 'draft',
        parentVersionId: ws.activeVersion?.id ?? null,
        createdBy: req.user?.accountId ?? null,
        createdAt: parseTimestamp(),
      },
      ctx: ws.ctx,
      items: pipe.items,
      itemTeachers: pipe.itemTeachers,
      auditAccountId: req.user?.accountId ?? null,
    });

    const runRow = {
      id: runId,
      termId: ws.ctx.term.id,
      scenarioCode: opts.scenarioCode ?? null,
      algorithm: pipe.algorithm,
      profileName: pipe.report.profileName,
      seed: pipe.seed,
      maxIterations: opts.maxIterations,
      timeLimitSec: opts.timeLimitSec,
      status: 'done' as const,
      progressPct: 100,
      startedAt: parseTimestamp(new Date(Date.now() - pipe.durationMs)),
      finishedAt: parseTimestamp(),
      durationMs: pipe.durationMs,
      hardViolations: pipe.report.hardCount,
      softScore: pipe.report.totalPenalty.toFixed(2),
      fitness: pipe.report.fitness.toFixed(4),
      unplacedCount: pipe.qualitySummary.scheduleCompleteness.unplacedCount,
      metrics: pipe.report.multiObjective as unknown as Record<string, unknown>,
      agentLog: pipe.agentLog,
      versionId,
    };
    await db.insert(schedulingRuns).values(runRow as never);
    invalidateWorkspaceCache();

    res.json({
      run: runRow,
      versionId,
      versionName,
      report: pipe.report,
      qualitySummary: pipe.qualitySummary,
      agentLog: pipe.agentLog,
    });
  });

  // ---- Schedule Workspace & Views ------------------------------------------
  router.get('/schedule/latest', async (req: Request, res: Response) => {
    const profileName = strParam(req.query.profile as string | undefined) || 'competition';
    const fullXai = req.query.fullXai === 'true';
    const ws = await loadContextFromDb({ profileName });
    const { report, qualitySummary } = evaluateWorkspaceCached(ws.ctx, {
      includePassedExplanations: fullXai,
    });
    res.json({
      version: ws.activeVersion,
      versions: ws.versions,
      context: serializeScheduleContext(ws.ctx),
      report: serializeScheduleReport(report, fullXai),
      qualitySummary,
    });
  });

  // On-demand full XAI (passed + failed checks) for a single item.
  router.get('/schedule/:versionId/items/:itemId/explain', async (req: Request, res: Response) => {
    const versionId = strParam(req.params.versionId);
    const itemId = strParam(req.params.itemId);
    const profileName = strParam(req.query.profile as string | undefined) || 'competition';
    const isLatest = versionId === 'latest';
    const ws = await loadContextFromDb({ versionId: isLatest ? undefined : versionId, profileName });
    const versionMatches = isLatest || ws.activeVersion?.id === versionId;
    if (!versionMatches || !ws.ctx.items.some((i) => i.id === itemId)) {
      res.status(404).json({ error: 'ไม่พบคาบเรียนที่ระบุในตารางสอนนี้' });
      return;
    }
    const { report } = evaluateWorkspaceCached(ws.ctx, { includePassedExplanations: true });
    res.json({ itemId, explanations: report.itemExplanations[itemId] ?? [] });
  });

  router.get('/schedule/:versionId', async (req: Request, res: Response) => {
    const versionId = strParam(req.params.versionId);
    const profileName = strParam(req.query.profile as string | undefined) || 'competition';
    const fullXai = req.query.fullXai === 'true';
    const ws = await loadContextFromDb({ versionId, profileName });
    if (!ws.activeVersion || ws.activeVersion.id !== versionId) {
      res.status(404).json({ error: 'ไม่พบเวอร์ชันตารางสอนที่ระบุ' });
      return;
    }
    const { report, qualitySummary } = evaluateWorkspaceCached(ws.ctx, {
      includePassedExplanations: fullXai,
    });
    res.json({
      version: ws.activeVersion,
      versions: ws.versions,
      context: serializeScheduleContext(ws.ctx),
      report: serializeScheduleReport(report, fullXai),
      qualitySummary,
    });
  });

  /** Apply item patches in one transaction; DB `uq_no_clash` turns any clash into HTTP 409. */
  const applyItemChanges = async (
    req: Request,
    res: Response,
    versionId: string,
    changes: Array<{ itemId: string; patch: z.infer<typeof MoveItemSchema> }>,
  ) => {
    if (!['admin', 'scheduler'].includes(req.user?.role ?? '')) {
      res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้น — ครูโปรดส่งคำขอในหน้าตารางรายสัปดาห์' });
      return;
    }
    const ws = await loadContextFromDb({ versionId });
    try {
      // No re-evaluation here: the editor updates optimistically; scores refresh on the next schedule load.
      const items = await updateScheduleItemsAtomic({ versionId, ctx: ws.ctx, changes, updatedBy: req.user?.accountId ?? null });
      res.json({ item: items[0], items });
    } catch (err) {
      const causeMsg = (err as { cause?: { message?: string } } | null)?.cause?.message ?? '';
      const msg = causeMsg || (err instanceof Error ? err.message : String(err));
      const isClash = msg.includes('uq_no_clash') || msg.includes('Duplicate entry');
      res.status(isClash ? 409 : 400).json({
        error: isClash ? 'ย้ายไม่ได้: ตารางจะชนกัน (ครู ห้อง หรือกลุ่มเรียนซ้อนคาบ)' : msg.slice(0, 300),
      });
    }
  };

  router.patch('/schedule/:versionId/items/:itemId', async (req: Request, res: Response) => {
    const parsed = MoveItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลการย้ายคาบไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    await applyItemChanges(req, res, strParam(req.params.versionId), [{ itemId: strParam(req.params.itemId), patch: parsed.data }]);
  });

  // Put tray blocks (e.g. a subject just added) into the master timetable automatically, leaving every
  // placed class where it is. A placement that would add a Hard violation is dropped (stays in the tray).
  router.post('/schedule/:versionId/auto-place', async (req: Request, res: Response) => {
    const parsed = z.object({ itemIds: z.array(z.string().min(1)).max(1000).optional() }).safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
    const versionId = strParam(req.params.versionId);
    try {
      const ws = await loadContextFromDb({ versionId });
      if (ws.activeVersion?.id !== versionId && !ws.versions.some((v) => v.id === versionId)) throw new Error('ไม่พบตารางเวอร์ชันนี้');
      const { placed, failed } = autoPlaceTray(ws.ctx, parsed.data.itemIds);
      const withPlaced = (ps: typeof placed) => {
        const at = new Map(ps.map((p) => [p.itemId, p]));
        return {
          ...ws.ctx,
          items: ws.ctx.items.map((i) => {
            const p = at.get(i.id);
            return p ? { ...i, dayOfWeek: p.day, startPeriod: p.period, roomId: p.roomId ?? i.roomId, status: 'scheduled' as const } : i;
          }),
        };
      };
      let hard = evaluateSchedule(ws.ctx, { includePassedExplanations: false }).hardCount;
      const kept: typeof placed = [];
      for (const p of placed) {
        const h = evaluateSchedule(withPlaced([...kept, p]), { includePassedExplanations: false }).hardCount;
        if (h <= hard) {
          kept.push(p);
          hard = h;
        } else failed.push(p.itemId);
      }
      if (kept.length) {
        await updateScheduleItemsAtomic({
          versionId,
          ctx: ws.ctx,
          changes: kept.map((p) => ({ itemId: p.itemId, patch: { dayOfWeek: p.day, startPeriod: p.period, status: 'scheduled' as const, roomId: p.roomId } })),
          updatedBy: req.user?.accountId ?? null,
        });
      }
      res.json({ placed: kept, failed, hardCount: hard });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Move/swap/undo several items atomically: { changes: [{ itemId, dayOfWeek, startPeriod, status, ... }] }
  router.post('/schedule/:versionId/items-batch', async (req: Request, res: Response) => {
    const parsed = z
      .object({ changes: z.array(MoveItemSchema.extend({ itemId: z.string().min(1) })).min(1).max(20) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลการย้ายคาบไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    const changes = parsed.data.changes.map(({ itemId, ...patch }) => ({ itemId, patch }));
    await applyItemChanges(req, res, strParam(req.params.versionId), changes);
  });

  // Split a class block into whole-period pieces ({ sizes: [1, 2] }) or join it with the next piece.
  const segmentRoute = (
    make: (ctx: LoadedWorkspace['ctx'], versionId: string, itemId: string, body: unknown, exceptions: ScheduleException[]) => SegmentPlan,
  ) =>
    async (req: Request, res: Response) => {
      if (!['admin', 'scheduler'].includes(req.user?.role ?? '')) return void res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้น' });
      const versionId = strParam(req.params.versionId);
      const itemId = strParam(req.params.itemId);
      try {
        const ws = await loadContextFromDb({ versionId, profileName: String(req.body?.profileName ?? 'competition') });
        // Weekly changes of this subject carry over to the new pieces / joined block inside the plan.
        const offeringId = ws.ctx.items.find((i) => i.id === itemId)?.offeringId;
        const exceptions = await loadExceptionsFor(ws.ctx.items.filter((i) => i.offeringId === offeringId).map((i) => i.id));
        const plan = make(ws.ctx, versionId, itemId, req.body, exceptions);
        // A pending teacher request points at these item ids; it must be decided first.
        const [reqs] = await pool
          .query<RowDataPacket[]>("SELECT payload FROM change_requests WHERE status LIKE 'pending%'")
          .catch(() => [[] as RowDataPacket[]] as const);
        if (reqs.some((r) => plan.removeIds.some((id) => JSON.stringify(r.payload).includes(id)))) {
          throw new Error('มีคำขอของครูเกี่ยวกับคาบนี้รออนุมัติอยู่ — ตัดสินคำขอที่เมนู "อนุมัติการลา & ย้ายคาบ" ก่อน');
        }
        const before = evaluateSchedule(ws.ctx, { includePassedExplanations: false }).hardCount;
        const after = evaluateSchedule(withPlan(ws.ctx, plan), { includePassedExplanations: false }).hardCount;
        if (after > before) throw new Error('ทำไม่ได้: จะทำให้ผิดเงื่อนไข Hard (เช่น วิชานี้ต้องเรียนติดกัน)');
        await applySegmentPlan({ ctx: ws.ctx, versionId, plan, updatedBy: req.user?.accountId ?? null });
        res.json({ ok: true, label: plan.label, pattern: plan.pattern });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
      }
    };
  router.post(
    '/schedule/:versionId/items/:itemId/split',
    segmentRoute((ctx, versionId, itemId, body, exceptions) => {
      const parsed = z.object({ sizes: z.array(z.number().int().min(1).max(12)).min(2).max(12) }).safeParse(body);
      if (!parsed.success) throw new Error('รูปแบบการแบ่งคาบไม่ถูกต้อง');
      return planSplit(ctx, versionId, itemId, parsed.data.sizes, exceptions);
    }),
  );
  router.post('/schedule/:versionId/items/:itemId/join', segmentRoute((ctx, versionId, itemId, _body, exceptions) => planJoin(ctx, versionId, itemId, exceptions)));

  router.post('/schedule/:versionId/items/:itemId/fix-options', async (req: Request, res: Response) => {
    const versionId = strParam(req.params.versionId);
    const itemId = strParam(req.params.itemId);
    const profileName = String(req.body?.profileName ?? 'competition');
    const ws = await loadContextFromDb({ versionId, profileName });
    const options = proposeFixOptions(ws.ctx, itemId);
    res.json({ options });
  });

  // ---- Master data: advisors & subjects ------------------------------------
  router.put('/groups/:id/advisor', managers, async (req: Request, res: Response) => {
    const parsed = AdvisorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลครูที่ปรึกษาไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    const groupId = strParam(req.params.id);
    const advisorId = parsed.data.staffId;
    const ws = await loadContextFromDb();
    const group = ws.ctx.studentGroups.find((g) => g.id === groupId);
    if (!group) {
      res.status(404).json({ error: 'ไม่พบกลุ่มเรียน' });
      return;
    }
    if (advisorId && !ws.ctx.staff.some((s) => s.id === advisorId)) {
      res.status(400).json({ error: 'ไม่พบครูที่เลือกในระบบ' });
      return;
    }

    // Homeroom offering(s) of this group in the current term: retarget them to the new advisor,
    // or open one when the group has none yet (H22).
    const homeroomSubjectIds = new Set(ws.ctx.subjects.filter((s) => isHomeroomSubject(s)).map((s) => s.id));
    const groupOfferingIds = new Set(ws.ctx.offeringGroups.filter((og) => og.groupId === groupId).map((og) => og.offeringId));
    const homeroomOfferings = ws.ctx.offerings.filter(
      (o) => o.termId === ws.ctx.term.id && homeroomSubjectIds.has(o.subjectId) && groupOfferingIds.has(o.id),
    );
    let createdOffering = false;
    await db.transaction(async (tx) => {
      await tx.update(studentGroups).set({ advisorStaffId: advisorId }).where(eq(studentGroups.id, groupId));
      if (!advisorId) return;
      let subjectId = [...homeroomSubjectIds][0];
      if (!subjectId) {
        subjectId = stableId('master', 'subject', HOMEROOM_SUBJECT_CODE);
        await tx.insert(subjects).values({
          id: subjectId,
          subjectCode: HOMEROOM_SUBJECT_CODE,
          curriculumYear: ws.ctx.term.academicYear,
          subjectName: HOMEROOM_SUBJECT_NAME,
          theoryHours: 0,
          practiceHours: 1,
          credits: 0,
          category: 'activity',
          defaultSplit: [1],
        } as never);
      }
      const offeringIds = homeroomOfferings.map((o) => o.id);
      if (offeringIds.length === 0) {
        const offeringId = stableId('master', 'offering', HOMEROOM_SUBJECT_CODE, group.groupCode, ws.ctx.term.id);
        await tx.insert(courseOfferings).values({
          id: offeringId,
          termId: ws.ctx.term.id,
          subjectId,
          offeringType: 'activity',
          periodsPerWeek: 1,
          splitPattern: [1],
          maxStudents: group.studentCount,
        } as never);
        await tx.insert(offeringGroups).values({ offeringId, groupId } as never);
        offeringIds.push(offeringId);
        createdOffering = true;
      }
      await tx.delete(offeringTeachers).where(inArray(offeringTeachers.offeringId, offeringIds));
      await tx.insert(offeringTeachers).values(
        offeringIds.map((offeringId) => ({ offeringId, staffId: advisorId, subgroupCode: null, role: 'main' })) as never,
      );
      const hasEligibility = ws.ctx.eligibilities.some((e) => e.staffId === advisorId && e.subjectId === subjectId);
      if (!hasEligibility) {
        await tx.insert(teacherSubjectEligibility).values({ staffId: advisorId, subjectId, groupId: null } as never);
      }
    });
    invalidateWorkspaceCache();
    res.json({
      ok: true,
      createdOffering,
      messageTh: createdOffering
        ? 'บันทึกครูที่ปรึกษาและเปิดคาบโฮมรูมให้แล้ว กรุณารันจัดตารางใหม่เพื่อวางคาบโฮมรูม'
        : 'บันทึกครูที่ปรึกษาแล้ว คาบโฮมรูมจะใช้ครูท่านนี้เมื่อรันจัดตารางครั้งถัดไป',
    });
  });

  router.get('/groups/:id/students', async (req: Request, res: Response) => {
    const groupId = strParam(req.params.id);
    const rows = await db
      .select({ id: students.id, studentCode: students.studentCode, fullName: students.fullName, subgroup: subgroups.code })
      .from(students)
      .leftJoin(subgroups, eq(students.subgroupId, subgroups.id))
      .where(eq(students.groupId, groupId))
      .orderBy(students.studentCode);
    res.json({ students: rows });
  });

  // ---- Lucky Challenge Lab -------------------------------------------------
  router.get('/challenge/rules', async (_req: Request, res: Response) => {
    const rows = await db.select().from(challengeRules).orderBy(desc(challengeRules.createdAt));
    const rules: ChallengeRule[] = rows.map((r) => ({ ...r, createdAt: toTimestampStr(r.createdAt) }));
    res.json({ rules });
  });

  router.post('/challenge/rules', async (req: Request, res: Response) => {
    const parsed = ChallengeRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'รูปแบบเงื่อนไข Lucky Challenge ไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    const ws = await loadContextFromDb();
    const rule: ChallengeRule = {
      id: `ch:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      termId: ws.ctx.term.id,
      category: parsed.data.category,
      ruleType: parsed.data.ruleType,
      target: parsed.data.target,
      params: parsed.data.params,
      mode: parsed.data.mode,
      description: parsed.data.description,
      isActive: true,
      createdAt: parseTimestamp(),
    };
    await db.insert(challengeRules).values(rule as never);
    invalidateWorkspaceCache();
    res.json({ rule });
  });

  router.delete('/challenge/rules/:id', async (req: Request, res: Response) => {
    const id = strParam(req.params.id);
    await db.delete(challengeRules).where(eq(challengeRules.id, id));
    invalidateWorkspaceCache();
    res.json({ ok: true });
  });

  router.post('/challenge/evaluate', async (req: Request, res: Response) => {
    const profileName = String(req.body?.profileName ?? 'competition');
    const ws = await loadContextFromDb({ versionId: req.body?.versionId, profileName });
    const impact = evaluateChallengeImpact(ws.ctx, ws.challengeRules);
    res.json({
      violationCount: impact.violationCount,
      violatedItemIds: impact.violatedItemIds,
      affectedGroupIds: impact.affectedGroupIds,
      affectedStaffIds: impact.affectedStaffIds,
      hardViolations: impact.report.hardViolations,
      hardCountsByCode: impact.report.hardCountsByCode,
    });
  });

  router.post('/challenge/apply', async (req: Request, res: Response) => {
    const profileName = String(req.body?.profileName ?? 'competition');
    const mode = req.body?.strategy === 'full_resolve' ? 'full_resolve' : 'repair';
    const ws = await loadContextFromDb({ versionId: req.body?.versionId, profileName });
    const impact = evaluateChallengeImpact(ws.ctx, ws.challengeRules);

    const newVersionId = `ver:ch:${Date.now()}`;
    let newItems;
    let newItemTeachers;
    let afterReport;
    let afterSummary;

    if (mode === 'full_resolve') {
      const pipe = runAgenticPipeline({
        ctx: { ...impact.modifiedCtx, items: [], itemTeachers: [] },
        algorithm: 'csp_ga',
        seed: Number(req.body?.seed ?? 2026),
        maxIterations: 12,
        versionId: newVersionId,
      });
      newItems = pipe.items;
      newItemTeachers = pipe.itemTeachers;
      afterReport = pipe.report;
      afterSummary = pipe.qualitySummary;
    } else {
      const repaired = runRepair(impact.modifiedCtx, {
        seed: Number(req.body?.seed ?? 2026),
        versionId: newVersionId,
        timeLimitMs: 20_000,
      });
      newItems = repaired.output.items;
      newItemTeachers = repaired.output.itemTeachers;
      afterReport = evaluateSchedule(
        { ...impact.modifiedCtx, items: newItems, itemTeachers: newItemTeachers },
        { includePassedExplanations: true },
      );
      afterSummary = buildQualitySummary4D(
        { ...impact.modifiedCtx, items: newItems, itemTeachers: newItemTeachers },
        afterReport,
      );
    }

    const itemsWithXai = newItems.map((i) => ({ ...i, explanation: afterReport.itemExplanations[i.id] ?? [] }));

    await saveScheduleVersionAtomic({
      version: {
        id: newVersionId,
        termId: ws.ctx.term.id,
        name: `LuckyChallenge_${new Date().toISOString().slice(11, 19)}`,
        source: mode === 'repair' ? 'repair' : 'run',
        status: afterReport.hardCount === 0 ? 'published' : 'draft',
        parentVersionId: ws.activeVersion?.id ?? null,
        createdBy: req.user?.accountId ?? null,
        createdAt: parseTimestamp(),
      },
      ctx: impact.modifiedCtx,
      items: itemsWithXai,
      itemTeachers: newItemTeachers,
      auditAccountId: req.user?.accountId ?? null,
      auditAction: 'apply_lucky_challenge',
    });
    invalidateWorkspaceCache();

    const afterCtx = { ...impact.modifiedCtx, items: itemsWithXai, itemTeachers: newItemTeachers };
    const diff = diffScheduleVersions(ws.ctx, afterCtx, impact.report, afterReport);

    res.json({
      versionId: newVersionId,
      diff,
      report: afterReport,
      qualitySummary: afterSummary,
    });
  });

  // ---- Emergency Issue Reports (Req 20) ------------------------------------
  router.get('/issues', async (_req: Request, res: Response) => {
    const rows = await db.select().from(issueReports).orderBy(desc(issueReports.createdAt)).limit(100);
    const issues: IssueReport[] = rows.map((i) => ({
      ...i,
      affectedDate: toDateStr(i.affectedDate),
      createdAt: toTimestampStr(i.createdAt),
    }));
    res.json({ issues });
  });

  router.post('/issues', async (req: Request, res: Response) => {
    const parsed = IssueSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลแจ้งเหตุไม่ถูกต้อง', issues: parsed.error.issues });
      return;
    }
    const ws = await loadContextFromDb();
    const issueId = `iss:${Date.now()}`;
    const proposal = proposeEmergencyFix(ws.ctx, {
      id: issueId,
      category: parsed.data.category,
      affectedDate: parsed.data.affectedDate,
      affectedStaffId: parsed.data.affectedStaffId ?? null,
      affectedRoomId: parsed.data.affectedRoomId ?? null,
    });
    const row = {
      id: issueId,
      reporterId: req.user?.accountId ?? 'public-demo',
      category: parsed.data.category,
      affectedDate: parsed.data.affectedDate,
      affectedStaffId: parsed.data.affectedStaffId ?? null,
      affectedRoomId: parsed.data.affectedRoomId ?? null,
      description: parsed.data.description,
      status: 'proposed' as const,
      agentProposal: proposal as unknown as Record<string, unknown>,
    };
    await db.insert(issueReports).values(row as never);
    invalidateWorkspaceCache();
    res.json({ issue: row, proposal });
  });

  const ISSUE_DECIDERS = ['admin', 'scheduler'];
  router.post('/issues/:id/reject', async (req: Request, res: Response) => {
    if (!ISSUE_DECIDERS.includes(req.user?.role ?? '')) return void res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้น' });
    const id = strParam(req.params.id);
    const [row] = await db.select({ status: issueReports.status }).from(issueReports).where(eq(issueReports.id, id)).limit(1);
    if (!row) return void res.status(404).json({ error: 'ไม่พบใบแจ้งเหตุ' });
    if (row.status === 'applied' || row.status === 'closed') return void res.status(400).json({ error: 'เรื่องนี้ถูกตัดสินแล้ว' });
    await db.update(issueReports).set({ status: 'closed' }).where(eq(issueReports.id, id));
    invalidateWorkspaceCache();
    res.json({ ok: true });
  });

  router.post('/issues/:id/apply', async (req: Request, res: Response) => {
    if (!ISSUE_DECIDERS.includes(req.user?.role ?? '')) return void res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบหรือฝ่ายวิชาการเท่านั้น' });
    const id = strParam(req.params.id);
    const optionIndex = Number(req.body?.optionIndex ?? 0);
    const ws = await loadContextFromDb();
    // Direct lookup: `ws.issues` is capped at the 100 most recent reports.
    const issue =
      ws.issues.find((i) => i.id === id) ??
      (await db
        .select()
        .from(issueReports)
        .where(eq(issueReports.id, id))
        .limit(1)
        .then((rows) =>
          rows[0]
            ? ({ ...rows[0], affectedDate: toDateStr(rows[0].affectedDate), createdAt: toTimestampStr(rows[0].createdAt) } as IssueReport)
            : undefined,
        ));
    if (!issue || !ws.activeVersion) {
      res.status(404).json({ error: 'ไม่พบใบแจ้งเหตุหรือตารางสอนหลัก' });
      return;
    }
    if (issue.status === 'applied' || issue.status === 'closed') return void res.status(400).json({ error: 'เรื่องนี้ถูกตัดสินแล้ว' });
    const proposal = (issue.agentProposal ?? {}) as {
      options?: Array<{
        action: 'substitute' | 'room_change' | 'makeup' | 'cancel';
        details: Array<{ itemId: string; substituteStaffId?: string; newRoomId?: string; makeupPeriod?: number }>;
      }>;
    };
    const chosen = proposal.options?.[optionIndex] ?? proposal.options?.[0];
    if (!chosen) {
      res.status(400).json({ error: 'ไม่มีแผนแก้ไขให้เลือก' });
      return;
    }
    await db.transaction(async (tx) => {
      for (const d of chosen.details) {
        await tx.insert(scheduleExceptions).values({
          id: `exc:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
          versionId: ws.activeVersion!.id,
          issueId: issue.id,
          itemId: d.itemId,
          exceptionDate: issue.affectedDate,
          action: chosen.action,
          substituteStaffId: d.substituteStaffId ?? null,
          newRoomId: d.newRoomId ?? null,
          makeupDate: null,
          makeupPeriod: d.makeupPeriod ?? null,
        } as never);
      }
      await tx.update(issueReports).set({ status: 'applied' }).where(eq(issueReports.id, issue.id));
    });
    invalidateWorkspaceCache();
    res.json({ ok: true, appliedCount: chosen.details.length, action: chosen.action });
  });

  // ---- Benchmark (Multi-seed & Multi-Objective Q23/Q25) --------------------
  router.post('/benchmark', async (req: Request, res: Response) => {
    const parsed = BenchmarkSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid benchmark params' });
      return;
    }
    const ws = await loadContextFromDb();
    const results: Array<{
      algorithm: string;
      profileName: string;
      runs: Array<{ seed: number; durationMs: number; hardCount: number; penalty: number; fitness: number; teacherSat: number; roomUtil: number }>;
      summary: {
        durationMs: { mean: number; sd: number };
        hardCount: { mean: number; sd: number };
        fitness: { mean: number; sd: number };
        penalty: { mean: number; sd: number };
        teacherSat: number;
        roomUtil: number;
      };
    }> = [];

    for (const profileName of parsed.data.profiles) {
      for (const algorithm of parsed.data.algorithms) {
        const runs = [];
        for (const seed of parsed.data.seeds) {
          const pipe = runAgenticPipeline({
            ctx: { ...ws.ctx, profileName },
            algorithm,
            seed,
            maxIterations: parsed.data.maxIterations,
            timeLimitSec: parsed.data.timeLimitSec,
            versionId: `bench:${algorithm}:${profileName}:${seed}`,
          });
          runs.push({
            seed,
            durationMs: pipe.durationMs,
            hardCount: pipe.report.hardCount,
            penalty: pipe.report.totalPenalty,
            fitness: pipe.report.fitness,
            teacherSat: Math.round(pipe.report.multiObjective.teacherSatisfaction * 100),
            roomUtil: Math.round(pipe.report.multiObjective.roomUtilization * 100),
          });
        }
        results.push({
          algorithm,
          profileName,
          runs,
          summary: {
            durationMs: summarizeStd(runs.map((r) => r.durationMs)),
            hardCount: summarizeStd(runs.map((r) => r.hardCount)),
            fitness: summarizeStd(runs.map((r) => r.fitness)),
            penalty: summarizeStd(runs.map((r) => r.penalty)),
            teacherSat: summarizeStd(runs.map((r) => r.teacherSat)).mean,
            roomUtil: summarizeStd(runs.map((r) => r.roomUtil)).mean,
          },
        });
      }
    }
    res.json({ results });
  });

  // ---- Versions, Export (CSV / Excel / PDF Sarabun) & Audit ----------------
  router.get('/versions', async (_req: Request, res: Response) => {
    const rows = await db.select().from(scheduleVersions).orderBy(desc(scheduleVersions.createdAt)).limit(50);
    const versions: ScheduleVersion[] = rows.map((v) => ({ ...v, createdAt: toTimestampStr(v.createdAt) }));
    res.json({ versions });
  });

  router.post('/versions/:id/publish', async (req: Request, res: Response) => {
    const id = strParam(req.params.id);
    await db.update(scheduleVersions).set({ status: 'published' }).where(eq(scheduleVersions.id, id));
    invalidateWorkspaceCache();
    res.json({ ok: true });
  });

  router.get('/versions/:id/json', async (req: Request, res: Response) => {
    const id = strParam(req.params.id);
    const ws = await loadContextFromDb({ versionId: id });
    res.setHeader('Content-Disposition', `attachment; filename="ptc-schedule-${id}.json"`);
    res.json({ version: ws.activeVersion, items: ws.ctx.items, itemTeachers: ws.ctx.itemTeachers });
  });

  router.get('/export/:versionId/:format', async (req: Request, res: Response) => {
    const versionId = strParam(req.params.versionId);
    const format = strParam(req.params.format).toLowerCase();
    const view = (strParam(req.query.view as string | undefined) || 'master') as ExportViewMode;
    const targetId = strParam(req.query.targetId as string | undefined) || undefined;
    const ws = await loadContextFromDb({ versionId });
    const vName = ws.activeVersion?.name ?? versionId;

    if (format === 'output') {
      const [job] = await db.select().from(importJobs).orderBy(desc(importJobs.createdAt)).limit(1);
      const stats = job?.stats as { timeslotIds?: Record<string, string> } | null | undefined;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="output.csv"');
      res.send(exportCompetitionOutputCsv(ws.ctx, stats?.timeslotIds));
      return;
    }
    if (format === 'csv') {
      const buf = exportTimetableCsv(ws.ctx, { view, targetId });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ptc-timetable-${view}.csv"`);
      res.send(buf);
      return;
    }
    if (format === 'excel' || format === 'xlsx') {
      const buf = await exportTimetableExcel(ws.ctx, { view, targetId, versionName: vName });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="ptc-timetable-${view}.xlsx"`);
      res.send(buf);
      return;
    }
    if (format === 'pdf') {
      const buf = await exportTimetablePdf(ws.ctx, { view, targetId, versionName: vName });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="ptc-timetable-${view}.pdf"`);
      res.send(buf);
      return;
    }
    res.status(400).json({ error: 'Unsupported export format (use output, csv, excel, or pdf)' });
  });

  // ---- Staff profiles (personal background) + timetable change history ------
  router.get('/staff/cards', async (_req: Request, res: Response) => {
    res.json({ profiles: await listStaffCardProfiles() });
  });

  router.get('/staff/:code/profile', async (req: Request, res: Response) => {
    const code = strParam(req.params.code);
    const ws = await loadContextFromDb({});
    const staffRow = ws.ctx.staff.find((s) => s.employeeCode === code);
    if (!staffRow) {
      res.status(404).json({ error: 'ไม่พบบุคลากรรหัสนี้' });
      return;
    }
    const itemIds = ws.ctx.itemTeachers.filter((t) => t.staffId === staffRow.id).map((t) => t.itemId);
    const [profile, history] = await Promise.all([getStaffProfile(code), getItemHistory(itemIds)]);
    res.json({ profile, history });
  });

  router.put('/staff/:code/profile', async (req: Request, res: Response) => {
    // Staff profiles are maintained by the academic office (scheduler) and admins only.
    if (!['admin', 'scheduler'].includes(req.user?.role ?? '')) {
      res.status(403).json({ error: 'แก้ไขโปรไฟล์บุคลากรได้เฉพาะบัญชีฝ่ายวิชาการและผู้ดูแลระบบ' });
      return;
    }
    const text = (max: number) => z.string().max(max).nullable().optional();
    const parsed = z
      .object({
        nickname: text(50),
        email: z.union([z.literal(''), z.string().email().max(120)]).nullable().optional(),
        education: text(2000),
        workHistory: text(2000),
        expertise: text(1000),
        bio: text(2000),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ข้อมูลโปรไฟล์ไม่ถูกต้อง (ตรวจรูปแบบอีเมลและความยาวข้อความ)', issues: parsed.error.issues });
      return;
    }
    const code = strParam(req.params.code);
    const ws = await loadContextFromDb({});
    if (!ws.ctx.staff.some((s) => s.employeeCode === code)) {
      res.status(404).json({ error: 'ไม่พบบุคลากรรหัสนี้' });
      return;
    }
    res.json({ profile: await saveStaffProfile(code, parsed.data) });
  });

  // Profile photo: admin / academic office (scheduler) only; a small image data URL resized in the browser.
  router.put('/staff/:code/photo', async (req: Request, res: Response) => {
    if (!req.user || req.user.isPublicGuest || !['admin', 'scheduler'].includes(req.user.role)) {
      res.status(403).json({ error: 'เพิ่มหรือเปลี่ยนรูปโปรไฟล์ได้เฉพาะบัญชีฝ่ายวิชาการและผู้ดูแลระบบ' });
      return;
    }
    const parsed = z
      .object({ photo: z.string().max(400_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/).nullable() })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'รูปไม่ถูกต้อง — ใช้ไฟล์ JPG, PNG หรือ WebP ขนาดไม่เกินประมาณ 300 KB' });
      return;
    }
    const code = strParam(req.params.code);
    const ws = await loadContextFromDb({});
    if (!ws.ctx.staff.some((s) => s.employeeCode === code)) {
      res.status(404).json({ error: 'ไม่พบบุคลากรรหัสนี้' });
      return;
    }
    res.json({ profile: await saveStaffPhoto(code, parsed.data.photo) });
  });

  registerWeeklyRoutes(router, strParam);
  registerAdminRoutes(router, strParam);

  // Activity of every account (sign-ins, changes, PDPA access): admin only.
  router.get('/admin/logs', async (req: Request, res: Response) => {
    if (!(await isRealAdmin(req.user))) return void res.status(403).json({ error: 'เฉพาะบัญชีผู้ดูแลระบบเท่านั้น' });
    res.json({ logs: await listActivity({ q: strParam(req.query.q as string | undefined), limit: Number(req.query.limit) || 300 }) });
  });

  router.get('/admin/registrations', async (req: Request, res: Response) => {
    if (!(await isRealAdmin(req.user))) return void res.status(403).json({ error: 'เฉพาะบัญชีผู้ดูแลระบบเท่านั้น' });
    res.json({ registrations: await listRegistrations() });
  });
  router.post('/admin/registrations/:id', async (req: Request, res: Response) => {
    if (!(await isRealAdmin(req.user))) return void res.status(403).json({ error: 'เฉพาะบัญชีผู้ดูแลระบบเท่านั้น' });
    const parsed = z.object({ approve: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: 'ข้อมูลไม่ถูกต้อง' });
    try {
      await decideRegistration(strParam(req.params.id), parsed.data.approve, req.user!.accountId);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  return router;
}
