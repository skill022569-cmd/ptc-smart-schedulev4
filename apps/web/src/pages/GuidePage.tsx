import type { ReactNode } from 'react';
import {
  Archive,
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  FileLock2,
  FileSpreadsheet,
  GraduationCap,
  History,
  KeyRound,
  LayoutDashboard,
  Lightbulb,
  Lock,
  MessageSquareWarning,
  ShieldCheck,
  Smartphone,
  UserCheck,
  UserCog,
  Users,
} from 'lucide-react';
import type { AccountRole } from '@ptc/shared';
import { getRoleGuide, ROLE_GUIDES, type GuideMenuItem, type RoleGuideSpec } from '../lib/guideContent';

export { getRoleGuide, ROLE_GUIDES };
export type { GuideMenuItem, RoleGuideSpec };

const MENU_ICONS: Record<string, ReactNode> = {
  dashboard: <LayoutDashboard className="h-4 w-4" />,
  import: <FileSpreadsheet className="h-4 w-4" />,
  subjects: <BookOpen className="h-4 w-4" />,
  'people-teacher': <UserCog className="h-4 w-4" />,
  'people-academic': <BookOpenCheck className="h-4 w-4" />,
  'people-student': <GraduationCap className="h-4 w-4" />,
  weekly: <CalendarDays className="h-4 w-4" />,
  issues: <MessageSquareWarning className="h-4 w-4" />,
  approvals: <ClipboardCheck className="h-4 w-4" />,
  'people-registrations': <UserCheck className="h-4 w-4" />,
  'people-accounts': <KeyRound className="h-4 w-4" />,
  views: <Calendar className="h-4 w-4" />,
  staff: <Users className="h-4 w-4" />,
  'people-log': <History className="h-4 w-4" />,
  'people-pdpa': <ShieldCheck className="h-4 w-4" />,
  privacy: <FileLock2 className="h-4 w-4" />,
  backup: <Archive className="h-4 w-4" />,
  install: <Smartphone className="h-4 w-4" />,
};

/** Role-specific usage concept & menu guide; each account role only sees its own workflow and accessible menus. */
export function GuidePage({ role, onNavigate }: { role: AccountRole; onNavigate: (tab: string) => void }) {
  const guide = getRoleGuide(role);

  const groupedMenus = guide.menus.reduce<Array<{ section: string; items: GuideMenuItem[] }>>((acc, item) => {
    const existing = acc.find((g) => g.section === item.section);
    if (existing) existing.items.push(item);
    else acc.push({ section: item.section, items: [item] });
    return acc;
  }, []);

  return (
    <div className="space-y-6">
      <section className="board-flow rounded-xl p-5 text-white sm:p-7" aria-labelledby="guide-title">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gold-500/20 px-3 py-1 font-board text-xs font-semibold text-gold-300 ring-1 ring-gold-400/40">
            <Compass className="h-3.5 w-3.5" /> {guide.badge}
          </span>
          <span className="text-xs text-white/75">วิทยาลัยการอาชีพโพนทอง · PTC Smart Schedule</span>
        </div>
        <h1 id="guide-title" className="mt-3 text-2xl font-bold text-white sm:text-3xl">
          คู่มือและแนวคิดการใช้งานสำหรับ{guide.roleLabel}
        </h1>
        <p className="mt-1.5 max-w-3xl text-base font-medium text-gold-300">{guide.headline}</p>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-white/85">{guide.mission}</p>
        <div className="mt-4 rounded-lg border border-white/15 bg-black/20 px-3.5 py-2.5 text-xs text-white/85">
          {guide.scopeSummary}
        </div>
      </section>

      <section aria-labelledby="guide-concepts">
        <div className="mb-3 flex items-center gap-2">
          <Lightbulb className="h-5 w-5 text-indigo-700" />
          <h2 id="guide-concepts" className="text-lg font-bold text-slate-900">
            แนวคิดหลักในการใช้งานของ{guide.roleLabel}
          </h2>
        </div>
        <div className={`anim-stagger grid grid-cols-1 gap-4 ${guide.concepts.length >= 4 ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
          {guide.concepts.map((concept) => (
            <article key={concept.title} className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="font-bold text-slate-900">{concept.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{concept.detail}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="guide-steps">
        <h2 id="guide-steps" className="text-lg font-bold text-slate-900">
          ขั้นตอนการใช้งานแนะนำ
        </h2>
        <p className="mt-0.5 text-sm text-slate-500">ลำดับการทำงานที่ช่วยให้{guide.roleLabel}ใช้ระบบได้ครบและถูกต้องที่สุด</p>
        <ol className="mt-4 space-y-3">
          {guide.steps.map((step, index) => (
            <li key={step.title} className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-700 font-board text-sm font-bold text-white tabular-nums">
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-semibold text-slate-900">{step.title}</h3>
                  <p className="mt-0.5 text-sm text-slate-600">{step.detail}</p>
                </div>
              </div>
              {step.tabId && (
                <button
                  type="button"
                  onClick={() => onNavigate(step.tabId!)}
                  className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                >
                  ไปที่ {step.tabLabel ?? step.tabId} <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-2" aria-label="ขอบเขตสิทธิ์ของบัญชี">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" /> สิ่งที่บัญชี{guide.roleLabel}ทำได้
          </h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
            {guide.canDo.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Lock className="h-4 w-4 shrink-0 text-slate-500" /> ขอบเขตที่จำกัดไว้สำหรับบทบาทอื่น
          </h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
            {guide.cannotDo.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="guide-menus" className="space-y-4">
        <div>
          <h2 id="guide-menus" className="text-lg font-bold text-slate-900">
            เมนูที่บัญชี{guide.roleLabel}ใช้งานได้ ({guide.menus.length} เมนู)
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">กดปุ่ม "เปิดหน้านี้" เพื่อไปยังเมนูนั้นได้ทันที</p>
        </div>

        <div className="space-y-5">
          {groupedMenus.map((group) => (
            <div key={group.section} className="space-y-2.5">
              <h3 className="font-board text-xs font-semibold tracking-wider text-slate-500 uppercase">{group.section}</h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {group.items.map((item) => (
                  <article key={item.tabId} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                            {MENU_ICONS[item.tabId] ?? <Compass className="h-4 w-4" />}
                          </span>
                          <h4 className="font-bold text-slate-900">{item.label}</h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigate(item.tabId)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800"
                        >
                          เปิดหน้านี้ <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                      <p className="mt-2 text-sm text-slate-700">{item.summary}</p>
                      <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-500">
                        {item.highlights.map((h) => (
                          <li key={h}>{h}</li>
                        ))}
                      </ul>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="guide-faq">
        <h2 id="guide-faq" className="text-lg font-bold text-slate-900">
          คำถามที่พบบ่อยสำหรับ{guide.roleLabel}
        </h2>
        <div className="mt-3 divide-y divide-slate-200">
          {guide.faqs.map((faq) => (
            <details key={faq.q} className="group py-3 first:pt-1 last:pb-1">
              <summary className="cursor-pointer list-none font-semibold text-slate-900 marker:hidden">
                <span className="inline-flex items-center gap-2">
                  <span className="text-indigo-700 transition-transform group-open:rotate-90">▸</span>
                  {faq.q}
                </span>
              </summary>
              <p className="mt-2 pl-5 text-sm leading-relaxed text-slate-600">{faq.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
