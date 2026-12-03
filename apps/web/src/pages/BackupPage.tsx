import { useEffect, useState } from 'react';
import { Archive, CalendarClock, Download, FileSpreadsheet, FileText, RefreshCw, Save } from 'lucide-react';
import { api, type BackupList } from '../lib/api';

const thDateTime = (iso: string) => new Date(iso).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' });
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * Back up everything (7 data sets, student / ฝ่ายวิชาการ lists, the current timetable) as Excel or a .zip of CSV
 * files: download now, or use the copies the system keeps (auto twice a day, or made with "สำรองเก็บไว้ในระบบ").
 */
export function BackupPage() {
  const [busy, setBusy] = useState<'' | 'xlsx' | 'zip' | 'now'>('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [list, setList] = useState<BackupList | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setList(await api.listBackups());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const run = async (what: 'xlsx' | 'zip' | 'now', send: () => Promise<unknown>, done = '') => {
    setBusy(what);
    setError('');
    setMsg('');
    try {
      await send();
      if (done) setMsg(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };
  const rounds = list?.schedule.roundHours ?? [5, 22];
  const autos = list?.backups.filter((b) => b.kind === 'auto') ?? [];
  const manuals = list?.backups.filter((b) => b.kind === 'manual') ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">สำรองข้อมูล</h1>
        <p className="text-sm text-slate-500">ดาวน์โหลดข้อมูลทั้งหมดในระบบเก็บไว้ · ไฟล์ Excel สำรองนำกลับเข้าระบบได้ที่หน้า "นำเข้าข้อมูล" ด้วยปุ่ม "นำเข้าไฟล์ Excel"</p>
      </div>

      {error && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {msg && !error && <div className="anim-alert rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">✓ {msg}</div>}

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-start gap-3">
          <Archive className="mt-0.5 h-5 w-5 shrink-0 text-indigo-700" />
          <div>
            <h2 className="font-bold text-slate-900">สำรองข้อมูลทั้งหมด</h2>
            <ul className="mt-1 list-disc pl-5 text-sm text-slate-600">
              <li>ข้อมูล 7 ชุดที่ใช้จัดตาราง: คาบเรียน กลุ่มเรียน การลงทะเบียน รายวิชา ครู ครูที่สอนแต่ละวิชา ห้องเรียน</li>
              <li>รายชื่อนักเรียน และรายชื่อฝ่ายวิชาการ</li>
              <li>ตารางเรียนปัจจุบัน (เก็บไว้ดูอย่างเดียว ไม่นำกลับเข้า)</li>
            </ul>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void run('xlsx', () => api.backup('xlsx'))}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" /> {busy === 'xlsx' ? 'กำลังสร้างไฟล์…' : 'ดาวน์โหลดเป็น Excel (ไฟล์เดียว)'}
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void run('zip', () => api.backup('zip'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileText className="h-4 w-4" /> {busy === 'zip' ? 'กำลังสร้างไฟล์…' : 'ดาวน์โหลดเป็น CSV (.zip)'}
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void run('now', async () => { await api.backupNow(); await load(); }, 'สำรองเก็บไว้ในระบบแล้ว (Excel + CSV)')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> {busy === 'now' ? 'กำลังสำรอง…' : 'สำรองเก็บไว้ในระบบตอนนี้'}
          </button>
        </div>
        <p className="mt-3 text-xs text-slate-500">ไฟล์มีรายชื่อบุคคล เก็บไว้ในที่ปลอดภัยและอย่าส่งต่อ · ทุกครั้งที่สำรองจะถูกบันทึกใน Log การใช้งาน</p>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-indigo-700" />
            <div>
              <h2 className="font-bold text-slate-900">สำรองข้อมูลอัตโนมัติ · วันละ 2 รอบ</h2>
              <p className="mt-1 text-sm text-slate-600">
                รอบที่ 1 เวลา {hh(rounds[0] ?? 5)} น. และรอบที่ 2 เวลา {hh(rounds[1] ?? 22)} น. (หลังเลิกเรียนภาคค่ำ) · ทุกรอบได้ทั้งไฟล์ Excel และ CSV (.zip) ·
                เก็บย้อนหลัง {list ? list.schedule.keepAuto / 2 : 7} วัน ({list?.schedule.keepAuto ?? 14} รอบ) รอบเก่ากว่านั้นลบให้อัตโนมัติ
              </p>
              <p className="mt-0.5 text-xs text-slate-500">ถ้ารอบไหนพลาด (เช่น เซิร์ฟเวอร์ปิดอยู่) ระบบจะสำรองรอบนั้นให้ตอนเปิดหน้านี้</p>
            </div>
          </div>
          <button type="button" disabled={loading} onClick={() => void load()} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> รีเฟรช
          </button>
        </div>
        {list?.autoError && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">สำรองอัตโนมัติรอบล่าสุดไม่สำเร็จ: {list.autoError}</p>}
        <BackupTable entries={autos} loading={loading && !list} empty="ยังไม่มีไฟล์สำรองอัตโนมัติ" onError={setError} label={(b) => `รอบที่ ${b.round ?? '-'}`} />
        {manuals.length > 0 && (
          <>
            <h3 className="mt-5 text-sm font-bold text-slate-800">สำรองเก็บไว้ด้วยมือ (เก็บ {list?.schedule.keepManual ?? 10} ครั้งล่าสุด)</h3>
            <BackupTable entries={manuals} loading={false} empty="" onError={setError} label={() => 'สำรองด้วยมือ'} />
          </>
        )}
      </section>
    </div>
  );
}

function BackupTable({
  entries,
  loading,
  empty,
  onError,
  label,
}: {
  entries: BackupList['backups'];
  loading: boolean;
  empty: string;
  onError: (m: string) => void;
  label: (b: BackupList['backups'][number]) => string;
}) {
  return (
    <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-600">
          <tr>
            <th className="px-3 py-2 font-semibold">วันเวลาที่สำรอง</th>
            <th className="px-3 py-2 font-semibold">รอบ</th>
            <th className="px-3 py-2 font-semibold">ดาวน์โหลด</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((b) => (
            <tr key={b.slot} className="border-t border-slate-100">
              <td className="px-3 py-2 text-slate-800">{thDateTime(b.createdAt)}</td>
              <td className="px-3 py-2 text-slate-600">{label(b)}</td>
              <td className="px-3 py-2">
                <span className="inline-flex flex-wrap gap-1.5">
                  {[...b.files]
                    .sort((x, y) => x.format.localeCompare(y.format))
                    .map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => api.downloadBackupFile(f.id, f.fileName).catch((e) => onError(e instanceof Error ? e.message : String(e)))}
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold ${
                          f.format === 'xlsx' ? 'border-emerald-300 text-emerald-800 hover:bg-emerald-50' : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Download className="h-3.5 w-3.5" /> {f.format === 'xlsx' ? 'Excel' : 'CSV (.zip)'} · {kb(f.size)}
                      </button>
                    ))}
                </span>
              </td>
            </tr>
          ))}
          {entries.length === 0 && (
            <tr>
              <td colSpan={3} className="px-3 py-6 text-center text-slate-500">
                {loading ? 'กำลังโหลด… (ถ้ายังไม่มีไฟล์ของรอบนี้ ระบบจะสำรองให้ก่อน อาจใช้เวลาสักครู่)' : empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
