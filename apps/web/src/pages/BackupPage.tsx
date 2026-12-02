import { useState } from 'react';
import { Archive, FileSpreadsheet, FileText } from 'lucide-react';
import { api } from '../lib/api';

/** Back up everything (7 data sets, student / ฝ่ายวิชาการ lists, the current timetable) as Excel or a .zip of CSV files. */
export function BackupPage() {
  const [busy, setBusy] = useState<'' | 'xlsx' | 'zip'>('');
  const [error, setError] = useState('');
  const backup = async (format: 'xlsx' | 'zip') => {
    setBusy(format);
    setError('');
    try {
      await api.backup(format);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">สำรองข้อมูล</h1>
        <p className="text-sm text-slate-500">ดาวน์โหลดข้อมูลทั้งหมดในระบบเก็บไว้ · ไฟล์ Excel สำรองนำกลับเข้าระบบได้ที่หน้า "นำเข้าข้อมูล" ด้วยปุ่ม "นำเข้าไฟล์ Excel"</p>
      </div>

      {error && <div className="anim-alert rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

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
            onClick={() => void backup('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" /> {busy === 'xlsx' ? 'กำลังสร้างไฟล์…' : 'สำรองเป็น Excel (ไฟล์เดียว)'}
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void backup('zip')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileText className="h-4 w-4" /> {busy === 'zip' ? 'กำลังสร้างไฟล์…' : 'สำรองเป็น CSV (.zip)'}
          </button>
        </div>
        <p className="mt-3 text-xs text-slate-500">ไฟล์มีรายชื่อบุคคล เก็บไว้ในที่ปลอดภัยและอย่าส่งต่อ · ทุกครั้งที่สำรองจะถูกบันทึกใน Log การใช้งาน</p>
      </section>
    </div>
  );
}
