import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookPlus, RefreshCw, Search, Wand2 } from 'lucide-react';
import { ROOM_TYPE_LABELS_TH, groupDisplayName, isClosedRoom, roomDisplayName, roomTypeLabelTh } from '@ptc/shared';
import { PageSkeleton } from '../components/PageSkeleton';
import { api, type NewSubject } from '../lib/api';
import type { ScheduleWorkspacePayload } from '../types/ui';

const CATEGORY_TH: Record<NewSubject['category'], string> = { general: 'วิชาสามัญ', core: 'วิชาชีพ', elective: 'วิชาเลือก', activity: 'กิจกรรม' };
const blank = (): Omit<NewSubject, 'staffId'> & { staffId: string } => ({
  subjectCode: '',
  subjectName: '',
  theoryHours: 1,
  practiceHours: 2,
  credits: 2,
  category: 'core',
  roomTypeId: null,
  roomTypeCode: null,
  roomId: null,
  groupIds: [],
  separate: false,
  together: false,
  staffId: '',
});

/** Subjects of this term, and a form that adds one straight into the timetable's unplaced tray. */
export function SubjectsPage({
  profile,
  canAutoPlace,
  onNavigate,
  onAdded,
}: {
  profile: string;
  /** Admin: put new subjects into the timetable automatically. */
  canAutoPlace: boolean;
  onNavigate: (tab: string) => void;
  onAdded: () => void;
}) {
  const [data, setData] = useState<ScheduleWorkspacePayload | null>(() => api.getCachedScheduleLatest(profile));
  const [form, setForm] = useState(blank);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  /** Tray blocks of the subject just added (for "จัดลงตารางอัตโนมัติ"). */
  const [justAdded, setJustAdded] = useState<string[]>([]);
  const [placing, setPlacing] = useState(false);
  /** Blocks auto-place could not fit: offer a full re-schedule (after a warning). */
  const [stuck, setStuck] = useState(0);
  const [confirmResolve, setConfirmResolve] = useState(false);
  const load = (force = false) => api.scheduleLatest(profile, force).then(setData, (e) => setErr(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    void load();
  }, [profile]);

  const rows = useMemo(() => {
    if (!data) return [];
    const c = data.context;
    return c.subjects
      .map((s) => {
        const offs = c.offerings.filter((o) => o.subjectId === s.id);
        const groups = c.offeringGroups.filter((og) => offs.some((o) => o.id === og.offeringId)).map((og) => groupDisplayName(c.studentGroups.find((g) => g.id === og.groupId), c.displayNames));
        const itemIds = c.items.filter((i) => offs.some((o) => o.id === i.offeringId)).map((i) => i.id);
        const teachers = [...new Set(c.itemTeachers.filter((t) => itemIds.includes(t.itemId)).map((t) => c.staff.find((x) => x.id === t.staffId)?.fullName))];
        const tray = c.items.some((i) => offs.some((o) => o.id === i.offeringId) && i.status === 'unplaced_tray');
        return { s, groups: [...new Set(groups)].filter(Boolean).join(', '), teachers: teachers.filter(Boolean).join(', '), tray };
      })
      .filter((r) => !q || `${r.s.subjectCode} ${r.s.subjectName} ${r.teachers}`.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => a.s.subjectCode.localeCompare(b.s.subjectCode));
  }, [data, q]);

  if (!data) return err ? <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{err}</div> : <PageSkeleton cards={2} />;
  const c = data.context;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.groupIds.length === 0) return setErr('เลือกกลุ่มเรียนอย่างน้อย 1 กลุ่ม');
    if (!form.staffId) return setErr('เลือกครูผู้สอน');
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const added = await api.addSubject({ ...form, subjectCode: form.subjectCode.trim(), subjectName: form.subjectName.trim() });
      setJustAdded(added.itemIds);
      const blocks = form.separate && !form.together ? form.groupIds.length : 1;
      setMsg(`เพิ่ม ${form.subjectCode} ${form.subjectName} แล้ว — ${blocks > 1 ? `${blocks} บล็อก (กลุ่มละ 1)` : 'บล็อกนี้'}รออยู่ใน "ถาดคาบรอจัด" ของเมนูตารางเรียน`);
      setForm(blank());
      onAdded();
      await load(true);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };
  const trayIds = c.items.filter((i) => i.status === 'unplaced_tray').map((i) => i.id);
  /** Place blocks into free slots automatically (only these blocks; everything already placed stays put). */
  const autoPlace = async (itemIds: string[] | undefined) => {
    const versionId = data.version?.id;
    if (!versionId) return setErr('ยังไม่มีตารางหลัก — จัดตารางอัตโนมัติก่อน');
    setPlacing(true);
    setErr('');
    try {
      const r = await api.autoPlace(versionId, itemIds);
      setJustAdded([]);
      setStuck(r.failed.length);
      setMsg(
        r.placed.length === 0
          ? 'ไม่มีช่องว่างที่ลงได้โดยไม่ชนกับคาบอื่น — กด "จัดตารางใหม่ทั้งหมด" เพื่อให้ระบบจัดใหม่โดยใส่วิชานี้ด้วย'
          : `จัดลงตารางอัตโนมัติแล้ว ${r.placed.length} บล็อก${r.failed.length ? ` · ลงไม่ได้ ${r.failed.length} บล็อก (ยังอยู่ในถาดคาบรอจัด)` : ''}`,
      );
      onAdded();
      await load(true);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setPlacing(false);
    }
  };
  /** Re-run the whole schedule so blocks that fit nowhere get a slot (together-activities are locked in first). */
  const resolveAll = async () => {
    setConfirmResolve(false);
    setPlacing(true);
    setErr('');
    setMsg('กำลังจัดตารางใหม่ทั้งหมด… อาจใช้เวลาประมาณ 1 นาที');
    try {
      const r = await api.runSolver({ algorithm: 'csp_ga', profileName: profile, seed: 2026, maxIterations: 12, timeLimitSec: 45 });
      setStuck(0);
      setMsg(`จัดตารางใหม่ทั้งหมดแล้ว (${r.versionName}) · ผิดเงื่อนไขบังคับ ${r.report.hardCount} รายการ`);
      onAdded();
      await load(true);
    } catch (e2) {
      setMsg('');
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setPlacing(false);
    }
  };
  const num = (key: 'theoryHours' | 'practiceHours' | 'credits', label: string, max: number) => (
    <label className="text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <input
        type="number"
        min={0}
        max={max}
        required
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
      />
    </label>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">รายวิชา</h1>
        <p className="mt-1 text-sm text-slate-500">รายวิชาที่เปิดสอนภาคเรียนนี้ · เพิ่มรายวิชาใหม่แล้วกดจัดลงตารางอัตโนมัติ หรือวางเองจากถาดคาบรอจัด</p>
      </div>
      {canAutoPlace && trayIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gold-500 bg-gold-100 px-3 py-2 text-sm text-slate-800">
          <span>มี {trayIds.length} บล็อกรอจัดในถาดคาบรอจัด</span>
          <button
            type="button"
            disabled={placing}
            onClick={() => void autoPlace(undefined)}
            className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
          >
            <Wand2 className="h-3.5 w-3.5" /> {placing ? 'กำลังจัด…' : 'จัดลงตารางอัตโนมัติทั้งหมด'}
          </button>
        </div>
      )}

      {msg && !err && (
        <div className="anim-alert flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span>✓ {msg}</span>
          <span className="flex flex-wrap gap-1.5">
            {canAutoPlace && justAdded.length > 0 && (
              <button
                type="button"
                disabled={placing}
                onClick={() => void autoPlace(justAdded)}
                className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
              >
                <Wand2 className="h-3.5 w-3.5" /> {placing ? 'กำลังจัด…' : 'จัดลงตารางอัตโนมัติ'}
              </button>
            )}
            {canAutoPlace && stuck > 0 && (
              <button
                type="button"
                disabled={placing}
                onClick={() => setConfirmResolve(true)}
                className="inline-flex items-center gap-1 rounded-md bg-rose-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" /> จัดตารางใหม่ทั้งหมด
              </button>
            )}
            <button type="button" onClick={() => onNavigate('weekly')} className="rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800">
              {justAdded.length > 0 ? 'ไปวางลงตารางเอง' : 'ไปดูตาราง'}
            </button>
          </span>
        </div>
      )}
      {err && <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}

      {confirmResolve && (
        <div className="anim-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="resolve-title">
          <div className="anim-pop w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="resolve-title" className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <AlertTriangle className="h-5 w-5 text-amber-500" /> จัดตารางใหม่ทั้งหมด?
            </h2>
            <div className="mt-3 space-y-2 text-sm text-slate-700">
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 font-medium text-amber-900">
                หมายเหตุ: ถ้ากดยืนยัน ตารางเรียนจะเริ่มจัดใหม่ทั้งหมดตั้งแต่ต้น ไม่ใช่แค่วิชาที่เพิ่ม
              </p>
              <ul className="list-disc space-y-1 pl-5 text-xs text-slate-600">
                <li>ทุกวิชาอาจได้วัน คาบ และห้องใหม่ รวมถึงคาบที่เคยย้าย แบ่ง หรือล็อกไว้เอง</li>
                <li>การเปลี่ยนแปลงรายสัปดาห์ (ย้ายเฉพาะสัปดาห์ งดสอน ชดเชย ลบคาบ) ผูกกับตารางเดิม จะไม่ตามไปตารางใหม่</li>
                <li>กิจกรรมที่เรียนพร้อมกันทุกห้องและลูกเสือ ถูกล็อกคาบไว้ก่อน แล้วจัดวิชาอื่นรอบ ๆ</li>
                <li>ตารางเดิมยังเก็บไว้เป็นเวอร์ชันเก่า</li>
              </ul>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmResolve(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">
                ยกเลิก
              </button>
              <button type="button" onClick={() => void resolveAll()} className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800">
                ยืนยัน จัดตารางใหม่ทั้งหมด
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_24rem]">
        <div className="space-y-2">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหารหัส ชื่อวิชา หรือครู" className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm" />
          </label>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-indigo-900 text-left text-white">
                <tr>
                  {['รหัส', 'ชื่อวิชา', 'ท-ป-น', 'กลุ่มเรียน', 'ครูผู้สอน'].map((h) => (
                    <th key={h} className="px-3 py-2 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ s, groups, teachers, tray }) => (
                  <tr key={s.id} className="border-t border-slate-100 transition-colors hover:bg-indigo-50/40">
                    <td className="px-3 py-2 font-mono text-xs text-slate-600">{s.subjectCode}</td>
                    <td className="px-3 py-2 text-slate-900">
                      {s.subjectName}
                      {tray && <span className="ml-1.5 rounded bg-gold-100 px-1.5 text-[10px] font-semibold text-gold-600">รอวางในตาราง</span>}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-slate-600">
                      {s.theoryHours}-{s.practiceHours}-{s.credits}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-600">{groups || '—'}</td>
                    <td className="px-3 py-2 text-xs text-slate-600">{teachers || '—'}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                      ไม่พบรายวิชาที่ค้นหา
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <form onSubmit={(e) => void submit(e)} className="h-fit space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
            <BookPlus className="h-4 w-4 text-indigo-700" /> เพิ่มรายวิชา
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              <span className="font-medium text-slate-700">รหัสวิชา</span>
              <input required minLength={3} maxLength={30} value={form.subjectCode} onChange={(e) => setForm({ ...form, subjectCode: e.target.value })} placeholder="20000-1101" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
            </label>
            <label className="text-sm">
              <span className="font-medium text-slate-700">ประเภท</span>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as NewSubject['category'] })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                {(Object.keys(CATEGORY_TH) as NewSubject['category'][]).map((k) => (
                  <option key={k} value={k}>
                    {CATEGORY_TH[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ชื่อวิชา</span>
            <input required minLength={2} maxLength={200} value={form.subjectName} onChange={(e) => setForm({ ...form, subjectName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <div className="grid grid-cols-3 gap-3">
            {num('theoryHours', 'ทฤษฎี (คาบ)', 12)}
            {num('practiceHours', 'ปฏิบัติ (คาบ)', 12)}
            {num('credits', 'หน่วยกิต', 10)}
          </div>
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ห้องที่ต้องใช้</span>
            <select
              value={form.roomId ? `room:${form.roomId}` : form.roomTypeCode ? `code:${form.roomTypeCode}` : (form.roomTypeId ?? '')}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('room:')) {
                  const r = c.rooms.find((x) => x.id === v.slice(5));
                  return setForm({ ...form, roomId: r?.id ?? null, roomTypeId: r?.roomTypeId ?? null, roomTypeCode: null });
                }
                setForm(v.startsWith('code:') ? { ...form, roomId: null, roomTypeId: null, roomTypeCode: v.slice(5) } : { ...form, roomId: null, roomTypeId: v || null, roomTypeCode: null });
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            >
              <option value="">ห้องใดก็ได้</option>
              {/* Rooms from the imported room file, by type: "any room of this type" first, then each room by name and number. Closed rooms (R422) are never listed. */}
              {c.roomTypes.map((t) => {
                const rooms = c.rooms
                  .filter((r) => r.roomTypeId === t.id && !isClosedRoom(r))
                  .sort((a, b) => a.roomCode.localeCompare(b.roomCode, 'th', { numeric: true }));
                const typeName = t.name === t.code ? roomTypeLabelTh(t.code) : t.name;
                return (
                  <optgroup key={t.id} label={typeName}>
                    <option value={t.id}>ทุกห้องประเภท{typeName}</option>
                    {rooms.map((r) => (
                      <option key={r.id} value={`room:${r.id}`}>
                        {roomDisplayName(r, c.displayNames)} · จุ {r.capacity} คน
                      </option>
                    ))}
                  </optgroup>
                );
              })}
              {Object.entries(ROOM_TYPE_LABELS_TH)
                .filter(([code]) => !c.roomTypes.some((r) => r.code === code))
                .map(([code, label]) => (
                  <option key={code} value={`code:${code}`}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <fieldset className="text-sm">
            <legend className="font-medium text-slate-700">กลุ่มเรียน</legend>
            <label className="mt-1 flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50/60 px-2 py-1.5 text-xs font-semibold text-indigo-800">
              <input
                type="checkbox"
                checked={c.studentGroups.length > 0 && form.groupIds.length === c.studentGroups.length}
                ref={(el) => {
                  if (el) el.indeterminate = form.groupIds.length > 0 && form.groupIds.length < c.studentGroups.length;
                }}
                onChange={(e) =>
                  setForm({ ...form, groupIds: e.target.checked ? c.studentGroups.map((g) => g.id) : [], separate: e.target.checked ? true : form.separate })
                }
              />
              ทุกกลุ่มเรียน ({c.studentGroups.length} กลุ่ม)
            </label>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {c.studentGroups.map((g) => (
                <label key={g.id} className="flex items-center gap-1.5 rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={form.groupIds.includes(g.id)}
                    onChange={(e) => setForm({ ...form, groupIds: e.target.checked ? [...form.groupIds, g.id] : form.groupIds.filter((x) => x !== g.id) })}
                  />
                  {groupDisplayName(g, c.displayNames)}
                </label>
              ))}
            </div>
          </fieldset>
          {form.groupIds.length > 1 && (
            <fieldset className="space-y-1 text-xs">
              <legend className="text-sm font-medium text-slate-700">เลือก {form.groupIds.length} กลุ่ม — จัดสอนแบบ</legend>
              <label className="flex items-start gap-1.5">
                <input type="radio" name="separate" checked={form.separate && !form.together} onChange={() => setForm({ ...form, separate: true, together: false })} className="mt-0.5" />
                <span>แยกสอนทีละกลุ่ม — แต่ละกลุ่มได้คาบของตัวเอง ({form.groupIds.length} บล็อก)</span>
              </label>
              <label className="flex items-start gap-1.5">
                <input type="radio" name="separate" checked={!form.separate && !form.together} onChange={() => setForm({ ...form, separate: false, together: false })} className="mt-0.5" />
                <span>เรียนรวมกันในคาบเดียวกัน (1 บล็อก ห้องต้องจุนักเรียนทุกกลุ่ม)</span>
              </label>
              <label className="flex items-start gap-1.5 rounded-md bg-gold-100 px-1.5 py-1">
                <input type="radio" name="separate" checked={form.together} onChange={() => setForm({ ...form, separate: false, together: true, category: 'activity' })} className="mt-0.5" />
                <span>
                  <b>เรียนพร้อมกันทุกห้อง (กิจกรรม)</b> — ทุกกลุ่มที่เลือกอยู่คาบเดียวกัน ระบบล็อกคาบนี้ไว้ก่อนแล้วจัดวิชาอื่นรอบ ๆ เมื่อจัดตารางใหม่ ใช้โดม/ลานกิจกรรม
                </span>
              </label>
            </fieldset>
          )}
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ครูผู้สอน</span>
            <select required value={form.staffId} onChange={(e) => setForm({ ...form, staffId: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
              <option value="">— เลือกครู —</option>
              {c.staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName}
                </option>
              ))}
            </select>
          </label>
          <p className="text-[11px] text-slate-500">
            ระบบสร้าง{form.separate && !form.together && form.groupIds.length > 1 ? ` ${form.groupIds.length} บล็อก บล็อกละ` : 'บล็อก'} {form.theoryHours + form.practiceHours} คาบต่อสัปดาห์ไว้ในถาดคาบรอจัด แบ่งเป็นช่วงย่อยได้จากหน้าตารางเรียน
          </p>
          <button type="submit" disabled={busy} className="w-full rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
            {busy ? 'กำลังเพิ่ม…' : 'เพิ่มรายวิชา'}
          </button>
        </form>
      </div>
    </div>
  );
}
