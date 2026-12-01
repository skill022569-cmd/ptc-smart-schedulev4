import { Suspense, lazy, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import {
  BookOpen,
  FileLock2,
  Moon,
  Sun,
  KeyRound,
  UserCog,
  Activity,
  Calendar,
  CalendarDays,
  ClipboardCheck,
  Database,
  FileSpreadsheet,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageSquareWarning,
  PlayCircle,
  Users,
  X,
} from 'lucide-react';
import type { AccountRole } from '@ptc/shared';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PageSkeleton } from './components/PageSkeleton';
import { api, getDemoRole, getDemoStaff, getStoredToken, invalidateApiCache, setDemoRole, setStoredToken } from './lib/api';
import { DashboardPage } from './pages/DashboardPage';
import { NoticeSections, PrivacyPage } from './pages/PrivacyPage';
import type { AuthSession } from './types/ui';

const ImportPage = lazy(() => import('./pages/ImportPage').then((m) => ({ default: m.ImportPage })));
const RunCenterPage = lazy(() => import('./pages/RunCenterPage').then((m) => ({ default: m.RunCenterPage })));
const TimetableViewsPage = lazy(() => import('./pages/TimetableViewsPage').then((m) => ({ default: m.TimetableViewsPage })));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const IssueReportPage = lazy(() => import('./pages/IssueReportPage').then((m) => ({ default: m.IssueReportPage })));

const PeopleAdminPage = lazy(() => import('./pages/PeopleAdminPage').then((m) => ({ default: m.PeopleAdminPage })));
const SubjectsPage = lazy(() => import('./pages/SubjectsPage').then((m) => ({ default: m.SubjectsPage })));
const StaffPage = lazy(() => import('./pages/StaffPage').then((m) => ({ default: m.StaffPage })));
const WeeklyPage = lazy(() => import('./pages/WeeklyPage').then((m) => ({ default: m.WeeklyPage })));

interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
}

/** Menus each role sees; admin sees everything except the teachers' report/leave form, scheduler also not the data import. */
const ROLE_MENUS: Partial<Record<AccountRole, string[]>> = {
  teacher: ['dashboard', 'weekly', 'views', 'staff', 'issues', 'privacy'],
  student: ['weekly', 'privacy'],
  viewer: ['dashboard', 'weekly', 'views', 'staff', 'privacy'],
};

const NAV_SECTIONS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'หน้าหลัก',
    items: [{ id: 'dashboard', label: 'ภาพรวมระบบ', icon: <LayoutDashboard className="h-4 w-4" /> }],
  },
  {
    title: 'ข้อมูล & ประมวลผล AI',
    items: [
      { id: 'import', label: 'นำเข้าข้อมูลครู ห้อง วิชา', icon: <FileSpreadsheet className="h-4 w-4" /> },
      { id: 'runs', label: 'จัดตารางอัตโนมัติ', icon: <PlayCircle className="h-4 w-4" /> },
    ],
  },
  {
    title: 'ตารางเรียน & คำขอ',
    items: [
      { id: 'weekly', label: 'ตารางเรียน แก้ไข & ชดเชย', icon: <CalendarDays className="h-4 w-4" /> },
      { id: 'views', label: 'ตารางเรียน & ส่งออกรายงาน', icon: <Calendar className="h-4 w-4" /> },
      { id: 'issues', label: 'แจ้งปัญหา / ขอลา', icon: <MessageSquareWarning className="h-4 w-4" /> },
      { id: 'approvals', label: 'อนุมัติการลา & ย้ายคาบ', icon: <ClipboardCheck className="h-4 w-4" /> },
    ],
  },
  {
    title: 'ข้อมูลวิทยาลัย',
    items: [
      { id: 'staff', label: 'รายชื่อบุคลากร', icon: <Users className="h-4 w-4" /> },
      { id: 'subjects', label: 'รายวิชา', icon: <BookOpen className="h-4 w-4" /> },
      { id: 'people', label: 'บุคลากร & บัญชีผู้ใช้', icon: <UserCog className="h-4 w-4" /> },
      { id: 'privacy', label: 'นโยบายความเป็นส่วนตัว', icon: <FileLock2 className="h-4 w-4" /> },
    ],
  },
];

const ROLE_LABELS: Record<AccountRole, string> = {
  admin: 'ผู้ดูแลระบบ',
  scheduler: 'ฝ่ายวิชาการ',
  teacher: 'ครูผู้สอน',
  student: 'นักเรียน',
  viewer: 'ผู้เยี่ยมชม',
};

const PROFILES: Array<{ value: string; label: string }> = [
  { value: 'competition', label: 'Competition (กติกาแข่ง)' },
  { value: 'default', label: 'Default (มาตรฐาน)' },
  { value: 'teacher_first', label: 'Teacher First (เน้นครู)' },
  { value: 'room_first', label: 'Room First (เน้นห้อง)' },
];

const ROLES: AccountRole[] = ['admin', 'scheduler', 'teacher', 'student', 'viewer'];

export function App() {
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [profile, setProfile] = useState<string>('competition');
  const [role, setRole] = useState<AccountRole>(() => getDemoRole());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [statusVersion, setStatusVersion] = useState(0);

  const [health, setHealth] = useState<{
    ok: boolean;
    database: string;
    tableCount: number;
    publicDemoMode: boolean;
  } | null>(null);
  const [healthError, setHealthError] = useState('');
  const [session, setSession] = useState<AuthSession | null>(null);

  const [loginOpen, setLoginOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwForm, setPwForm] = useState({ current: '', next: '', again: '' });
  const [pwMsg, setPwMsg] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.next !== pwForm.again) return setPwMsg('รหัสผ่านใหม่ 2 ช่องไม่ตรงกัน');
    setPwBusy(true);
    setPwMsg('');
    try {
      await api.changeOwnPassword(pwForm.current, pwForm.next);
      setPwMsg('ok');
    } catch (err) {
      setPwMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setPwBusy(false);
    }
  };
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  const loadSystemStatus = async (force = false) => {
    try {
      const [h, me] = await Promise.all([api.health(force), api.me(force).catch(() => null)]);
      setHealth(h);
      setHealthError('');
      if (me) setSession(me);
    } catch (e) {
      setHealth(null);
      setHealthError(e instanceof Error ? e.message : 'DB offline');
    }
  };

  useEffect(() => {
    void loadSystemStatus();
  }, [role, statusVersion]);

  useEffect(() => {
    const timer = setTimeout(() => {
      api.prefetchTab('quality', profile);
      api.prefetchTab('runs', profile);
    }, 400);
    return () => clearTimeout(timer);
  }, [profile]);

  const onMutated = () => {
    invalidateApiCache();
    setStatusVersion((v) => v + 1);
  };

  const handleRoleChange = (nextRole: AccountRole) => {
    setDemoRole(nextRole);
    setRole(nextRole);
    setStatusVersion((v) => v + 1);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setLoginError('');
    try {
      const res = await api.login(username.trim(), password);
      setStoredToken(res.token);
      setLoginOpen(false);
      setUsername('');
      setPassword('');
      await loadSystemStatus(true);
      setStatusVersion((v) => v + 1);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    setStoredToken(null);
    await loadSystemStatus(true);
    setStatusVersion((v) => v + 1);
  };

  const navigate = (tab: string) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const hasJwt = Boolean(getStoredToken());
  const effectiveRole: AccountRole = hasJwt && session?.user && !session.user.isPublicGuest ? session.user.role : role;
  const allowedMenus = ROLE_MENUS[effectiveRole];
  const canSee = (id: string) =>
    allowedMenus ? allowedMenus.includes(id) : id !== 'issues' && ((id !== 'import' && id !== 'people') || effectiveRole === 'admin');
  const isRealAdmin = hasJwt && !!session?.user && !session.user.isPublicGuest && session.user.role === 'admin';
  const page = canSee(activeTab) ? activeTab : (allowedMenus?.[0] ?? 'dashboard');
  const jwtStaffId = hasJwt && session?.user && !session.user.isPublicGuest ? session.user.staffId : null;

  // Requests waiting: managers see what to approve (approvals menu), teachers their own waiting requests (timetable menu).
  const isManager = effectiveRole === 'admin' || effectiveRole === 'scheduler';
  const [pending, setPending] = useState(0);
  const refreshPending = () => {
    Promise.all([api.weeklyData(), isManager ? api.issues(true) : Promise.resolve({ issues: [] })])
      .then(async ([w, iss]) => {
        if (isManager) {
          const leaves = iss.issues.filter((i) => i.status === 'proposed' || i.status === 'open');
          return setPending(w.requests.filter((r) => r.status.startsWith('pending')).length + leaves.length);
        }
        if (effectiveRole !== 'teacher') return setPending(0);
        let myCode = getDemoStaff();
        if (jwtStaffId) myCode = (await api.scheduleLatest(profile)).context.staff.find((st) => st.id === jwtStaffId)?.employeeCode ?? '';
        setPending(w.requests.filter((r) => r.status.startsWith('pending') && !!myCode && r.requestedBy === myCode).length);
      })
      .catch(() => setPending(0));
  };
  useEffect(refreshPending, [effectiveRole, jwtStaffId, statusVersion]);

  // ---- PDPA: a signed-in account must accept the current notice; visitors see a one-time notice bar ----
  const signedIn = hasJwt && !!session?.user && !session.user.isPublicGuest;
  const [consentNeeded, setConsentNeeded] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [noticeSeen, setNoticeSeen] = useState(() => localStorage.getItem('ptc-pdpa-notice') === '1');
  useEffect(() => {
    if (!signedIn) return setConsentNeeded(false);
    api.pdpaConsent().then((c) => setConsentNeeded(!c.consentedAt), () => setConsentNeeded(false));
  }, [signedIn, session?.user?.accountId]);
  const acceptConsent = async () => {
    setConsentBusy(true);
    try {
      await api.giveConsent();
      setConsentNeeded(false);
    } finally {
      setConsentBusy(false);
    }
  };

  // ---- light / dark: remembered per browser, follows the OS until chosen; switches with a circular reveal ----
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggleTheme = (e: React.MouseEvent) => {
    const next = !dark;
    const apply = () => {
      document.documentElement.classList.toggle('dark', next);
      localStorage.setItem('ptc-theme', next ? 'dark' : 'light');
      setDark(next);
    };
    const d = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
    if (!d.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
    const root = document.documentElement;
    root.style.setProperty('--tx', `${e.clientX}px`);
    root.style.setProperty('--ty', `${e.clientY}px`);
    root.classList.add('theme-switch');
    d.startViewTransition(() => flushSync(apply)).finished.finally(() => root.classList.remove('theme-switch'));
  };

  const renderPage = () => {
    const scopeKey = `${page}-${effectiveRole}`;
    switch (page) {
      case 'import':
        return <ImportPage key={scopeKey} onCommitted={onMutated} />;
      case 'runs':
        return <RunCenterPage key={scopeKey} profile={profile} onProfileChange={setProfile} onCompleted={onMutated} />;
      case 'views':
        return <TimetableViewsPage key={scopeKey} profile={profile} />;
      case 'issues':
        return <IssueReportPage key={scopeKey} profile={profile} role={effectiveRole} jwtStaffId={jwtStaffId} />;
      case 'approvals':
        return <ApprovalsPage key={scopeKey} profile={profile} onDecided={refreshPending} />;
      case 'weekly':
        return <WeeklyPage key={scopeKey} profile={profile} role={effectiveRole} jwtStaffId={jwtStaffId} onRequestsChanged={refreshPending} />;
      case 'privacy':
        return <PrivacyPage key={scopeKey} signedIn={signedIn} onWithdrawn={() => void handleLogout()} />;
      case 'people':
        return <PeopleAdminPage key={scopeKey} isRealAdmin={isRealAdmin} onLogin={() => setLoginOpen(true)} />;
      case 'subjects':
        return <SubjectsPage key={scopeKey} profile={profile} onNavigate={navigate} onAdded={onMutated} />;
      case 'staff':
        return <StaffPage key={scopeKey} profile={profile} role={effectiveRole} />;
      case 'dashboard':
      default:
        return <DashboardPage key={scopeKey} profile={profile} />;
    }
  };

  const navButton = (item: NavItem) => {
    const active = page === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onMouseEnter={() => api.prefetchTab(item.id, profile)}
        onFocus={() => api.prefetchTab(item.id, profile)}
        onClick={() => navigate(item.id)}
        aria-current={active ? 'page' : undefined}
        className={`group flex w-full items-center gap-2.5 rounded-md border-l-4 px-3 py-2.5 text-left text-sm font-medium transition-colors duration-200 ${
          active
            ? 'border-gold-500 bg-indigo-50 text-indigo-800'
            : 'border-transparent text-slate-700 hover:bg-slate-100 hover:text-indigo-800'
        }`}
      >
        <span className="transition-transform duration-200 ease-out group-hover:translate-x-0.5 group-hover:scale-110">{item.icon}</span>
        <span className="truncate">{item.id === 'weekly' && effectiveRole === 'student' ? 'ตารางเรียน' : item.label}</span>
        {item.id === (isManager ? 'approvals' : 'weekly') && pending > 0 && (
          <span className="ml-auto rounded-full bg-gold-500 px-1.5 text-[11px] font-bold text-indigo-950" aria-label={`${pending} คำขอรอดำเนินการ`}>
            {pending}
          </span>
        )}
      </button>
    );
  };

  const navSections = NAV_SECTIONS.map((section) => ({ ...section, items: section.items.filter((i) => canSee(i.id)) }))
    .filter((section) => section.items.length > 0)
    .map((section) => (
      <div key={section.title} className="mb-4">
        <div className="mb-1.5 px-3 text-[11px] font-bold uppercase tracking-wide text-slate-400">{section.title}</div>
        <div className="space-y-0.5">{section.items.map(navButton)}</div>
      </div>
    ));

  const dbStatus = health?.ok
    ? `เชื่อมต่อฐานข้อมูลแล้ว (${health.tableCount} ตาราง)`
    : healthError
      ? `ฐานข้อมูลขัดข้อง: ${healthError}`
      : 'กำลังเชื่อมต่อฐานข้อมูล...';

  return (
    <div className="app-root flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 bg-linear-to-r from-indigo-900 via-indigo-800 to-indigo-900 text-white shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md border border-white/20 p-2 hover:bg-white/10 md:hidden"
              aria-label="เปิดเมนู"
            >
              <Menu className="h-5 w-5" />
            </button>
            <img
              src="/college-logo.png"
              alt="ตราวิทยาลัยการอาชีพโพนทอง"
              width={52}
              height={52}
              className="h-13 w-13 shrink-0 rounded-full bg-white shadow-md ring-2 ring-gold-400"
            />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-base font-bold sm:text-lg">ระบบจัดตารางเรียนอัตโนมัติด้วยปัญญาประดิษฐ์</div>
              <div className="truncate text-xs text-gold-300">วิทยาลัยการอาชีพโพนทอง · Phonthong Industrial and Community Education College</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${
                health?.ok ? 'anim-sheen bg-emerald-500/20 text-emerald-100' : 'bg-gold-500/20 text-gold-100'
              }`}
              title={dbStatus}
            >
              <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                {health?.ok && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />}
                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${health?.ok ? 'bg-emerald-400' : healthError ? 'bg-rose-400' : 'animate-pulse bg-gold-400'}`} />
              </span>
              <Activity className={`h-3.5 w-3.5 ${health?.ok ? 'anim-heartbeat' : ''}`} />
              {health?.ok ? 'ระบบพร้อมใช้งาน' : healthError ? 'ระบบขัดข้อง' : 'กำลังตรวจสอบ...'}
            </span>
            <label className="flex items-center gap-1.5">
              <span className="hidden text-indigo-200 lg:inline">โปรไฟล์เงื่อนไข</span>
              <select
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                className="rounded-md border border-white/20 bg-indigo-800 px-2 py-1.5 font-medium text-white"
              >
                {PROFILES.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="hidden text-indigo-200 lg:inline">สิทธิ์ผู้ใช้</span>
              <select
                value={role}
                onChange={(e) => handleRoleChange(e.target.value as AccountRole)}
                disabled={hasJwt}
                className="rounded-md border border-white/20 bg-indigo-800 px-2 py-1.5 font-medium text-white disabled:opacity-60"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dark ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด'}
              title={dark ? 'โหมดสว่าง' : 'โหมดมืด'}
              className="group inline-flex h-8 w-8 items-center justify-center rounded-md bg-white/10 hover:bg-white/20"
            >
              {dark ? (
                <Sun className="h-4 w-4 text-gold-300 transition-transform duration-500 group-hover:rotate-90" />
              ) : (
                <Moon className="h-4 w-4 transition-transform duration-300 group-hover:-rotate-12" />
              )}
            </button>
            {hasJwt && session?.user && !session.user.isPublicGuest && (
              <button
                type="button"
                onClick={() => {
                  setPwForm({ current: '', next: '', again: '' });
                  setPwMsg('');
                  setPwOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2.5 py-1.5 font-medium hover:bg-white/20"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>เปลี่ยนรหัสผ่าน</span>
              </button>
            )}
            {hasJwt && session?.user && !session.user.isPublicGuest ? (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2.5 py-1.5 font-medium hover:bg-white/20"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>ออกจากระบบ ({session.user.username})</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setLoginOpen(true)}
                className="inline-flex items-center gap-1 rounded-md bg-gold-500 px-3 py-1.5 font-semibold text-indigo-950 hover:bg-gold-400"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>เข้าสู่ระบบ</span>
              </button>
            )}
          </div>
        </div>
        <div className="h-1 bg-gold-500" />
      </header>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="anim-fade fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="app-surface anim-drawer relative z-10 flex w-72 flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b-4 border-gold-500 bg-indigo-900 px-4 py-3 text-white">
              <span className="flex items-center gap-2 font-bold">
                <img src="/college-logo.png" alt="" width={28} height={28} className="h-7 w-7 rounded-full bg-white" />
                เมนูระบบ
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md p-1 hover:bg-white/10"
                aria-label="ปิดเมนู"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3">{navSections}</nav>
          </aside>
        </div>
      )}

      <div className="flex flex-1">
        <aside className="app-surface hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
          <nav className="flex-1 overflow-y-auto p-3 pt-5">{navSections}</nav>
          <div className="border-t border-slate-200 p-3 text-xs text-slate-500">
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <Database className={`h-3.5 w-3.5 ${health?.ok ? 'text-emerald-600' : 'text-gold-600'}`} />
              <span>{dbStatus}</span>
            </div>
            {health && (
              <div className="mt-1 text-[11px] text-slate-400">
                {health.publicDemoMode ? 'โหมดสาธารณะ: ทดลองใช้ได้ทุกเมนูโดยไม่ต้องเข้าสู่ระบบ' : 'โหมดจำกัดสิทธิ์'}
              </div>
            )}
          </div>
        </aside>

        <div className="app-surface flex min-w-0 flex-1 flex-col">
          <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
            <ErrorBoundary resetKey={`${activeTab}-${profile}-${role}`}>
              <Suspense fallback={<PageSkeleton />}>
                <div key={`${page}-${effectiveRole}`} className="anim-page">
                  {renderPage()}
                </div>
              </Suspense>
            </ErrorBoundary>
          </main>
          <footer className="border-t border-slate-200 bg-white px-6 py-3 text-center text-xs text-slate-500">
            วิทยาลัยการอาชีพโพนทอง · ระบบจัดตารางเรียนอัตโนมัติด้วยเทคโนโลยีปัญญาประดิษฐ์ (ฉบับฝึกซ้อมการแข่งขันทักษะวิชาชีพ) ·{' '}
            <button type="button" onClick={() => navigate('privacy')} className="underline underline-offset-2 hover:text-indigo-700">
              นโยบายความเป็นส่วนตัว (PDPA)
            </button>
          </footer>
        </div>
      </div>

      {!signedIn && !noticeSeen && (
        <div className="app-surface anim-alert fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 shadow-lg" role="region" aria-label="ประกาศความเป็นส่วนตัว">
          <FileLock2 className="h-5 w-5 shrink-0 text-indigo-700" />
          <span className="min-w-0 flex-1">
            เว็บนี้เก็บเฉพาะบทบาทที่เลือก ธีม และการเข้าสู่ระบบไว้ในเบราว์เซอร์ของคุณ ไม่มีคุกกี้โฆษณาหรือติดตาม ·{' '}
            <button type="button" onClick={() => navigate('privacy')} className="font-medium text-indigo-700 underline underline-offset-2">
              อ่านนโยบาย
            </button>
          </span>
          <button
            type="button"
            onClick={() => {
              localStorage.setItem('ptc-pdpa-notice', '1');
              setNoticeSeen(true);
            }}
            className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800"
          >
            รับทราบ
          </button>
        </div>
      )}

      {consentNeeded && (
        <div className="app-surface anim-fade fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-modal="true" aria-labelledby="consent-title">
          <div className="anim-pop flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-2xl">
            <div className="border-b border-slate-200 p-5">
              <h2 id="consent-title" className="flex items-center gap-2 text-lg font-bold text-slate-900">
                <FileLock2 className="h-5 w-5 text-indigo-700" /> ความยินยอมด้านข้อมูลส่วนบุคคล
              </h2>
              <p className="mt-1 text-sm text-slate-600">ก่อนใช้งานด้วยบัญชี {session?.user?.username} โปรดอ่านว่าระบบเก็บและใช้ข้อมูลของคุณอย่างไร</p>
            </div>
            <div className="overflow-y-auto p-5">
              <NoticeSections compact />
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-4">
              <button type="button" disabled={consentBusy} onClick={() => void handleLogout()} className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                ไม่ยินยอม (ออกจากระบบ)
              </button>
              <button type="button" disabled={consentBusy} onClick={() => void acceptConsent()} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
                {consentBusy ? 'กำลังบันทึก…' : 'ยินยอมและใช้งานต่อ'}
              </button>
            </div>
          </div>
        </div>
      )}

      {pwOpen && (
        <div className="app-surface anim-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-labelledby="pw-title">
          <form onSubmit={(e) => void changePassword(e)} className="anim-pop w-full max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="pw-title" className="text-lg font-bold text-slate-900">
                เปลี่ยนรหัสผ่าน
              </h2>
              <button type="button" onClick={() => setPwOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="ปิด">
                <X className="h-5 w-5" />
              </button>
            </div>
            {pwMsg === 'ok' ? (
              <div className="anim-alert rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">✓ เปลี่ยนรหัสผ่านแล้ว ครั้งหน้าใช้รหัสใหม่เข้าสู่ระบบ</div>
            ) : (
              <>
                {(
                  [
                    ['current', 'รหัสผ่านปัจจุบัน'],
                    ['next', 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)'],
                    ['again', 'พิมพ์รหัสผ่านใหม่อีกครั้ง'],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className="block text-sm">
                    <span className="font-medium text-slate-700">{label}</span>
                    <input
                      type="password"
                      required
                      minLength={k === 'current' ? 1 : 8}
                      maxLength={100}
                      autoComplete={k === 'current' ? 'current-password' : 'new-password'}
                      value={pwForm[k]}
                      onChange={(e) => setPwForm({ ...pwForm, [k]: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                  </label>
                ))}
                {pwMsg && <div className="anim-alert rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{pwMsg}</div>}
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={() => setPwOpen(false)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700">
                    ยกเลิก
                  </button>
                  <button type="submit" disabled={pwBusy} className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                    {pwBusy ? 'กำลังบันทึก…' : 'บันทึกรหัสผ่านใหม่'}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}

      {loginOpen && (
        <div className="app-surface anim-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="anim-pop w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">เข้าสู่ระบบ (JWT)</h2>
              <button
                type="button"
                onClick={() => setLoginOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              ระบบเปิด Public Demo Mode ไว้ใช้งานได้ทันที หรือกรอกบัญชีในฐานข้อมูลเพื่อจำลองสิทธิ์จริง
            </p>
            <form onSubmit={(e) => void handleLogin(e)} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="เช่น admin"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  required
                />
              </div>
              {loginError && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{loginError}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLoginOpen(false)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={loginBusy}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {loginBusy ? 'กำลังตรวจ...' : 'เข้าสู่ระบบ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
export default App;
