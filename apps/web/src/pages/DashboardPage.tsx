import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { CountUp } from '../components/CountUp';
import { PageSkeleton } from '../components/PageSkeleton';
import { api } from '../lib/api';
import type { DashboardData } from '../types/ui';

const SEGMENTS = 20;

export function DashboardPage({ profile }: { profile: string }) {
  const [data, setData] = useState<DashboardData | null>(() => api.getCachedDashboard(profile));
  const [loading, setLoading] = useState(() => !api.getCachedDashboard(profile));
  const [error, setError] = useState('');

  const load = async (force = false) => {
    const cached = !force ? api.getCachedDashboard(profile) : null;
    if (cached) setData(cached);
    setLoading(!cached);
    setError('');
    try {
      setData(await api.dashboard(profile, force));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [profile]);

  if (loading && !data) {
    return <PageSkeleton cards={2} />;
  }

  const completeness = data?.qualitySummary.scheduleCompleteness;
  const pct = completeness?.completenessPct ?? 0;
  const lit = Math.round((pct / 100) * SEGMENTS);
  const rows: Array<[string, number]> = [
    ['แผนกวิชา', data?.counts.departments ?? 0],
    ['กลุ่มเรียน', data?.counts.groups ?? 0],
    ['ครูผู้สอน', data?.counts.staff ?? 0],
    ['ห้องเรียน', data?.counts.rooms ?? 0],
    ['รายวิชา', data?.counts.subjects ?? 0],
    ['จำนวนคาบเรียนต่อสัปดาห์', completeness?.requiredHours ?? 0],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">ภาพรวมระบบ (Dashboard)</h1>
          <p className="text-sm text-slate-500">
            ภาคเรียนที่ <span className="font-board tabular-nums">{data?.term.semester ?? 2}/{data?.term.academicYear ?? 2569}</span>
          </p>
        </div>
        <button
          onClick={() => void load(true)}
          className="inline-flex w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> รีเฟรช
        </button>
      </div>

      {error && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="anim-stagger grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section className="board-flow flex flex-col rounded-xl p-5 text-white sm:p-6" aria-labelledby="dash-complete">
          <h2 id="dash-complete" className="text-sm font-medium text-white/80">
            ความครบชั่วโมงรายวิชา
          </h2>
          <div className="mt-4 font-board text-7xl leading-none font-bold text-gold-400 tabular-nums figure-glow sm:text-8xl lg:mt-8 lg:text-[8.5rem]">
            <CountUp value={pct} />
            <span className="text-[0.4em] text-gold-400/70">%</span>
          </div>
          <div className="mt-6 mb-6 grid gap-1" style={{ gridTemplateColumns: `repeat(${SEGMENTS}, minmax(0, 1fr))` }} aria-hidden="true">
            {Array.from({ length: SEGMENTS }, (_, i) => (
              <span key={i} style={{ '--d': `${i * 45}ms` } as React.CSSProperties} className={`h-4 origin-bottom rounded-[2px] ${i < lit ? 'seg-lit bg-gold-500' : 'seg-off bg-white/10'}`} />
            ))}
          </div>
          <dl className="mt-auto grid grid-cols-2 gap-4 border-t border-white/10 pt-4 font-board text-sm">
            <div>
              <dt className="text-xs text-white/80">จัดลงตารางแล้ว</dt>
              <dd className="mt-0.5 tabular-nums">
                <span className="text-lg font-semibold">{completeness?.scheduledHours ?? 0}</span>
                <span className="text-white/70"> / {completeness?.requiredHours ?? 0} คาบ</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-white/80">ถาดรอจัด</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums">{data?.counts.unplacedItems ?? 0}</dd>
            </div>
          </dl>
        </section>

        <section className="board-flow rounded-xl p-5 [animation-delay:-7s] text-white sm:p-6" aria-labelledby="dash-data">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="dash-data" className="text-sm font-medium text-white/80">
              ขนาดชุดข้อมูลในฐานข้อมูล TiDB ปัจจุบัน
            </h2>
          </div>
          <table className="mt-3 w-full font-board">
            <tbody>
              {rows.map(([label, val], i) => (
                <tr key={label} style={{ '--d': `${150 + i * 70}ms` } as React.CSSProperties} className="anim-row border-t border-white/10 first:border-t-0">
                  <td className="w-10 py-3 text-xs text-white/70 tabular-nums">{String(i + 1).padStart(2, '0')}</td>
                  <td className="py-3 text-base text-white/95">{label}</td>
                  <td className="py-3 text-right text-2xl font-semibold text-gold-400 tabular-nums">
                    <CountUp value={val} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
