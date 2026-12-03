import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Download, Monitor, Smartphone } from 'lucide-react';
import { canPromptInstall, detectPlatform, isInstalled, onInstallChange, promptInstall, type Platform } from '../lib/install';

const STEPS: Record<Platform, { title: string; icon: typeof Monitor; steps: string[] }> = {
  ios: {
    title: 'iPhone / iPad (Safari)',
    icon: Smartphone,
    steps: [
      'เปิดเว็บนี้ด้วย Safari',
      'แตะปุ่ม "แชร์" (สี่เหลี่ยมมีลูกศรชี้ขึ้น) ที่แถบด้านล่างหรือด้านบน',
      'เลื่อนลงแล้วแตะ "เพิ่มไปยังหน้าจอโฮม" (Add to Home Screen)',
      'แตะ "เพิ่ม" — ไอคอน "ตารางเรียน PTC" จะอยู่บนหน้าจอโฮม',
    ],
  },
  android: {
    title: 'โทรศัพท์ Android (Chrome)',
    icon: Smartphone,
    steps: [
      'เปิดเว็บนี้ด้วย Chrome',
      'กดปุ่ม "ติดตั้งแอป" ด้านบน หรือแตะเมนู ⋮ มุมขวาบน',
      'เลือก "ติดตั้งแอป" หรือ "เพิ่มลงในหน้าจอหลัก"',
      'กด "ติดตั้ง" — ไอคอนจะอยู่บนหน้าจอหลักและในรายการแอป',
    ],
  },
  desktop: {
    title: 'คอมพิวเตอร์ (Chrome / Edge)',
    icon: Monitor,
    steps: [
      'เปิดเว็บนี้ด้วย Google Chrome หรือ Microsoft Edge',
      'กดปุ่ม "ติดตั้งแอป" ด้านบน หรือคลิกไอคอนติดตั้ง (จอมีลูกศร) ท้ายช่องที่อยู่เว็บ',
      'ถ้าไม่เห็นไอคอน: เมนู ⋮ หรือ … → "บันทึกและแชร์" / "แอป" → "ติดตั้งหน้านี้เป็นแอป"',
      'กด "ติดตั้ง" — มีไอคอนบนเดสก์ท็อป / เมนู Start เปิดเป็นหน้าต่างของตัวเอง',
    ],
  },
};

/** "เพิ่มไปหน้าเดสก์ท็อปหรือโทรศัพท์": install the site as an app, with steps for each kind of device. */
export function InstallAppPage() {
  const [, setTick] = useState(0);
  const [msg, setMsg] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => onInstallChange(() => setTick((t) => t + 1)), []);
  const platform = detectPlatform();
  const installed = isInstalled();
  const canPrompt = canPromptInstall();
  const url = window.location.origin;
  const order: Platform[] = [platform, ...(['ios', 'android', 'desktop'] as Platform[]).filter((p) => p !== platform)];

  const install = async () => {
    setMsg('');
    const ok = await promptInstall();
    setMsg(ok ? 'ติดตั้งแล้ว — เปิดจากไอคอน "ตารางเรียน PTC" บนเดสก์ท็อปหรือหน้าจอโทรศัพท์ได้เลย' : 'ยกเลิกการติดตั้ง — กดปุ่มอีกครั้งเมื่อพร้อม');
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">เพิ่มไปหน้าเดสก์ท็อปหรือโทรศัพท์</h1>
        <p className="mt-1 text-sm text-slate-500">ติดตั้งระบบตารางเรียนเป็นแอป มีไอคอนให้กดเปิดได้ทันทีจากเดสก์ท็อปหรือหน้าจอโทรศัพท์ ข้อมูลเป็นปัจจุบันเสมอ</p>
      </div>

      <section className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
        <img src="/icon-192.png" alt="" width={72} height={72} className="h-18 w-18 shrink-0 rounded-2xl shadow" />
        <div className="min-w-0 flex-1">
          <div className="font-bold text-slate-900">ตารางเรียน PTC</div>
          <div className="text-sm text-slate-500">วิทยาลัยการอาชีพโพนทอง · PTC Smart Schedule V4</div>
          {installed ? (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800">
              <CheckCircle2 className="h-4 w-4" /> ติดตั้งในเครื่องนี้แล้ว
            </div>
          ) : canPrompt ? (
            <button type="button" onClick={() => void install()} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800">
              <Download className="h-4 w-4" /> ติดตั้งแอป
            </button>
          ) : (
            <p className="mt-2 text-sm text-slate-600">
              {platform === 'ios' ? 'บน iPhone / iPad ให้เพิ่มจากปุ่ม "แชร์" ของ Safari ตามขั้นตอนด้านล่าง' : 'เบราว์เซอร์นี้ยังไม่มีปุ่มติดตั้งอัตโนมัติ — ทำตามขั้นตอนด้านล่าง หรือเปิดด้วย Chrome / Edge'}
            </p>
          )}
          {msg && <p className="mt-2 text-sm text-slate-700">{msg}</p>}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        {order.map((p) => {
          const s = STEPS[p];
          const Icon = s.icon;
          return (
            <section key={p} className={`rounded-xl border bg-white p-4 ${p === platform ? 'border-indigo-300 ring-1 ring-indigo-200' : 'border-slate-200'}`}>
              <h2 className="flex items-center gap-2 font-bold text-slate-900">
                <Icon className="h-4 w-4 text-indigo-700" /> {s.title}
              </h2>
              {p === platform && <div className="mt-1 text-xs font-medium text-indigo-700">อุปกรณ์ที่ใช้อยู่ตอนนี้</div>}
              <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
                {s.steps.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ol>
            </section>
          );
        })}
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <div className="font-semibold text-slate-800">ติดตั้งบนเครื่องอื่น</div>
        <p className="mt-1 text-slate-600">เปิดที่อยู่นี้บนโทรศัพท์หรือคอมพิวเตอร์เครื่องนั้น แล้วทำตามขั้นตอนของอุปกรณ์</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code className="rounded bg-slate-100 px-2 py-1 text-slate-800">{url}</code>
          <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
            <Copy className="h-3.5 w-3.5" /> {copied ? 'คัดลอกแล้ว' : 'คัดลอก'}
          </button>
        </div>
      </section>
    </div>
  );
}
