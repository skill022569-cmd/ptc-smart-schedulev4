import type { DisplayNames } from './constraints/types';
import type { Room, StudentGroup } from './types';

/**
 * Display names from the imported files: student_group.csv group_name ("สทส.2/2 (683190102)") and
 * room.csv room_name ("ห้อง 401"). The ids (G04, R401) stay the keys and the output.csv values.
 */
type Names = Pick<DisplayNames, 'groups' | 'rooms'> | null | undefined;

/** Group name without the trailing college number: "สทส.2/2 (683190102)" → "สทส.2/2". Falls back to the id. */
export function groupDisplayName(g: Pick<StudentGroup, 'groupCode'> | undefined | null, names: Names): string {
  if (!g) return '';
  const name = (names?.groups[g.groupCode] ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return name || g.groupCode;
}

/** The college's own group number in the name ("683190102"), else the id. */
export function groupNumber(g: Pick<StudentGroup, 'groupCode'>, names: Names): string {
  const m = /\(([^)]+)\)\s*$/.exec(names?.groups[g.groupCode] ?? '');
  return m?.[1]?.trim() || g.groupCode;
}

/** Room name and number: "ห้อง 401 (R401)"; just the number when the file had no other name. */
export function roomDisplayName(r: Pick<Room, 'roomCode'> | undefined | null, names: Names): string {
  if (!r) return '';
  const name = (names?.rooms[r.roomCode] ?? '').trim();
  return name && name !== r.roomCode ? `${name} (${r.roomCode})` : r.roomCode;
}

/** Rooms the college never uses (R422 is closed all term). They are left out of every room list and picker. */
export const CLOSED_ROOM_CODES: readonly string[] = ['R422'];

/** True for a room that may never hold a class (its code is in CLOSED_ROOM_CODES). */
export function isClosedRoom(r: Pick<Room, 'roomCode'> | undefined | null): boolean {
  if (!r) return false;
  const code = r.roomCode.trim().toUpperCase();
  return CLOSED_ROOM_CODES.includes(code);
}
