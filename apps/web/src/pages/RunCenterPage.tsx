import { useState } from 'react';
import { Bot, Play } from 'lucide-react';
import { api } from '../lib/api';
import type { RunResponse, SchedulingAlgorithm } from '../types/ui';

/** Fixed seed and rounds: the same data always gives the same timetable (requirement 1.4). */
const SEED = 2026;
const ITERATIONS = 12;

export function RunCenterPage({ profile, onCompleted }: { profile: string; onCompleted: () => void }) {
  const [algorithm, setAlgorithm] = useState<SchedulingAlgorithm>('csp_ga');
  const [latest, setLatest] = useState<RunResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const handleRun = async () => {
    setRunning(true);
    setError('');
    try {
      setLatest(await api.runSolver({ algorithm, profileName: profile, seed: SEED, maxIterations: ITERATIONS, timeLimitSec: 45 }));
      onCompleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">จัดตารางอัตโนมัติด้วย AI</h1>
        <p className="text-sm text-slate-500">รัน 4 Agent (Planner → Solver → Validator → Repair) · ข้อมูลเดิมได้ผลเหมือนเดิมทุกครั้ง</p>
      </div>

      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <label className="block min-w-60 flex-1 text-sm">
          <span className="font-medium text-slate-700">อัลกอริทึม</span>
          <select value={algorithm} onChange={(e) => setAlgorithm(e.target.value as SchedulingAlgorithm)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="csp_ga">CSP + GA (แนะนำ)</option>
            <option value="csp_sa">CSP + Simulated Annealing</option>
            <option value="greedy">Greedy (Baseline)</option>
          </select>
        </label>
        <button
          disabled={running}
          onClick={() => void handleRun()}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <Play className="h-4 w-4" /> {running ? 'กำลังประมวลผล...' : 'เริ่มจัดตาราง'}
        </button>
      </div>

      {error && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {latest && (
        <div className="rounded-xl border border-emerald-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-bold text-slate-900">
              <Bot className="h-5 w-5 text-indigo-600" /> บันทึกการทำงาน 4 Agent ({latest.versionName})
            </h2>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
              Hard: {latest.report.hardCount} · Fitness: {latest.report.fitness} · {latest.run.durationMs} ms
            </span>
          </div>
          <div className="mt-4 space-y-2">
            {latest.agentLog.map((entry, idx) => (
              <div key={idx} className="flex flex-col gap-1 rounded-lg bg-slate-50 px-3 py-2 text-sm sm:flex-row sm:items-center sm:gap-3">
                <span className="w-24 shrink-0 font-mono text-xs font-bold uppercase text-indigo-700">{entry.agent}</span>
                <span className="text-slate-800">{entry.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
