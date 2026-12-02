import { useState } from 'react';
import { AlertCircle, Bot, CheckCircle2, Database, Download, Play, Upload } from 'lucide-react';
import { api } from '../lib/api';
import type { Dataset7ValidationResult, RunResponse } from '../types/ui';

/** Fixed seed and rounds: the same data always gives the same timetable (requirement 1.4). */
const SEED = 2026;
const ITERATIONS = 12;

const FILE_KEYS = ['timeslot', 'student_group', 'register', 'subject', 'teacher', 'teach', 'room'] as const;
/** What each of the 7 files holds, in Thai (the file name stays for people preparing the CSV). */
const FILE_TH: Record<string, { name: string; detail: string }> = {
  timeslot: { name: 'คาบเรียนและเวลา', detail: 'คาบที่ 1–12 เวลาเริ่ม–เลิก วันที่เปิดสอน' },
  student_group: { name: 'กลุ่มเรียน', detail: 'ห้องเรียน/ชั้นปี จำนวนนักเรียน คาบพักกลางวัน' },
  register: { name: 'การลงทะเบียนเรียน', detail: 'กลุ่มเรียนไหนเรียนวิชาอะไร' },
  subject: { name: 'รายวิชา', detail: 'ชั่วโมงทฤษฎี/ปฏิบัติ หน่วยกิต ห้องที่ต้องใช้' },
  teacher: { name: 'ครูผู้สอน', detail: 'รายชื่อครู แผนก ภาระสอนสูงสุด' },
  teach: { name: 'ครูที่สอนแต่ละวิชา', detail: 'ครูคนไหนได้รับมอบหมายสอนวิชาไหน' },
  room: { name: 'ห้องเรียน', detail: 'รหัสห้อง ประเภทห้อง ความจุ' },
};

/** Save a CSV with a BOM so Excel shows Thai correctly. */
const saveCsv = (name: string, text: string) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
};

export function ImportPage({ profile, onCommitted }: { profile: string; onCommitted: () => void }) {
  const [files, setFiles] = useState<Record<string, string>>({});
  /** Students / academic-office sheets of the workbook, loaded into the people directory after the commit. */
  const [people, setPeople] = useState<{ student?: string; academic?: string }>({});
  const [run, setRun] = useState<RunResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [validation, setValidation] = useState<Dataset7ValidationResult | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  /** One Excel workbook with a sheet per file replaces what is loaded, then is checked straight away. */
  const importExcel = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setStatus(`กำลังอ่าน ${file.name}...`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const res = await api.importExcel(btoa(bin));
      setFiles(res.files);
      setPeople(res.people ?? {});
      const prev = await api.importPreview(res.files);
      setValidation(prev.validation);
      const found = Object.keys(res.files).length;
      setStatus(`อ่าน ${file.name} แล้ว ได้ข้อมูล ${found}/7 ชุด${res.ignored.length ? ` (ข้ามชีต: ${res.ignored.join(', ')})` : ''} — ตรวจผลด้านล่างก่อนกดนำเข้า`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
    }
  };
  const loadedCount = FILE_KEYS.filter((k) => files[`${k}.csv`] ?? files[k]).length;
  const handleFileUpload = async (key: string, file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const next = { ...files, [`${key}.csv`]: text };
    setFiles(next);
  };

  const runPreview = async () => {
    setStatus('กำลังตรวจความสัมพันธ์ข้ามไฟล์ (Data Check)...');
    setError('');
    try {
      const res = await api.importPreview(files);
      setValidation(res.validation);
      setStatus('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
    }
  };

  const commitDb = async () => {
    setStatus('กำลังบันทึกข้อมูล 7 ไฟล์ลงฐานข้อมูล TiDB...');
    setError('');
    try {
      await api.importCommit(files, undefined, false);
      // Students and the academic office (optional workbook sheets) go to the people directory.
      const loaded: string[] = [];
      for (const kind of ['student', 'academic'] as const) {
        const csv = people[kind];
        if (!csv) continue;
        try {
          const r = await api.importDirectory(kind, csv);
          loaded.push(`${kind === 'student' ? 'นักเรียน' : 'ฝ่ายวิชาการ'} ${r.count.toLocaleString('th-TH')} คน`);
        } catch (e) {
          loaded.push(`${kind === 'student' ? 'นักเรียน' : 'ฝ่ายวิชาการ'}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setStatus(`นำเข้าข้อมูลสำเร็จ${loaded.length ? ` · รายชื่อ${loaded.join(' · ')}` : ''} — กด "เริ่มจัดตาราง" ด้านล่างได้เลย`);
      onCommitted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
    }
  };

  const startRun = async () => {
    setRunning(true);
    setError('');
    try {
      setRun(await api.runSolver({ algorithm: 'csp_ga', profileName: profile, seed: SEED, maxIterations: ITERATIONS, timeLimitSec: 45 }));
      onCommitted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">นำเข้าข้อมูลครู ห้อง วิชา และกลุ่มเรียน</h1>
          <p className="text-sm text-slate-500">ข้อมูล 7 ชุดที่ใช้จัดตาราง (ไฟล์ .csv หรือ Excel ไฟล์เดียว 7 ชีต) · ระบบตรวจว่าข้อมูลครบและเชื่อมกันถูกต้องก่อนบันทึก</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/downloads/ptc-demo-college.xlsx"
            download="ptc-demo-college.xlsx"
            title="วิทยาลัยตัวอย่าง 6 แผนก 25 กลุ่มเรียน 51 ครู 34 ห้อง — ผ่าน Data Check ไม่มีคำเตือน"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-50"
          >
            <Download className="h-4 w-4" /> ไฟล์ Excel ตัวอย่างวิทยาลัย
          </a>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800" title="ไฟล์ .xlsx ที่มี 7 ชีต ชื่อชีตตามไฟล์ เช่น teacher, room">
            <Upload className="h-4 w-4" /> นำเข้าไฟล์ Excel
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                void importExcel(f);
              }}
            />
          </label>
        </div>
      </div>

      {status && <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-800">{status}</div>}
      {error && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {FILE_KEYS.map((key) => {
          const fileName = `${key}.csv`;
          const text = files[fileName] ?? files[key];
          const loaded = Boolean(text);
          const rows = text ? text.trim().split('\n').length - 1 : 0;
          return (
            <label key={key} className={`flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition ${loaded ? 'border-emerald-300 bg-emerald-50/40' : 'border-dashed border-slate-300 bg-white hover:border-indigo-400'}`}>
              <div className="flex items-start justify-between gap-2">
                <span>
                  <span className="block text-sm font-semibold text-slate-800">{FILE_TH[key]!.name}</span>
                  <span className="block text-xs text-slate-500">{FILE_TH[key]!.detail}</span>
                </span>
                {loaded ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : <Upload className="h-4 w-4 shrink-0 text-slate-400" />}
              </div>
              <span className="mt-2 text-xs text-slate-500">
                <span className="font-mono">{fileName}</span> · {loaded ? `${rows.toLocaleString('th-TH')} แถว พร้อมตรวจสอบ` : 'คลิกเพื่อเลือกไฟล์'}
              </span>
              {text && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    saveCsv(fileName, text);
                  }}
                  className="mt-2 inline-flex w-fit items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" /> ดาวน์โหลด
                </button>
              )}
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void handleFileUpload(key, e.target.files?.[0])} />
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-3">
        <button onClick={() => void runPreview()} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800">
          ตรวจสอบ Data Check
        </button>
        {validation?.valid && (
          <button onClick={() => void commitDb()} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">
            <Database className="h-4 w-4" /> นำเข้าข้อมูลลง TiDB
          </button>
        )}
      </div>

      {validation && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              ผลการตรวจ Data Check: {validation.valid ? 'ผ่านพร้อมนำเข้า' : `พบข้อผิดพลาด ${validation.stats.errorCount} รายการ`}
            </h2>
            <div className="text-sm text-slate-600">
              ข้อมูล: {validation.stats.totalFiles}/7 ชุด · คาบที่ต้องจัดรวม: {validation.stats.totalWeeklyPeriods} · Error: {validation.stats.errorCount} · Warning: {validation.stats.warningCount}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {FILE_KEYS.map((k) => (
              <div key={k} className="rounded-lg bg-slate-50 p-2.5 text-center">
                <div className="text-xs text-slate-500">{FILE_TH[k]!.name}</div>
                <div className="text-lg font-bold text-slate-800">{validation.stats.counts[k]}</div>
              </div>
            ))}
          </div>

          {validation.issues.length === 0 ? (
            <div className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
              ไม่พบปัญหาความสัมพันธ์ข้ามไฟล์ (ครู–วิชา–ห้อง–กลุ่มครบถ้วน)
            </div>
          ) : (
            <div className="space-y-2">
              {validation.issues.map((iss, idx) => (
                <div key={idx} className={`rounded-lg border p-3 text-sm ${iss.severity === 'error' ? 'border-red-200 bg-red-50/70' : 'border-amber-200 bg-amber-50/70'}`}>
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertCircle className={`h-4 w-4 ${iss.severity === 'error' ? 'text-red-600' : 'text-amber-600'}`} />
                    <span>[{iss.code}] {FILE_TH[iss.file]?.name ?? iss.file} ({iss.file}.csv) {iss.row ? `แถว ${iss.row}` : ''}</span>
                  </div>
                  <div className="mt-1 text-slate-800">{iss.message}</div>
                  {iss.suggestions.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">
                      {iss.suggestions.map((s, i) => <li key={i}>{s}</li>)}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">จัดตารางเรียนอัตโนมัติ</h2>
            <p className="text-sm text-slate-500">หลังนำเข้าข้อมูลแล้ว กดเพื่อให้ระบบจัดตารางเรียนทั้งวิทยาลัย · ข้อมูลเดิมได้ผลเหมือนเดิมทุกครั้ง</p>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={() => void startRun()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Play className="h-4 w-4" /> {running ? 'กำลังจัดตาราง...' : 'เริ่มจัดตาราง'}
          </button>
        </div>
        {run && (
          <div className="mt-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-semibold text-slate-900">
                <Bot className="h-5 w-5 text-indigo-600" /> {run.versionName}
              </h3>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                Hard: {run.report.hardCount} · {run.run.durationMs} ms
              </span>
            </div>
            {run.agentLog.map((entry, idx) => (
              <div key={idx} className="flex flex-col gap-1 rounded-lg bg-slate-50 px-3 py-2 text-sm sm:flex-row sm:items-center sm:gap-3">
                <span className="w-24 shrink-0 font-mono text-xs font-bold uppercase text-indigo-700">{entry.agent}</span>
                <span className="text-slate-800">{entry.message}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
