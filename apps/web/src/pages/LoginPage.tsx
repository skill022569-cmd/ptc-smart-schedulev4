import { useEffect, useState } from 'react';
import { ArrowLeft, BookOpenCheck, GraduationCap, LogIn, ShieldCheck, UserPlus, Users } from 'lucide-react';
import type { AccountRole } from '@ptc/shared';
import { api, type RegisterBody } from '../lib/api';

type Tab = 'teacher' | 'student' | 'scheduler' | 'admin';
const TABS: Array<{ id: Tab; label: string; icon: typeof Users }> = [
  { id: 'teacher', label: 'คุณครู', icon: Users },
  { id: 'student', label: 'นักเรียน', icon: GraduationCap },
  { id: 'scheduler', label: 'ฝ่ายวิชาการ', icon: BookOpenCheck },
  { id: 'admin', label: 'ผู้ดูแลระบบ', icon: ShieldCheck },
];
/** What each role uses the system for (the board on the sign-in page; the picked role's line lights up). */
const ROLE_USES: Record<Tab, string> = {
  teacher: 'ดูตารางสอน ขอย้ายคาบ แจ้งลา',
  student: 'ดูตารางเรียนของกลุ่ม',
  scheduler: 'จัดตารางเรียน อนุมัติการลาและย้ายคาบ',
  admin: 'นำเข้าข้อมูล จัดการบัญชี สำรองข้อมูล',
};
const TAB_LABEL: Record<string, string> = { teacher: 'คุณครู', student: 'นักเรียน', scheduler: 'ฝ่ายวิชาการ', admin: 'ผู้ดูแลระบบ' };

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200';

/** Sign-in for every role, and self-registration (not for admin) that waits for an admin's approval. */
export function LoginPage({ onLoggedIn }: { onLoggedIn: (token: string) => void }) {
  const [tab, setTab] = useState<Tab>('teacher');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [groups, setGroups] = useState<string[]>([]);
  const [reg, setReg] = useState({ fullName: '', personCode: '', groupCode: '', username: '', password: '', again: '' });

  useEffect(() => {
    if (mode === 'register' && tab === 'student' && groups.length === 0) api.registerOptions().then((o) => setGroups(o.groups), () => undefined);
  }, [mode, tab]);

  const pick = (t: Tab) => {
    setTab(t);
    setError('');
    setDone('');
    if (t === 'admin') setMode('login');
  };

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.login(username.trim().toLowerCase(), password);
      const role = res.user?.role as AccountRole | undefined;
      if (role !== tab) {
        setError(`บัญชีนี้เป็นของ${TAB_LABEL[role ?? ''] ?? 'บทบาทอื่น'} — กรุณาเลือกแท็บ "${TAB_LABEL[role ?? ''] ?? ''}" แล้วเข้าสู่ระบบอีกครั้ง`);
        return;
      }
      onLoggedIn(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const register = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reg.password !== reg.again) return setError('รหัสผ่าน 2 ช่องไม่ตรงกัน');
    setBusy(true);
    setError('');
    try {
      const body: RegisterBody = {
        role: tab as RegisterBody['role'],
        username: reg.username.trim().toLowerCase(),
        password: reg.password,
        fullName: reg.fullName.trim(),
        personCode: reg.personCode.trim(),
        groupCode: tab === 'student' ? reg.groupCode : '',
      };
      await api.register(body);
      setDone(`ส่งคำขอลงทะเบียน "${body.username}" แล้ว — เข้าสู่ระบบได้เมื่อผู้ดูแลระบบอนุมัติ`);
      setReg({ fullName: '', personCode: '', groupCode: '', username: '', password: '', again: '' });
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ลงทะเบียนไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof typeof reg, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <input value={reg[key]} onChange={(e) => setReg({ ...reg, [key]: e.target.value })} className={input} required {...props} />
    </label>
  );

  return (
    <div className="app-root flex min-h-screen flex-col bg-slate-100 lg:flex-row">
      <section className="flex flex-col justify-between gap-8 board-flow px-6 py-6 text-white sm:px-8 lg:w-[46%] lg:px-12 lg:py-12">
        <div className="anim-page flex items-center gap-4">
          <img src="/college-logo.png" alt="ตราวิทยาลัยการอาชีพโพนทอง" width={64} height={64} className="h-16 w-16 rounded-full bg-white ring-2 ring-gold-500/80" />
          <div className="font-board leading-tight">
            <div className="text-sm text-white/85">วิทยาลัยการอาชีพโพนทอง</div>
            <div className="text-lg font-semibold">PTC Smart Schedule</div>
          </div>
        </div>
        <div className="anim-page max-w-lg">
          <h1 className="text-3xl leading-snug font-bold lg:text-4xl">ระบบจัดตารางเรียนอัตโนมัติด้วยปัญญาประดิษฐ์</h1>
          <p className="mt-3 text-white/85">ดูตารางเรียน ตารางสอน ขอย้ายคาบ แจ้งลา และอนุมัติคำขอ ได้ในที่เดียว</p>
          <table className="mt-8 hidden w-full font-board text-sm lg:table" aria-label="สิ่งที่แต่ละบทบาททำได้">
            <thead>
              <tr className="text-left text-xs text-white/80">
                <th className="pb-2 font-medium">ผู้ใช้</th>
                <th className="pb-2 font-medium">ใช้ระบบเพื่อ</th>
              </tr>
            </thead>
            <tbody>
              {TABS.map(({ id, label }) => (
                <tr key={id} className={`border-t border-white/10 transition-colors ${tab === id ? 'text-gold-300' : 'text-white/85'}`}>
                  <td className="py-2.5 pr-4 font-semibold whitespace-nowrap">
                    <span className={`mr-2 inline-block h-1.5 w-1.5 rounded-full align-middle ${tab === id ? 'lamp bg-gold-400' : 'bg-white/20'}`} aria-hidden="true" />
                    {label}
                  </td>
                  <td className="py-2.5">{ROLE_USES[id]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-white/85">ข้อมูลส่วนบุคคลได้รับการคุ้มครองตาม พ.ร.บ.คุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562</p>
      </section>

      <main className="flex flex-1 items-center justify-center p-4 sm:p-8">
        <div className="app-surface anim-pop w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div role="tablist" aria-label="เลือกประเภทผู้ใช้" className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => pick(id)}
                className={`flex flex-col items-center gap-1 rounded-md px-1 py-2 font-board text-[11px] font-semibold transition-all duration-200 sm:text-xs ${
                  tab === id ? 'bg-board-800 text-gold-400' : 'text-slate-600 hover:bg-white hover:text-indigo-800'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>

          <div key={`${tab}-${mode}`} className="anim-page mt-6">
            {mode === 'login' ? (
              <form onSubmit={(e) => void login(e)} className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">เข้าสู่ระบบ{TAB_LABEL[tab]}</h2>
                  <p className="text-sm text-slate-500">{tab === 'admin' ? 'บัญชีผู้ดูแลระบบสร้างโดยผู้ดูแลเท่านั้น' : 'ใช้ชื่อผู้ใช้และรหัสผ่านของคุณ'}</p>
                </div>
                {done && <div className="anim-alert rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{done}</div>}
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">ชื่อผู้ใช้</span>
                  <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required className={input} />
                </label>
                <label className="block text-sm">
                  <span className="font-medium text-slate-700">รหัสผ่าน</span>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className={input} />
                </label>
                {error && <div className="anim-alert rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
                <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-700 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-800 disabled:opacity-50">
                  <LogIn className="h-4 w-4" /> {busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่ระบบ'}
                </button>
                {tab !== 'admin' && (
                  <p className="text-center text-sm text-slate-600">
                    ยังไม่มีบัญชี?{' '}
                    <button type="button" onClick={() => (setMode('register'), setError(''), setDone(''))} className="font-semibold text-indigo-700 underline underline-offset-2">
                      ลงทะเบียน{TAB_LABEL[tab]}
                    </button>
                  </p>
                )}
              </form>
            ) : (
              <form onSubmit={(e) => void register(e)} className="space-y-3">
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => (setMode('login'), setError(''))} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="กลับไปหน้าเข้าสู่ระบบ">
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                  <h2 className="text-xl font-bold text-slate-900">ลงทะเบียน{TAB_LABEL[tab]}</h2>
                </div>
                <p className="text-xs text-slate-500">ผู้ดูแลระบบจะตรวจสอบแล้วอนุมัติ จากนั้นจึงเข้าสู่ระบบได้</p>
                {field('fullName', 'ชื่อ-นามสกุล', { maxLength: 150, placeholder: 'เช่น นายสมชาย ใจดี' })}
                {tab === 'teacher' && field('personCode', 'รหัสครู (ตามข้อมูลวิทยาลัย)', { maxLength: 20, placeholder: 'เช่น T001' })}
                {tab === 'student' && (
                  <div className="grid grid-cols-2 gap-3">
                    {field('personCode', 'รหัสนักเรียน', { maxLength: 20, pattern: '[A-Za-z0-9._-]{3,20}', placeholder: 'เช่น 692010101' })}
                    <label className="block text-sm">
                      <span className="font-medium text-slate-700">กลุ่มเรียน</span>
                      <select value={reg.groupCode} onChange={(e) => setReg({ ...reg, groupCode: e.target.value })} required className={input}>
                        <option value="">เลือก…</option>
                        {groups.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
                {tab === 'scheduler' && field('personCode', 'รหัสบุคลากร (ถ้ามี)', { maxLength: 20, required: false, placeholder: 'เช่น AC001' })}
                {field('username', 'ชื่อผู้ใช้ (a–z 0–9 . _ -)', { maxLength: 30, pattern: '[A-Za-z0-9._-]{3,30}', autoComplete: 'username' })}
                <div className="grid grid-cols-2 gap-3">
                  {field('password', 'รหัสผ่าน (8 ตัวขึ้นไป)', { type: 'password', minLength: 8, maxLength: 100, autoComplete: 'new-password' })}
                  {field('again', 'ยืนยันรหัสผ่าน', { type: 'password', minLength: 8, maxLength: 100, autoComplete: 'new-password' })}
                </div>
                {error && <div className="anim-alert rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
                <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-lg bg-gold-500 py-2.5 text-sm font-bold text-indigo-950 transition hover:bg-gold-400 disabled:opacity-50">
                  <UserPlus className="h-4 w-4" /> {busy ? 'กำลังส่ง…' : 'ส่งคำขอลงทะเบียน'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
