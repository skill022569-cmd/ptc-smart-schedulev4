import { useState } from 'react';
import { Download, FileLock2, ShieldOff } from 'lucide-react';
import { api } from '../lib/api';

export const POLICY_VERSION = 'PDPA-2569-v2';

/** The notice itself, shared by this page and the consent dialog. */
export const NOTICE: Array<{ title: string; body: string[] }> = [
  {
    title: 'ผู้ควบคุมข้อมูล',
    body: ['วิทยาลัยการอาชีพโพนทอง เป็นผู้ควบคุมข้อมูลส่วนบุคคลในระบบจัดตารางเรียนนี้ ตามพระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562'],
  },
  {
    title: 'ข้อมูลที่ระบบเก็บ',
    body: [
      'บัญชีผู้ใช้: ชื่อผู้ใช้ บทบาท เวลาเข้าใช้ล่าสุด และรหัสผ่านซึ่งเก็บแบบแฮช (ไม่มีใครอ่านรหัสผ่านจริงได้)',
      'ข้อมูลการสอน: ชื่อ-นามสกุล ตำแหน่ง แผนก วิชาที่สอน ตารางสอน ภาระสอน และเวลาที่ไม่สะดวกสอน',
      'โปรไฟล์ที่บุคลากรกรอกเอง: ชื่อเล่น อีเมล การศึกษา ประวัติการทำงาน ความเชี่ยวชาญ',
      'ข้อมูลส่วนตัว (เฉพาะผู้ดูแลระบบ): เบอร์โทร ที่อยู่ วันเกิด วันเริ่มงาน ผู้ติดต่อฉุกเฉิน — เข้ารหัสก่อนบันทึก',
      'คำขอและการแจ้งลา พร้อมเหตุผลที่ครูกรอก และประวัติการแก้ไขตาราง',
    ],
  },
  {
    title: 'ใช้เพื่ออะไร',
    body: ['จัดตารางเรียนการสอนและปรับตารางรายสัปดาห์', 'ประสานงานภายในวิทยาลัยและติดต่อกรณีฉุกเฉิน', 'ตรวจสอบย้อนหลังว่าใครแก้ไขตารางหรือเปิดดูข้อมูลส่วนตัว'],
  },
  {
    title: 'ใครเห็นข้อมูล',
    body: [
      'ตารางสอนและรายชื่อบุคลากร: ผู้ใช้ภายในวิทยาลัยตามบทบาท',
      'ข้อมูลส่วนตัว: เฉพาะบัญชีผู้ดูแลระบบที่เข้าสู่ระบบ ในรายการจะแสดงแบบปิดบังบางส่วน และทุกครั้งที่เปิดดูหรือแก้ไขจะถูกบันทึก',
      'ระบบไม่ขายหรือส่งต่อข้อมูลให้บุคคลภายนอก',
    ],
  },
  {
    title: 'เก็บนานเท่าไร',
    body: ['เก็บเท่าที่จำเป็นต่อการปฏิบัติงานของวิทยาลัย เมื่อหมดความจำเป็นผู้ดูแลระบบจะลบหรือทำให้ไม่สามารถระบุตัวตนได้'],
  },
  {
    title: 'สิทธิ์ของเจ้าของข้อมูล',
    body: [
      'ขอเข้าถึงและขอรับสำเนาข้อมูลของตน (ปุ่ม "ดาวน์โหลดข้อมูลของฉัน" ด้านล่าง)',
      'ขอแก้ไขข้อมูลให้ถูกต้อง ขอลบ ขอระงับ หรือคัดค้านการใช้ข้อมูล',
      'ถอนความยินยอมเมื่อใดก็ได้ (ปุ่ม "ถอนความยินยอม" ด้านล่าง) — การถอนไม่กระทบสิ่งที่ทำไปก่อนหน้า',
      'ร้องเรียนต่อสำนักงานคณะกรรมการคุ้มครองข้อมูลส่วนบุคคล (สคส.) หากเห็นว่าข้อมูลถูกใช้ไม่ถูกต้อง',
    ],
  },
  {
    title: 'ติดต่อ',
    body: ['ส่งเรื่องผ่านเมนู "แจ้งปัญหา / ขอลา" หรือติดต่อผู้ดูแลระบบของวิทยาลัยโดยตรง'],
  },
];

export function NoticeSections({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'space-y-3' : 'space-y-5'}>
      {NOTICE.map((sec) => (
        <section key={sec.title}>
          <h2 className={`font-bold text-slate-900 ${compact ? 'text-sm' : 'text-base'}`}>{sec.title}</h2>
          <ul className={`mt-1 list-disc space-y-0.5 pl-5 text-slate-700 ${compact ? 'text-xs' : 'text-sm'}`}>
            {sec.body.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Privacy notice for everyone, plus the data-subject buttons for a signed-in account. */
export function PrivacyPage({ signedIn, onWithdrawn }: { signedIn: boolean; onWithdrawn: () => void }) {
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);

  const download = async () => {
    setErr('');
    setBusy(true);
    try {
      const data = await api.myData();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `ข้อมูลของฉัน-${new Date().toISOString().slice(0, 10)}.json` });
      a.click();
      URL.revokeObjectURL(url);
      setMsg('ดาวน์โหลดข้อมูลของคุณแล้ว');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const withdraw = async () => {
    setBusy(true);
    try {
      await api.withdrawConsent();
      onWithdrawn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <FileLock2 className="h-6 w-6 text-indigo-700" /> นโยบายความเป็นส่วนตัว (PDPA)
        </h1>
        <p className="mt-1 text-sm text-slate-500">ฉบับ {POLICY_VERSION} · ระบบจัดตารางเรียน วิทยาลัยการอาชีพโพนทอง</p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <NoticeSections />
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold text-slate-900">ใช้สิทธิ์ของคุณ</h2>
        {!signedIn ? (
          <p className="mt-1 text-sm text-slate-600">เข้าสู่ระบบก่อน จึงดาวน์โหลดข้อมูลของตนหรือถอนความยินยอมได้</p>
        ) : (
          <>
            {msg && !err && <div className="anim-alert mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ {msg}</div>}
            {err && <div className="anim-alert mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void download()} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
                <Download className="h-4 w-4" /> ดาวน์โหลดข้อมูลของฉัน
              </button>
              {confirmWithdraw ? (
                <span className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-sm text-rose-800">
                  ถอนแล้วจะออกจากระบบ และต้องยินยอมใหม่จึงใช้งานต่อได้
                  <button type="button" disabled={busy} onClick={() => void withdraw()} className="rounded bg-rose-600 px-2 py-1 text-xs font-semibold text-white hover:bg-rose-700">
                    ยืนยันถอน
                  </button>
                  <button type="button" onClick={() => setConfirmWithdraw(false)} className="text-xs underline">
                    ยกเลิก
                  </button>
                </span>
              ) : (
                <button type="button" onClick={() => setConfirmWithdraw(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50">
                  <ShieldOff className="h-4 w-4" /> ถอนความยินยอม
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
