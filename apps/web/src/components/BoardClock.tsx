import { useEffect, useState } from 'react';
import type { TimeSlot } from '@ptc/shared';
import { api } from '../lib/api';

/** Which class period is running now (slot days are 1 = Monday … 7 = Sunday). */
export function currentPeriod(slots: TimeSlot[], now: Date): number | null {
  const day = now.getDay() || 7;
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const slot = slots.find((t) => (t.openDays ?? []).includes(day) && t.startTime.slice(0, 5) <= hm && hm < t.endTime.slice(0, 5));
  return slot ? slot.period : null;
}

/** The board's live line: today's date, the time and the running period, in gold figures. */
export function BoardClock({ profile }: { profile: string }) {
  const [now, setNow] = useState(() => new Date());
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    api.scheduleLatest(profile).then((w) => setSlots(w.context.timeSlots), () => undefined);
    return () => clearInterval(t);
  }, [profile]);
  const period = currentPeriod(slots, now);
  const date = now.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
  const time = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  return (
    <div
      className="flex items-center gap-3 rounded-md bg-board-800 px-3 dark:ring-1 dark:ring-white/15 py-1.5 font-board text-xs text-white/70 tabular-nums"
      role="timer"
      aria-label={`${date} เวลา ${time}${period ? ` คาบที่ ${period}` : ''}`}
    >
      <span className="hidden sm:inline">{date}</span>
      <span className="text-sm font-semibold tracking-wide text-gold-400">{time}</span>
      <span className="border-l border-white/15 pl-3">
        {period ? (
          <>
            คาบที่ <span className="text-sm font-semibold text-gold-400">{period}</span>
          </>
        ) : (
          'นอกคาบเรียน'
        )}
      </span>
    </div>
  );
}
