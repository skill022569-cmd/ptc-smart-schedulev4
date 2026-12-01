import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { ArrowRightLeft, Inbox, Link2, Lock, MoveRight, Redo2, RefreshCw, Scissors, Undo2, Unlock, X } from 'lucide-react';
import { DAY_NAMES_TH, learningKindOf, planCellActions, type AccountRole, type LearningKind, type ScheduleItem } from '@ptc/shared';
import { KIND_CARD, KindBadge, KindLegend } from '../components/LearningKind';
import { PageSkeleton } from '../components/PageSkeleton';
import { api, type ItemChange } from '../lib/api';
import type { ScheduleWorkspacePayload } from '../types/ui';

type View = 'group' | 'teacher' | 'room';
interface HistoryEntry {
  label: string;
  before: ItemChange[];
  after: ItemChange[];
  at: Date;
}

const DAY_SHORT: Record<number, string> = { 1: 'จ.', 2: 'อ.', 3: 'พ.', 4: 'พฤ.', 5: 'ศ.', 6: 'ส.', 7: 'อา.' };
const posOf = (i: ScheduleItem): ItemChange => ({
  itemId: i.id,
  dayOfWeek: i.dayOfWeek,
  startPeriod: i.startPeriod,
  status: i.status === 'unplaced_tray' ? 'unplaced_tray' : 'scheduled',
});

function Card({
  dragId,
  item,
  title,
  lines,
  kind,
  part,
  state,
  hint,
  editable,
  onClick,
}: {
  dragId: string;
  item: ScheduleItem;
  title: string;
  lines: string[];
  kind: LearningKind;
  /** "k/n" when the subject's weekly periods are cut into n pieces. */
  part?: string;
  state: 'selected' | 'swap' | 'blocked' | 'normal';
  hint?: string;
  editable: boolean;
  onClick: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { itemId: item.id },
    disabled: !editable || Boolean(item.isLocked),
  });
  const ring =
    state === 'selected'
      ? 'ring-2 ring-indigo-600 border-indigo-600'
      : state === 'swap'
        ? 'ring-2 ring-sky-500 border-sky-400 bg-sky-100'
        : state === 'blocked'
          ? 'opacity-45'
          : '';
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role="button"
      tabIndex={0}
      title={hint}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      className={`relative flex min-h-16 flex-1 flex-col items-center justify-center rounded-md border px-2 py-1.5 text-center text-[11px] leading-snug shadow-xs lift ${KIND_CARD[kind]} ${ring} ${
        editable && !item.isLocked ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      } ${isDragging ? 'opacity-40' : ''}`}
    >
      {item.isLocked && <Lock className="absolute right-1 top-1 h-3 w-3 text-gold-600" aria-label="ล็อกไว้" />}
      {part && (
        <span className="absolute left-1 top-1 rounded bg-white/85 px-1 text-[10px] font-bold text-indigo-800" title={`ช่วงที่ ${part} ของวิชานี้ในสัปดาห์`}>
          {part}
        </span>
      )}
      <KindBadge kind={kind} />
      <div className="font-semibold text-slate-800">{title}</div>
      {lines.map((l) => (
        <div key={l} className="text-slate-500">
          {l}
        </div>
      ))}
    </div>
  );
}

function Cell({
  id,
  span = 1,
  tone,
  hint,
  onClick,
  children,
}: {
  id: string;
  span?: number;
  tone: 'move' | 'blocked' | 'lunch' | 'none';
  hint?: string;
  onClick?: () => void;
  children?: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const bg =
    tone === 'move'
      ? 'bg-emerald-50 hover:bg-emerald-100 cursor-pointer anim-glow'
      : tone === 'blocked'
        ? 'bg-slate-100'
        : tone === 'lunch'
          ? 'bg-[repeating-linear-gradient(45deg,#fef9e7,#fef9e7_6px,#fdf2d0_6px,#fdf2d0_12px)]'
          : 'bg-white';
  return (
    <td
      ref={setNodeRef}
      colSpan={span}
      title={hint}
      onClick={onClick}
      className={`h-20 min-w-32 border border-slate-200 p-1 align-top transition ${bg} ${isOver ? 'ring-2 ring-inset ring-indigo-500' : ''}`}
    >
      <div className="flex h-full flex-col gap-1">
        {children}
        {tone === 'move' && !children && <div className="pt-5 text-center text-[11px] font-semibold text-emerald-700">ย้ายมาที่นี่</div>}
      </div>
    </td>
  );
}

function Tray({ children, active }: { children: React.ReactNode; active: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: 'tray' });
  return (
    <div
      ref={setNodeRef}
      className={`min-h-24 space-y-1.5 rounded-lg border-2 border-dashed p-2 transition ${
        isOver ? 'border-gold-500 bg-gold-100' : active ? 'border-indigo-300 bg-indigo-50/50' : 'border-slate-200 bg-slate-50'
      }`}
    >
      {children}
    </div>
  );
}

export function WorkspacePage({ profile, role }: { profile: string; role: AccountRole }) {
  const canEdit = role === 'admin' || role === 'scheduler';
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const [data, setData] = useState<ScheduleWorkspacePayload | null>(() => api.getCachedScheduleLatest(profile));
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(0);
  const [dragging, setDragging] = useState<string | null>(null);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [view, setView] = useState<View>(role === 'teacher' ? 'teacher' : 'group');
  const [targetId, setTargetId] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [pos, setPos] = useState(0);

  const load = async (force = false) => {
    setErr('');
    try {
      setData(await api.scheduleLatest(profile, force));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'โหลดตารางไม่สำเร็จ');
    }
  };
  useEffect(() => {
    void load();
  }, [profile]);

  const ctx = data?.context;
  const maps = useMemo(() => {
    if (!ctx) return null;
    const gByOff = new Map<string, string[]>();
    for (const og of ctx.offeringGroups) gByOff.set(og.offeringId, [...(gByOff.get(og.offeringId) ?? []), og.groupId]);
    const tByItem = new Map<string, string[]>();
    for (const it of ctx.itemTeachers) tByItem.set(it.itemId, [...(tByItem.get(it.itemId) ?? []), it.staffId]);
    return {
      gByOff,
      tByItem,
      off: new Map(ctx.offerings.map((o) => [o.id, o])),
      subj: new Map(ctx.subjects.map((s) => [s.id, s])),
      staff: new Map(ctx.staff.map((s) => [s.id, s])),
      room: new Map(ctx.rooms.map((r) => [r.id, r])),
      group: new Map(ctx.studentGroups.map((g) => [g.id, g])),
    };
  }, [ctx]);

  const targets = useMemo(() => {
    if (!ctx) return [];
    if (view === 'teacher') return ctx.staff.map((s) => ({ id: s.id, label: s.fullName }));
    if (view === 'room') return ctx.rooms.map((r) => ({ id: r.id, label: `ห้อง ${r.roomCode}` }));
    return ctx.studentGroups.map((g) => ({ id: g.id, label: `${g.groupCode} (${g.level})` }));
  }, [ctx, view]);
  const target = targets.some((t) => t.id === targetId) ? targetId : (targets[0]?.id ?? '');

  const plan = useMemo(() => (ctx && selectedId ? planCellActions(ctx, selectedId) : null), [ctx, selectedId]);

  if (!data || !ctx || !maps) {
    return err ? (
      <div className="rounded-xl border border-rose-200 bg-white p-6 text-center text-sm text-rose-700">
        {err}
        <button type="button" onClick={() => void load(true)} className="ml-3 underline">
          ลองใหม่
        </button>
      </div>
    ) : (
      <PageSkeleton cards={2} />
    );
  }

  const versionId = data.version?.id;
  const inView = (i: ScheduleItem) =>
    view === 'group'
      ? (maps.gByOff.get(i.offeringId) ?? []).includes(target)
      : view === 'teacher'
        ? (maps.tByItem.get(i.id) ?? []).includes(target)
        : i.roomId === target;
  const subjectOf = (i: ScheduleItem) => maps.subj.get(maps.off.get(i.offeringId)?.subjectId ?? '');
  const kindOf = (i: ScheduleItem) => learningKindOf(subjectOf(i), maps.off.get(i.offeringId), i.segmentIndex);
  const teachersOf = (i: ScheduleItem) => (maps.tByItem.get(i.id) ?? []).map((t) => maps.staff.get(t)?.fullName ?? '').join(', ');
  const groupsOf = (i: ScheduleItem) => (maps.gByOff.get(i.offeringId) ?? []).map((g) => maps.group.get(g)?.groupCode ?? '').join(', ');
  const roomOf = (i: ScheduleItem) => (i.roomId ? `ห้อง ${maps.room.get(i.roomId)?.roomCode ?? ''}` : 'ไม่ระบุห้อง');
  const linesOf = (i: ScheduleItem) =>
    [view !== 'teacher' ? teachersOf(i) : '', view !== 'group' ? groupsOf(i) : '', view !== 'room' ? roomOf(i) : ''].filter(Boolean);
  const slotText = (day: number | null, p: number | null, d = 1) =>
    day && p ? `${DAY_NAMES_TH[day]} คาบ ${p}${d > 1 ? `–${p + d - 1}` : ''}` : 'ถาดรอจัด';

  const placed = ctx.items.filter((i) => i.status === 'scheduled' && i.dayOfWeek != null && i.startPeriod != null && inView(i));
  /**
   * One table cell per class block: a class lasting several periods gets one merged cell, unless another
   * class in this view starts inside it (then it is cut at that period so nothing is hidden).
   */
  const blocksOf = (day: number) => {
    const ps = periods.map((t) => t.period);
    const onDay = placed.filter((i) => i.dayOfWeek === day);
    const blocks: Array<{ period: number; span: number; here: ScheduleItem[] }> = [];
    for (let k = 0; k < ps.length; ) {
      const period = ps[k]!;
      const want = Math.max(1, ...onDay.filter((i) => i.startPeriod === period).map((i) => i.duration));
      let span = 1;
      while (span < want && ps[k + span] === period + span && !onDay.some((i) => i.startPeriod === period + span)) span++;
      blocks.push({ period, span, here: onDay.filter((i) => i.startPeriod! <= period && period < i.startPeriod! + i.duration) });
      k += span;
    }
    return blocks;
  };
  const tray = ctx.items.filter((i) => i.status === 'unplaced_tray');
  const trayHere = tray.filter(inView);
  const days = [...new Set(ctx.timeSlots.flatMap((t) => t.openDays ?? []))].sort((a, b) => a - b);
  const periods = [...ctx.timeSlots].sort((a, b) => a.period - b.period);
  const lunch = view === 'group' ? maps.group.get(target)?.lunchPeriod : undefined;
  const selected = selectedId ? (ctx.items.find((i) => i.id === selectedId) ?? null) : null;
  const moveAt = new Map((plan?.moves ?? []).map((m) => [`${m.day}:${m.period}`, m]));
  const swapWith = new Map((plan?.swaps ?? []).map((s) => [s.otherItemId, s]));

  /** Show the change at once, then save in the background (saves run one after another). */
  const applyLocal = (changes: Array<Partial<ScheduleItem> & { itemId: string }>) => {
    const byId = new Map(changes.map((c) => [c.itemId, c]));
    setData((d) =>
      d && {
        ...d,
        context: {
          ...d.context,
          items: d.context.items.map((i) => {
            const c = byId.get(i.id);
            if (!c) return i;
            const { itemId: _id, ...patch } = c;
            return { ...i, ...patch };
          }),
        },
      },
    );
  };
  const save = (send: () => Promise<unknown>, onFail?: () => void) => {
    setSaving((n) => n + 1);
    saveQueue.current = saveQueue.current
      .then(send)
      .catch(async (e) => {
        setErr(`${e instanceof Error ? e.message : String(e)} — โหลดตารางล่าสุดจากเซิร์ฟเวอร์แล้ว`);
        onFail?.();
        await load(true);
      })
      .finally(() => setSaving((n) => n - 1));
  };
  const apply = (label: string, before: ItemChange[], after: ItemChange[], record = true) => {
    if (!versionId) return;
    setErr('');
    applyLocal(after);
    if (record) {
      setHistory((h) => [...h.slice(0, pos), { label, before, after, at: new Date() }]);
      setPos(pos + 1);
    }
    setMsg(label);
    setSelectedId(null);
    // A failed save is rolled back by the reload; drop its history entry so undo stays truthful.
    save(() => api.moveItems(versionId, after), record ? () => {
      setHistory((h) => h.slice(0, -1));
      setPos((p) => Math.max(0, p - 1));
    } : undefined);
  };

  const moveTo = (item: ScheduleItem, day: number, period: number) => {
    const opt = moveAt.get(`${day}:${period}`);
    if (selectedId !== item.id) return;
    if (!opt?.ok) {
      setErr(opt?.reason ?? 'ย้ายไปช่องนี้ไม่ได้');
      return;
    }
    apply(
      `ย้าย ${subjectOf(item)?.subjectCode ?? ''} (${groupsOf(item)}) จาก ${slotText(item.dayOfWeek, item.startPeriod, item.duration)} → ${slotText(day, period, item.duration)}`,
      [posOf(item)],
      [{ itemId: item.id, dayOfWeek: day, startPeriod: period, status: 'scheduled' }],
    );
  };
  const swap = (a: ScheduleItem, b: ScheduleItem) =>
    apply(
      `สลับ ${subjectOf(a)?.subjectCode ?? ''} (${slotText(a.dayOfWeek, a.startPeriod)}) ⇄ ${subjectOf(b)?.subjectCode ?? ''} (${slotText(b.dayOfWeek, b.startPeriod)})`,
      [posOf(a), posOf(b)],
      [
        { itemId: a.id, dayOfWeek: b.dayOfWeek, startPeriod: b.startPeriod, status: 'scheduled' },
        { itemId: b.id, dayOfWeek: a.dayOfWeek, startPeriod: a.startPeriod, status: 'scheduled' },
      ],
    );
  const toTray = (item: ScheduleItem) =>
    apply(
      `นำ ${subjectOf(item)?.subjectCode ?? ''} (${groupsOf(item)}) ออกจาก ${slotText(item.dayOfWeek, item.startPeriod, item.duration)} ไปไว้ที่ถาดรอจัด`,
      [posOf(item)],
      [{ itemId: item.id, dayOfWeek: null, startPeriod: null, status: 'unplaced_tray' }],
    );
  const undo = () => {
    const e = history[pos - 1];
    if (!e) return;
    setPos(pos - 1);
    apply(`ย้อนกลับ: ${e.label}`, [], e.before, false);
  };
  const redo = () => {
    const e = history[pos];
    if (!e) return;
    setPos(pos + 1);
    apply(`ทำซ้ำ: ${e.label}`, [], e.after, false);
  };
  const toggleLock = (item: ScheduleItem) => {
    if (!versionId) return;
    const isLocked = !item.isLocked;
    applyLocal([{ itemId: item.id, isLocked }]);
    setMsg(isLocked ? 'ล็อกคาบแล้ว (ย้าย/สลับไม่ได้)' : 'ปลดล็อกคาบแล้ว');
    save(() => api.moveItem(versionId, item.id, { isLocked }));
  };

  const onCardClick = (item: ScheduleItem) => {
    setErr('');
    const s = selected && swapWith.get(item.id);
    if (canEdit && selected && s) {
      if (s.ok) swap(selected, item);
      else setErr(s.reason ?? 'สลับไม่ได้');
      return;
    }
    setSelectedId(selectedId === item.id ? null : item.id);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const itemId = (e.active.data.current as { itemId?: string } | undefined)?.itemId;
    const item = itemId ? ctx.items.find((i) => i.id === itemId) : undefined;
    if (!item || !e.over) return;
    const over = String(e.over.id);
    if (over === 'tray') {
      if (item.status !== 'unplaced_tray') toTray(item);
      return;
    }
    const [, d, p] = over.split(':');
    moveTo(item, Number(d), Number(p));
  };

  const cardState = (i: ScheduleItem): { state: 'selected' | 'swap' | 'blocked' | 'normal'; hint?: string } => {
    if (i.id === selectedId) return { state: 'selected' };
    const s = swapWith.get(i.id);
    if (!selected || !s) return { state: 'normal', hint: i.isLocked ? 'คาบนี้ถูกล็อก' : undefined };
    return s.ok ? { state: 'swap', hint: 'คลิกเพื่อสลับคาบกัน' } : { state: 'blocked', hint: s.reason };
  };

  // ---- split a block into whole periods / join it with the next piece ----
  const partOf = (i: ScheduleItem) => {
    const n = maps.off.get(i.offeringId)?.splitPattern?.length ?? 1;
    return n > 1 ? `${i.segmentIndex + 1}/${n}` : undefined;
  };
  /** Every way to cut `d` periods into 2+ whole pieces (in order); long blocks get the two-piece cuts and all-singles. */
  const cutsOf = (d: number): number[][] => {
    if (d > 4) return [...Array.from({ length: d - 1 }, (_, k) => [k + 1, d - k - 1]), Array(d).fill(1)];
    const out: number[][] = [];
    const walk = (left: number, acc: number[]) => {
      if (left === 0) return void (acc.length >= 2 && out.push(acc));
      for (let k = 1; k <= left; k++) walk(left - k, [...acc, k]);
    };
    walk(d, []);
    return out.sort((a, b) => a.length - b.length);
  };
  const nextPiece = (i: ScheduleItem) =>
    ctx.items.find((x) => x.offeringId === i.offeringId && x.segmentIndex === i.segmentIndex + 1 && x.subgroupId === i.subgroupId);
  const canJoin = (i: ScheduleItem) => {
    const n = nextPiece(i);
    return !!n && i.status === 'scheduled' && n.status === 'scheduled' && n.dayOfWeek === i.dayOfWeek && n.startPeriod === i.startPeriod! + i.duration && n.roomId === i.roomId;
  };
  const reshape = (doing: string, send: () => Promise<{ label: string }>) => {
    setErr('');
    setMsg(doing);
    setSelectedId(null);
    save(async () => {
      const r = await send();
      // Piece ids change, so the move history no longer points at real classes.
      setHistory([]);
      setPos(0);
      await load(true);
      setMsg(`${r.label}แล้ว — ครั้งหน้าที่จัดตารางอัตโนมัติจะใช้การแบ่งนี้ด้วย`);
    });
  };

  const okMoves = (plan?.moves ?? []).filter((m) => m.ok);
  const okSwaps = (plan?.swaps ?? []).filter((s) => s.ok);
  const blocked = [...(plan?.swaps ?? []).filter((s) => !s.ok)];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">จัดการตารางเรียน</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            {canEdit
              ? 'คลิกคาบเรียน 1 ครั้ง ระบบจะหาช่องที่ย้ายได้ (สีเขียว) และคาบที่สลับกันได้ (กรอบสีฟ้า) ให้ทันที แล้วคลิกอีกครั้งเพื่อย้ายหรือสลับ ระบบไม่ยอมให้ตารางชนกันเด็ดขาด'
              : 'โหมดดูอย่างเดียว: บัญชีของคุณดูตารางได้แต่แก้ไขไม่ได้ (ผู้ดูแลระบบและผู้จัดตารางเท่านั้นที่แก้ไขได้)'}
          </p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <span className={`text-xs ${saving ? 'text-gold-600' : 'text-emerald-700'}`} aria-live="polite">
              {saving ? 'กำลังบันทึก…' : history.length > 0 ? 'บันทึกแล้ว ✓' : ''}
            </span>
            <button
              type="button"
              disabled={pos === 0}
              onClick={undo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-40"
            >
              <Undo2 className="h-4 w-4" /> ย้อนกลับ
            </button>
            <button
              type="button"
              disabled={pos >= history.length}
              onClick={redo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-40"
            >
              <Redo2 className="h-4 w-4" /> ทำซ้ำ
            </button>
            <button
              type="button"
              onClick={() => void load(true)}
              className="rounded-lg border border-slate-300 bg-white p-2 hover:bg-slate-50"
              aria-label="โหลดใหม่"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
        <div className="flex rounded-lg bg-slate-100 p-1">
          {(
            [
              ['group', 'ตามกลุ่มเรียน'],
              ['teacher', 'ตามครู'],
              ['room', 'ตามห้องเรียน'],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === v ? 'bg-white text-indigo-800 shadow-xs' : 'text-slate-600'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          value={target}
          onChange={(e) => {
            setTargetId(e.target.value);
            setSelectedId(null);
          }}
          className="min-w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium"
          aria-label="เลือกตารางที่จะดู"
        >
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex flex-wrap gap-3 px-2 text-xs text-slate-600">
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm border border-emerald-300 bg-emerald-100" /> ย้ายไปได้</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm ring-2 ring-sky-500" /> สลับได้</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-slate-200" /> ทำไม่ได้ (ชี้เพื่อดูเหตุผล)</span>
          <span className="flex items-center gap-1"><Lock className="h-3 w-3 text-gold-600" /> ล็อก</span>
        </div>
      </div>

      {msg && !err && <div className="anim-alert rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">✓ {msg}</div>}
      {err && <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}

      <DndContext
        sensors={sensors}
        onDragStart={(e) => {
          const id = (e.active.data.current as { itemId: string }).itemId;
          setSelectedId(id);
          setDragging(id);
        }}
        onDragCancel={() => setDragging(null)}
        onDragEnd={(e) => {
          setDragging(null);
          onDragEnd(e);
        }}
      >
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_20rem]">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
<div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-indigo-900 text-white">
                  <th className="sticky left-0 z-10 bg-indigo-900 px-3 py-2 text-left font-semibold">วัน</th>
                  {periods.map((t) => (
                    <th key={t.period} className={`px-2 py-2 text-center font-semibold ${t.period === lunch ? 'bg-gold-500 text-indigo-950' : ''}`}>
                      คาบ {t.period}
                      <div className="text-[10px] font-normal opacity-80">
                        {t.period === lunch ? 'พักกลางวัน' : `${t.startTime.slice(0, 5)}–${t.endTime.slice(0, 5)}`}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days.map((day) => (
                  <tr key={day}>
                    <th className="sticky left-0 z-10 border border-slate-200 bg-slate-50 px-3 text-left font-bold text-slate-700">
                      {DAY_NAMES_TH[day]}
                    </th>
                    {blocksOf(day).map(({ period, span, here }) => {
                      const m = moveAt.get(`${day}:${period}`);
                      const tone = canEdit && selected && m ? (m.ok ? 'move' : 'blocked') : span === 1 && period === lunch ? 'lunch' : 'none';
                      return (
                        <Cell
                          key={period}
                          id={`cell:${day}:${period}`}
                          span={span}
                          tone={tone}
                          hint={m && !m.ok ? m.reason : undefined}
                          onClick={canEdit && selected && m?.ok ? () => moveTo(selected, day, period) : undefined}
                        >
                          {here.map((i) => {
                            const subj = subjectOf(i);
                            const { state, hint } = cardState(i);
                            return (
                              <Card
                                key={i.id}
                                dragId={`${i.id}@${day}:${period}`}
                                item={i}
                                title={`${subj?.subjectCode ?? ''} ${subj?.subjectName ?? ''}`}
                                lines={linesOf(i)}
                                kind={kindOf(i)}
                                part={partOf(i)}
                                state={state}
                                hint={hint}
                                editable={canEdit}
                                onClick={() => onCardClick(i)}
                              />
                            );
                          })}
                        </Cell>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <KindLegend />
          </div>

          <aside className="anim-stagger space-y-4">
            {selected && (
              <section className="rounded-xl border-2 border-indigo-200 bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-indigo-700">คาบที่เลือก</div>
                    <div className="font-bold text-slate-900">
                      {subjectOf(selected)?.subjectCode} {subjectOf(selected)?.subjectName}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {slotText(selected.dayOfWeek, selected.startPeriod, selected.duration)} · {groupsOf(selected)} · {teachersOf(selected)} · {roomOf(selected)}
                    </div>
                  </div>
                  <button type="button" onClick={() => setSelectedId(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="ยกเลิกการเลือก">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {canEdit && (
                  <>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => toggleLock(selected)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                      >
                        {selected.isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                        {selected.isLocked ? 'ปลดล็อก' : 'ล็อกคาบนี้'}
                      </button>
                      {selected.status !== 'unplaced_tray' && !selected.isLocked && (
                        <button
                          type="button"
                          onClick={() => toTray(selected)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                        >
                          <Inbox className="h-3.5 w-3.5" /> เอาออกไปถาดรอจัด
                        </button>
                      )}
                    </div>

                    {versionId && (selected.duration >= 2 || canJoin(selected)) && (
                      <div className="mt-4 rounded-lg border border-gold-500/60 bg-gold-100/40 p-2.5">
                        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                          <Scissors className="h-4 w-4 text-gold-600" /> แบ่งคาบ ({selected.duration} คาบติดกัน{partOf(selected) ? ` · ช่วง ${partOf(selected)}` : ''})
                        </h3>
                        {selected.duration >= 2 && (
                          <>
                            <p className="mt-0.5 text-[11px] text-slate-500">เลือกว่าจะแบ่งเป็นช่วงละกี่คาบ (คาบละ 1 ชม.) แล้วย้ายแต่ละช่วงแยกกันได้</p>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {cutsOf(selected.duration).map((sizes) => (
                                <button
                                  key={sizes.join('+')}
                                  type="button"
                                  disabled={!!selected.isLocked}
                                  onClick={() =>
                                    reshape(`กำลังแบ่ง ${subjectOf(selected)?.subjectCode ?? ''} เป็น ${sizes.join('+')} คาบ…`, () => api.splitItem(versionId, selected.id, sizes))
                                  }
                                  className="rounded-md border border-gold-500 bg-white px-2 py-1 text-xs font-semibold text-slate-800 transition hover:-translate-y-0.5 hover:bg-gold-100 disabled:opacity-40"
                                >
                                  {sizes.join(' + ')}
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                        {canJoin(selected) && (
                          <button
                            type="button"
                            disabled={!!selected.isLocked}
                            onClick={() =>
                              reshape(`กำลังรวม ${subjectOf(selected)?.subjectCode ?? ''} กับช่วงถัดไป…`, () => api.joinItem(versionId, selected.id))
                            }
                            className="mt-2 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-40"
                          >
                            <Link2 className="h-3.5 w-3.5" /> รวมกับช่วงถัดไป → {selected.duration + nextPiece(selected)!.duration} คาบติดกัน
                          </button>
                        )}
                        {selected.isLocked && <p className="mt-1 text-[11px] text-slate-500">ปลดล็อกก่อนจึงแบ่งหรือรวมได้</p>}
                      </div>
                    )}

                    <h3 className="mt-4 flex items-center gap-1.5 text-sm font-bold text-emerald-800">
                      <MoveRight className="h-4 w-4" /> ย้ายไปคาบว่าง ({okMoves.length})
                    </h3>
                    {okMoves.length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">ไม่มีคาบที่ครู กลุ่มเรียน และห้องว่างพร้อมกัน</p>
                    ) : (
                      <div className="mt-1.5 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                        {okMoves.map((m) => (
                          <button
                            key={`${m.day}:${m.period}`}
                            type="button"
                            onClick={() => moveTo(selected, m.day, m.period)}
                            className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                          >
                            {DAY_SHORT[m.day]} คาบ {m.period}
                          </button>
                        ))}
                      </div>
                    )}

                    <h3 className="mt-4 flex items-center gap-1.5 text-sm font-bold text-sky-800">
                      <ArrowRightLeft className="h-4 w-4" /> สลับกับคาบอื่น ({okSwaps.length})
                    </h3>
                    {okSwaps.length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">ไม่มีคาบที่สลับกันได้ทั้ง 2 ฝั่ง</p>
                    ) : (
                      <div className="mt-1.5 max-h-48 space-y-1 overflow-y-auto">
                        {okSwaps.map((s) => {
                          const o = ctx.items.find((i) => i.id === s.otherItemId)!;
                          return (
                            <button
                              key={s.otherItemId}
                              type="button"
                                onClick={() => swap(selected, o)}
                              className="block w-full rounded-md border border-sky-300 bg-sky-50 px-2 py-1.5 text-left text-xs hover:bg-sky-100"
                            >
                              <span className="font-semibold text-sky-900">{slotText(s.day, s.period, o.duration)}</span>
                              <span className="text-slate-600"> · {subjectOf(o)?.subjectCode} · {teachersOf(o)}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {blocked.length > 0 && (
                      <details className="mt-3 text-xs text-slate-500">
                        <summary className="cursor-pointer">ทำไมสลับกับคาบอื่นไม่ได้ ({blocked.length})</summary>
                        <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto">
                          {blocked.map((b) => (
                            <li key={b.otherItemId} className="rounded bg-slate-100 px-2 py-1">
                              {slotText(b.day, b.period)}: {b.reason}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                )}
              </section>
            )}

            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
                <Inbox className="h-4 w-4 text-indigo-700" /> ถาดคาบรอจัด ({trayHere.length}
                {tray.length !== trayHere.length ? ` จากทั้งหมด ${tray.length}` : ''})
              </h2>
              <p className="mb-2 mt-0.5 text-xs text-slate-500">
                {canEdit ? 'ลากคาบออกจากตารางมาวางที่นี่เพื่อเว้นที่ให้วิชาอื่น แล้วค่อยลากกลับลงช่องที่ว่าง' : 'คาบที่ยังไม่ได้ลงตาราง'}
              </p>
              <Tray active={Boolean(selected) && selected?.status !== 'unplaced_tray'}>
                {trayHere.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">ไม่มีคาบรอจัด</p>
                ) : (
                  trayHere.map((i) => {
                    const subj = subjectOf(i);
                    return (
                      <Card
                        key={i.id}
                        dragId={`tray:${i.id}`}
                        item={i}
                        title={`${subj?.subjectCode ?? ''} ${subj?.subjectName ?? ''}`}
                        lines={[`${i.duration} คาบ · ${groupsOf(i)}`, teachersOf(i)]}
                        kind={kindOf(i)}
                        part={partOf(i)}
                        state={i.id === selectedId ? 'selected' : 'normal'}
                        editable={canEdit}
                        onClick={() => onCardClick(i)}
                      />
                    );
                  })
                )}
              </Tray>
            </section>

            {canEdit && (
              <section className="rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="font-bold text-slate-900">ประวัติการย้าย/สลับ ({history.length})</h2>
                {history.length === 0 ? (
                  <p className="mt-1 text-xs text-slate-400">ยังไม่มีการเปลี่ยนแปลงในรอบนี้</p>
                ) : (
                  <ol className="mt-2 max-h-64 space-y-1.5 overflow-y-auto text-xs">
                    {history
                      .map((h, idx) => ({ h, idx }))
                      .reverse()
                      .map(({ h, idx }) => (
                        <li key={idx} className={`rounded-md border-l-4 px-2 py-1.5 ${idx < pos ? 'border-indigo-500 bg-slate-50' : 'border-slate-200 text-slate-400 line-through'}`}>
                          <div>{h.label}</div>
                          <div className="text-[10px] text-slate-400">{h.at.toLocaleTimeString('th-TH')}</div>
                        </li>
                      ))}
                  </ol>
                )}
              </section>
            )}
          </aside>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging &&
            (() => {
              const i = ctx.items.find((x) => x.id === dragging);
              const subj = i && subjectOf(i);
              return i ? (
                <div className={`w-36 rounded-md border-2 border-indigo-600 p-1.5 text-[11px] font-semibold text-slate-800 shadow-xl ${KIND_CARD[kindOf(i)]}`}>
                  {subj?.subjectCode} {subj?.subjectName}
                  <div className="font-normal text-slate-500">{i.duration} คาบ · {groupsOf(i)}</div>
                </div>
              ) : null;
            })()}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
