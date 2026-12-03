/**
 * Names of student groups and rooms from the imported files (student_group.csv group_name, room.csv room_name).
 * Kept in a small side table keyed by code, so the scheduling tables keep their shape and an old deployment
 * still works against the same database. A 7-file import replaces them.
 */
import type { RowDataPacket } from 'mysql2/promise';
import type { Dataset7Bundle } from '@ptc/shared';
import { pool } from '../db/client';

export type NameKind = 'group' | 'room';

let ensured: Promise<unknown> | null = null;
const ensureTable = () =>
  (ensured ??= pool
    .query(`CREATE TABLE IF NOT EXISTS display_names (
      kind VARCHAR(10) NOT NULL,
      code VARCHAR(30) NOT NULL,
      name VARCHAR(200) NOT NULL,
      PRIMARY KEY (kind, code)
    ) DEFAULT CHARSET=utf8mb4`)
    .catch((e) => {
      ensured = null;
      throw e;
    }));

/** Replace all names with those in the imported files. */
export async function saveDisplayNames(bundle: Pick<Dataset7Bundle, 'studentGroups' | 'rooms'>): Promise<void> {
  await ensureTable();
  const rows: Array<[NameKind, string, string]> = [];
  for (const g of bundle.studentGroups) if (g.groupName?.trim()) rows.push(['group', g.groupCode, g.groupName.trim().slice(0, 200)]);
  for (const r of bundle.rooms) if (r.roomName?.trim()) rows.push(['room', r.roomCode, r.roomName.trim().slice(0, 200)]);
  await pool.query('DELETE FROM display_names');
  if (rows.length > 0) await pool.query('INSERT INTO display_names (kind, code, name) VALUES ?', [rows]);
}

/** code → name for each kind. Empty maps when the table is missing or unreadable (names are optional). */
export async function loadDisplayNames(): Promise<Record<NameKind, Map<string, string>>> {
  const out: Record<NameKind, Map<string, string>> = { group: new Map(), room: new Map() };
  try {
    await ensureTable();
    const [rows] = await pool.query<RowDataPacket[]>('SELECT kind, code, name FROM display_names');
    for (const r of rows) if (r.kind === 'group' || r.kind === 'room') out[r.kind as NameKind].set(String(r.code), String(r.name));
  } catch {
    // Names only decorate the screens; never fail a load because of them.
  }
  return out;
}
