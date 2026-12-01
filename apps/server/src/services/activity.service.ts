/**
 * Activity log: every sign-in (and failed attempt), sign-out and change made through the API, per account.
 * Written to audit_logs next to the domain entries (accounts, subjects, PDPA …) so one list shows everything.
 */
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db, pool } from '../db/client';
import { auditLogs } from '../db/schema';

const clientIp = (req: Request) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0]!.trim();

export async function logActivity(req: Request, action: string, extra: Record<string, unknown> = {}, accountId = req.user?.accountId ?? null) {
  if (process.env.NODE_ENV === 'test') return; // API tests must not write log rows into a real database
  try {
    await db.insert(auditLogs).values({
      id: randomUUID(),
      accountId: accountId ? accountId.slice(0, 36) : null,
      action: action.slice(0, 50),
      entity: 'activity',
      entityId: null,
      beforeData: null,
      afterData: { ...extra, ip: clientIp(req), agent: String(req.headers['user-agent'] ?? '').slice(0, 120) },
    });
  } catch (e) {
    console.error('[activity log]', e); // a log failure must never break the request itself
  }
}

/** Logs each non-GET API call once it has finished (route pattern, status, role it acted as). */
export function activityLogger(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== 'GET' && req.method !== 'OPTIONS' && !req.path.startsWith('/auth/')) {
    res.on('finish', () => {
      const route = req.route?.path ? `${req.baseUrl.replace(/^\/api/, '')}${req.route.path}` : req.path;
      void logActivity(req, `${req.method} ${route}`, { status: res.statusCode, role: req.user?.role ?? null, username: req.user?.username ?? null });
    });
  }
  next();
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

/** Newest first; `q` matches the username or action. */
export async function listActivity(opts: { q?: string; limit?: number }): Promise<ActivityRow[]> {
  const q = opts.q?.trim();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT l.id, l.created_at, l.action, l.entity, l.before_data, l.after_data, a.username, a.role
       FROM audit_logs l LEFT JOIN accounts a ON a.id = l.account_id
      ${q ? 'WHERE a.username LIKE ? OR l.action LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(l.after_data, "$.username")) LIKE ?' : ''}
      ORDER BY l.created_at DESC LIMIT ?`,
    [...(q ? [`%${q}%`, `%${q}%`, `%${q}%`] : []), Math.min(Math.max(opts.limit ?? 300, 1), 1000)],
  );
  const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : (v ?? null)) as Record<string, unknown> | null;
  return rows.map((r) => {
    const after = parse(r.after_data);
    return {
      id: String(r.id),
      at: r.created_at ? new Date(r.created_at).toISOString() : null,
      username: r.username ?? (after?.username as string | undefined) ?? null,
      role: r.role ?? null,
      action: String(r.action),
      entity: r.entity ?? null,
      detail: after ?? parse(r.before_data),
    };
  });
}
