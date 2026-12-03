import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, GraduationCap, Search, Trash2, UserRound, Users } from 'lucide-react';
import type { AccountRole } from '@ptc/shared';
import { StaffProfilePanel } from '../components/StaffProfilePanel';
import { PageSkeleton } from '../components/PageSkeleton';
import { api, onPeopleChanged } from '../lib/api';
import type { ScheduleWorkspacePayload } from '../types/ui';

const STAFF_TYPE_TH: Record<string, string> = { teacher: 'ครูผู้สอน', guest_lecturer: 'ครูพิเศษ', staff: 'บุคลากรสนับสนุน' };
const EXEC = 'ผู้บริหาร';
type CardProfile = { nickname: string | null; expertise: string | null; education: string | null; photo: string | null };

const isExecutive = (position: string | null) => /ผู้อำนวยการ/.test(position ?? '');
const initialOf = (name: string) => name.replace(/^(นางสาว|นาง|นาย|ดร\.|ว่าที่ร้อยตรี|น\.ส\.)\s*/, '').charAt(0);

/** College staff directory as cards (like the public staff page) with teaching load, advised groups and links. */
export function StaffPage({
  profile,
  role,
  onOpenTimetable,
}: {
  profile: string;
  role: AccountRole;
  onOpenTimetable?: (kind: 'group' | 'teacher' | 'room', id: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [data, setData] = useState<ScheduleWorkspacePayload | null>(() => api.getCachedScheduleLatest(profile));
  const [cards, setCards] = useState<Record<string, CardProfile>>({});
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const canManage = role === 'admin' || role === 'scheduler';
  const canDelete = role === 'admin';
  const [tab, setTab] = useState<'staff' | 'students'>('staff');
  const [msg, setMsg] = useState('');
  const [deleting, setDeleting] = useState('');
  /** Admin removes one person from the staff list (also from the offerings / advisor posts they hold). */
  const removeStaff = async (s: { employeeCode: string; fullName: string; load: number }) => {
    const extra = s.load > 0 ? `\n\nสอนอยู่ ${s.load} คาบ: คาบเหล่านี้ยังอยู่ในตารางแต่จะไม่มีครูสอน ต้องเลือกครูใหม่หรือจัดตารางใหม่` : '';
    if (!window.confirm(`ลบ ${s.fullName} (${s.employeeCode}) ออกจากรายชื่อบุคลากร?${extra}\nบันทึกไว้ใน Log ระบบ · กู้คืนได้จากไฟล์สำรองข้อมูล`)) return;
    setDeleting(s.employeeCode);
    setErr('');
    setMsg('');
    try {
      const r = await api.deletePeople('teacher', [s.employeeCode]);
      setMsg(`ลบ ${s.fullName} แล้ว${r.periods ? ` · มี ${r.periods} คาบในตารางที่ไม่มีครูสอนแล้ว` : ''}`);
      await reload(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting('');
    }
  };

  const reload = (force = false) => api.scheduleLatest(profile, force).then(setData, (e) => setErr(e instanceof Error ? e.message : 'โหลดข้อมูลไม่สำเร็จ'));
  useEffect(() => {
    const refresh = (force = false) => {
      void reload(force);
      api.staffCards().then((r) => setCards(r.profiles), () => undefined);
    };
    refresh();
    // A new import / people edit (also in another tab) shows here at once.
    return onPeopleChanged(() => refresh(true));
  }, [profile]);

  const rows = useMemo(() => {
    if (!data) return [];
    const ctx = data.context;
    const scheduled = new Map(ctx.items.filter((i) => i.status === 'scheduled').map((i) => [i.id, i]));
    const subjectOfOffering = new Map(ctx.offerings.map((o) => [o.id, o.subjectId]));
    const groupsOfOffering = new Map<string, string[]>();
    for (const og of ctx.offeringGroups) groupsOfOffering.set(og.offeringId, [...(groupsOfOffering.get(og.offeringId) ?? []), og.groupId]);
    const stats = new Map<string, { load: number; subjects: Set<string>; groups: Set<string> }>();
    for (const it of ctx.itemTeachers) {
      const item = scheduled.get(it.itemId);
      if (!item) continue;
      const s = stats.get(it.staffId) ?? { load: 0, subjects: new Set(), groups: new Set() };
      s.load += item.duration;
      s.subjects.add(subjectOfOffering.get(item.offeringId) ?? '');
      for (const g of groupsOfOffering.get(item.offeringId) ?? []) s.groups.add(g);
      stats.set(it.staffId, s);
    }
    const deptName = new Map(ctx.departments.map((d) => [d.id, d.name]));
    return ctx.staff
      .map((s) => {
        const st = stats.get(s.id);
        return {
          ...s,
          dept: (s.departmentId && deptName.get(s.departmentId)) || '-',
          load: st?.load ?? 0,
          subjectCount: st?.subjects.size ?? 0,
          groupCount: st?.groups.size ?? 0,
          advising: ctx.studentGroups.filter((g) => g.advisorStaffId === s.id).map((g) => g.groupCode),
          exec: isExecutive(s.position),
        };
      })
      .sort((a, b) => Number(b.exec) - Number(a.exec) || a.dept.localeCompare(b.dept, 'th') || a.fullName.localeCompare(b.fullName, 'th'));
  }, [data]);

  if (!data) return err ? <div className="rounded-xl border border-rose-200 bg-white p-6 text-sm text-rose-700">{err}</div> : <PageSkeleton cards={1} />;

  const depts = [...new Set(rows.map((r) => r.dept))];
  const chips = [...(rows.some((r) => r.exec) ? [EXEC] : []), ...depts];
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => {
    const inChip = !dept || (dept === EXEC ? r.exec : r.dept === dept);
    const p = cards[r.employeeCode];
    return inChip && (!needle || `${r.fullName} ${r.employeeCode} ${r.position ?? ''} ${p?.expertise ?? ''}`.toLowerCase().includes(needle));
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Users className="h-6 w-6 text-indigo-700" /> รายชื่อบุคลากร
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          บุคลากรทั้งหมด {rows.length} คน ใน {depts.length} แผนกวิชา · กดดูข้อมูลส่วนตัว ประวัติ หรือตารางสอนของแต่ละท่านได้
        </p>
      </div>

      {canManage && (
        <div role="tablist" aria-label="ประเภทรายชื่อ" className="flex w-fit rounded-lg bg-slate-100 p-1 text-sm font-semibold">
          {([
            ['staff', `บุคลากรทุกฝ่าย (${rows.length})`],
            ['students', 'นักเรียน'],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`rounded-md px-4 py-1.5 transition ${tab === k ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {(msg || err) && (
        <p className={`anim-alert rounded-lg px-3 py-2 text-sm ${err ? 'border border-rose-200 bg-rose-50 text-rose-700' : 'border border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{err || `✓ ${msg}`}</p>
      )}

      {tab === 'students' && canManage ? (
        <StudentDirectory groups={data.context.studentGroups} canDelete={canDelete} />
      ) : (
      <>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="กรองตามแผนก">
          {['', ...chips].map((c) => (
            <button
              key={c || 'all'}
              type="button"
              aria-pressed={dept === c}
              onClick={() => setDept(c)}
              className={`rounded-full border px-3.5 py-1.5 text-sm transition ${
                dept === c ? 'border-gold-500 bg-gold-100 font-semibold text-slate-900' : 'border-slate-200 bg-white text-slate-700 hover:border-gold-500'
              }`}
            >
              {c || 'ทุกแผนก'}
            </button>
          ))}
        </div>
        <label className="relative w-full lg:w-80">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="เช่น สมชาย หรือ ความเชี่ยวชาญ"
            aria-label="ค้นหาบุคลากร"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {shown.map((s) => {
          const p = cards[s.employeeCode];
          const max = s.maxWeeklyPeriods ?? 24;
          const pct = Math.min(100, Math.round((s.load / max) * 100));
          return (
            <article
              key={s.id}
              className={`flex flex-col rounded-xl border p-4 transition hover:-translate-y-0.5 hover:shadow-md ${
                s.exec ? 'border-gold-300 bg-gradient-to-b from-gold-100 to-[var(--app-card,#fff)]' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex gap-3">
                {p?.photo ? (
                  <img src={p.photo} alt="" className="h-14 w-14 shrink-0 rounded-full border-2 border-gold-500 bg-white object-cover" />
                ) : (
                  <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-gold-500 bg-white text-xl font-bold text-indigo-700">
                    {initialOf(s.fullName)}
                  </span>
                )}
                <div className="min-w-0">
                  <h2 className="font-bold leading-snug text-slate-900">{s.fullName}</h2>
                  <p className="text-sm font-semibold text-indigo-700">{s.position ?? STAFF_TYPE_TH[s.staffType ?? 'teacher']}</p>
                  <p className="text-xs text-slate-500">
                    {/^(ฝ่าย|งาน|แผนกวิชา)/.test(s.dept) ? s.dept : `แผนกวิชา ${s.dept}`}
                    {p?.nickname ? ` · ชื่อเล่น ${p.nickname}` : ''}
                  </p>
                </div>
              </div>

              <dl className="mt-3 grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1.5 text-sm">
                <dt className="text-slate-500">ความเชี่ยวชาญ</dt>
                <dd className="text-slate-800">{p?.expertise || '-'}</dd>
                <dt className="text-slate-500">วุฒิการศึกษา</dt>
                <dd className="text-slate-800">{p?.education?.split('\n')[0] || '-'}</dd>
                <dt className="text-slate-500">ครูที่ปรึกษา</dt>
                <dd className="text-slate-800">{s.advising.length > 0 ? s.advising.join(', ') : '-'}</dd>
                <dt className="text-slate-500">ภาระสอน</dt>
                <dd>
                  <div className="flex items-center gap-2">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full ${s.load > max ? 'bg-rose-500' : 'bg-indigo-600'}`} style={{ width: `${pct}%` }} />
                    </div>
                    <span className={`text-xs ${s.load > max ? 'font-semibold text-rose-700' : 'text-slate-600'}`}>
                      {s.load}/{max} คาบ
                    </span>
                  </div>
                </dd>
                <dt className="text-slate-500">สอน</dt>
                <dd className="text-slate-800">
                  {s.subjectCount} วิชา · {s.groupCount} กลุ่มเรียน
                </dd>
              </dl>

              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
                <button
                  type="button"
                  onClick={() => setOpenId(s.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <UserRound className="h-3.5 w-3.5" /> ดูข้อมูลส่วนตัว
                </button>
                {canDelete && (
                  <button
                    type="button"
                    disabled={deleting === s.employeeCode}
                    onClick={() => void removeStaff(s)}
                    aria-label={`ลบ ${s.fullName}`}
                    title="ลบออกจากรายชื่อบุคลากร"
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> {deleting === s.employeeCode ? 'กำลังลบ…' : 'ลบ'}
                  </button>
                )}
                {onOpenTimetable && (
                  <button type="button" onClick={() => onOpenTimetable('teacher', s.id)} className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 underline-offset-4 hover:underline">
                    ดูตารางสอน <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {shown.length === 0 && <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-slate-400">ไม่พบบุคลากรที่ตรงกับคำค้น</p>}

      <GroupAdvisors data={data} canManage={canManage} onSaved={() => void reload(true)} />
      </>
      )}

      {openId &&
        (() => {
          const s = rows.find((r) => r.id === openId);
          return s ? (
            <StaffProfilePanel
              staff={s}
              deptName={s.dept}
              ctx={data.context}
              canEdit={role === 'admin' || role === 'scheduler'}
              onClose={() => setOpenId(null)}
            />
          ) : null;
        })()}
    </div>
  );
}

/** Each group's advisor (ครูที่ปรึกษา): shown on the printed timetables and teaches the group's homeroom. */
function GroupAdvisors({ data, canManage, onSaved }: { data: ScheduleWorkspacePayload; canManage: boolean; onSaved: () => void }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const ctx = data.context;
  const staffName = new Map(ctx.staff.map((s) => [s.id, s.fullName]));
  const teachers = [...ctx.staff].sort((a, b) => a.fullName.localeCompare(b.fullName, 'th'));
  const groups = [...ctx.studentGroups].sort((a, b) => a.groupCode.localeCompare(b.groupCode, 'th'));

  const save = async (groupId: string, staffId: string) => {
    setSaving(groupId);
    setMsg('');
    setErr('');
    try {
      const res = await api.setAdvisor(groupId, staffId || null);
      setMsg(res.messageTh);
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-4 py-3">
        <h2 className="flex items-center gap-2 font-bold text-slate-900">
          <GraduationCap className="h-5 w-5 text-indigo-700" /> ครูที่ปรึกษาประจำกลุ่มเรียน
        </h2>
        <p className="text-xs text-slate-500">ชื่อครูที่ปรึกษาจะแสดงในตารางเรียนที่พิมพ์ออกมาทุกฉบับ</p>
      </div>
      {(msg || err) && (
        <p className={`mx-4 mt-3 rounded-lg px-3 py-2 text-sm ${err ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}`}>{err || `✓ ${msg}`}</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-indigo-900 text-left text-white">
            <tr>
              <th className="px-4 py-2.5 font-semibold">กลุ่มเรียน</th>
              <th className="px-4 py-2.5 font-semibold">ระดับชั้น</th>
              <th className="px-4 py-2.5 font-semibold">จำนวนนักเรียน</th>
              <th className="px-4 py-2.5 font-semibold">ครูที่ปรึกษา</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {groups.map((g) => (
              <tr key={g.id}>
                <td className="px-4 py-2 font-medium text-slate-800">{g.groupCode}</td>
                <td className="px-4 py-2 text-slate-600">
                  {g.level} ปี {g.yearNo}
                </td>
                <td className="px-4 py-2 text-slate-600">{g.studentCount} คน</td>
                <td className="px-4 py-2">
                  {canManage ? (
                    <select
                      value={g.advisorStaffId ?? ''}
                      disabled={saving === g.id}
                      onChange={(e) => void save(g.id, e.target.value)}
                      aria-label={`ครูที่ปรึกษากลุ่ม ${g.groupCode}`}
                      className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm disabled:opacity-60"
                    >
                      <option value="">— ยังไม่กำหนด —</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.fullName}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-slate-700">{(g.advisorStaffId && staffName.get(g.advisorStaffId)) || '-'}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Students from the people directory (loaded with the workbook's นักเรียน sheet), by group. */
function StudentDirectory({ groups, canDelete }: { groups: ScheduleWorkspacePayload['context']['studentGroups']; canDelete: boolean }) {
  const [people, setPeople] = useState<Array<{ code: string; fullName: string; groupCode: string | null }> | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [group, setGroup] = useState('');
  const [q, setQ] = useState('');
  /** One student, or every student of a group card at once (admin only). */
  const remove = async (list: Array<{ code: string; fullName: string }>, label: string) => {
    if (!window.confirm(`ลบ${label}ออกจากรายชื่อนักเรียน?\nบัญชีผู้ใช้ที่ผูกไว้ยังอยู่ · บันทึกไว้ใน Log ระบบ`)) return;
    setBusy(label);
    setErr('');
    setMsg('');
    try {
      const r = await api.deletePeople('student', list.map((p) => p.code));
      setMsg(`ลบนักเรียน ${r.deleted.toLocaleString('th-TH')} คนแล้ว`);
    } catch (e) {
      setMsg('');
      window.alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };
  useEffect(() => {
    const load = () => api.directoryList('student').then((r) => setPeople(r.people), (e) => setErr(e instanceof Error ? e.message : String(e)));
    void load();
    return onPeopleChanged(() => void load());
  }, []);
  if (err) return <div className="rounded-xl border border-rose-200 bg-white p-6 text-sm text-rose-700">{err}</div>;
  if (!people) return <PageSkeleton cards={1} />;

  const codes = [...groups].map((g) => g.groupCode).sort((a, b) => a.localeCompare(b, 'th'));
  const advisorOf = new Map(groups.map((g) => [g.groupCode, g.advisorStaffId]));
  const needle = q.trim().toLowerCase();
  const shown = people.filter((p) => (!group || p.groupCode === group) && (!needle || `${p.code} ${p.fullName}`.toLowerCase().includes(needle)));
  const byGroup = new Map<string, typeof shown>();
  const NO_GROUP = 'ไม่มีกลุ่มเรียน';
  for (const p of shown) byGroup.set(p.groupCode ?? NO_GROUP, [...(byGroup.get(p.groupCode ?? NO_GROUP) ?? []), p]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="เลือกกลุ่มเรียน" className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm lg:w-72">
          <option value="">ทุกกลุ่มเรียน ({people.length.toLocaleString('th-TH')} คน)</option>
          {codes.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <label className="relative w-full lg:w-80">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหารหัสหรือชื่อนักเรียน" aria-label="ค้นหานักเรียน" className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm" />
        </label>
      </div>
      {msg && <p className="anim-alert rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ {msg}</p>}
      {people.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-slate-500">
          ยังไม่มีรายชื่อนักเรียน — นำเข้าไฟล์ Excel ที่มีชีต "นักเรียน (student)" ในหน้านำเข้าข้อมูล
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {[...byGroup.entries()]
          .sort((a, b) => a[0].localeCompare(b[0], 'th'))
          .map(([code, list]) => (
            <section key={code} className="rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                <h2 className="font-bold text-slate-900">{code}</h2>
                <span className="flex items-center gap-2 text-xs text-slate-500">
                  {list.length} คน{code === NO_GROUP ? ' · กลุ่มเรียนเดิมไม่มีในข้อมูลที่นำเข้าล่าสุด' : ` · ครูที่ปรึกษา ${advisorOf.get(code) ? 'มีแล้ว' : 'ยังไม่กำหนด'}`}
                  {canDelete && (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void remove(list, `นักเรียนที่แสดงในกลุ่ม ${code} ทั้ง ${list.length} คน`)}
                      title="ลบนักเรียนที่แสดงในกลุ่มนี้ทั้งหมด"
                      className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-0.5 font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" /> ลบทั้งกลุ่ม
                    </button>
                  )}
                </span>
              </div>
              <ol className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">
                {list.map((p, i) => (
                  <li key={p.code} className="flex items-center gap-3 px-4 py-1.5">
                    <span className="w-6 text-right text-xs text-slate-400">{i + 1}</span>
                    <span className="font-mono text-xs text-slate-500">{p.code}</span>
                    <span className="flex-1 text-slate-800">{p.fullName}</span>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => void remove([p], `${p.code} ${p.fullName}`)}
                        aria-label={`ลบ ${p.code}`}
                        title="ลบออกจากรายชื่อ"
                        className="rounded p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          ))}
      </div>
    </div>
  );
}
