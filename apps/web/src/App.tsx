import { Suspense, lazy, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import {
  Archive,
  BookOpen,
  BookOpenCheck,
  GraduationCap,
  History,
  ShieldCheck,
  UserCheck,
  FileLock2,
  Moon,
  Sun,
  KeyRound,
  UserCog,
  Calendar,
  CalendarDays,
  ClipboardCheck,
  Compass,
  FileSpreadsheet,
  Eye,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareWarning,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import type { AccountRole } from '@ptc/shared';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BoardClock } from './components/BoardClock';
import { PageSkeleton } from './components/PageSkeleton';
import { api, getDemoRole, getDemoStaff, getStoredToken, invalidateApiCache, setDemoRole, setStoredToken } from './lib/api';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { NoticeSections, PrivacyPage } from './pages/PrivacyPage';
import type { AuthSession } from './types/ui';
import type { PeopleTab } from './pages/PeopleAdminPage';

const BackupPage = lazy(() => import('./pages/BackupPage').then((m) => ({ default: m.BackupPage })));
const InstallAppPage = lazy(() => import('./pages/InstallAppPage').then((m) => ({ default: m.InstallAppPage })));
const GuidePage = lazy(() => import('./pages/GuidePage').then((m) => ({ default: m.GuidePage })));
const ImportPage = lazy(() => import('./pages/ImportPage').then((m) => ({ default: m.ImportPage })));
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

/** Menus each role sees; the admin sees everything except the teachers' report/leave form. */
const ROLE_MENUS: Partial<Record<AccountRole, string[]>> = {
  scheduler: ['dashboard', 'guide', 'weekly', 'views', 'approvals', 'staff', 'subjects', 'privacy', 'install'],
  teacher: ['dashboard', 'guide', 'weekly', 'views', 'staff', 'issues', 'privacy', 'install'],
  student: ['weekly', 'guide', 'staff', 'privacy', 'install'],
};

/** Sidebar: overview on top, then the work in order — data in, scheduling work, results out. */
const NAV_SECTIONS: Array<{ title: string; en?: string; items: NavItem[] }> = [
  {
    title: '',
    items: [
      { id: 'dashboard', label: 'ภาพรวมระบบ', icon: <LayoutDashboard className="h-4 w-4" /> },
      { id: 'guide', label: 'คู่มือการใช้งาน', icon: <Compass className="h-4 w-4" /> },
    ],
  },
  {
    title: 'นำเข้าข้อมูล',
    en: 'Input',
    items: [
      { id: 'import', label: 'นำเข้าข้อมูลครู ห้อง วิชา', icon: <FileSpreadsheet className="h-4 w-4" /> },
      { id: 'subjects', label: 'รายวิชา', icon: <BookOpen className="h-4 w-4" /> },
      { id: 'people-teacher', label: 'ข้อมูลครู', icon: <UserCog className="h-4 w-4" /> },
      { id: 'people-academic', label: 'ข้อมูลฝ่ายวิชาการ', icon: <BookOpenCheck className="h-4 w-4" /> },
      { id: 'people-student', label: 'ข้อมูลนักเรียน', icon: <GraduationCap className="h-4 w-4" /> },
    ],
  },
  {
    title: 'กระบวนการทำงาน',
    en: 'Process',
    items: [
      { id: 'weekly', label: 'ตารางเรียน แก้ไข & ชดเชย', icon: <CalendarDays className="h-4 w-4" /> },
      { id: 'issues', label: 'แจ้งปัญหา / ขอลา', icon: <MessageSquareWarning className="h-4 w-4" /> },
      { id: 'approvals', label: 'อนุมัติการลา & ย้ายคาบ', icon: <ClipboardCheck className="h-4 w-4" /> },
      { id: 'people-registrations', label: 'อนุมัติการลงทะเบียน', icon: <UserCheck className="h-4 w-4" /> },
      { id: 'people-accounts', label: 'บัญชีผู้ใช้', icon: <KeyRound className="h-4 w-4" /> },
    ],
  },
  {
    title: 'ผลลัพธ์',
    en: 'Output',
    items: [
      { id: 'views', label: 'ตารางเรียน & ส่งออกรายงาน', icon: <Calendar className="h-4 w-4" /> },
      { id: 'staff', label: 'รายชื่อบุคลากร', icon: <Users className="h-4 w-4" /> },
      { id: 'people-log', label: 'Log การใช้งาน', icon: <History className="h-4 w-4" /> },
      { id: 'people-pdpa', label: 'ความยินยอม PDPA', icon: <ShieldCheck className="h-4 w-4" /> },
      { id: 'privacy', label: 'นโยบายความเป็นส่วนตัว', icon: <FileLock2 className="h-4 w-4" /> },
    ],
  },
  {
    title: 'สำรองข้อมูล',
    items: [{ id: 'backup', label: 'สำรองข้อมูล', icon: <Archive className="h-4 w-4" /> }],
  },
  {
    title: 'ติดตั้งแอป',
    items: [{ id: 'install', label: 'เพิ่มไปหน้าเดสก์ท็อปหรือโทรศัพท์', icon: <Smartphone className="h-4 w-4" /> }],
  },
];

const ROLE_LABELS: Record<AccountRole, string> = {
  admin: 'ผู้ดูแลระบบ',
  scheduler: 'ฝ่ายวิชาการ',
  teacher: 'ครูผู้สอน',
  student: 'นักเรียน',
  viewer: 'ผู้เยี่ยมชม',
};

/** Views an admin account can switch to (to check what each role sees). */
const VIEW_AS: AccountRole[] = ['admin', 'scheduler', 'teacher', 'student'];

export function App() {
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [viewTarget, setViewTarget] = useState<{ kind: 'group' | 'teacher' | 'room'; id: string } | null>(null);
  const profile = 'competition';
  const [role, setRole] = useState<AccountRole>(() => getDemoRole());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [statusVersion, setStatusVersion] = useState(0);

  const [health, setHealth] = useState<{
    ok: boolean;
    database: string;
    tableCount: number;
  } | null>(null);
  const [healthError, setHealthError] = useState('');
  const [session, setSession] = useState<AuthSession | null>(null);
  /** False until the stored login has been checked (avoids flashing the login page). */
  const [ready, setReady] = useState(() => !getStoredToken());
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
  const loadSystemStatus = async (force = false) => {
    if (getStoredToken()) {
      const me = await api.me(force).catch(() => null);
      // An expired or revoked token: back to the login page.
      if (me && !me.user) setStoredToken(null);
      setSession(me?.user ? me : null);
      setReady(true);
    }
    try {
      setHealth(await api.health(force));
      setHealthError('');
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

  const handleLoggedIn = (token: string) => {
    setStoredToken(token);
    setDemoRole('admin'); // an admin starts in the admin view; other roles ignore it
    setRole('admin');
    setActiveTab('dashboard');
    setStatusVersion((v) => v + 1);
  };

  const handleLogout = async () => {
    await api.logout().catch(() => undefined);
    setStoredToken(null);
    setSession(null);
    setStatusVersion((v) => v + 1);
  };

  /** Open the timetable page on one teacher / group / room (from the staff cards). */
  const openTimetable = (kind: 'group' | 'teacher' | 'room', id: string) => {
    setViewTarget({ kind, id });
    setActiveTab('views');
    window.scrollTo({ top: 0 });
  };

  const navigate = (tab: string) => {
    if (tab === 'views') setViewTarget(null);
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  const user = session?.user ?? null;
  // The server applies an admin's "view as" choice, so `role` is what this screen should show.
  const effectiveRole: AccountRole = user?.role ?? 'student';
  const isAdminAccount = (user?.actualRole ?? user?.role) === 'admin';
  const allowedMenus = ROLE_MENUS[effectiveRole];
  const canSee = (id: string) => (allowedMenus ? allowedMenus.includes(id) : id !== 'issues');
  const isRealAdmin = isAdminAccount && effectiveRole === 'admin';
  const page = canSee(activeTab) ? activeTab : (allowedMenus?.[0] ?? 'dashboard');
  const jwtStaffId = user?.staffId ?? null;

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
  useEffect(() => {
    if (user) refreshPending();
  }, [effectiveRole, jwtStaffId, statusVersion, !!user]);

  // ---- PDPA: every account must accept the current notice before using the site ----
  const signedIn = !!user;
  const [consentNeeded, setConsentNeeded] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  useEffect(() => {
    if (!signedIn) return setConsentNeeded(false);
    api.pdpaConsent().then((c) => setConsentNeeded(!c.consentedAt), () => setConsentNeeded(false));
  }, [signedIn, user?.accountId]);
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
        return <ImportPage key={scopeKey} profile={profile} onCommitted={onMutated} />;
      case 'backup':
        return <BackupPage key={scopeKey} />;
      case 'install':
        return <InstallAppPage key={scopeKey} />;
      case 'guide':
        return <GuidePage key={scopeKey} role={effectiveRole} onNavigate={navigate} />;
      case 'views':
        return <TimetableViewsPage key={`${scopeKey}-${viewTarget?.id ?? ''}`} profile={profile} initial={viewTarget} />;
      case 'issues':
        return <IssueReportPage key={scopeKey} profile={profile} role={effectiveRole} jwtStaffId={jwtStaffId} />;
      case 'approvals':
        return <ApprovalsPage key={scopeKey} profile={profile} role={effectiveRole} onDecided={refreshPending} />;
      case 'weekly':
        return (
          <WeeklyPage key={scopeKey} profile={profile} role={effectiveRole} jwtStaffId={jwtStaffId} myGroupCode={user?.groupCode ?? null} onRequestsChanged={refreshPending} />
        );
      case 'privacy':
        return <PrivacyPage key={scopeKey} signedIn={signedIn} onWithdrawn={() => void handleLogout()} />;
      case 'people-teacher':
      case 'people-academic':
      case 'people-student':
      case 'people-registrations':
      case 'people-accounts':
      case 'people-pdpa':
      case 'people-log':
        return <PeopleAdminPage key={scopeKey} isRealAdmin={isRealAdmin} tab={page.slice('people-'.length) as PeopleTab} />;
      case 'subjects':
        return <SubjectsPage key={scopeKey} profile={profile} canAutoPlace={effectiveRole === 'admin'} onNavigate={navigate} onAdded={onMutated} />;
      case 'staff':
        return <StaffPage key={scopeKey} profile={profile} role={effectiveRole} onOpenTimetable={canSee('views') ? openTimetable : undefined} />;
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
        className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors duration-150 ${
          active ? 'bg-white/10 font-semibold text-gold-300' : 'font-medium text-white/90 hover:bg-white/5 hover:text-white'
        }`}
      >
        <span className={active ? 'text-gold-400' : 'text-white/70'}>{item.icon}</span>
        <span className="truncate">{item.id === 'weekly' && effectiveRole === 'student' ? 'ตารางเรียน' : item.label}</span>
        {item.id === (isManager ? 'approvals' : 'weekly') && pending > 0 ? (
          <span className="ml-auto rounded-sm bg-gold-500 px-1.5 font-board text-[11px] font-bold text-board-900 tabular-nums" aria-label={`${pending} คำขอรอดำเนินการ`}>
            {pending}
          </span>
        ) : (
          active && <span className="ml-auto h-1.5 w-1.5 shrink-0 lamp rounded-full bg-gold-400" aria-hidden="true" />
        )}
      </button>
    );
  };

  if (!ready) return <div className="app-root min-h-screen bg-slate-50 p-6"><PageSkeleton /></div>;
  if (!user) return <LoginPage onLoggedIn={handleLoggedIn} />;

  // A student only reads their timetable, so for them it is a result (Output), not work in progress.
  const weeklyItem = NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.id === 'weekly')!;
  const sections = (
    effectiveRole === 'student'
      ? NAV_SECTIONS.map((s) => ({ ...s, items: s.en === 'Output' ? [weeklyItem, ...s.items] : s.items.filter((i) => i.id !== 'weekly') }))
      : NAV_SECTIONS
  )
    .map((section) => ({ ...section, items: section.items.filter((i) => canSee(i.id)) }))
    .filter((section) => section.items.length > 0);
  const navSections = sections.map((section) => (
    <div key={section.title} className={section.en ? 'mt-5' : section.title ? 'mt-5 border-t border-white/10 pt-3' : ''}>
      {section.en && (
        <div className="mb-1 flex items-baseline gap-2 px-3 font-board">
          <span className="text-[11px] font-semibold tracking-[0.14em] text-white/80 uppercase">{section.en}</span>
          <span className="text-[11px] text-white/75">{section.title}</span>
        </div>
      )}
      <div className="space-y-px">{section.items.map(navButton)}</div>
    </div>
  ));
  const currentSection = sections.find((s) => s.items.some((i) => i.id === page));
  const stages = sections.filter((s) => s.en);

  const dbStatus = health?.ok
    ? `เชื่อมต่อฐานข้อมูลแล้ว (${health.tableCount} ตาราง)`
    : healthError
      ? `ฐานข้อมูลขัดข้อง: ${healthError}`
      : 'กำลังเชื่อมต่อฐานข้อมูล...';

  const brand = (
    <div className="flex items-center gap-3">
      <img src="/college-logo.png" alt="ตราวิทยาลัยการอาชีพโพนทอง" width={44} height={44} className="h-11 w-11 shrink-0 rounded-full bg-white ring-2 ring-gold-500/80" />
      <div className="min-w-0 font-board leading-snug">
        <div className="text-[13px] font-semibold text-white">ระบบจัดตารางเรียนอัตโนมัติด้วยปัญญาประดิษฐ์</div>
        <div className="mt-0.5 text-[11px] text-white/80">วิทยาลัยการอาชีพโพนทอง</div>
      </div>
    </div>
  );
  const railFooter = (
    <div className="border-t border-white/10 px-4 py-3 text-xs text-white/75">
      <div className="flex items-center gap-2" title={dbStatus}>
        <span className={`h-2 w-2 shrink-0 rounded-full ${health?.ok ? 'bg-emerald-400' : healthError ? 'bg-rose-400' : 'animate-pulse bg-gold-400'}`} aria-hidden="true" />
        <span className="truncate">{health?.ok ? 'ระบบพร้อมใช้งาน' : healthError ? 'ระบบขัดข้อง' : 'กำลังตรวจสอบ...'}</span>
        {health?.ok && <span className="ml-auto font-board tabular-nums text-white/75">{health.tableCount} ตาราง</span>}
      </div>
      <div className="mt-1.5 truncate text-[11px] text-white/75">
        {user?.username} · {ROLE_LABELS[isAdminAccount ? 'admin' : effectiveRole]}
        {isAdminAccount && effectiveRole !== 'admin' && ` (ดูในมุมมอง${ROLE_LABELS[effectiveRole]})`}
      </div>
    </div>
  );
  const iconBtn = 'inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50';

  return (
    <div className="app-root flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col board-flow md:flex">
        <div className="border-b border-white/10 px-4 py-4">{brand}</div>
        <nav className="flex-1 overflow-y-auto px-2 py-3">{navSections}</nav>
        {railFooter}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="anim-fade fixed inset-0 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="anim-drawer relative z-10 flex w-72 max-w-[85vw] flex-col board-flow shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-white/10 px-4 py-4">
              {brand}
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="rounded-md p-1 text-white/85 hover:bg-white/10" aria-label="ปิดเมนู">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-2 py-3">{navSections}</nav>
            {railFooter}
          </aside>
        </div>
      )}

      <div className="app-surface flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-4 py-2.5 sm:gap-x-3 sm:px-6">
            <button type="button" onClick={() => setMobileMenuOpen(true)} className={`${iconBtn} md:hidden`} aria-label="เปิดเมนู">
              <Menu className="h-5 w-5" />
            </button>
            <img src="/college-logo.png" alt="" width={32} height={32} className="h-8 w-8 rounded-full md:hidden" />
            <ol className="flex min-w-0 items-center gap-1 font-board text-xs" aria-label="ขั้นตอนการทำงาน">
              {stages.map((s, i) => {
                const here = s === currentSection;
                return (
                  <li key={s.en} className={`items-center gap-1 ${here ? 'flex' : 'hidden lg:flex'}`}>
                    {i > 0 && <span className="hidden px-1 text-slate-300 lg:inline" aria-hidden="true">→</span>}
                    <span
                      aria-current={here ? 'step' : undefined}
                      className={`rounded px-2 py-1 ${here ? 'bg-board-800 font-semibold text-gold-400 dark:ring-1 dark:ring-white/15' : 'text-slate-500'}`}
                    >
                      <span className="tracking-[0.12em] uppercase">{s.en}</span> <span className={`hidden sm:inline ${here ? 'text-white/90' : ''}`}>{s.title}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
            <div className="order-last flex w-full items-center justify-between gap-2 sm:order-none sm:ml-auto sm:w-auto">
              <BoardClock profile={profile} />
              {isAdminAccount && (
                <label className="flex items-center gap-1.5 text-xs" title="ผู้ดูแลระบบดูหน้าเว็บในมุมมองของบทบาทอื่นได้">
                  <Eye className="h-4 w-4 text-slate-500" />
                  <span className="sr-only text-slate-500 2xl:not-sr-only">มุมมอง</span>
                  <select
                    value={effectiveRole}
                    onChange={(e) => handleRoleChange(e.target.value as AccountRole)}
                    className="h-9 rounded-md border border-slate-200 bg-white px-2 font-medium text-slate-800"
                  >
                    {VIEW_AS.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className="ml-auto flex items-center gap-2 sm:ml-0">
              <button type="button" onClick={toggleTheme} aria-label={dark ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด'} title={dark ? 'โหมดสว่าง' : 'โหมดมืด'} className={`${iconBtn} w-9 px-0`}>
                {dark ? <Sun className="h-4 w-4 text-gold-500" /> : <Moon className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPwForm({ current: '', next: '', again: '' });
                  setPwMsg('');
                  setPwOpen(true);
                }}
                className={iconBtn}
                title="เปลี่ยนรหัสผ่าน"
                aria-label="เปลี่ยนรหัสผ่าน"
              >
                <KeyRound className="h-4 w-4" />
                <span className="hidden 2xl:inline">เปลี่ยนรหัสผ่าน</span>
              </button>
              <button type="button" onClick={() => void handleLogout()} className={iconBtn} title={`ออกจากระบบ (${user?.username})`} aria-label={`ออกจากระบบ (${user?.username})`}>
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">ออกจากระบบ</span>
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
          <ErrorBoundary resetKey={`${activeTab}-${profile}-${role}`}>
            <Suspense fallback={<PageSkeleton />}>
              <div key={`${page}-${effectiveRole}`} className="anim-page">
                {renderPage()}
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>
        <footer className="border-t border-slate-200 px-6 py-3 text-center text-xs text-slate-500">
          วิทยาลัยการอาชีพโพนทอง · ระบบจัดตารางเรียนอัตโนมัติด้วยเทคโนโลยีปัญญาประดิษฐ์ (ฉบับฝึกซ้อมการแข่งขันทักษะวิชาชีพ) ·{' '}
          <button type="button" onClick={() => navigate('privacy')} className="underline underline-offset-2 hover:text-indigo-700">
            นโยบายความเป็นส่วนตัว (PDPA)
          </button>
        </footer>
      </div>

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

    </div>
  );
}
export default App;
