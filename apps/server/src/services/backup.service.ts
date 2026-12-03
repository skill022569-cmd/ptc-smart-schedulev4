/**
 * Backups of everything in the system (7 data sets, student / ฝ่ายวิชาการ lists, current timetable) as one Excel
 * workbook and a .zip of CSV files. Besides the download button, a backup is made automatically twice a day
 * (round 1 from 05:00, round 2 from 22:00 Asia/Bangkok, after evening classes) and kept in the database, so it
 * survives on Vercel where the server has no disk. Triggered by the Vercel cron, the local server's timer, and the
 * backup page (catch-up when a round was missed). Each round is made once, even with several server instances.
 */
import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/client';
import { contextToDataset7Files, toCsv } from '../db/scenario-builder';
import { exportCompetitionOutputCsv } from './export/csv';
import { dataset7ToXlsx } from './import/excel';
import { listDirectory } from './people.service';
import { loadContextFromDb } from './schedule-loader.service';

export type BackupFormat = 'xlsx' | 'zip';
/** Auto rounds kept: 7 days × 2 rounds. Backups made with "สำรองเก็บไว้ในระบบตอนนี้": the newest 10. */
export const KEEP_AUTO = 14;
export const KEEP_MANUAL = 10;
/** Bangkok hour from which each daily round is due. */
export const ROUND_HOURS = [5, 22] as const;

let ensured: Promise<unknown> | null = null;
const ensureBackupTable = () =>
  (ensured ??= pool
    .query(
      `CREATE TABLE IF NOT EXISTS data_backups (
        id VARCHAR(36) NOT NULL PRIMARY KEY,
        slot VARCHAR(20) NOT NULL,
        kind VARCHAR(10) NOT NULL,
        format VARCHAR(5) NOT NULL,
        file_name VARCHAR(120) NOT NULL,
        size_bytes INT NOT NULL,
        data LONGBLOB NOT NULL,
        created_by VARCHAR(36) NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_backup_slot (slot, format)
      ) DEFAULT CHARSET=utf8mb4`,
    )
    .catch((e) => {
      ensured = null;
      throw e;
    }));

/** Date and hour in Asia/Bangkok (UTC+7, no daylight saving). */
const bangkok = (now: Date) => {
  const t = new Date(now.getTime() + 7 * 3600_000);
  return { date: t.toISOString().slice(0, 10), hour: t.getUTCHours() };
};

/**
 * The auto round due at `now`: `YYYY-MM-DD-1` from 05:00, `-2` from 22:00; before 05:00 it is still the previous
 * day's round 2.
 */
export function dueAutoSlot(now = new Date()): string {
  const { date, hour } = bangkok(now);
  if (hour >= ROUND_HOURS[1]) return `${date}-2`;
  if (hour >= ROUND_HOURS[0]) return `${date}-1`;
  return `${bangkok(new Date(now.getTime() - 24 * 3600_000)).date}-2`;
}

/** Builds both files from the data now in the system. */
export async function buildBackupFiles(now = new Date()): Promise<Record<BackupFormat, { name: string; data: Buffer }>> {
  const [ws, students, academic] = await Promise.all([loadContextFromDb({}), listDirectory('student'), listDirectory('academic')]);
  const files = contextToDataset7Files(ws.ctx);
  const people = {
    student: toCsv(['student_code', 'full_name', 'group_code'], students.map((p) => [p.code, p.fullName, p.groupCode])),
    academic: toCsv(['code', 'full_name', 'position'], academic.map((p) => [p.code, p.fullName, p.position])),
  };
  const timetable = exportCompetitionOutputCsv(ws.ctx);
  const t = new Date(now.getTime() + 7 * 3600_000).toISOString();
  const stamp = `${t.slice(0, 10)}-${t.slice(11, 13)}${t.slice(14, 16)}`;

  const zip = new JSZip();
  const bom = '﻿';
  for (const [key, text] of Object.entries(files)) zip.file(`${key}.csv`, bom + text);
  zip.file('students.csv', bom + people.student);
  zip.file('academic.csv', bom + people.academic);
  zip.file('output.csv', timetable);
  return {
    xlsx: { name: `ptc-backup-${stamp}.xlsx`, data: await dataset7ToXlsx(files, people, [['ตารางเรียน (output)', timetable.toString('utf8')]]) },
    zip: { name: `ptc-backup-${stamp}-csv.zip`, data: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) },
  };
}

async function store(slot: string, kind: 'auto' | 'manual', actorId: string | null, now: Date): Promise<boolean> {
  const built = await buildBackupFiles(now);
  try {
    for (const format of ['xlsx', 'zip'] as const) {
      await pool.query('INSERT INTO data_backups (id, slot, kind, format, file_name, size_bytes, data, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        randomUUID(),
        slot,
        kind,
        format,
        built[format].name,
        built[format].data.length,
        built[format].data,
        actorId,
      ]);
    }
  } catch (e) {
    if ((e as { errno?: number }).errno === 1062) return false; // another server instance made this round already
    throw e;
  }
  await prune(kind);
  return true;
}

/** Drops the oldest backups of one kind beyond what is kept. */
async function prune(kind: 'auto' | 'manual'): Promise<void> {
  const keep = kind === 'auto' ? KEEP_AUTO : KEEP_MANUAL;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT slot, MAX(created_at) AS at FROM data_backups WHERE kind = ? GROUP BY slot ORDER BY at DESC', [kind]);
  const old = rows.slice(keep).map((r) => String(r.slot));
  if (old.length) await pool.query('DELETE FROM data_backups WHERE kind = ? AND slot IN (?)', [kind, old]);
}

/** Makes the auto backup of the round due now, unless it exists. Returns the slot and whether it was made now. */
export async function ensureAutoBackup(now = new Date()): Promise<{ slot: string; created: boolean }> {
  await ensureBackupTable();
  const slot = dueAutoSlot(now);
  const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM data_backups WHERE slot = ?', [slot]);
  if (Number(rows[0]?.n ?? 0) >= 2) return { slot, created: false };
  // A half-written round (one format only) is made again in full.
  await pool.query('DELETE FROM data_backups WHERE slot = ?', [slot]);
  return { slot, created: await store(slot, 'auto', null, now) };
}

/** A backup made by hand and kept in the system (separate from the auto rounds). */
export async function createManualBackup(actorId: string, now = new Date()): Promise<{ slot: string }> {
  await ensureBackupTable();
  const slot = `m-${now.getTime()}`;
  await store(slot, 'manual', actorId, now);
  return { slot };
}

export interface BackupEntry {
  slot: string;
  kind: 'auto' | 'manual';
  round: number | null;
  createdAt: string;
  files: Array<{ id: string; format: BackupFormat; fileName: string; size: number }>;
}

export async function listBackups(): Promise<BackupEntry[]> {
  await ensureBackupTable();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, slot, kind, format, file_name, size_bytes, created_at FROM data_backups ORDER BY created_at DESC, format');
  const bySlot = new Map<string, BackupEntry>();
  for (const r of rows) {
    const slot = String(r.slot);
    const entry =
      bySlot.get(slot) ??
      ({
        slot,
        kind: r.kind === 'manual' ? 'manual' : 'auto',
        round: r.kind === 'auto' ? Number(slot.slice(-1)) : null,
        createdAt: new Date(r.created_at).toISOString(),
        files: [],
      } satisfies BackupEntry);
    entry.files.push({ id: String(r.id), format: r.format === 'zip' ? 'zip' : 'xlsx', fileName: String(r.file_name), size: Number(r.size_bytes) });
    bySlot.set(slot, entry);
  }
  return [...bySlot.values()];
}

export async function readBackupFile(id: string): Promise<{ fileName: string; format: BackupFormat; data: Buffer } | null> {
  await ensureBackupTable();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT file_name, format, data FROM data_backups WHERE id = ?', [id]);
  const r = rows[0];
  return r ? { fileName: String(r.file_name), format: r.format === 'zip' ? 'zip' : 'xlsx', data: Buffer.from(r.data) } : null;
}
