/**
 * Personal data of college staff that only admin accounts may see (PDPA): phone, address, birth date,
 * start date, emergency contact and a note. Each record is stored encrypted (AES-256-GCM) with a key
 * derived from the private database URL, keyed by employee_code so it survives dataset re-imports.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/client';

export const PrivateDataSchema = z.object({
  phone: z.string().max(30).optional().default(''),
  address: z.string().max(300).optional().default(''),
  birthDate: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional().default(''),
  startDate: z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional().default(''),
  emergencyName: z.string().max(100).optional().default(''),
  emergencyPhone: z.string().max(30).optional().default(''),
  note: z.string().max(1000).optional().default(''),
});
export type PrivateData = z.infer<typeof PrivateDataSchema>;

const key = () => createHash('sha256').update(`ptc-pii|${process.env.DATABASE_URL ?? 'local-dev'}`).digest();

export function sealPrivate(data: PrivateData): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

export function openPrivate(sealed: string): PrivateData {
  const [iv, tag, body] = sealed.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key(), iv!);
  d.setAuthTag(tag!);
  return PrivateDataSchema.parse(JSON.parse(Buffer.concat([d.update(body!), d.final()]).toString('utf8')));
}

let ensured: Promise<unknown> | null = null;
const ensureTable = () =>
  (ensured ??= pool
    .query(
      `CREATE TABLE IF NOT EXISTS staff_private (
         employee_code VARCHAR(20) NOT NULL PRIMARY KEY,
         sealed TEXT NOT NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
       ) DEFAULT CHARSET=utf8mb4`,
    )
    .catch((e) => {
      ensured = null;
      throw e;
    }));

export async function listPrivateData(): Promise<Record<string, PrivateData & { updatedAt: string | null }>> {
  await ensureTable();
  const [rows] = await pool.query<RowDataPacket[]>('SELECT employee_code, sealed, updated_at FROM staff_private');
  const out: Record<string, PrivateData & { updatedAt: string | null }> = {};
  for (const r of rows) {
    try {
      out[String(r.employee_code)] = { ...openPrivate(String(r.sealed)), updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null };
    } catch {
      // A record sealed with another key (e.g. a different database) is skipped rather than breaking the list.
    }
  }
  return out;
}

export async function savePrivateData(employeeCode: string, data: PrivateData): Promise<void> {
  await ensureTable();
  await pool.query('INSERT INTO staff_private (employee_code, sealed) VALUES (?, ?) ON DUPLICATE KEY UPDATE sealed = VALUES(sealed)', [
    employeeCode,
    sealPrivate(data),
  ]);
}
