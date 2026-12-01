import { useEffect, useState } from 'react';
import { CalendarClock, Check, ClipboardCheck, MessageSquareWarning, UserX, X } from 'lucide-react';
import { PageSkeleton } from '../components/PageSkeleton';
import { api, type ChangeRequest, type WeeklyData } from '../lib/api';
import { REQUEST_STATUS, describeRequest, thDate } from '../lib/requests';
import type { IssueReport, ScheduleWorkspacePayload } from '../types/ui';

type LeaveProposal = { affectedItemCount?: number; options?: Array<{ action: string; labelTh: string; movedItemsCount: number }> };
const waiting = (i: IssueReport) => i.status === 'proposed' || i.status === 'open';
const waitingLeave = (i: IssueReport) => i.category === 'teacher_leave' && waiting(i);
const PROBLEM_TH: Record<string, string> = { room_outage: 'ห้อง / แล็บ / อุปกรณ์เสีย', schedule_conflict: 'ตารางผิดหรือชนกัน', system_bug: 'ระบบใช้งานไม่ได้' };

/** Admin / scheduler inbox: teachers' leave requests, timetable change requests and problem reports, each decided here. */
export function ApprovalsPage({ profile, role, onDecided }: { profile: string; role: string; onDecided: () => void }) {
  const [data, setData] = useState<ScheduleWorkspacePayload | null>(() => api.getCachedScheduleLatest(profile));
  const [weekly, setWeekly] = useState<WeeklyData | null>(null);
  const [issues, setIssues] = useState<IssueReport[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    try {
      const [d, w, i] = await Promise.all([api.scheduleLatest(profile), api.weeklyData(), api.issues(true)]);
      setData(d);
      setWeekly(w);
      setIssues(i.issues);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    void load();
  }, [profile]);

  if (!data || !weekly || !issues) {
    return err ? <div className="rounded-xl border border-rose-200 bg-white p-6 text-sm text-rose-700">{err}</div> : <PageSkeleton cards={2} />;
  }
  const ctx = data.context;
  const staffName = (id: string | null) => ctx.staff.find((s) => s.id === id)?.fullName ?? 'ไม่ระบุครู';
  const nameByCode = (code: string | null) => ctx.staff.find((s) => s.employeeCode === code)?.fullName ?? code ?? '';

  const act = async (done: string, send: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await send();
      setMsg(done);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    await load();
    onDecided();
    setBusy(false);
  };
  const decide = (r: ChangeRequest, accept: boolean) =>
    void act(accept ? 'อนุมัติคำขอแล้ว ตารางถูกปรับตามคำขอ' : 'ปฏิเสธคำขอแล้ว', () => api.decideRequest(r.id, accept, 'admin'));

  const leaves = issues.filter(waitingLeave);
  const requests = weekly.requests.filter((r) => r.status.startsWith('pending'));
  const decidedLeaves = issues.filter((i) => i.category === 'teacher_leave' && !waitingLeave(i)).slice(0, 5);
  const decidedRequests = weekly.requests.filter((r) => !r.status.startsWith('pending')).slice(0, 5);
  const problems = issues.filter((i) => i.category !== 'teacher_leave' && waiting(i));
  const roomCode = (id: string | null) => ctx.rooms.find((r) => r.id === id)?.roomCode;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <ClipboardCheck className="h-6 w-6 text-indigo-700" /> อนุมัติการลา &amp; การขอย้ายคาบ
        </h1>
        <p className="mt-1 text-sm text-slate-500">คำขอจากครูทั้งหมดรวมไว้ที่นี่ · อนุมัติแล้วระบบปรับตารางให้ทันที โดยตรวจก่อนว่าไม่ชนกับคาบอื่น</p>
      </div>

      {msg && !err && <div className="anim-alert rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ {msg}</div>}
      {err && <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}

      <div className="anim-stagger grid grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
            <UserX className="h-4 w-4 text-amber-700" /> คำขอลา ({leaves.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">เลือกวิธีจัดการคาบที่ครูลา (หาครูสอนแทน / ย้ายเวลา) เพื่ออนุมัติ หรือไม่อนุมัติ</p>
          {leaves.length === 0 && <p className="mt-3 text-sm text-emerald-700">ไม่มีคำขอลารออนุมัติ ✓</p>}
          <ul className="mt-3 space-y-3">
            {leaves.map((i) => {
              const prop = (i.agentProposal ?? {}) as LeaveProposal;
              return (
                <li key={i.id} className="rounded-lg border border-gold-500 bg-gold-100/50 p-3 text-sm">
                  <div className="font-semibold text-slate-900">
                    {staffName(i.affectedStaffId)} · ลาวันที่ {thDate(i.affectedDate)}
                  </div>
                  <div className="mt-0.5 text-slate-700">เหตุผล: {i.description || '—'}</div>
                  <div className="mt-0.5 text-xs text-slate-500">กระทบ {prop.affectedItemCount ?? 0} คาบ</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(prop.options ?? []).map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={busy}
                        onClick={() => void act(`อนุมัติการลาแล้ว (${opt.labelTh})`, () => api.applyIssue(i.id, idx))}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" /> อนุมัติ · {opt.labelTh}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void act('ไม่อนุมัติการลาแล้ว', () => api.rejectIssue(i.id))}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-50 disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" /> ไม่อนุมัติ
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {decidedLeaves.length > 0 && (
            <>
              <h3 className="mt-4 text-xs font-semibold text-slate-600">ตัดสินล่าสุด</h3>
              <ul className="mt-1 space-y-1 text-[11px] text-slate-600">
                {decidedLeaves.map((i) => (
                  <li key={i.id} className="rounded bg-slate-50 px-2 py-1">
                    {staffName(i.affectedStaffId)} ลา {thDate(i.affectedDate)} — <b>{i.status === 'applied' ? 'อนุมัติแล้ว ✓' : 'ไม่อนุมัติ'}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
            <CalendarClock className="h-4 w-4 text-indigo-700" /> คำขอย้าย สลับ งดสอน และชดเชย ({requests.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">ครูส่งจากเมนูตารางเรียน พร้อมเหตุผล</p>
          {requests.length === 0 && <p className="mt-3 text-sm text-emerald-700">ไม่มีคำขอรออนุมัติ ✓</p>}
          <ul className="mt-3 space-y-3">
            {requests.map((r) => (
              <li key={r.id} className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-sm">
                <div className="font-semibold text-slate-900">{describeRequest(ctx, r)}</div>
                <div className="mt-0.5 text-slate-700">เหตุผล: {r.note || '—'}</div>
                <div className="mt-0.5 text-xs text-slate-500">จาก {nameByCode(r.requestedBy)}</div>
                {r.kind === 'delete_offering' && role !== 'admin' ? (
                  <p className="mt-2 text-xs font-medium text-rose-700">คำขอลบวิชา — รอผู้ดูแลระบบอนุมัติ</p>
                ) : (
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decide(r, true)}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" /> อนุมัติ
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => decide(r, false)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-50 disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" /> ไม่อนุมัติ
                  </button>
                </div>
                )}
              </li>
            ))}
          </ul>
          {decidedRequests.length > 0 && (
            <>
              <h3 className="mt-4 text-xs font-semibold text-slate-600">ตัดสินล่าสุด</h3>
              <ul className="mt-1 space-y-1 text-[11px] text-slate-600">
                {decidedRequests.map((r) => (
                  <li key={r.id} className="rounded bg-slate-50 px-2 py-1">
                    {describeRequest(ctx, r)} — <b>{REQUEST_STATUS[r.status]}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 xl:col-span-2">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
            <MessageSquareWarning className="h-4 w-4 text-rose-700" /> ปัญหาที่ครูแจ้ง ({problems.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">เลือกแผนแก้ไขที่ระบบเสนอ (เช่น ย้ายไปห้องสำรองเฉพาะวันนั้น) หรือปิดเรื่องเมื่อแก้แล้ว</p>
          {problems.length === 0 && <p className="mt-3 text-sm text-emerald-700">ไม่มีปัญหาค้างอยู่ ✓</p>}
          <ul className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {problems.map((i) => {
              const prop = (i.agentProposal ?? {}) as LeaveProposal;
              const fixes = i.category === 'room_outage' && (prop.affectedItemCount ?? 0) > 0 ? (prop.options ?? []) : [];
              return (
                <li key={i.id} className="anim-alert rounded-lg border border-rose-200 bg-rose-50/50 p-3 text-sm">
                  <div className="font-semibold text-slate-900">
                    {PROBLEM_TH[i.category] ?? i.category}
                    {roomCode(i.affectedRoomId) && i.category === 'room_outage' ? ` · ห้อง ${roomCode(i.affectedRoomId)}` : ''} · {thDate(i.affectedDate)}
                  </div>
                  <div className="mt-0.5 text-slate-700">{i.description || '—'}</div>
                  <div className="mt-0.5 text-xs text-slate-500">แจ้งโดย {staffName(i.affectedStaffId)}</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {fixes.map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={busy}
                        onClick={() => void act(`แก้ไขแล้ว (${opt.labelTh})`, () => api.applyIssue(i.id, idx))}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" /> {opt.labelTh}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void act('ปิดเรื่องแล้ว', () => api.rejectIssue(i.id))}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-50 disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" /> ปิดเรื่อง
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
