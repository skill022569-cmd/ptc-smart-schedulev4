import { useEffect, useMemo, useState } from 'react';
import { BookOpenCheck, Check, FileLock2, FileUp, GraduationCap, History, KeyRound, Pencil, Plus, Search, ShieldCheck, Trash2, UserCheck, UserPlus, Users, X } from 'lucide-react';
import type { AccountRole } from '@ptc/shared';
import { PageSkeleton } from '../components/PageSkeleton';
import {
  api,
  onPeopleChanged,
  type AccountView,
  type ActivityRow,
  type AdminStaff,
  type MaskedPrivate,
  type PdpaOverview,
  type PrivateData,
  type Registration,
} from '../lib/api';

const ROLE_TH: Record<AccountRole, string> = { admin: 'ผู้ดูแลระบบ', scheduler: 'ฝ่ายวิชาการ', teacher: 'ครูผู้สอน', student: 'นักเรียน', viewer: 'ผู้เยี่ยมชม' };
const NEW_ROLES: AccountRole[] = ['teacher', 'student', 'scheduler', 'admin'];
const EMPTY: PrivateData = { phone: '', address: '', birthDate: '', startDate: '', emergencyName: '', emergencyPhone: '', note: '' };
const ABC = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomPassword = () => Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => ABC[n % ABC.length]).join('');
const thDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const Alert = ({ tone, children }: { tone: 'ok' | 'err'; children: React.ReactNode }) => (
  <div className={`anim-alert mb-3 rounded-lg border px-3 py-2 text-sm ${tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>{children}</div>
);

export type PeopleTab = 'teacher' | 'academic' | 'student' | 'registrations' | 'accounts' | 'pdpa' | 'log';
/** Each part is its own sidebar menu: [id, menu label, icon, page heading, page description]. */
export const PEOPLE_TABS: Array<[PeopleTab, string, typeof Users, string, string]> = [
  ['teacher', 'ข้อมูลครู', Users, 'ข้อมูลครู', 'เพิ่ม แก้ไข หรือนำเข้ารายชื่อครู · ข้อมูลส่วนตัวเก็บแบบเข้ารหัส เห็นได้เฉพาะผู้ดูแลระบบ'],
  ['academic', 'ข้อมูลฝ่ายวิชาการ', BookOpenCheck, 'ข้อมูลฝ่ายวิชาการ', 'เพิ่ม แก้ไข หรือนำเข้ารายชื่อฝ่ายวิชาการ · ข้อมูลส่วนตัวเก็บแบบเข้ารหัส'],
  ['student', 'ข้อมูลนักเรียน', GraduationCap, 'ข้อมูลนักเรียน', 'เพิ่ม แก้ไข หรือนำเข้ารายชื่อนักเรียน · ข้อมูลส่วนตัวเก็บแบบเข้ารหัส'],
  ['registrations', 'อนุมัติการลงทะเบียน', UserCheck, 'อนุมัติการลงทะเบียน', 'คำขอลงทะเบียนของครู นักเรียน และฝ่ายวิชาการ ที่รอผู้ดูแลระบบอนุมัติ'],
  ['accounts', 'บัญชีผู้ใช้', KeyRound, 'บัญชีผู้ใช้', 'สร้างบัญชี กำหนดบทบาท รีเซ็ตรหัสผ่าน และปิดการใช้งานบัญชี'],
  ['pdpa', 'ความยินยอม PDPA', FileLock2, 'ความยินยอม PDPA', 'สรุปการให้ความยินยอมด้านข้อมูลส่วนบุคคลของแต่ละบัญชี'],
  ['log', 'Log การใช้งาน', History, 'Log การใช้งาน', 'ความเคลื่อนไหวของทุกบัญชี: เข้าสู่ระบบ เพิ่ม แก้ไข ลบ'],
];

/** One part of the people admin (ครู / ฝ่ายวิชาการ / นักเรียน, registrations, accounts, PDPA, log) — admin account only. */
export function PeopleAdminPage({ isRealAdmin, tab }: { isRealAdmin: boolean; tab: PeopleTab }) {
  const [, , , heading, description] = PEOPLE_TABS.find(([id]) => id === tab)!;
  if (!isRealAdmin) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-indigo-700" />
        <h1 className="mt-3 text-xl font-bold text-slate-900">เฉพาะบัญชีผู้ดูแลระบบ</h1>
        <p className="mt-1 text-sm text-slate-600">ข้อมูลบุคคลและบัญชีผู้ใช้เปิดได้ในมุมมองผู้ดูแลระบบเท่านั้น</p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{heading}</h1>
        <p className="mt-1 text-sm text-slate-500">{description}</p>
      </div>
      <div key={tab} className="anim-fade">
        {tab === 'teacher' || tab === 'academic' || tab === 'student' ? (
          <PeoplePanel kind={tab} />
        ) : tab === 'registrations' ? (
          <RegistrationsPanel />
        ) : tab === 'accounts' ? (
          <AccountsPanel />
        ) : tab === 'pdpa' ? (
          <PdpaPanel />
        ) : (
          <LogPanel />
        )}
      </div>
    </div>
  );
}

type Kind = 'teacher' | 'academic' | 'student';
interface Row {
  code: string;
  name: string;
  position: string | null;
  groupCode: string | null;
  department: string | null;
}
interface Edit {
  isNew: boolean;
  code: string;
  fullName: string;
  position: string;
  groupCode: string;
  /** New teacher only: department code and weekly teaching load. */
  dept: string;
  maxWeekly: string;
  p: PrivateData;
}
/** `header` = the columns each tab imports (a CSV file, or the first row of an Excel sheet). */
const KIND_TEXT: Record<Kind, { title: string; third: string; start: string; header: string }> = {
  teacher: { title: 'ครู', third: 'ตำแหน่ง / แผนก', start: 'เริ่มงาน', header: 'teacher_code,full_name,department,max_weekly_periods,unavailable_slots,position' },
  academic: { title: 'ฝ่ายวิชาการ', third: 'ตำแหน่ง', start: 'เริ่มงาน', header: 'code,full_name,position' },
  student: { title: 'นักเรียน', third: 'กลุ่มเรียน', start: 'วันเข้าเรียน', header: 'student_code,full_name,group_code' },
};

/** One list per kind of person, masked; the full record is fetched (and logged) only when opened. */
function PeoplePanel({ kind }: { kind: Kind }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [priv, setPriv] = useState<Record<string, MaskedPrivate>>({});
  const [groups, setGroups] = useState<string[]>([]);
  const [depts, setDepts] = useState<Array<{ code: string | null; name: string }>>([]);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const t = KIND_TEXT[kind];

  const load = async () => {
    try {
      if (kind === 'teacher') {
        const d = await api.adminPeople();
        setRows(d.staff.map((s) => ({ code: s.code, name: s.name, position: s.position, groupCode: null, department: s.department })));
        setPriv(d.private);
        setDepts(d.departments ?? []);
      } else {
        const d = await api.adminDirectory(kind);
        setRows(d.people.map((p) => ({ code: p.code, name: p.fullName, position: p.position, groupCode: p.groupCode, department: null })));
        setPriv(d.private);
      }
    } catch (e) {
      setErr(errText(e));
    }
  };
  useEffect(() => {
    const refresh = () => {
      void load();
      if (kind === 'student') api.registerOptions().then((o) => setGroups(o.groups), () => undefined);
    };
    refresh();
    setSel(new Set());
    // An import (here or in another tab) changes the lists: show them at once, no page refresh.
    return onPeopleChanged(refresh);
  }, [kind]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = rows ?? [];
    return needle ? all.filter((r) => `${r.code} ${r.name} ${r.groupCode ?? ''} ${r.position ?? ''}`.toLowerCase().includes(needle)) : all;
  }, [rows, q]);

  if (!rows) return err ? <Alert tone="err">{err}</Alert> : <PageSkeleton cards={1} />;
  const chosen = rows.filter((r) => sel.has(r.code));

  const run =async (send: () => Promise<string>) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      setMsg(await send());
      await load();
      return true;
    } catch (e) {
      setErr(errText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    edit &&
    run(async () => {
      if (kind === 'teacher') {
        if (edit.isNew)
          await api.addTeacher({ code: edit.code.trim(), fullName: edit.fullName, departmentCode: edit.dept, position: edit.position, maxWeeklyPeriods: Number(edit.maxWeekly) || 24 });
        await api.saveAdminPerson(edit.code.trim(), { fullName: edit.fullName, position: edit.position || null, private: edit.p });
      } else
        await api.saveDirectoryPerson(edit.code.trim(), {
          kind,
          fullName: edit.fullName,
          position: kind === 'academic' ? edit.position || 'ฝ่ายวิชาการ' : null,
          groupCode: kind === 'student' ? edit.groupCode : null,
          private: edit.p,
        });
      return `บันทึกข้อมูลของ ${edit.fullName} แล้ว`;
    }).then((ok) => ok && setEdit(null));
  const open = (r: Row) => {
    setErr('');
    api.personPrivate(r.code).then(
      (res) =>
        setEdit({ isNew: false, code: r.code, fullName: r.name, position: r.position ?? '', groupCode: r.groupCode ?? '', dept: '', maxWeekly: '', p: { ...EMPTY, ...(res.private ?? {}) } }),
      (e) => setErr(errText(e)),
    );
  };
  /** One row or the ticked rows; teachers also leave the timetable data (their periods stay, without that teacher). */
  const remove = (list: Row[]) => {
    if (list.length === 0) return;
    const who = list.length === 1 ? `${list[0]!.code} ${list[0]!.name}` : `${t.title}ที่เลือก ${list.length.toLocaleString('th-TH')} คน`;
    const effect =
      kind === 'teacher'
        ? 'ครูจะถูกลบออกจากรายวิชาที่สอน ครูที่ปรึกษา และสิทธิ์สอน (teach) · คาบในตารางยังอยู่แต่ไม่มีครูสอน ต้องเลือกครูใหม่หรือจัดตารางใหม่'
        : 'บัญชีผู้ใช้ที่ผูกไว้ยังอยู่';
    if (!window.confirm(`ลบ ${who} ออกจากรายชื่อ${t.title}?\n\n${effect}\nบันทึกไว้ใน Log ระบบ · กู้คืนได้จากไฟล์สำรองข้อมูล`)) return;
    void run(async () => {
      const r = await api.deletePeople(kind, list.map((x) => x.code));
      setSel(new Set());
      return `ลบ ${list.length === 1 ? who : `${r.deleted.toLocaleString('th-TH')} คน`} แล้ว${r.periods ? ` · มี ${r.periods} คาบในตารางที่ไม่มีครูสอนแล้ว` : ''}`;
    });
  };
  const importCsv = (csv: string, what: string) =>
    run(async () => {
      // A student list file follows the groups of the 7-file data (a student whose group leaves is removed
      // on the next import unless an account uses them); ฝ่ายวิชาการ lists are not part of that data.
      if (kind !== 'teacher') {
        const source = kind === 'student' ? 'import' : 'manual';
        return `${what}: ${(await api.importDirectory(kind, csv, source)).count.toLocaleString('th-TH')} รายการ`;
      }
      const r = await api.importTeachers(csv);
      return `${what}: เพิ่มครูใหม่ ${r.added} คน · ปรับข้อมูลครูเดิม ${r.updated} คน`;
    });
  /** A CSV file is imported as is; an Excel file sends its matching sheet (or first sheet) through the same import. */
  const importFile = async (f: File) => {
    if (!/\.xlsx$/i.test(f.name)) return importCsv(await f.text(), `นำเข้า ${f.name} แล้ว`);
    const bytes = new Uint8Array(await f.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    try {
      const { csv, sheet } = await api.excelSheetCsv(btoa(bin), kind);
      return importCsv(csv, `นำเข้า ${f.name} (ชีต ${sheet}) แล้ว`);
    } catch (e) {
      setErr(errText(e));
      return false;
    }
  };

  const field = (key: keyof PrivateData, label: string, type = 'text', wide = false) =>
    edit && (
      <label className={`text-sm ${wide ? 'sm:col-span-2' : ''}`}>
        <span className="font-medium text-slate-700">{label}</span>
        {key === 'note' || key === 'address' ? (
          <textarea
            rows={2}
            maxLength={key === 'note' ? 1000 : 300}
            value={edit.p[key]}
            onChange={(e) => setEdit({ ...edit, p: { ...edit.p, [key]: e.target.value } })}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        ) : (
          <input type={type} value={edit.p[key]} maxLength={100} onChange={(e) => setEdit({ ...edit, p: { ...edit.p, [key]: e.target.value } })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        )}
      </label>
    );

  return (
    <>
      {msg && !err && <Alert tone="ok">✓ {msg}</Alert>}
      {err && <Alert tone="err">{err}</Alert>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-56 flex-1">
          <Search className="absolute top-2.5 left-2.5 h-4 w-4 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`ค้นหา${t.title} (รหัส ชื่อ ${kind === 'student' ? 'กลุ่มเรียน' : 'ตำแหน่ง'})`} className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-8 text-sm" />
        </label>
        <span className="text-sm text-slate-500">{shown.length.toLocaleString('th-TH')} คน</span>
        {(
          <>
            <button
              type="button"
              onClick={() =>
                setEdit({
                  isNew: true,
                  code: '',
                  fullName: '',
                  position: kind === 'academic' ? 'ฝ่ายวิชาการ' : kind === 'teacher' ? 'ครู' : '',
                  groupCode: groups[0] ?? '',
                  dept: depts[0]?.code ?? '',
                  maxWeekly: '24',
                  p: { ...EMPTY },
                })
              }
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-800"
            >
              <Plus className="h-4 w-4" /> เพิ่ม{t.title}
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50" title={`ไฟล์ Excel (.xlsx) หรือ CSV — หัวตาราง: ${t.header}`}>
              <FileUp className="h-4 w-4" /> {busy ? 'กำลังนำเข้า…' : 'นำเข้า Excel / CSV'}
              <input
                type="file"
                accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void importFile(f);
                }}
              />
            </label>
            {chosen.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => remove(chosen)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" /> ลบที่เลือก ({chosen.length.toLocaleString('th-TH')})
              </button>
            )}
          </>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-indigo-900 text-left text-white">
            <tr>
              <th className="w-8 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`เลือก${t.title}ทั้งหมดที่แสดง`}
                  checked={shown.length > 0 && shown.every((r) => sel.has(r.code))}
                  onChange={(e) => setSel(e.target.checked ? new Set([...sel, ...shown.map((r) => r.code)]) : new Set([...sel].filter((c) => !shown.some((r) => r.code === c))))}
                  className="h-4 w-4 accent-rose-600"
                />
              </th>
              {['รหัส', 'ชื่อ-นามสกุล', t.third, 'โทรศัพท์', t.start, 'ผู้ติดต่อฉุกเฉิน', ''].map((h) => (
                <th key={h} className="px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="anim-stagger">
            {shown.slice(0, 300).map((r) => {
              const p = priv[r.code];
              return (
                <tr key={r.code} className={`border-t border-slate-100 transition-colors hover:bg-indigo-50/40 ${sel.has(r.code) ? 'bg-rose-50/60' : ''}`}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`เลือก ${r.code}`}
                      checked={sel.has(r.code)}
                      onChange={(e) => {
                        const next = new Set(sel);
                        if (e.target.checked) next.add(r.code);
                        else next.delete(r.code);
                        setSel(next);
                      }}
                      className="h-4 w-4 accent-rose-600"
                    />
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{r.code}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{r.name}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {kind === 'student'
                      ? (r.groupCode ?? <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800" title="กลุ่มเรียนเดิมไม่มีในข้อมูลที่นำเข้าล่าสุด — แก้ไขเพื่อเลือกกลุ่มใหม่">ไม่มีกลุ่มเรียน</span>)
                      : [r.position, r.department].filter(Boolean).join(' · ') || '—'}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{p?.phone || '—'}</td>
                  <td className="px-3 py-2 text-slate-600">{thDate(p?.startDate ?? '')}</td>
                  <td className="px-3 py-2 text-slate-600">{p?.emergencyName || '—'}</td>
                  <td className="px-3 py-2 text-right">
                    <span className="inline-flex gap-1">
                      <button type="button" onClick={() => open(r)} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
                        <Pencil className="h-3.5 w-3.5" /> แก้ไข
                      </button>
                      <button type="button" disabled={busy} onClick={() => remove([r])} title="ลบออกจากรายชื่อ" aria-label={`ลบ ${r.code}`} className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                        <Trash2 className="h-3.5 w-3.5" /> ลบ
                      </button>
                    </span>
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-slate-500">
                  ยังไม่มีข้อมูล{t.title} — เพิ่มทีละคน หรือนำเข้าไฟล์ Excel / CSV
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {shown.length > 300 && <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">แสดง 300 จาก {shown.length.toLocaleString('th-TH')} คน — พิมพ์ค้นหาเพื่อกรอง</p>}
      </div>

      {edit && (
        <div className="anim-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="person-title">
          <form
            className="anim-pop max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="flex items-start justify-between">
              <h2 id="person-title" className="text-lg font-bold text-slate-900">
                {edit.isNew ? `เพิ่ม${t.title}` : `ข้อมูล${t.title} · ${edit.code}`}
              </h2>
              <button type="button" onClick={() => setEdit(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="ปิด">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {edit.isNew && (
                <label className="text-sm">
                  <span className="font-medium text-slate-700">{kind === 'student' ? 'รหัสนักเรียน' : kind === 'teacher' ? 'รหัสครู' : 'รหัสบุคลากร'}</span>
                  <input required pattern="[A-Za-z0-9._-]{3,20}" value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
                </label>
              )}
              <label className="text-sm">
                <span className="font-medium text-slate-700">ชื่อ-นามสกุล</span>
                <input required minLength={2} maxLength={150} value={edit.fullName} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              {kind === 'student' ? (
                <label className="text-sm">
                  <span className="font-medium text-slate-700">กลุ่มเรียน</span>
                  <select required value={edit.groupCode} onChange={(e) => setEdit({ ...edit, groupCode: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                    <option value="">เลือก…</option>
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="text-sm">
                  <span className="font-medium text-slate-700">ตำแหน่ง</span>
                  <input maxLength={100} value={edit.position} onChange={(e) => setEdit({ ...edit, position: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
              )}
              {kind === 'teacher' && edit.isNew && (
                <>
                  <label className="text-sm">
                    <span className="font-medium text-slate-700">แผนก</span>
                    <select value={edit.dept} onChange={(e) => setEdit({ ...edit, dept: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                      <option value="">— ไม่ระบุ —</option>
                      {depts.map((d) => (
                        <option key={d.code ?? d.name} value={d.code ?? d.name}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className="font-medium text-slate-700">ภาระสอนสูงสุด (คาบ/สัปดาห์)</span>
                    <input type="number" min={1} max={60} required value={edit.maxWeekly} onChange={(e) => setEdit({ ...edit, maxWeekly: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                </>
              )}
              {field('phone', 'เบอร์โทรศัพท์', 'tel')}
              {field('birthDate', 'วันเกิด', 'date')}
              {field('startDate', kind === 'student' ? 'วันเข้าเรียน' : 'วันที่เริ่มงาน', 'date')}
              {field('emergencyName', kind === 'student' ? 'ผู้ปกครอง / ผู้ติดต่อฉุกเฉิน' : 'ผู้ติดต่อฉุกเฉิน')}
              {field('emergencyPhone', 'เบอร์ผู้ติดต่อฉุกเฉิน', 'tel')}
              {field('address', 'ที่อยู่', 'text', true)}
              {field('note', 'หมายเหตุ', 'text', true)}
            </div>
            <p className="mt-2 text-[11px] text-slate-500">ข้อมูลส่วนตัวถูกเข้ารหัสก่อนบันทึก · การเปิดดูและแก้ไขถูกบันทึกในแท็บ PDPA</p>
            {err && <p className="anim-alert mt-2 rounded bg-rose-50 p-2 text-xs text-rose-700">{err}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setEdit(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
                ยกเลิก
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
                {busy ? 'กำลังบันทึก…' : 'บันทึก'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

/** Self-registrations waiting for approval: approving creates the account with the password the person chose. */
function RegistrationsPanel() {
  const [list, setList] = useState<Registration[] | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busyId, setBusyId] = useState('');
  const load = () => api.adminRegistrations().then((r) => setList(r.registrations), (e) => setErr(errText(e)));
  useEffect(() => {
    void load();
    return onPeopleChanged(() => void load());
  }, []);
  if (!list) return err ? <Alert tone="err">{err}</Alert> : <PageSkeleton cards={1} />;
  const decide = async (r: Registration, approve: boolean) => {
    setBusyId(r.id);
    setErr('');
    setMsg('');
    try {
      await api.decideRegistration(r.id, approve);
      setMsg(approve ? `อนุมัติ ${r.username} แล้ว — เข้าสู่ระบบด้วยรหัสผ่านที่ตั้งไว้ตอนลงทะเบียนได้ทันที` : `ปฏิเสธคำขอของ ${r.username} แล้ว`);
      await load();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusyId('');
    }
  };
  const pending = list.filter((r) => r.status === 'pending');
  return (
    <div className="space-y-3">
      {msg && !err && <Alert tone="ok">✓ {msg}</Alert>}
      {err && <Alert tone="err">{err}</Alert>}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-indigo-900 text-left text-white">
            <tr>
              {['ส่งเมื่อ', 'ชื่อ-นามสกุล', 'บทบาท', 'รหัส / กลุ่ม', 'ชื่อผู้ใช้', 'สถานะ'].map((h) => (
                <th key={h} className="px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="anim-stagger">
            {[...pending, ...list.filter((r) => r.status !== 'pending')].map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="px-3 py-2 text-xs text-slate-500">{r.createdAt ? new Date(r.createdAt).toLocaleString('th-TH') : '—'}</td>
                <td className="px-3 py-2 font-medium text-slate-900">{r.fullName}</td>
                <td className="px-3 py-2">{ROLE_TH[r.role]}</td>
                <td className="px-3 py-2 font-mono text-xs text-slate-600">{[r.personCode, r.groupCode].filter(Boolean).join(' · ') || '—'}</td>
                <td className="px-3 py-2 font-mono">{r.username}</td>
                <td className="px-3 py-2">
                  {r.status === 'pending' ? (
                    <div className="flex gap-1">
                      <button type="button" disabled={busyId === r.id} onClick={() => void decide(r, true)} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                        <Check className="h-3.5 w-3.5" /> อนุมัติ
                      </button>
                      <button type="button" disabled={busyId === r.id} onClick={() => void decide(r, false)} className="inline-flex items-center gap-1 rounded-md border border-rose-300 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                        <X className="h-3.5 w-3.5" /> ปฏิเสธ
                      </button>
                    </div>
                  ) : (
                    <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${r.status === 'approved' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                      {r.status === 'approved' ? 'อนุมัติแล้ว' : 'ปฏิเสธแล้ว'}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                  ยังไม่มีคำขอลงทะเบียน
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const LOG_TH: Record<string, string> = {
  login: 'เข้าสู่ระบบ',
  login_failed: 'เข้าสู่ระบบไม่สำเร็จ',
  logout: 'ออกจากระบบ',
  register_request: 'ส่งคำขอลงทะเบียน',
  create_account: 'สร้างบัญชี',
  people_sync_import: 'ปรับรายชื่อนักเรียน/ฝ่ายวิชาการ/บัญชีตามข้อมูลที่นำเข้า',
  delete_person: 'ลบข้อมูลนักเรียน/ฝ่ายวิชาการ',
  delete_account: 'ลบบัญชีผู้ใช้',
  delete_teacher: 'ลบข้อมูลครู',
  backup: 'สำรองข้อมูล (ดาวน์โหลด)',
  backup_auto: 'สำรองข้อมูลอัตโนมัติ',
  backup_now: 'สำรองข้อมูลเก็บในระบบ',
  reset_password: 'ตั้งรหัสผ่านใหม่',
  change_own_password: 'เปลี่ยนรหัสผ่านตนเอง',
  add_subject: 'เพิ่มรายวิชา',
  delete_offering: 'ลบวิชาออกจากตาราง',
  view_private_data: 'เปิดดูข้อมูลส่วนตัว',
  update_private_data: 'แก้ไขข้อมูลส่วนตัว',
  export_my_data: 'ดาวน์โหลดข้อมูลของตนเอง',
  consent_given: 'ให้ความยินยอม PDPA',
  consent_withdrawn: 'ถอนความยินยอม PDPA',
};
/** Plain Thai for an API call such as "POST /weekly/requests/:id/decide". */
const ROUTE_TH: Array<[RegExp, string]> = [
  [/^POST \/runs/, 'สั่งจัดตารางอัตโนมัติ'],
  [/^POST \/import\/commit/, 'นำเข้าข้อมูล 7 ไฟล์'],
  [/^POST \/import\/preview/, 'ตรวจไฟล์นำเข้า'],
  [/^POST \/weekly\/requests\/:id\/decide/, 'ตัดสินคำขอปรับตาราง'],
  [/^POST \/weekly\/requests/, 'ส่งคำขอปรับตาราง'],
  [/^POST \/weekly\/exceptions/, 'ย้าย/งดสอนรายสัปดาห์'],
  [/^DELETE \/weekly\/exceptions/, 'คืนคาบตามตารางหลัก'],
  [/^POST \/weekly\/swap/, 'สลับคาบรายสัปดาห์'],
  [/^PUT \/weekly\/lesson-plans/, 'แก้หน่วยการเรียน'],
  [/^POST \/schedule\/offerings\/:id\/delete/, 'ลบวิชาออกจากตาราง'],
  [/^POST \/schedule\/.*\/split/, 'แบ่งคาบ'],
  [/^POST \/schedule\/.*\/join/, 'รวมคาบ'],
  [/^POST \/schedule\/.*\/items-batch/, 'ย้าย/สลับถาวร'],
  [/^PATCH \/schedule\//, 'แก้คาบในตารางหลัก'],
  [/^POST \/issues\/:id\/apply/, 'อนุมัติการลา/ปัญหา'],
  [/^POST \/issues\/:id\/reject/, 'ไม่อนุมัติการลา/ปัญหา'],
  [/^POST \/issues/, 'แจ้งปัญหา/ขอลา'],
  [/^POST \/rooms/, 'เพิ่มห้อง'],
  [/^POST \/subjects/, 'เพิ่มรายวิชา'],
  [/^POST \/versions\/:id\/publish/, 'เผยแพร่ตาราง'],
  [/^DELETE \/admin\/directory/, 'ลบข้อมูลนักเรียน/ฝ่ายวิชาการ'],
  [/^POST \/admin\/people\/delete/, 'ลบข้อมูลครู/นักเรียน/ฝ่ายวิชาการ'],
  [/^POST \/backups/, 'สำรองข้อมูล'],
  [/^(PUT|POST) \/admin\/directory/, 'แก้ไขข้อมูลนักเรียน/ฝ่ายวิชาการ'],
  [/^PUT \/admin\/people/, 'แก้ไขข้อมูลครู'],
  [/^DELETE \/admin\/accounts/, 'ลบบัญชีผู้ใช้'],
  [/^POST \/admin\/accounts/, 'จัดการบัญชีผู้ใช้'],
  [/^POST \/admin\/registrations/, 'ตัดสินคำขอลงทะเบียน'],
  [/^PUT \/staff\//, 'แก้โปรไฟล์ครู'],
  [/^POST \/pdpa/, 'PDPA'],
];
const describeLog = (action: string) => LOG_TH[action] ?? ROUTE_TH.find(([re]) => re.test(action))?.[1] ?? action;

/** Who signed in, failed to, and changed what — every account, newest first. */
function LogPanel() {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const load = (query = q) => api.adminLogs(query).then((r) => setRows(r.logs), (e) => setErr(errText(e)));
  useEffect(() => {
    void load('');
  }, []);
  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="relative min-w-56 flex-1">
          <Search className="absolute top-2.5 left-2.5 h-4 w-4 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อผู้ใช้ หรือการกระทำ เช่น login" className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-8 text-sm" />
        </label>
        <button type="submit" className="rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-800">
          ค้นหา
        </button>
      </form>
      {err && <Alert tone="err">{err}</Alert>}
      {!rows ? (
        <PageSkeleton cards={1} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-indigo-900 text-left text-white">
              <tr>
                {['เวลา', 'บัญชี', 'การกระทำ', 'รายละเอียด'].map((h) => (
                  <th key={h} className="px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const d = r.detail ?? {};
                const status = typeof d.status === 'number' ? d.status : null;
                const failed = r.action === 'login_failed' || (status !== null && status >= 400);
                return (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-xs whitespace-nowrap text-slate-500">{r.at ? new Date(r.at).toLocaleString('th-TH') : '—'}</td>
                    <td className="px-3 py-2">
                      <span className="font-mono">{r.username ?? '—'}</span>
                      {r.role && <span className="ml-1 text-xs text-slate-500">({ROLE_TH[r.role as AccountRole] ?? r.role})</span>}
                    </td>
                    <td className="px-3 py-2">
                      <span className={failed ? 'font-semibold text-rose-700' : 'text-slate-800'}>{describeLog(r.action)}</span>
                      {status !== null && <span className={`ml-1 rounded px-1 text-[10px] ${failed ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>{failed ? 'ไม่สำเร็จ' : 'สำเร็จ'}</span>}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">
                      {[typeof d.ip === 'string' && d.ip ? `IP ${d.ip}` : '', r.entity && r.entity !== 'activity' ? r.entity : '', typeof d.subjectCode === 'string' ? d.subjectCode : '']
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-8 text-center text-slate-500">
                    ไม่พบรายการ
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AccountsPanel() {
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [staff, setStaff] = useState<AdminStaff[]>([]);
  const [form, setForm] = useState({ username: '', role: 'teacher' as AccountRole, staffCode: '', password: randomPassword() });
  const [resetFor, setResetFor] = useState<{ id: string; username: string; password: string } | null>(null);
  const [shown, setShown] = useState<{ username: string; password: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  /** The signed-in admin's own account: it cannot delete itself. */
  const [meId, setMeId] = useState('');
  useEffect(() => {
    api.me().then((s) => setMeId(s.user?.accountId ?? ''), () => undefined);
  }, []);
  const load = () =>
    Promise.all([api.adminAccounts(), api.adminPeople()]).then(
      ([a, p]) => {
        setAccounts(a.accounts);
        setStaff(p.staff);
      },
      (e) => setErr(e instanceof Error ? e.message : String(e)),
    );
  useEffect(() => {
    void load();
    return onPeopleChanged(() => void load());
  }, []);
  if (!accounts) return err ? <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{err}</div> : <PageSkeleton cards={1} />;

  const act = async (send: () => Promise<unknown>, done: { username: string; password: string }) => {
    setBusy(true);
    setErr('');
    setShown(null);
    try {
      await send();
      setShown(done);
      await load();
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const remove = async (a: AccountView) => {
    const who = [a.personCode, a.staffName].filter(Boolean).join(' · ');
    if (!window.confirm(`ลบบัญชี ${a.username} (${ROLE_TH[a.role]}${who ? ` · ${who}` : ''})?
เจ้าของบัญชีจะเข้าสู่ระบบไม่ได้อีก · ข้อมูลครู/นักเรียนยังอยู่ · บันทึกไว้ใน Log`)) return;
    setBusy(true);
    setErr('');
    setShown(null);
    setNotice('');
    try {
      await api.deleteAccount(a.id);
      setNotice(`ลบบัญชี ${a.username} แล้ว`);
      if (resetFor?.id === a.id) setResetFor(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_22rem]">
      <div className="space-y-3">
        {err && <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
        {notice && !err && <div className="anim-alert rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ {notice}</div>}
        {shown && (
          <div className="anim-alert rounded-lg border border-gold-500 bg-gold-100 px-3 py-2 text-sm text-slate-800">
            บันทึกแล้ว — ส่งให้เจ้าของบัญชี: ชื่อผู้ใช้ <b className="font-mono">{shown.username}</b> รหัสผ่าน <b className="font-mono">{shown.password}</b>
            <div className="text-[11px] text-slate-600">รหัสผ่านแสดงครั้งเดียวนี้เท่านั้น ระบบเก็บแบบเข้ารหัสทางเดียว</div>
          </div>
        )}
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-indigo-900 text-left text-white">
              <tr>
                {['ชื่อผู้ใช้', 'บทบาท', 'ผูกกับ', 'เข้าใช้ล่าสุด', ''].map((h) => (
                  <th key={h} className="px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-t border-slate-100 transition-colors hover:bg-indigo-50/40">
                  <td className="px-3 py-2 font-mono text-slate-900">{a.username}</td>
                  <td className="px-3 py-2">{ROLE_TH[a.role]}</td>
                  <td className="px-3 py-2 text-slate-600">{[a.personCode, a.staffName].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="px-3 py-2 text-xs text-slate-500">{a.lastLoginAt ? new Date(a.lastLoginAt.replace(' ', 'T') + 'Z').toLocaleString('th-TH') : 'ยังไม่เคย'}</td>
                  <td className="px-3 py-2 text-right">
                    {resetFor?.id === a.id ? (
                      <form
                        className="flex items-center justify-end gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void act(() => api.resetPassword(a.id, resetFor.password), { username: a.username, password: resetFor.password }).then((ok) => ok && setResetFor(null));
                        }}
                      >
                        <input
                          value={resetFor.password}
                          minLength={8}
                          maxLength={100}
                          onChange={(e) => setResetFor({ ...resetFor, password: e.target.value })}
                          className="w-36 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                          aria-label="รหัสผ่านใหม่"
                        />
                        <button type="submit" disabled={busy} className="rounded bg-indigo-700 px-2 py-1 text-xs font-semibold text-white disabled:opacity-50">
                          บันทึก
                        </button>
                        <button type="button" onClick={() => setResetFor(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="ยกเลิก">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : (
                      <span className="inline-flex gap-1">
                        <button
                          type="button"
                          onClick={() => setResetFor({ id: a.id, username: a.username, password: randomPassword() })}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                        >
                          <KeyRound className="h-3.5 w-3.5" /> ตั้งรหัสผ่านใหม่
                        </button>
                        {a.id !== meId && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void remove(a)}
                            title="ลบบัญชีนี้"
                            aria-label={`ลบบัญชี ${a.username}`}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> ลบ
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <form
        className="h-fit space-y-3 rounded-xl border border-slate-200 bg-white p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api.createAccount({ ...form, staffCode: form.staffCode || null }), { username: form.username.trim().toLowerCase(), password: form.password }).then(
            (ok) => ok && setForm({ username: '', role: 'teacher', staffCode: '', password: randomPassword() }),
          );
        }}
      >
        <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
          <UserPlus className="h-4 w-4 text-indigo-700" /> เพิ่มบัญชี
        </h2>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">ชื่อผู้ใช้</span>
          <input
            required
            pattern="[a-zA-Z0-9._\-]{3,30}"
            title="a–z 0–9 . _ - ยาว 3–30 ตัว"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
            placeholder="เช่น t009"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
          />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">บทบาท</span>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as AccountRole, staffCode: '' })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
            {NEW_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_TH[r]}
              </option>
            ))}
          </select>
        </label>
        {form.role === 'student' || form.role === 'scheduler' ? (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">{form.role === 'student' ? 'รหัสนักเรียน (ต้องมีในแท็บนักเรียน)' : 'รหัสบุคลากร (ไม่บังคับ)'}</span>
            <input value={form.staffCode} maxLength={20} onChange={(e) => setForm({ ...form, staffCode: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
          </label>
        ) : (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">ผูกกับครู {form.role === 'teacher' ? '(ครูเห็นตารางของตน)' : '(ไม่บังคับ)'}</span>
            <select value={form.staffCode} onChange={(e) => setForm({ ...form, staffCode: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
              <option value="">— ไม่ผูก —</option>
              {staff.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="font-medium text-slate-700">รหัสผ่าน (อย่างน้อย 8 ตัว)</span>
          <div className="mt-1 flex gap-1">
            <input required minLength={8} maxLength={100} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm" />
            <button type="button" onClick={() => setForm({ ...form, password: randomPassword() })} className="rounded-lg border border-slate-300 px-2 text-xs hover:bg-slate-50">
              สุ่มใหม่
            </button>
          </div>
        </label>
        <button type="submit" disabled={busy} className="w-full rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
          {busy ? 'กำลังบันทึก…' : 'เพิ่มบัญชี'}
        </button>
      </form>
    </div>
  );
}

const ACTION_TH: Record<string, string> = {
  view_private_data: 'เปิดดูข้อมูลส่วนตัว',
  update_private_data: 'แก้ไขข้อมูลส่วนตัว',
  export_my_data: 'ดาวน์โหลดข้อมูลของตนเอง',
  consent_given: 'ให้ความยินยอม',
  consent_withdrawn: 'ถอนความยินยอม',
};
const when = (v: string | null) => (v ? new Date(`${v.replace(' ', 'T')}${v.includes('Z') ? '' : 'Z'}`).toLocaleString('th-TH') : '—');

/** Consent status of every account and the log of who touched personal data. */
function PdpaPanel() {
  const [data, setData] = useState<PdpaOverview | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.adminPdpa().then(setData, (e) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  if (!data) return err ? <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{err}</div> : <PageSkeleton cards={1} />;
  const given = data.accounts.filter((a) => a.consentedAt && !a.withdrawnAt).length;
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="font-bold text-slate-900">ความยินยอม ({given}/{data.accounts.length} บัญชี)</h2>
        <p className="mt-0.5 text-xs text-slate-500">นโยบายฉบับ {data.policyVersion} · บัญชีที่ยังไม่ยินยอมจะถูกถามเมื่อเข้าสู่ระบบครั้งถัดไป</p>
        <table className="mt-3 w-full text-sm">
          <tbody>
            {data.accounts.map((a) => (
              <tr key={a.username} className="border-t border-slate-100">
                <td className="py-1.5 font-mono text-slate-900">{a.username}</td>
                <td className="py-1.5 text-right text-xs">
                  {a.withdrawnAt ? (
                    <span className="rounded bg-rose-50 px-1.5 py-0.5 font-semibold text-rose-700">ถอนแล้ว {when(a.withdrawnAt)}</span>
                  ) : a.consentedAt ? (
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">ยินยอม {when(a.consentedAt)}</span>
                  ) : (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">ยังไม่ได้ยินยอม</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="font-bold text-slate-900">บันทึกการเข้าถึงข้อมูลส่วนบุคคล</h2>
        <p className="mt-0.5 text-xs text-slate-500">ใครเปิดดู แก้ไข ดาวน์โหลด ให้หรือถอนความยินยอม เมื่อไร (60 รายการล่าสุด)</p>
        {data.log.length === 0 && <p className="mt-3 text-sm text-slate-500">ยังไม่มีรายการ</p>}
        <ul className="mt-2 max-h-96 space-y-1 overflow-y-auto text-xs">
          {data.log.map((l, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 rounded bg-slate-50 px-2 py-1.5">
              <span>
                <b className="font-mono">{l.by ?? '—'}</b> · {ACTION_TH[l.action] ?? l.action}
                {l.subject && l.action.includes('private') ? <> · รหัส {l.subject}</> : null}
              </span>
              <span className="text-slate-500">{when(l.at)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
