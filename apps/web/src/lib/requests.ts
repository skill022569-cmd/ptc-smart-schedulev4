import { DAY_NAMES_TH, dayOfWeekOf } from '@ptc/shared';
import type { ScheduleWorkspacePayload } from '../types/ui';
import type { ChangeRequest } from './api';

export const DAY_SHORT: Record<number, string> = { 1: 'จ.', 2: 'อ.', 3: 'พ.', 4: 'พฤ.', 5: 'ศ.', 6: 'ส.', 7: 'อา.' };
export const thDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const slotText = (date: string | null, p: number | null) => (date && p ? `${DAY_SHORT[dayOfWeekOf(date)]} ${thDate(date)} คาบ ${p}` : 'ยังไม่ได้สอน');

export const roomLabelOf = (ctx: ScheduleWorkspacePayload['context'], roomId: string | null) => {
  const r = roomId ? ctx.rooms.find((x) => x.id === roomId) : undefined;
  return !r ? 'ไม่ระบุห้อง' : r.allowMultiGroup ? `${r.roomCode} (ใช้ร่วม/โดม)` : `ห้อง ${r.roomCode}`;
};

export const REQUEST_STATUS: Record<ChangeRequest['status'], string> = {
  pending_peer: 'รอฝ่ายวิชาการอนุมัติ',
  pending_admin: 'รอฝ่ายวิชาการอนุมัติ',
  approved: 'อนุมัติแล้ว ✓',
  rejected: 'ไม่อนุมัติ',
};

/** One Thai line saying what a teacher's change request asks for. */
export function describeRequest(ctx: ScheduleWorkspacePayload['context'], r: ChangeRequest): string {
  const subjectOfItem = (itemId?: string) => {
    const it = itemId ? ctx.items.find((i) => i.id === itemId) : undefined;
    const off = it && ctx.offerings.find((o) => o.id === it.offeringId);
    return off ? ctx.subjects.find((s) => s.id === off.subjectId) : undefined;
  };
  const occOf = (d?: { itemId: string; date: string }) => {
    const s = subjectOfItem(d?.itemId);
    return s && d ? `${s.subjectCode} ${s.subjectName} (${DAY_SHORT[dayOfWeekOf(d.date)]} ${thDate(d.date)})` : 'คาบเรียน';
  };
  const inRoom = r.payload.roomId ? ` ที่ ${roomLabelOf(ctx, r.payload.roomId)}` : '';
  if (r.kind === 'delete_offering') {
    const off = ctx.offerings.find((o) => o.id === r.payload.offeringId);
    const s = off && ctx.subjects.find((x) => x.id === off.subjectId);
    return s ? `ลบวิชา ${s.subjectCode} ${s.subjectName} ออกจากตาราง` : 'ลบวิชาออกจากตาราง (วิชานี้ถูกลบแล้ว)';
  }
  if (r.kind === 'swap_week') return `สลับ ${occOf(r.payload.a)} ⇄ ${occOf(r.payload.b)}`;
  const dated = r.payload.itemId && r.payload.date ? { itemId: r.payload.itemId, date: r.payload.date } : undefined;
  if (r.kind === 'cancel_week') return `งดสอน ${occOf(dated)}`;
  if (r.kind === 'remove_week') return `ลบคาบ ${occOf(dated)} (เฉพาะสัปดาห์นั้น)`;
  if (r.kind === 'move_week') return `ย้าย ${occOf(dated)} → ${slotText(r.payload.to?.date ?? null, r.payload.to?.period ?? null)}${inRoom}`;
  const s = subjectOfItem(r.payload.itemId);
  return `ย้ายถาวร ${s?.subjectCode ?? ''} ${s?.subjectName ?? ''} → ${DAY_NAMES_TH[r.payload.day ?? 1]} คาบ ${r.payload.period}${inRoom}`;
}
