import { useEffect, useMemo, useState } from 'react';
import { Ban, DoorClosed, Layers, Play, Trash2, UserX, Wrench } from 'lucide-react';
import type { ChallengeCategory, ChallengeRule } from '@ptc/shared';
import { api } from '../lib/api';
import type { RunResponse, ScheduleWorkspacePayload } from '../types/ui';

type Ctx = ScheduleWorkspacePayload['context'];

const DAYS: Array<[number, string]> = [
  [1, 'จันทร์'],
  [2, 'อังคาร'],
  [3, 'พุธ'],
  [4, 'พฤหัสบดี'],
  [5, 'ศุกร์'],
  [6, 'เสาร์'],
  [7, 'อาทิตย์'],
];
const dayName = (d: number) => DAYS.find(([n]) => n === d)?.[1] ?? String(d);
const ALL_PERIODS = Array.from({ length: 13 }, (_, i) => i + 1);

const RULE_LABELS: Record<string, string> = {
  teacher_leave: 'ครูไม่ว่าง',
  room_closed: 'ปิดห้อง',
  practice_daily_max: 'วิชาปฏิบัติต่อวัน',
  combine_same_subject: 'รวมห้องเรียน',
};

const inputCls = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const btnCls =
  'inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50';

function range(from: number, to: number): number[] {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** "คาบ 6–13" / "คาบ 1, 3" from a sorted period list. */
function periodsText(periods: number[]): string {
  if (periods.length === 0) return '-';
  const s = [...periods].sort((a, b) => a - b);
  const contiguous = s.every((p, i) => i === 0 || p === s[i - 1]! + 1);
  return contiguous && s.length > 1 ? `คาบ ${s[0]}–${s[s.length - 1]}` : `คาบ ${s.join(', ')}`;
}

/** Scheduling rules page: teacher/room availability, practice subjects per day, combined classes. */
export function RulesPage({ profile, onChanged }: { profile: string; onChanged: () => void }) {
  const [rules, setRules] = useState<ChallengeRule[]>([]);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [run, setRun] = useState<RunResponse | null>(null);

  // teacher unavailable
  const [tTeacher, setTTeacher] = useState('');
  const [tDay, setTDay] = useState(5);
  const [tFrom, setTFrom] = useState(6);
  const [tTo, setTTo] = useState(13);
  // room closed
  const [rRoom, setRRoom] = useState('');
  const [rWholeTerm, setRWholeTerm] = useState(true);
  const [rDay, setRDay] = useState(1);
  const [rFrom, setRFrom] = useState(1);
  const [rTo, setRTo] = useState(4);
  // practice per day
  const [pMax, setPMax] = useState(1);
  const [pDays, setPDays] = useState<number[]>([1]);
  // combine classes
  const [cTeacher, setCTeacher] = useState('');

  const refresh = async (force = false) => {
    try {
      const [res, latest] = await Promise.all([api.challengeRules(force), api.scheduleLatest(profile, force)]);
      setRules(res.rules);
      setCtx(latest.context);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void refresh();
  }, [profile]);

  const teachers = useMemo(
    () => [...(ctx?.staff ?? [])].sort((a, b) => a.employeeCode.localeCompare(b.employeeCode)),
    [ctx],
  );
  const rooms = useMemo(() => [...(ctx?.rooms ?? [])].sort((a, b) => a.roomCode.localeCompare(b.roomCode)), [ctx]);
  const periods = useMemo(() => {
    const ps = [...new Set((ctx?.timeSlots ?? []).map((s) => s.period))].sort((a, b) => a - b);
    return ps.length > 0 ? ps : ALL_PERIODS;
  }, [ctx]);
  const teacherName = (code: string) => {
    const t = teachers.find((s) => s.employeeCode === code || s.id === code);
    return t ? `${t.employeeCode} ${t.fullName}` : code;
  };

  const save = async (category: ChallengeCategory, ruleType: string, target: Record<string, unknown>, params: Record<string, unknown>, description: string) => {
    setErr('');
    setBusy(ruleType);
    try {
      await api.addChallengeRule({ category, ruleType, target, params, mode: 'hard', description });
      await refresh(true);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const remove = async (id: string) => {
    setErr('');
    setBusy(id);
    try {
      await api.deleteChallengeRule(id);
      await refresh(true);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const reschedule = async () => {
    setErr('');
    setBusy('run');
    try {
      setRun(await api.runSolver({ algorithm: 'csp_ga', profileName: profile, seed: 2026, maxIterations: 12, timeLimitSec: 45 }));
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const addTeacherRule = () => {
    if (!tTeacher) return setErr('เลือกครูก่อน');
    const ps = range(tFrom, tTo);
    void save('teacher', 'teacher_leave', { staff_ids: [tTeacher] }, { days: [tDay], periods: ps },
      `ครู ${teacherName(tTeacher)} ไม่สามารถสอนวัน${dayName(tDay)} ${periodsText(ps)}`);
  };

  const addRoomRule = () => {
    if (!rRoom) return setErr('เลือกห้องก่อน');
    const days = rWholeTerm ? DAYS.map(([d]) => d) : [rDay];
    const ps = rWholeTerm ? ALL_PERIODS : range(rFrom, rTo);
    void save('room', 'room_closed', { room_ids: [rRoom] }, { days, periods: ps },
      rWholeTerm ? `ห้อง ${rRoom} ไม่สามารถใช้งานได้ตลอดเทอม` : `ห้อง ${rRoom} ปิดวัน${dayName(rDay)} ${periodsText(ps)}`);
  };

  const addPracticeRule = () => {
    const days = [...pDays].sort((a, b) => a - b);
    const when = days.length === 0 ? 'ทุกวัน' : `เฉพาะวัน${days.map(dayName).join(', ')}`;
    void save('subject', 'practice_daily_max', { all: true }, { days, max_subjects: pMax },
      `ทุกกลุ่มเรียนมีวิชาปฏิบัติได้ไม่เกิน ${pMax} รายวิชาต่อวัน (${when})`);
  };

  const addCombineRule = () => {
    if (!cTeacher) return setErr('เลือกครูก่อน');
    void save('subject', 'combine_same_subject', { staff_ids: [cTeacher] }, {},
      `รวมห้องเรียน: วิชาเดียวกันที่ครู ${teacherName(cTeacher)} สอนหลายกลุ่ม ให้เรียนพร้อมกัน`);
  };

  const unplaced = run?.qualitySummary?.scheduleCompleteness?.unplacedCount;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">กฎการจัดตาราง</h1>
          <p className="text-sm text-slate-500">
            กฎที่บันทึกไว้ใช้กับการจัดตารางทุกครั้ง และยังอยู่หลังนำเข้าข้อมูลชุดใหม่ (อ้างอิงรหัสครู/ห้อง) · เพิ่มหรือลบกฎแล้วกด "จัดตารางใหม่ตามกฎ"
          </p>
        </div>
        <button type="button" className={btnCls} disabled={busy !== ''} onClick={() => void reschedule()}>
          <Play className="h-4 w-4" /> {busy === 'run' ? 'กำลังจัดตาราง…' : 'จัดตารางใหม่ตามกฎ'}
        </button>
      </div>

      {err && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{err}</div>}

      {run && (
        <div className={`rounded-xl border p-4 text-sm ${run.report.hardCount === 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <div className="font-semibold">
            ผลการจัดตาราง: ผิดกฎบังคับ (Hard) {run.report.hardCount} จุด
            {typeof unplaced === 'number' ? ` · ค้างในถาด ${unplaced} รายการ` : ''}
          </div>
          {run.report.hardViolations.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5">
              {run.report.hardViolations.slice(0, 10).map((v, i) => (
                <li key={i}>
                  [{v.code}] {v.messageTh}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 font-bold text-slate-900">กฎที่ใช้อยู่ ({rules.length})</h2>
        {rules.length === 0 ? (
          <p className="text-sm text-slate-500">ยังไม่มีกฎ</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div>
                  <span className="mr-2 rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{RULE_LABELS[r.ruleType] ?? r.ruleType}</span>
                  {r.description}
                </div>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                  disabled={busy !== ''}
                  onClick={() => void remove(r.id)}
                  aria-label={`ลบกฎ ${r.description ?? ''}`}
                >
                  <Trash2 className="h-3.5 w-3.5" /> ลบ
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900"><UserX className="h-4 w-4" /> ครูไม่สามารถสอนบางช่วง</h2>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ครู</span>
            <select className={inputCls} value={tTeacher} onChange={(e) => setTTeacher(e.target.value)}>
              <option value="">— เลือกครู —</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.employeeCode}>{t.employeeCode} {t.fullName}</option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-sm"><span className="font-medium text-slate-700">วัน</span>
              <select className={inputCls} value={tDay} onChange={(e) => setTDay(Number(e.target.value))}>
                {DAYS.map(([d, n]) => <option key={d} value={d}>{n}</option>)}
              </select>
            </label>
            <label className="text-sm"><span className="font-medium text-slate-700">ตั้งแต่คาบ</span>
              <select className={inputCls} value={tFrom} onChange={(e) => setTFrom(Number(e.target.value))}>
                {periods.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className="text-sm"><span className="font-medium text-slate-700">ถึงคาบ</span>
              <select className={inputCls} value={tTo} onChange={(e) => setTTo(Number(e.target.value))}>
                {ALL_PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
          </div>
          <button type="button" className={btnCls} disabled={busy !== ''} onClick={addTeacherRule}>เพิ่มกฎ</button>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900"><DoorClosed className="h-4 w-4" /> ห้องใช้งานไม่ได้</h2>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ห้อง</span>
            <select className={inputCls} value={rRoom} onChange={(e) => setRRoom(e.target.value)}>
              <option value="">— เลือกห้อง —</option>
              {rooms.map((r) => <option key={r.id} value={r.roomCode}>{r.roomCode}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={rWholeTerm} onChange={(e) => setRWholeTerm(e.target.checked)} /> ตลอดเทอม (ทุกวัน ทุกคาบ)
          </label>
          {!rWholeTerm && (
            <div className="grid grid-cols-3 gap-2">
              <label className="text-sm"><span className="font-medium text-slate-700">วัน</span>
                <select className={inputCls} value={rDay} onChange={(e) => setRDay(Number(e.target.value))}>
                  {DAYS.map(([d, n]) => <option key={d} value={d}>{n}</option>)}
                </select>
              </label>
              <label className="text-sm"><span className="font-medium text-slate-700">ตั้งแต่คาบ</span>
                <select className={inputCls} value={rFrom} onChange={(e) => setRFrom(Number(e.target.value))}>
                  {periods.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
              <label className="text-sm"><span className="font-medium text-slate-700">ถึงคาบ</span>
                <select className={inputCls} value={rTo} onChange={(e) => setRTo(Number(e.target.value))}>
                  {ALL_PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
            </div>
          )}
          <button type="button" className={btnCls} disabled={busy !== ''} onClick={addRoomRule}>เพิ่มกฎ</button>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900"><Wrench className="h-4 w-4" /> วิชาปฏิบัติของกลุ่มเรียนต่อวัน</h2>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ไม่เกิน (รายวิชาต่อวัน)</span>
            <input type="number" min={0} max={10} className={inputCls} value={pMax} onChange={(e) => setPMax(Math.max(0, Number(e.target.value)))} />
          </label>
          <fieldset className="text-sm">
            <legend className="font-medium text-slate-700">ใช้เฉพาะวัน (ไม่เลือก = ทุกวัน)</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {DAYS.slice(0, 5).map(([d, n]) => (
                <label key={d} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={pDays.includes(d)}
                    onChange={(e) => setPDays((prev) => (e.target.checked ? [...prev, d] : prev.filter((x) => x !== d)))}
                  />
                  {n}
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-xs text-slate-500">นับเฉพาะคาบปฏิบัติของรายวิชา (ไม่นับโฮมรูมและกิจกรรม)</p>
          <button type="button" className={btnCls} disabled={busy !== ''} onClick={addPracticeRule}>เพิ่มกฎ</button>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900"><Layers className="h-4 w-4" /> รวมห้องเรียน</h2>
          <p className="text-sm text-slate-500">วิชาเดียวกันที่ครูคนเดียวสอนหลายกลุ่ม ให้กลุ่มเหล่านั้นเรียนพร้อมกัน เพื่อลดภาระคาบสอนของครู</p>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ครู</span>
            <select className={inputCls} value={cTeacher} onChange={(e) => setCTeacher(e.target.value)}>
              <option value="">— เลือกครู —</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.employeeCode}>{t.employeeCode} {t.fullName}</option>
              ))}
            </select>
          </label>
          <button type="button" className={btnCls} disabled={busy !== ''} onClick={addCombineRule}>เพิ่มกฎ</button>
        </section>
      </div>

      <p className="flex items-center gap-1.5 text-xs text-slate-500">
        <Ban className="h-3.5 w-3.5" /> กฎทั้งหมดเป็นกฎบังคับ (Hard): ระบบจะไม่จัดคาบที่ผิดกฎ ถ้าจัดไม่ได้จะค้างอยู่ในถาดรอจัด
      </p>
    </div>
  );
}
