import { useEffect, useState } from 'react';
import { Layers, RefreshCw } from 'lucide-react';
import { CountUp } from '../components/CountUp';
import { PageSkeleton } from '../components/PageSkeleton';
import { api } from '../lib/api';
import type { DashboardData } from '../types/ui';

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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">ภาพรวมระบบ (Dashboard)</h1>
          <p className="text-sm text-slate-500">
            ภาคเรียนที่ {data?.term.semester ?? 2}/{data?.term.academicYear ?? 2569}
          </p>
        </div>
        <button
          onClick={() => void load(true)}
          className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> รีเฟรช
        </button>
      </div>

      {error && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="anim-stagger grid grid-cols-1 gap-4 lg:grid-cols-[18rem_1fr]">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">ความครบชั่วโมงรายวิชา</span>
            <Layers className="h-5 w-5 text-indigo-600" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            <CountUp value={completeness?.completenessPct ?? 0} />%
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {completeness?.scheduledHours ?? 0} / {completeness?.requiredHours ?? 0} คาบ (ถาดรอจัด {data?.counts.unplacedItems ?? 0})
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="font-semibold text-slate-900">ขนาดชุดข้อมูลในฐานข้อมูล TiDB ปัจจุบัน</h2>
          <div className="mt-4 grid grid-cols-2 gap-3 text-center sm:grid-cols-3">
            {[
              ['แผนกวิชา', data?.counts.departments ?? 0],
              ['กลุ่มเรียน', data?.counts.groups ?? 0],
              ['ครูผู้สอน', data?.counts.staff ?? 0],
              ['ห้องเรียน', data?.counts.rooms ?? 0],
              ['รายวิชา', data?.counts.subjects ?? 0],
              ['จำนวนคาบเรียนต่อสัปดาห์', completeness?.requiredHours ?? 0],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-lg bg-slate-50 p-3">
                <div className="text-xs text-slate-500">{label}</div>
                <div className="mt-1 text-xl font-bold text-slate-800">
                  <CountUp value={Number(val)} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
