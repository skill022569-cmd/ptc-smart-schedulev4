import { useEffect, useState } from 'react';
import { AlertCircle, Bot, CheckCircle2, Database, Download, FileSpreadsheet, FileText, Play, RefreshCw, Upload } from 'lucide-react';
import { api, type PeopleSyncSummary } from '../lib/api';
import type { Dataset7ValidationResult, RunResponse } from '../types/ui';

/** Fixed seed and rounds: the same data always gives the same timetable (requirement 1.4). */
const SEED = 2026;
const ITERATIONS = 12;

const FILE_KEYS = ['timeslot', 'student_group', 'register', 'subject', 'teacher', 'teach', 'room'] as const;
/** What each of the 7 files holds, in Thai (the file name stays for people preparing the CSV). */
const FILE_TH: Record<string, { name: string; detail: string }> = {
  timeslot: { name: 'คาบเรียนและเวลา', detail: 'คาบที่ 1–13 เวลาเริ่ม–เลิก วันที่เปิดสอน' },
  student_group: { name: 'กลุ่มเรียน', detail: 'ห้องเรียน/ชั้นปี จำนวนนักเรียน คาบพักกลางวัน' },
  register: { name: 'การลงทะเบียนเรียน', detail: 'กลุ่มเรียนไหนเรียนวิชาอะไร' },
  subject: { name: 'รายวิชา', detail: 'ชั่วโมงทฤษฎี/ปฏิบัติ หน่วยกิต ห้องที่ต้องใช้' },
  teacher: { name: 'ครูผู้สอน', detail: 'รายชื่อครู แผนก ภาระสอนสูงสุด' },
  teach: { name: 'ครูที่สอนแต่ละวิชา', detail: 'ครูคนไหนได้รับมอบหมายสอนวิชาไหน' },
  room: { name: 'ห้องเรียน', detail: 'รหัสห้อง ประเภทห้อง ความจุ' },
};

/** Save a CSV with a BOM so Excel shows Thai correctly. */
const rowCount = (csv: string | undefined) => (csv ? csv.trim().split(/\r?\n/).length - 1 : 0);
const th = (n: number) => n.toLocaleString('th-TH');
const firstFew = (list: string[], n = 6) => (list.length > n ? `${list.slice(0, n).join(', ')} และอีก ${th(list.length - n)}` : list.join(', '));

/** Before the commit: how the student / ฝ่ายวิชาการ lists and the accounts will change. */
function PeopleImpact({ impact, people }: { impact: PeopleSyncSummary; people: { student?: string; academic?: string } }) {
  const { students, academic, accounts } = impact;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <div className="font-semibold">เมื่อกดนำเข้า รายชื่อบุคคลในระบบจะเปลี่ยนตามข้อมูลชุดนี้</div>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        <li>
          นักเรียน: ลบ {th(students.remove)} คน
          {students.detach > 0 && <> · ย้ายไป "ไม่มีกลุ่มเรียน" {th(students.detach)} คน (มีบัญชีผู้ใช้ หรือเพิ่ม/ลงทะเบียนเอง)</>}
          {students.oldGroups.length > 0 && <span className="text-amber-800"> — กลุ่มเรียนเดิมที่ไม่มีในชุดใหม่: {firstFew(students.oldGroups)}</span>}
          {students.remove + students.detach === 0 && ' (ไม่มีนักเรียนที่อยู่ในกลุ่มเรียนที่หายไป)'}
        </li>
        {people.student && <li>เพิ่ม/ปรับนักเรียนจากไฟล์ที่เลือก {th(rowCount(people.student))} คน</li>}
        <li>
          ฝ่ายวิชาการ: ลบ {th(academic.remove)} คน{academic.codes.length > 0 && ` (${firstFew(academic.codes)})`} · คนที่เพิ่มเองในหน้าฝ่ายวิชาการหรือลงทะเบียนเองยังอยู่
        </li>
        {people.academic && <li>เพิ่ม/ปรับฝ่ายวิชาการจากไฟล์ที่เลือก {th(rowCount(people.academic))} คน</li>}
        <li>
          บัญชีผู้ใช้: ผูกกับครูชุดใหม่ {th(accounts.linked)} บัญชี
          {accounts.unlinked > 0 && <> · ไม่พบครูรหัสตรงกัน {th(accounts.unlinked)} บัญชี ({firstFew(accounts.unlinkedUsernames)})</>} · ไม่สร้างบัญชีหรือรหัสผ่านใหม่
          {accounts.changes.length > 0 && (
            <span className="block text-xs text-amber-800">
              {firstFew(accounts.changes.map((c) => `${c.username}: ${c.from ?? '—'} → ${c.to ?? '—'}`), 8)}
            </span>
          )}
        </li>
      </ul>
    </div>
  );
}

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
  /** What the commit would do to the people lists (from the Data Check). */
  const [impact, setImpact] = useState<PeopleSyncSummary | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  /** The data now in the system (what the 7 boxes download when no file is loaded). */
  const [current, setCurrent] = useState<{ files: Record<string, string>; people: { student: string; academic: string } } | null>(null);
  const loadCurrent = () => api.importCurrent().then(setCurrent, () => setCurrent(null));
  useEffect(() => {
    void loadCurrent();
  }, []);
  const [busy, setBusy] = useState('');
  /** Run a download, showing which one is in progress and any error. */
  const download = async (label: string, job: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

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
      // A workbook with only some sheets (e.g. one box downloaded and edited) replaces just those.
      const merged = { ...files, ...res.files };
      setFiles(merged);
      setPeople({ ...people, ...res.people });
      const prev = await api.importPreview(merged);
      setValidation(prev.validation);
      setImpact(prev.people);
      const found = Object.keys(res.files).length;
      setStatus(`อ่าน ${file.name} แล้ว ได้ข้อมูล ${found}/7 ชุด${res.ignored.length ? ` (ข้ามชีต: ${res.ignored.join(', ')})` : ''} — ตรวจผลด้านล่างก่อนกดนำเข้า`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus('');
    }
  };
  const handleFileUpload = async (key: string, file: File | undefined) => {
    if (!file) return;
    setFiles({ ...files, [key]: await file.text() });
  };

  /** Several .csv files at once, matched by name: teacher.csv, xxx-teacher.csv, ครูผู้สอน.csv; students/academic from a backup. */
  const importCsvFiles = async (list: File[]) => {
    if (!list.length) return;
    setError('');
    const next: Record<string, string> = {};
    const nextPeople: { student?: string; academic?: string } = {};
    const skipped: string[] = [];
    for (const f of list) {
      const base = f.name.replace(/\.csv$/i, '').trim().toLowerCase();
      const key = FILE_KEYS.find((k) => base === k || base.endsWith(`-${k}`) || base.endsWith(`_${k}`) || base.endsWith(` ${k}`) || base === FILE_TH[k]!.name);
      const text = (await f.text()).replace(/^\uFEFF/, '');
      if (key) next[key] = text;
      else if (base === 'students' || base === 'student') nextPeople.student = text;
      else if (base === 'academic') nextPeople.academic = text;
      else skipped.push(f.name);
    }
    setFiles({ ...files, ...next });
    setPeople({ ...people, ...nextPeople });
    const got = [...Object.keys(next).map((k) => FILE_TH[k]!.name), ...(nextPeople.student ? ['รายชื่อนักเรียน'] : []), ...(nextPeople.academic ? ['รายชื่อฝ่ายวิชาการ'] : [])];
    setStatus(
      `${got.length ? `อ่านไฟล์ CSV แล้ว: ${got.join(', ')}` : 'ไม่พบไฟล์ที่ตรงกับข้อมูล 7 ชุด'}${skipped.length ? ` · ข้ามไฟล์: ${skipped.join(', ')} (ตั้งชื่อไฟล์ เช่น teacher.csv, room.csv)` : ''} — กด "ตรวจสอบ Data Check" ต่อ`,
    );
  };

  /** Fill the 7 boxes with what is in the system, so one or two can be replaced and the rest kept. */
  const useCurrent = () => {
    if (!current) return;
    setFiles({ ...current.files });
    setValidation(null);
    setStatus('ใส่ข้อมูลที่มีในระบบครบ 7 ช่องแล้ว — เลือกไฟล์ที่แก้ไขแล้วแทนช่องที่ต้องการ แล้วกด "ตรวจสอบ Data Check"');
  };

  const runPreview = async () => {
    setStatus('กำลังตรวจความสัมพันธ์ข้ามไฟล์ (Data Check)...');
    setError('');
    try {
      const res = await api.importPreview(files);
      setValidation(res.validation);
      setImpact(res.people);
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
      const committed = await api.importCommit(files, undefined, false);
      // Students and the academic office (optional workbook sheets) go to the people directory, marked as
      // imported so the next import replaces them.
      const loaded: string[] = [];
      const p = committed.people;
      if (p) {
        loaded.push(
          `ปรับรายชื่อตามข้อมูลใหม่: ลบนักเรียน ${th(p.students.remove)} คน${p.students.detach ? ` · ย้ายไป "ไม่มีกลุ่มเรียน" ${th(p.students.detach)} คน` : ''} · ลบฝ่ายวิชาการ ${th(p.academic.remove)} คน · บัญชีผูกกับครูชุดใหม่ ${th(p.accounts.linked)} บัญชี${p.accounts.unlinked ? ` (ไม่พบครู ${th(p.accounts.unlinked)} บัญชี)` : ''}`,
        );
      }
      if (committed.peopleError) loaded.push(`ปรับรายชื่อบุคคลไม่สำเร็จ: ${committed.peopleError}`);
      for (const kind of ['student', 'academic'] as const) {
        const csv = people[kind];
        if (!csv) continue;
        try {
          const r = await api.importDirectory(kind, csv, 'import');
          loaded.push(`รายชื่อ${kind === 'student' ? 'นักเรียน' : 'ฝ่ายวิชาการ'}จากไฟล์ ${r.count.toLocaleString('th-TH')} คน`);
        } catch (e) {
          loaded.push(`${kind === 'student' ? 'นักเรียน' : 'ฝ่ายวิชาการ'}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setStatus(`นำเข้าข้อมูลสำเร็จ${loaded.length ? ` · ${loaded.join(' · ')}` : ''} — กด "เริ่มจัดตาราง" ด้านล่างได้เลย`);
      setImpact(null);
      void loadCurrent();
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
          <label
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-800"
            title="เลือกได้หลายไฟล์พร้อมกัน ตั้งชื่อไฟล์ตามข้อมูล เช่น teacher.csv, room.csv"
          >
            <Upload className="h-4 w-4" /> นำเข้าไฟล์ CSV
            <input
              type="file"
              multiple
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const list = Array.from(e.target.files ?? []);
                e.target.value = '';
                void importCsvFiles(list);
              }}
            />
          </label>
        </div>
      </div>

      {status && <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-800">{status}</div>}
      {error && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">
          แต่ละช่องดาวน์โหลดข้อมูลที่มีในระบบเป็น Excel หรือ CSV ไปแก้ไขเพิ่มเติมได้ แล้วนำกลับเข้ามาที่ช่องเดิมหรือปุ่มนำเข้าด้านบน
        </p>
        <button
          type="button"
          disabled={!current}
          onClick={useCurrent}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          title="ใส่ข้อมูลที่มีในระบบครบ 7 ช่อง แล้วค่อยเปลี่ยนเฉพาะช่องที่แก้ไข"
        >
          <RefreshCw className="h-4 w-4" /> ใช้ข้อมูลในระบบทั้ง 7 ช่อง
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {FILE_KEYS.map((key) => {
          const fileName = `${key}.csv`;
          const text = files[key];
          const loaded = Boolean(text);
          const countRows = (t: string) => t.trim().split('\n').length - 1;
          const rows = text ? countRows(text) : 0;
          // What the box downloads: the loaded file, else what is in the system now.
          const data = text ?? current?.files[key];
          const stop = (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
          };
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
                <span className="font-mono">{fileName}</span> ·{' '}
                {loaded
                  ? `${rows.toLocaleString('th-TH')} แถว พร้อมตรวจสอบ`
                  : current?.files[key]
                    ? `ในระบบ ${countRows(current.files[key]).toLocaleString('th-TH')} แถว · คลิกเพื่อเลือกไฟล์ใหม่`
                    : 'คลิกเพื่อเลือกไฟล์'}
              </span>
              {data && (
                <span className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={(e) => {
                      stop(e);
                      void download(key, () => api.exportImportExcel({ [key]: data }, key));
                    }}
                    title={loaded ? 'ไฟล์ที่เลือกไว้ เป็น Excel' : 'ข้อมูลที่มีในระบบ เป็น Excel'}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> {busy === key ? 'กำลังสร้าง…' : 'Excel'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      stop(e);
                      saveCsv(fileName, data);
                    }}
                    title={loaded ? 'ไฟล์ที่เลือกไว้ เป็น CSV' : 'ข้อมูลที่มีในระบบ เป็น CSV'}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" /> CSV
                  </button>
                </span>
              )}
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void handleFileUpload(key, e.target.files?.[0])} />
            </label>
          );
        })}
      </div>

      {validation?.valid && impact && <PeopleImpact impact={impact} people={people} />}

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
