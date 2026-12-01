import { useEffect, useState } from 'react';
import { FileLock2, KeyRound, LogIn, Pencil, ShieldCheck, UserPlus, Users, X } from 'lucide-react';
import type { AccountRole } from '@ptc/shared';
import { PageSkeleton } from '../components/PageSkeleton';
import { api, type AccountView, type AdminStaff, type MaskedPrivate, type PdpaOverview, type PrivateData } from '../lib/api';

const ROLE_TH: Record<AccountRole, string> = { admin: 'ผู้ดูแลระบบ', scheduler: 'ฝ่ายวิชาการ', teacher: 'ครูผู้สอน', student: 'นักเรียน', viewer: 'ผู้เยี่ยมชม' };
const EMPTY: PrivateData = { phone: '', address: '', birthDate: '', startDate: '', emergencyName: '', emergencyPhone: '', note: '' };
const ABC = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomPassword = () => Array.from(crypto.getRandomValues(new Uint32Array(12)), (n) => ABC[n % ABC.length]).join('');
const thDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');

/** Staff personal data and login accounts — only for a logged-in admin account. */
export function PeopleAdminPage({ isRealAdmin, onLogin }: { isRealAdmin: boolean; onLogin: () => void }) {
  const [tab, setTab] = useState<'people' | 'accounts' | 'pdpa'>('people');
  if (!isRealAdmin) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-indigo-700" />
        <h1 className="mt-3 text-xl font-bold text-slate-900">เฉพาะบัญชีผู้ดูแลระบบ</h1>
        <p className="mt-1 text-sm text-slate-600">ข้อมูลส่วนตัวของบุคลากรและบัญชีผู้ใช้ เปิดได้เมื่อเข้าสู่ระบบด้วยบัญชีผู้ดูแลระบบเท่านั้น การเลือกบทบาทที่มุมขวาบนไม่เพียงพอ</p>
        <button type="button" onClick={onLogin} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800">
          <LogIn className="h-4 w-4" /> เข้าสู่ระบบ
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">บุคลากร &amp; บัญชีผู้ใช้</h1>
        <p className="mt-1 text-sm text-slate-500">ข้อมูลส่วนตัวเก็บแบบเข้ารหัส เห็นได้เฉพาะผู้ดูแลระบบ · เพิ่มบัญชีและตั้งรหัสผ่านใหม่ได้ที่นี่</p>
      </div>
      <div className="flex w-fit rounded-xl border border-slate-200 bg-white p-1" role="tablist">
        {(
          [
            ['people', 'ข้อมูลส่วนตัวบุคลากร', Users],
            ['accounts', 'บัญชีผู้ใช้', KeyRound],
            ['pdpa', 'PDPA', FileLock2],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${tab === id ? 'bg-indigo-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>
      <div key={tab} className="anim-fade">
        {tab === 'people' ? <PeoplePanel /> : tab === 'accounts' ? <AccountsPanel /> : <PdpaPanel />}
      </div>
    </div>
  );
}

function PeoplePanel() {
  const [data, setData] = useState<{ staff: AdminStaff[]; private: Record<string, MaskedPrivate> } | null>(null);
  const [edit, setEdit] = useState<{ code: string; fullName: string; position: string; p: PrivateData } | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api.adminPeople().then(setData, (e) => setErr(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    void load();
  }, []);
  if (!data) return err ? <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{err}</div> : <PageSkeleton cards={1} />;

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    setErr('');
    try {
      await api.saveAdminPerson(edit.code, { fullName: edit.fullName, position: edit.position || null, private: edit.p });
      setMsg(`บันทึกข้อมูลของ ${edit.fullName} แล้ว`);
      setEdit(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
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
          <input
            type={type}
            value={edit.p[key]}
            maxLength={100}
            onChange={(e) => setEdit({ ...edit, p: { ...edit.p, [key]: e.target.value } })}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        )}
      </label>
    );

  return (
    <>
      {msg && !err && <div className="anim-alert mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ {msg}</div>}
      {err && <div className="anim-alert mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-indigo-900 text-left text-white">
            <tr>
              {['รหัส', 'ชื่อ-นามสกุล', 'ตำแหน่ง', 'โทรศัพท์', 'เริ่มงาน', 'ผู้ติดต่อฉุกเฉิน', ''].map((h) => (
                <th key={h} className="px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="anim-stagger">
            {data.staff.map((s) => {
              const p = data.private[s.code];
              return (
                <tr key={s.code} className="border-t border-slate-100 transition-colors hover:bg-indigo-50/40">
                  <td className="px-3 py-2 font-mono text-xs text-slate-500">{s.code}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{s.name}</td>
                  <td className="px-3 py-2 text-slate-600">{s.position ?? '—'}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{p?.phone || '—'}</td>
                  <td className="px-3 py-2 text-slate-600">{thDate(p?.startDate ?? '')}</td>
                  <td className="px-3 py-2 text-slate-600">{p?.emergencyName || '—'}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setErr('');
                        // The full record is fetched on purpose (and logged) only when someone opens it.
                        api.personPrivate(s.code).then(
                          (r) => setEdit({ code: s.code, fullName: s.name, position: s.position ?? '', p: { ...EMPTY, ...(r.private ?? {}) } }),
                          (e) => setErr(e instanceof Error ? e.message : String(e)),
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" /> แก้ไข
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
                ข้อมูลส่วนตัว · {edit.code}
              </h2>
              <button type="button" onClick={() => setEdit(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="ปิด">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="font-medium text-slate-700">ชื่อ-นามสกุล</span>
                <input required minLength={2} maxLength={150} value={edit.fullName} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label className="text-sm">
                <span className="font-medium text-slate-700">ตำแหน่ง</span>
                <input maxLength={100} value={edit.position} onChange={(e) => setEdit({ ...edit, position: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              {field('phone', 'เบอร์โทรศัพท์', 'tel')}
              {field('birthDate', 'วันเกิด', 'date')}
              {field('startDate', 'วันที่เริ่มงาน', 'date')}
              <span className="hidden sm:block" />
              {field('emergencyName', 'ผู้ติดต่อฉุกเฉิน')}
              {field('emergencyPhone', 'เบอร์ผู้ติดต่อฉุกเฉิน', 'tel')}
              {field('address', 'ที่อยู่', 'text', true)}
              {field('note', 'หมายเหตุ', 'text', true)}
            </div>
            <p className="mt-2 text-[11px] text-slate-500">ข้อมูลส่วนตัวถูกเข้ารหัสก่อนบันทึก · การเปิดดูและแก้ไขถูกบันทึกในแท็บ PDPA</p>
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

function AccountsPanel() {
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [staff, setStaff] = useState<AdminStaff[]>([]);
  const [form, setForm] = useState({ username: '', role: 'teacher' as AccountRole, staffCode: '', password: randomPassword() });
  const [resetFor, setResetFor] = useState<{ id: string; username: string; password: string } | null>(null);
  const [shown, setShown] = useState<{ username: string; password: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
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

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_22rem]">
      <div className="space-y-3">
        {err && <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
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
                {['ชื่อผู้ใช้', 'บทบาท', 'ผูกกับบุคลากร', 'เข้าใช้ล่าสุด', ''].map((h) => (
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
                  <td className="px-3 py-2 text-slate-600">{a.staffName ?? '—'}</td>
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
                      <button
                        type="button"
                        onClick={() => setResetFor({ id: a.id, username: a.username, password: randomPassword() })}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                      >
                        <KeyRound className="h-3.5 w-3.5" /> ตั้งรหัสผ่านใหม่
                      </button>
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
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as AccountRole })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
            {(Object.keys(ROLE_TH) as AccountRole[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_TH[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">ผูกกับบุคลากร {form.role === 'teacher' ? '(ครูเห็นตารางของตน)' : '(ไม่บังคับ)'}</span>
          <select value={form.staffCode} onChange={(e) => setForm({ ...form, staffCode: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">— ไม่ผูก —</option>
            {staff.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </label>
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
