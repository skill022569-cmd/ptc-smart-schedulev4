import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowRightLeft, BookOpen, CalendarClock, Check, ChevronLeft, ChevronRight, DoorOpen, Inbox, Link2, Lock, MoveRight, Plus, RotateCcw, Scissors, Send, Trash2, Unlock, Wand2, X, XCircle, Eraser, Flag } from 'lucide-react';
import {
  DAY_NAMES_TH,
  addDays,
  dayOfWeekOf,
  mondayOf,
  owedOccurrences,
  planCellActions,
  termWeekOf,
  toIsoDate,
  weekOccurrences,
  weekPlanningContext,
  type AccountRole,
  type Occurrence,
  type RoomChoice,
  type ScheduleItem,
  type ScheduleException,
  learningKindOf,
} from '@ptc/shared';
import { KIND_CARD, KindBadge, KindLegend } from '../components/LearningKind';
import { PageSkeleton } from '../components/PageSkeleton';
import { api, getDemoStaff, setDemoStaff, type RequestChange, type WeekActivity, type WeeklyData } from '../lib/api';
import { DAY_SHORT, REQUEST_STATUS, describeRequest, thDate } from '../lib/requests';
import type { ScheduleWorkspacePayload } from '../types/ui';

type View = 'group' | 'teacher' | 'room';
const BADGE: Record<string, { text: string; cls: string } | undefined> = {
  moved: { text: 'ย้ายเฉพาะสัปดาห์นี้', cls: 'bg-sky-100 text-sky-800' },
  makeup: { text: 'สอนชดเชย', cls: 'bg-gold-100 text-gold-600' },
};

/**
 * Real-calendar weekly timetable. The master timetable stays as published; edits here are dated
 * exceptions (this week only), cancellations become owed classes that can be made up on any free
 * slot — including Saturday/Sunday — and teachers send swap / permanent-move requests for approval.
 */
export function WeeklyPage({
  profile,
  role,
  jwtStaffId,
  myGroupCode = null,
  onRequestsChanged,
}: {
  profile: string;
  role: AccountRole;
  jwtStaffId: string | null;
  /** A student's own group: the timetable opens on it. */
  myGroupCode?: string | null;
  onRequestsChanged: () => void;
}) {
  const isAdmin = role === 'admin' || role === 'scheduler';
  const isStudent = role === 'student';
  const [data, setData] = useState<ScheduleWorkspacePayload | null>(() => api.getCachedScheduleLatest(profile));
  const [weekly, setWeekly] = useState<WeeklyData | null>(null);
  const [exceptions, setExceptions] = useState<ScheduleException[]>([]);
  const [weekStart, setWeekStart] = useState(() => mondayOf(toIsoDate(new Date())));
  const [view, setView] = useState<View>(role === 'teacher' ? 'teacher' : 'group');
  const [targetId, setTargetId] = useState('');
  const [meCode, setMeCode] = useState(getDemoStaff);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [showPermanent, setShowPermanent] = useState(false);
  const [unitDraft, setUnitDraft] = useState<string | null>(null);
  /** Choosing a room for a move (or a room change in place); permanent = master timetable. */
  const [roomPick, setRoomPick] = useState<{ date: string; day: number; period: number; rooms: RoomChoice[]; permanent: boolean } | null>(null);
  const [newRoom, setNewRoom] = useState<{ code: string; capacity: string; shared: boolean } | null>(null);
  /** The "เพิ่มกิจกรรมเฉพาะสัปดาห์" form (one-week activity that pulls classes out of its slot). */
  const [actForm, setActForm] = useState<{ name: string; date: string; start: string; duration: string; all: boolean; groupIds: string[]; roomId: string; note: string } | null>(null);
  /** A teacher's request waiting for its reason before it is sent. */
  const [asking, setAsking] = useState<{ label: string; change: RequestChange } | null>(null);
  const [reason, setReason] = useState('');
  const [trayPickId, setTrayPickId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  /** The class just deleted for this week, so it can be put back with one click (ยกเลิกการลบ). */
  const [undoRemove, setUndoRemove] = useState<Occurrence | null>(null);
  const [err, setErr] = useState('');
  /** ตารางหลัก = the published timetable the college locked (every week); ตารางพิเศษ = this week with its changes and activities. */
  const [tab, setTab] = useState<'master' | 'special'>('special');

  const loadWeekly = async () => {
    try {
      const w = await api.weeklyData();
      setWeekly(w);
      setExceptions(w.exceptions);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'โหลดข้อมูลรายสัปดาห์ไม่สำเร็จ');
    }
  };
  useEffect(() => {
    api.scheduleLatest(profile).then(setData, (e) => setErr(e instanceof Error ? e.message : 'โหลดตารางไม่สำเร็จ'));
    void loadWeekly();
  }, [profile]);

  const ctx = data?.context;
  const me = ctx?.staff.find((s) => (jwtStaffId ? s.id === jwtStaffId : s.employeeCode === meCode)) ?? null;
  useEffect(() => {
    if (role === 'teacher' && view === 'teacher' && me) setTargetId(me.id);
  }, [role, me?.id]);
  useEffect(() => {
    const g = myGroupCode ? ctx?.studentGroups.find((x) => x.groupCode === myGroupCode) : undefined;
    if (g) setTargetId(g.id);
  }, [ctx, myGroupCode]);

  const maps = useMemo(() => {
    if (!ctx) return null;
    const gByOff = new Map<string, string[]>();
    for (const og of ctx.offeringGroups) gByOff.set(og.offeringId, [...(gByOff.get(og.offeringId) ?? []), og.groupId]);
    return {
      gByOff,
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

  const weekEnd = addDays(weekStart, 6);
  const inWeek = (iso: string | null) => !!iso && iso >= weekStart && iso <= weekEnd;
  const occs = useMemo(() => (ctx ? weekOccurrences(ctx.items, ctx.itemTeachers, exceptions, weekStart) : []), [ctx, exceptions, weekStart]);
  const owedAll = useMemo(() => (ctx ? owedOccurrences(ctx.items, ctx.itemTeachers, exceptions) : []), [ctx, exceptions]);
  const thisWeek = useMemo(() => occs.filter((o) => inWeek(o.date)), [occs]);
  const placing = placingId ? (owedAll.find((o) => o.id === placingId) ?? null) : null;
  const planCtx = useMemo(() => (ctx ? weekPlanningContext(ctx, thisWeek, placing ? [placing] : []) : null), [ctx, thisWeek, placing]);
  const activeId = placing?.id ?? selectedId;
  const plan = useMemo(() => (planCtx && activeId ? planCellActions(planCtx, activeId) : null), [planCtx, activeId]);

  if (!data || !ctx || !maps || !weekly) {
    return err ? <div className="rounded-xl border border-rose-200 bg-white p-6 text-sm text-rose-700">{err}</div> : <PageSkeleton cards={2} />;
  }

  const groupsOf = (o: Occurrence) => maps.gByOff.get(o.item.offeringId) ?? [];
  const inView = (o: Occurrence) =>
    view === 'group' ? groupsOf(o).includes(target) : view === 'teacher' ? o.teacherIds.includes(target) : o.roomId === target;
  const subjectOf = (o: Occurrence) => maps.subj.get(maps.off.get(o.item.offeringId)?.subjectId ?? '');
  const kindOf = (o: Occurrence) => learningKindOf(subjectOf(o), maps.off.get(o.item.offeringId), o.item.segmentIndex);
  const teachers = (o: Occurrence) => o.teacherIds.map((t) => maps.staff.get(t)?.fullName ?? '').join(', ');
  const groupsText = (o: Occurrence) => groupsOf(o).map((g) => maps.group.get(g)?.groupCode ?? '').join(', ');
  /** Combined class (several groups in one room): "เรียนรวมกับ G03" in a group's view, "เรียนรวม G02 + G03" elsewhere. */
  const combinedText = (o: Occurrence) => combinedOf(o.item.offeringId);
  const combinedOf = (offeringId: string) => {
    const gs = maps.gByOff.get(offeringId) ?? [];
    if (gs.length < 2) return '';
    const code = (g: string) => maps.group.get(g)?.groupCode ?? '';
    return view === 'group' ? `เรียนรวมกับ ${gs.filter((g) => g !== target).map(code).join(', ')}` : `เรียนรวม ${gs.map(code).join(' + ')}`;
  };
  const roomLabel = (roomId: string | null) => {
    const r = roomId ? maps.room.get(roomId) : undefined;
    return !r ? 'ไม่ระบุห้อง' : r.allowMultiGroup ? `${r.roomCode} (ใช้ร่วม/โดม)` : `ห้อง ${r.roomCode}`;
  };
  const roomText = (o: Occurrence) => roomLabel(o.roomId);
  const slotText = (date: string | null, p: number | null) => (date && p ? `${DAY_SHORT[dayOfWeekOf(date)]} ${thDate(date)} คาบ ${p}` : 'ยังไม่ได้สอน');
  const weekNo = termWeekOf(weekly.termStart, weekStart);
  const unitOf = (o: Occurrence) => {
    const code = subjectOf(o)?.subjectCode;
    const w = termWeekOf(weekly.termStart, o.originalDate);
    return weekly.lessonPlans.find((l) => l.subjectCode === code && l.weekNo === w)?.unit;
  };
  const canAct = (o: Occurrence) => isAdmin || (role === 'teacher' && !!me && o.teacherIds.includes(me.id));
  const actor = me?.employeeCode ?? role;

  const placed = thisWeek.filter(inView);
  const awayHere = occs.filter((o) => inView(o) && inWeek(o.originalDate) && !inWeek(o.date));
  const owed = owedAll.filter(inView);
  const selected = selectedId ? (occs.find((o) => o.id === selectedId) ?? null) : null;
  /** One-week activities this view shows: the group's own, or the room's. */
  const activities = weekly.activities ?? [];
  const actsAt = (date: string, period: number) =>
    activities.filter(
      (a) =>
        a.date === date &&
        a.startPeriod <= period &&
        period < a.startPeriod + a.duration &&
        (view === 'group' ? a.groupIds.includes(target) : view === 'room' ? a.roomId === target : false),
    );
  const actOf = (o: Occurrence) => (o.exception?.issueId ? activities.find((a) => a.id === o.exception!.issueId) : undefined);
  // A cell taken by an activity of the class's groups cannot receive it that week.
  const moving = placing ?? selected;
  const blockedBy = (day: number, period: number) => {
    if (!moving) return undefined;
    const date = addDays(weekStart, day - 1);
    const groups = groupsOf(moving);
    return activities.find(
      (a) => a.date === date && a.startPeriod < period + moving.item.duration && period < a.startPeriod + a.duration && a.groupIds.some((g) => groups.includes(g)),
    );
  };
  const moveAt = new Map(
    (plan?.moves ?? []).map((m) => {
      const act = blockedBy(m.day, m.period);
      return [`${m.day}:${m.period}`, act ? { ...m, ok: false, altRooms: undefined, reason: `ช่วงนี้มีกิจกรรม "${act.name}"` } : m];
    }),
  );
  const swapWith = new Map((plan?.swaps ?? []).map((s) => [s.otherItemId, s]));
  const periods = [...ctx.timeSlots].sort((a, b) => a.period - b.period);
  const lunch = view === 'group' ? maps.group.get(target)?.lunchPeriod : undefined;

  // ---- actions (screen updates first, server confirms; a refusal reloads the server copy) ----
  /** Apply a change as a view transition so a moved class glides to its new cell (instant where unsupported or reduced motion). */
  const glide = (update: () => void) => {
    const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (!d.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return update();
    d.startViewTransition(() => flushSync(update));
  };
  const localSet = (o: Occurrence, to: { date: string; period: number } | null, roomId: string | null = null, removed = false) =>
    setExceptions((xs) => [
      ...xs.filter((e) => !(e.itemId === o.item.id && e.exceptionDate === o.originalDate)),
      {
        id: `tmp:${o.id}`,
        versionId: weekly.versionId,
        issueId: null,
        itemId: o.item.id,
        exceptionDate: o.originalDate,
        action: removed ? 'removed' : to ? (roomId && to.date === o.originalDate && to.period === o.item.startPeriod ? 'room_change' : 'makeup') : 'cancel',
        substituteStaffId: null,
        newRoomId: to ? roomId : null,
        makeupDate: to?.date ?? null,
        makeupPeriod: to?.period ?? null,
      },
    ]);
  const run = async (label: string, send: () => Promise<unknown>) => {
    setUndoRemove(null);
    setErr('');
    setMsg(label);
    setSelectedId(null);
    setPlacingId(null);
    setShowPermanent(false);
    setRoomPick(null);
    try {
      await send();
    } catch (e) {
      setMsg('');
      setErr(e instanceof Error ? e.message : String(e));
    }
    await loadWeekly();
    onRequestsChanged();
  };
  const ask = (label: string, change: RequestChange) => {
    setRoomPick(null);
    setReason('');
    setAsking({ label: label.trim(), change });
  };
  const sendAsk = () => {
    if (!asking || !reason.trim()) return;
    const { label, change } = asking;
    setAsking(null);
    void run(`ส่งคำขอ${label} แล้ว — รออนุมัติ`, () => api.createRequest({ ...change, requestedBy: actor, note: reason.trim() }));
  };
  const moveTo = (o: Occurrence, date: string, period: number, roomId: string | null = null) => {
    const what = `${subjectOf(o)?.subjectCode ?? ''} (${groupsText(o)})`;
    const inRoom = roomId ? ` ที่ ${roomLabel(roomId)}` : '';
    const sameSlot = o.date === date && o.period === period;
    const label = sameSlot
      ? `เปลี่ยนห้อง ${what} ${slotText(date, period)} →${inRoom}`
      : !o.date
        ? `ลงสอนชดเชย ${what} ใน ${slotText(date, period)}${inRoom}`
        : `ย้าย ${what} เฉพาะสัปดาห์นี้ → ${slotText(date, period)}${inRoom}`;
    if (!isAdmin) return ask(`${label} `, { kind: 'move_week', itemId: o.item.id, date: o.originalDate, to: { date, period }, roomId });
    glide(() => localSet(o, { date, period }, roomId));
    void run(label, () => api.setDatedSlot(o.item.id, o.originalDate, { date, period }, roomId));
  };
  const cancel = (o: Occurrence) => {
    if (!isAdmin) return ask(`งดสอน ${subjectOf(o)?.subjectCode ?? ''} ${slotText(o.date, o.period)} `, { kind: 'cancel_week', itemId: o.item.id, date: o.originalDate });
    glide(() => localSet(o, null));
    void run(`งดสอน ${subjectOf(o)?.subjectCode ?? ''} ${slotText(o.date, o.period)} → บันทึกเป็นคาบค้างสอน`, () =>
      api.setDatedSlot(o.item.id, o.originalDate, null),
    );
  };
  const saveActivity = () => {
    if (!actForm) return;
    const f = actForm;
    const groupIds = f.all ? [] : f.groupIds;
    if (!f.all && groupIds.length === 0) return setErr('เลือกกลุ่มเรียนอย่างน้อย 1 กลุ่ม');
    setActForm(null);
    void run(`เพิ่มกิจกรรม "${f.name.trim()}" ${slotText(f.date, Number(f.start))} แล้ว`, async () => {
      const r = await api.createWeekActivity({
        name: f.name.trim(),
        date: f.date,
        startPeriod: Number(f.start),
        duration: Number(f.duration),
        groupIds,
        roomId: f.roomId || null,
        note: f.note.trim(),
      });
      setMsg(
        `เพิ่มกิจกรรม "${f.name.trim()}" แล้ว — ดึงคาบเรียนที่ตรงกัน ${r.displaced} คาบออกเป็น "รอจัดลงคาบ" เฉพาะสัปดาห์นี้ (ลงชดเชยได้จากรายการคาบค้าง · สัปดาห์ถัดไปเรียนตามปกติ)`,
      );
    });
  };
  const removeActivity = (a: WeekActivity) => {
    if (!isAdmin) return;
    if (!window.confirm(`ลบกิจกรรม "${a.name}" (${slotText(a.date, a.startPeriod)})?` + String.fromCharCode(10) + 'คาบเรียนที่ถูกดึงออกจะกลับไปเรียนตามเวลาเดิมทั้งหมด')) return;
    void run(`ลบกิจกรรม "${a.name}" แล้ว — คาบเรียนเดิมกลับเข้าที่เดิม`, () => api.deleteWeekActivity(a.id));
  };
  /** Delete this one class for this week only: struck through in its cell, nothing owed. */
  const removeOne = (o: Occurrence) => {
    const what = `${subjectOf(o)?.subjectCode ?? ''} ${slotText(o.date, o.period)}`;
    if (!isAdmin) return ask(`ลบคาบ ${what} (เฉพาะสัปดาห์นี้) `, { kind: 'remove_week', itemId: o.item.id, date: o.originalDate });
    glide(() => localSet(o, null, null, true));
    void run(`ลบคาบ ${what} แล้ว (เฉพาะสัปดาห์นี้)`, () => api.removeDated(o.item.id, o.originalDate)).then(() => setUndoRemove(o));
  };
  const restore = (o: Occurrence) => {
    glide(() => setExceptions((xs) => xs.filter((e) => !(e.itemId === o.item.id && e.exceptionDate === o.originalDate))));
    void run(`คืน ${subjectOf(o)?.subjectCode ?? ''} กลับตามตารางหลัก`, () => api.restoreDated(o.item.id, o.originalDate));
  };
  const swap = (a: Occurrence, b: Occurrence) => {
    const A = { itemId: a.item.id, date: a.originalDate };
    const B = { itemId: b.item.id, date: b.originalDate };
    const text = `สลับ ${subjectOf(a)?.subjectCode} ⇄ ${subjectOf(b)?.subjectCode} เฉพาะสัปดาห์นี้`;
    if (!isAdmin) return ask(`${text} `, { kind: 'swap_week', a: A, b: B });
    glide(() => {
      localSet(a, { date: b.date!, period: b.period! });
      localSet(b, { date: a.date!, period: a.period! });
    });
    void run(text, () => api.swapDated(A, B));
  };
  const permanent = (o: Occurrence, day: number, period: number, roomId: string | null = null) => {
    const text = `${subjectOf(o)?.subjectCode} → ${DAY_NAMES_TH[day]} คาบ ${period}${roomId ? ` ที่ ${roomLabel(roomId)}` : ''} (ทุกสัปดาห์)`;
    if (isAdmin) {
      placeItem(o.item, day, period, roomId);
      masterSave(`ย้ายถาวร ${text}`, () =>
        api.moveItems(weekly.versionId, [{ itemId: o.item.id, dayOfWeek: day, startPeriod: period, status: 'scheduled', ...(roomId ? { roomId } : {}) }]),
      );
    } else ask(`ย้ายถาวร ${text} `, { kind: 'move_permanent', itemId: o.item.id, day, period, roomId });
  };

  // ---- master timetable (every week): the screen changes at once, then the server copy replaces it ----
  const setMaster = (
    change: (xs: ScheduleItem[]) => ScheduleItem[],
    extra?: { teachers?: Array<{ itemId: string; staffId: string }>; offering?: { id: string; pattern: number[] } },
  ) =>
    glide(() => setData((d) =>
      d && {
        ...d,
        context: {
          ...d.context,
          items: change(d.context.items),
          itemTeachers: extra?.teachers ? [...d.context.itemTeachers, ...extra.teachers] : d.context.itemTeachers,
          offerings: extra?.offering
            ? d.context.offerings.map((x) => (x.id === extra.offering!.id ? { ...x, splitPattern: extra.offering!.pattern } : x))
            : d.context.offerings,
        },
      },
    ));
  const masterSave = (label: string, send: () => Promise<unknown>) =>
    void run(label, async () => {
      try {
        await send();
      } finally {
        setData(await api.scheduleLatest(profile, true));
      }
    });
  const placeItem = (it: ScheduleItem, day: number | null, period: number | null, roomId: string | null = null) =>
    setMaster((xs) =>
      xs.map((i) => (i.id === it.id ? { ...i, dayOfWeek: day, startPeriod: period, status: day ? ('scheduled' as const) : ('unplaced_tray' as const), roomId: roomId ?? i.roomId } : i)),
    );
  const codeOf = (it: ScheduleItem) => maps.subj.get(maps.off.get(it.offeringId)?.subjectId ?? '')?.subjectCode ?? '';
  const swapPermanent = (a: ScheduleItem, b: ScheduleItem) => {
    setMaster((xs) =>
      xs.map((i) => (i.id === a.id ? { ...i, dayOfWeek: b.dayOfWeek, startPeriod: b.startPeriod } : i.id === b.id ? { ...i, dayOfWeek: a.dayOfWeek, startPeriod: a.startPeriod } : i)),
    );
    masterSave(`สลับถาวร ${codeOf(a)} ⇄ ${codeOf(b)} (ทุกสัปดาห์)`, () =>
      api.moveItems(weekly.versionId, [
        { itemId: a.id, dayOfWeek: b.dayOfWeek, startPeriod: b.startPeriod, status: 'scheduled' },
        { itemId: b.id, dayOfWeek: a.dayOfWeek, startPeriod: a.startPeriod, status: 'scheduled' },
      ]),
    );
  };
  const toTray = (it: ScheduleItem) => {
    placeItem(it, null, null);
    masterSave(`นำ ${codeOf(it)} ออกไปไว้ที่ถาดรอจัด (ทุกสัปดาห์)`, () =>
      api.moveItems(weekly.versionId, [{ itemId: it.id, dayOfWeek: null, startPeriod: null, status: 'unplaced_tray' }]),
    );
  };
  const toggleLock = (it: ScheduleItem) => {
    setMaster((xs) => xs.map((i) => (i.id === it.id ? { ...i, isLocked: !it.isLocked } : i)));
    masterSave(it.isLocked ? `ปลดล็อก ${codeOf(it)} แล้ว` : `ล็อก ${codeOf(it)} แล้ว (ย้ายถาวรไม่ได้)`, () => api.moveItem(weekly.versionId, it.id, { isLocked: !it.isLocked }));
  };
  /** Admin removes a subject from the timetable at once; ครู / ฝ่ายวิชาการ ask the admin with a reason. */
  const removeSubject = (it: ScheduleItem) => {
    const s = maps.subj.get(maps.off.get(it.offeringId)?.subjectId ?? '');
    const what = `${s?.subjectCode ?? ''} ${s?.subjectName ?? ''}`.trim();
    if (role !== 'admin') return ask(`ลบวิชา ${what} ออกจากตาราง (ผู้ดูแลระบบเป็นผู้อนุมัติ) `, { kind: 'delete_offering', offeringId: it.offeringId });
    if (!window.confirm(`ลบวิชา ${what} ออกจากตารางเรียนทุกคาบและทุกสัปดาห์?
ย้อนกลับไม่ได้ ถ้าจะสอนอีกต้องเพิ่มรายวิชาใหม่`)) return;
    setMaster((xs) => xs.filter((i) => i.offeringId !== it.offeringId));
    masterSave(`ลบวิชา ${what} ออกจากตารางแล้ว`, () => api.deleteOffering(it.offeringId));
  };
  const patternOf = (it: ScheduleItem) => {
    const off = maps.off.get(it.offeringId);
    return off?.splitPattern?.length ? off.splitPattern : [off?.periodsPerWeek ?? it.duration];
  };
  const partOf = (it: ScheduleItem) => {
    const n = patternOf(it).length;
    return n > 1 ? `${it.segmentIndex + 1}/${n}` : '';
  };
  /** Every way to cut `d` periods into 2+ whole pieces; long blocks get the two-piece cuts and all-singles. */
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
  const pieceAt = (it: ScheduleItem, seg: number) =>
    ctx.items.find((x) => x.offeringId === it.offeringId && x.segmentIndex === seg && x.subgroupId === it.subgroupId);
  const nextPiece = (it: ScheduleItem) => pieceAt(it, it.segmentIndex + 1);
  /** Join the selected piece with its next one — or, for the last piece, the previous piece with this one. */
  const joinFrom = (it: ScheduleItem) => (nextPiece(it) ? it : pieceAt(it, it.segmentIndex - 1));
  const canJoin = (it: ScheduleItem) => {
    const a = joinFrom(it);
    const b = a && nextPiece(a);
    return !!a && !!b && (a.status === 'unplaced_tray') === (b.status === 'unplaced_tray');
  };
  const touching = (a: ScheduleItem, b: ScheduleItem) =>
    a.status === 'scheduled' && b.status === 'scheduled' && b.dayOfWeek === a.dayOfWeek && b.startPeriod === a.startPeriod! + a.duration && b.roomId === a.roomId;
  const pendingFor = (it: ScheduleItem) => weekly.requests.some((r) => r.status.startsWith('pending') && JSON.stringify(r.payload).includes(it.id));
  const split = (it: ScheduleItem, sizes: number[]) => {
    const s = it.segmentIndex;
    const tracks = ctx.items.filter((i) => i.offeringId === it.offeringId && i.segmentIndex === s);
    const gone = new Set(tracks.map((t) => t.id));
    const pieces: ScheduleItem[] = [];
    const teachers: Array<{ itemId: string; staffId: string }> = [];
    for (const t of tracks) {
      let at = 0;
      sizes.forEach((n, j) => {
        const p = { ...t, id: `tmp:${t.id}:${j}`, segmentIndex: s + j, duration: n, startPeriod: t.startPeriod == null ? null : t.startPeriod + at };
        pieces.push(p);
        for (const tt of ctx.itemTeachers.filter((x) => x.itemId === t.id)) teachers.push({ itemId: p.id, staffId: tt.staffId });
        at += n;
      });
    }
    const pattern = patternOf(it);
    setMaster(
      (xs) => [
        ...xs.filter((i) => !gone.has(i.id)).map((i) => (i.offeringId === it.offeringId && i.segmentIndex > s ? { ...i, segmentIndex: i.segmentIndex + sizes.length - 1 } : i)),
        ...pieces,
      ],
      { teachers, offering: { id: it.offeringId, pattern: [...pattern.slice(0, s), ...sizes, ...pattern.slice(s + 1)] } },
    );
    masterSave(`แบ่ง ${codeOf(it)} เป็น ${sizes.join('+')} คาบแล้ว — คลิกแต่ละช่วงเพื่อย้ายแยกกัน`, () => api.splitItem(weekly.versionId, it.id, sizes));
  };
  const join = (sel: ScheduleItem) => {
    const it = joinFrom(sel)!;
    const s = it.segmentIndex;
    const nxt = nextPiece(it)!;
    const pattern = patternOf(it);
    // Pieces far apart: the server picks a free spot for the joined block, so wait for its answer.
    if (!touching(it, nxt)) {
      masterSave(`รวม ${codeOf(it)} กลับเป็นบล็อกเดียว ${it.duration + nxt.duration} คาบแล้ว`, () => api.joinItem(weekly.versionId, it.id));
      return;
    }
    setMaster(
      (xs) =>
        xs
          .filter((i) => i.id !== nxt.id)
          .map((i) =>
            i.id === it.id ? { ...i, duration: it.duration + nxt.duration } : i.offeringId === it.offeringId && i.segmentIndex > s + 1 ? { ...i, segmentIndex: i.segmentIndex - 1 } : i,
          ),
      { offering: { id: it.offeringId, pattern: [...pattern.slice(0, s), pattern[s]! + pattern[s + 1]!, ...pattern.slice(s + 2)] } },
    );
    masterSave(`รวม ${codeOf(it)} เป็น ${it.duration + nxt.duration} คาบติดกันแล้ว`, () => api.joinItem(weekly.versionId, it.id));
  };
  const trayItems = ctx.items.filter((i) => i.status === 'unplaced_tray');
  const saveUnit = (o: Occurrence, unit: string) => {
    const code = subjectOf(o)?.subjectCode;
    if (!code) return;
    const w = termWeekOf(weekly.termStart, o.originalDate);
    const weeks = [...weekly.lessonPlans.filter((l) => l.subjectCode === code && l.weekNo !== w), { subjectCode: code, weekNo: w, unit }];
    setUnitDraft(null);
    setWeekly({ ...weekly, lessonPlans: [...weekly.lessonPlans.filter((l) => l.subjectCode !== code), ...weeks.filter((x) => x.unit.trim())] });
    void run(`บันทึกหน่วยการเรียนสัปดาห์ที่ ${w} แล้ว`, () => api.saveLessonPlan(code, weeks.map(({ weekNo, unit: u }) => ({ weekNo, unit: u }))));
  };

  // ---- requests (approved on the admin's own approvals page) ----
  const waitingCount = weekly.requests.filter((r) => r.status.startsWith('pending')).length;
  const pendingKeys = new Set(
    weekly.requests
      .filter((r) => r.status.startsWith('pending'))
      .flatMap((r) => [r.payload.a, r.payload.b, r.payload.itemId && r.payload.date ? { itemId: r.payload.itemId, date: r.payload.date } : undefined])
      .filter((d): d is { itemId: string; date: string } => !!d)
      .map((d) => `${d.itemId}@${d.date}`),
  );
  const mine = weekly.requests.filter((r) => me && r.requestedBy === me.employeeCode).slice(0, 8);

  // ---- grid ----
  const days = [1, 2, 3, 4, 5, 6, 7];
  /** A class cut across two cells renders twice; only its first card carries the transition name. */
  const named = new Set<string>();
  /** Classes moved away from (or cancelled in) their usual slot this week: shown struck through where they used to be. */
  const ghosts = occs.filter(
    (o) => inView(o) && inWeek(o.originalDate) && o.item.startPeriod != null && (o.date === null || o.date !== o.originalDate || o.period !== o.item.startPeriod),
  );
  const blocksOf = (day: number) => {
    const date = addDays(weekStart, day - 1);
    const onDay = placed.filter((o) => o.date === date);
    const gone = ghosts.filter((o) => o.originalDate === date);
    const starts = [...onDay.map((o) => ({ p: o.period!, d: o.item.duration })), ...gone.map((o) => ({ p: o.item.startPeriod!, d: o.item.duration }))];
    const ps = periods.map((t) => t.period);
    const out: Array<{ period: number; span: number; here: Occurrence[]; away: Occurrence[] }> = [];
    for (let k = 0; k < ps.length; ) {
      const p = ps[k]!;
      const want = Math.max(1, ...starts.filter((x) => x.p === p).map((x) => x.d));
      let span = 1;
      while (span < want && ps[k + span] === p + span && !starts.some((x) => x.p === p + span)) span++;
      out.push({
        period: p,
        span,
        here: onDay.filter((o) => o.period! <= p && p < o.period! + o.item.duration),
        away: gone.filter((o) => o.item.startPeriod! <= p && p < o.item.startPeriod! + o.item.duration),
      });
      k += span;
    }
    return out;
  };
  const clickCell = (day: number, period: number) => {
    const m = moveAt.get(`${day}:${period}`);
    const o = placing ?? selected;
    if (!o || !m) return;
    const date = addDays(weekStart, day - 1);
    if (m.ok) moveTo(o, date, period);
    else if (m.altRooms?.length) setRoomPick({ date, day, period, rooms: m.altRooms, permanent: false });
    else setErr(m.reason ?? 'ลงช่องนี้ไม่ได้');
  };
  const clickCard = (o: Occurrence) => {
    if (isStudent) return;
    setErr('');
    const s = selected && swapWith.get(o.id);
    if (selected && s && canAct(selected)) {
      if (s.ok) swap(selected, o);
      else setErr(s.reason ?? 'สลับไม่ได้');
      return;
    }
    setPlacingId(null);
    setShowPermanent(false);
    setUnitDraft(null);
    setSelectedId(selectedId === o.id ? null : o.id);
  };

  const okMoves = (plan?.moves ?? []).filter((m) => m.ok);
  const okSwaps = (plan?.swaps ?? []).filter((s) => s.ok);
  const masterPlan = showPermanent && selected ? planCellActions(ctx, selected.item.id) : null;
  const permanentMoves = masterPlan ? masterPlan.moves.filter((m) => m.ok || m.altRooms?.length) : [];
  const today = toIsoDate(new Date());

  // ---- ตารางหลัก (master) vs ตารางพิเศษ (this week) ----
  const masterTeachers = new Map<string, string[]>();
  for (const t of ctx.itemTeachers) masterTeachers.set(t.itemId, [...(masterTeachers.get(t.itemId) ?? []), t.staffId]);
  const masterInView = (it: ScheduleItem) =>
    view === 'group'
      ? (maps.gByOff.get(it.offeringId) ?? []).includes(target)
      : view === 'teacher'
        ? (masterTeachers.get(it.id) ?? []).includes(target)
        : it.roomId === target;
  const masterItems = ctx.items.filter((i) => i.status !== 'unplaced_tray' && i.dayOfWeek && i.startPeriod && masterInView(i));
  const masterDays = [1, 2, 3, 4, 5, ...[6, 7].filter((d) => masterItems.some((i) => i.dayOfWeek === d))];
  const masterBlocksOf = (day: number) => {
    const onDay = masterItems.filter((i) => i.dayOfWeek === day);
    const ps = periods.map((t) => t.period);
    const out: Array<{ period: number; span: number; items: ScheduleItem[] }> = [];
    for (let k = 0; k < ps.length; ) {
      const p = ps[k]!;
      const want = Math.max(1, ...onDay.filter((i) => i.startPeriod === p).map((i) => i.duration));
      let span = 1;
      while (span < want && ps[k + span] === p + span && !onDay.some((i) => i.startPeriod === p + span)) span++;
      out.push({ period: p, span, items: onDay.filter((i) => i.startPeriod! <= p && p < i.startPeriod! + i.duration) });
      k += span;
    }
    return out;
  };
  /** The selected week's change of a master class, shown as a small tag on its master card. */
  const weekOccOf = new Map(occs.filter((o) => inWeek(o.originalDate)).map((o) => [o.item.id, o]));
  const weekTagOf = (it: ScheduleItem) => {
    const o = weekOccOf.get(it.id);
    if (!o?.exception) return '';
    if (o.kind === 'removed') return 'สัปดาห์นี้ลบคาบ';
    if (o.kind === 'away') return actOf(o) ? `สัปดาห์นี้ติดกิจกรรม ${actOf(o)!.name}` : 'สัปดาห์นี้งดสอน';
    if (o.kind === 'moved' || o.kind === 'makeup') return `สัปดาห์นี้ย้ายไป ${slotText(o.date, o.period)}`;
    if (o.exception.action === 'substitute') return 'สัปดาห์นี้มีครูสอนแทน';
    if (o.roomId !== it.roomId) return `สัปดาห์นี้ย้ายไป ${roomLabel(o.roomId)}`;
    return 'สัปดาห์นี้มีการปรับ';
  };
  /** Everything this week that differs from the master timetable, for the view's group / teacher / room. */
  const codeName = (o: Occurrence) => `${subjectOf(o)?.subjectCode ?? ''} ${subjectOf(o)?.subjectName ?? ''}`.trim();
  const roomNote = (o: Occurrence) => (o.roomId !== o.item.roomId ? ` · ${roomLabel(o.roomId)}` : '');
  const changes = occs
    .filter((o) => o.exception && inView(o) && (inWeek(o.originalDate) || inWeek(o.date)))
    .map((o) => {
      const from = slotText(o.originalDate, o.item.startPeriod);
      const c =
        o.kind === 'removed'
          ? { tag: 'ลบคาบ', cls: 'bg-slate-200 text-slate-700', text: `${from} — ไม่มีเรียนเฉพาะสัปดาห์นี้` }
          : o.kind === 'away'
            ? actOf(o)
              ? { tag: 'ติดกิจกรรม', cls: 'bg-violet-100 text-violet-800', text: `${from} — ติด "${actOf(o)!.name}" รอจัดลงคาบ` }
              : { tag: 'งดสอน', cls: 'bg-rose-100 text-rose-700', text: `${from} — รอสอนชดเชย` }
            : o.kind === 'moved'
              ? { tag: 'ย้ายคาบ', cls: 'bg-sky-100 text-sky-800', text: `${from} → ${slotText(o.date, o.period)}${roomNote(o)}` }
              : o.kind === 'makeup'
                ? inWeek(o.date)
                  ? { tag: 'สอนชดเชย', cls: 'bg-gold-100 text-gold-600', text: `ของ ${from} → ${slotText(o.date, o.period)}${roomNote(o)}` }
                  : { tag: 'งดสอน', cls: 'bg-rose-100 text-rose-700', text: `${from} — ชดเชยแล้วใน ${slotText(o.date, o.period)}` }
                : o.exception!.action === 'substitute'
                  ? { tag: 'ครูสอนแทน', cls: 'bg-indigo-100 text-indigo-800', text: `${from} — ${teachers(o)}` }
                  : { tag: 'เปลี่ยนห้อง', cls: 'bg-amber-100 text-amber-800', text: `${from} — ${roomLabel(o.item.roomId)} → ${roomLabel(o.roomId)}` };
      return { id: o.id, sort: `${o.date ?? o.originalDate}-${String(o.period ?? o.item.startPeriod ?? 0).padStart(2, '0')}`, what: codeName(o), ...c };
    })
    .sort((a, b) => a.sort.localeCompare(b.sort));
  const viewGroupIds = new Set(
    view === 'group' ? [target] : view === 'teacher' ? masterItems.flatMap((i) => maps.gByOff.get(i.offeringId) ?? []) : [],
  );
  const weekActivities = activities
    .filter((a) => inWeek(a.date) && (view === 'room' ? a.roomId === target : a.groupIds.some((g) => viewGroupIds.has(g))))
    .sort((a, b) => `${a.date}-${a.startPeriod}`.localeCompare(`${b.date}-${b.startPeriod}`));
  const changeCount = changes.length + weekActivities.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">ตารางเรียนรายสัปดาห์ & สอนชดเชย</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            {role === 'student'
              ? 'ตารางเรียนของกลุ่มเรียนตามวันที่จริง รวมคาบที่ย้ายหรือสอนชดเชยในสัปดาห์นั้น'
              : isAdmin
                ? 'คลิกคาบเพื่อย้าย สลับ งดสอน ชดเชย เปลี่ยนห้อง (เฉพาะสัปดาห์หรือถาวร) แบ่งคาบ หรือล็อก ได้ในที่เดียว · ปรับเฉพาะสัปดาห์ได้โดยตารางหลักไม่เปลี่ยน · งดสอนแล้วนับเป็นคาบค้างจนกว่าจะลงชดเชย (เสาร์–อาทิตย์ได้) · อนุมัติคำขอของครูได้ทางขวามือ'
                : 'ครูเลือกคาบของตนเพื่อขอย้าย ขอสลับ ของดสอน หรือขอลงชดเชย (เสาร์–อาทิตย์ได้) — ทุกคำขอต้องให้ผู้ดูแลระบบหรือฝ่ายวิชาการอนุมัติก่อน'}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
          <button type="button" onClick={() => setWeekStart(addDays(weekStart, -7))} className="rounded-lg p-2 hover:bg-slate-100" aria-label="สัปดาห์ก่อน">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-48 px-2 text-center">
            <div className="text-sm font-bold text-indigo-800">สัปดาห์ที่ {weekNo}</div>
            <div className="text-xs text-slate-500">
              {thDate(weekStart)} – {thDate(weekEnd)}
            </div>
          </div>
          <button type="button" onClick={() => setWeekStart(addDays(weekStart, 7))} className="rounded-lg p-2 hover:bg-slate-100" aria-label="สัปดาห์ถัดไป">
            <ChevronRight className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setWeekStart(mondayOf(today))} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50">
            สัปดาห์นี้
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-xl border border-slate-200 bg-white p-1" role="tablist" aria-label="เลือกตาราง">
          {(
            [
              ['master', 'ตารางหลัก'],
              ['special', `ตารางพิเศษ · สัปดาห์ที่ ${weekNo}`],
            ] as const
          ).map(([t, label]) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => {
                setTab(t);
                setSelectedId(null);
                setPlacingId(null);
                setShowPermanent(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold ${
                tab === t ? (t === 'master' ? 'bg-indigo-800 text-white' : 'bg-violet-700 text-white') : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {t === 'master' ? <Lock className="h-4 w-4" /> : <CalendarClock className="h-4 w-4" />}
              {label}
              {t === 'special' && changeCount > 0 && (
                <span className={`rounded-full px-1.5 text-[11px] ${tab === t ? 'bg-white/25' : 'bg-violet-100 text-violet-800'}`}>{changeCount}</span>
              )}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          {tab === 'master'
            ? `ตารางที่วิทยาลัยล็อกไว้เป็นการเรียนการสอนหลัก ใช้ทุกสัปดาห์${data.version ? ` · ${data.version.name}` : ''}`
            : changeCount > 0
              ? `สัปดาห์นี้มีการปรับ ${changes.length} คาบ${weekActivities.length ? ` และกิจกรรมพิเศษ ${weekActivities.length} รายการ` : ''} — ดูรายการด้านล่างตาราง`
              : 'สัปดาห์นี้เรียนตามตารางหลักทุกคาบ'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
        <div className={`flex rounded-lg bg-slate-100 p-1 ${isStudent ? 'hidden' : ''}`}>
          {(
            [
              ['group', 'ตามกลุ่มเรียน'],
              ['teacher', 'ตามครู'],
              ['room', 'ตามห้องเรียน'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setView(v)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === v ? 'bg-white text-indigo-800 shadow-xs' : 'text-slate-600'}`}>
              {label}
            </button>
          ))}
        </div>
        <select value={target} onChange={(e) => setTargetId(e.target.value)} className="min-w-56 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium" aria-label="เลือกตารางที่จะดู">
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        {isAdmin && tab === 'special' && (
          <button
            type="button"
            onClick={() =>
              setActForm({
                name: '',
                date: inWeek(today) ? today : weekStart,
                start: String(periods.at(-1)?.period ?? 1),
                duration: '1',
                all: true,
                groupIds: [],
                roomId: ctx.rooms.find((r) => r.allowMultiGroup)?.id ?? '',
                note: '',
              })
            }
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-800 hover:bg-violet-100"
          >
            <Flag className="h-4 w-4" /> เพิ่มกิจกรรมเฉพาะสัปดาห์
          </button>
        )}
        {role === 'teacher' && !jwtStaffId && (
          <label className="ml-auto flex items-center gap-2 text-xs text-slate-600">
            ใช้งานในนามครู
            <select
              value={meCode}
              onChange={(e) => {
                setMeCode(e.target.value);
                setDemoStaff(e.target.value);
                onRequestsChanged();
              }}
              className="rounded-lg border border-gold-500 bg-gold-100 px-2 py-1.5 text-sm font-medium"
            >
              <option value="">— เลือกชื่อของคุณ —</option>
              {ctx.staff.map((s) => (
                <option key={s.id} value={s.employeeCode}>
                  {s.fullName}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {msg && !err && (
        <div className="anim-alert flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span>✓ {msg}</span>
          {undoRemove && (
            <button
              type="button"
              onClick={() => {
                const o = undoRemove;
                setUndoRemove(null);
                restore(o);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <RotateCcw className="h-3.5 w-3.5" /> ยกเลิกการลบ
            </button>
          )}
        </div>
      )}
      {err && <div className="anim-alert rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
      {placing && (
        <div className="flex items-center justify-between rounded-lg border border-gold-500 bg-gold-100 px-3 py-2 text-sm text-slate-800">
          <span>
            กำลังลงชดเชย <b>{subjectOf(placing)?.subjectCode} {subjectOf(placing)?.subjectName}</b> ({groupsText(placing)}) — คลิกช่องสีเขียวในสัปดาห์นี้ (รวมเสาร์–อาทิตย์) หรือเลื่อนไปสัปดาห์อื่น
          </span>
          <button type="button" onClick={() => setPlacingId(null)} className="rounded p-1 hover:bg-white/60" aria-label="ยกเลิกการลงชดเชย">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className={`grid grid-cols-1 gap-4 ${isStudent || tab === 'master' ? '' : 'xl:grid-cols-[1fr_21rem]'}`}>
        <div className="min-w-0 space-y-4">
        {tab === 'master' && (
          <div className="overflow-hidden rounded-xl border-2 border-indigo-200 bg-white">
            <div className="flex items-center gap-2 border-b border-indigo-100 bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-900">
              <Lock className="h-4 w-4" /> ตารางหลัก — {targets.find((t) => t.id === target)?.label ?? ''}
              <span className="font-normal text-indigo-700">· ไม่รวมการย้าย งดสอน หรือกิจกรรมเฉพาะสัปดาห์</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-indigo-900 text-white">
                    <th className="sticky left-0 z-10 bg-indigo-900 px-3 py-2 text-left font-semibold">วัน</th>
                    {periods.map((t) => (
                      <th key={t.period} className={`px-2 py-2 text-center font-semibold ${t.period === lunch ? 'bg-gold-500 text-indigo-950' : ''}`}>
                        คาบ {t.period}
                        <div className="text-[10px] font-normal opacity-80">{t.period === lunch ? 'พักกลางวัน' : `${t.startTime.slice(0, 5)}–${t.endTime.slice(0, 5)}`}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody key={`master-${view}-${target}`} className="anim-fade">
                  {masterDays.map((day) => (
                    <tr key={day}>
                      <th className="sticky left-0 z-10 border border-slate-200 bg-slate-50 px-3 text-left font-bold text-slate-700">{DAY_NAMES_TH[day]}</th>
                      {masterBlocksOf(day).map(({ period, span, items }) => (
                        <td key={period} colSpan={span} className={`h-16 min-w-28 border border-slate-200 p-1 align-top ${period === lunch && span === 1 ? 'bg-gold-100/50' : ''}`}>
                          <div className="flex h-full flex-col gap-1">
                            {items.map((it) => {
                              const off = maps.off.get(it.offeringId);
                              const s = maps.subj.get(off?.subjectId ?? '');
                              const kind = learningKindOf(s, off, it.segmentIndex);
                              const n = off?.splitPattern?.length ?? 1;
                              const tag = weekTagOf(it);
                              const tIds = masterTeachers.get(it.id) ?? [];
                              const gIds = maps.gByOff.get(it.offeringId) ?? [];
                              return (
                                <div
                                  key={it.id}
                                  className={`flex min-h-14 flex-1 flex-col items-center justify-center rounded-md border px-2 py-1 text-center text-[11px] leading-snug ${KIND_CARD[kind]}`}
                                >
                                  <KindBadge kind={kind} />
                                  {n > 1 && <span className="mb-0.5 rounded bg-indigo-100 px-1 text-[10px] font-bold text-indigo-800">ช่วง {it.segmentIndex + 1}/{n}</span>}
                                  {combinedOf(it.offeringId) && (
                                    <span className="mb-0.5 rounded bg-teal-100 px-1.5 text-[10px] font-semibold text-teal-800">👥 {combinedOf(it.offeringId)}</span>
                                  )}
                                  <span className="font-semibold text-slate-800">
                                    {s?.subjectCode} {s?.subjectName}
                                  </span>
                                  <span className="text-slate-500">
                                    {[
                                      view !== 'teacher' ? tIds.map((t) => maps.staff.get(t)?.fullName ?? '').join(', ') : '',
                                      view !== 'group' ? gIds.map((g) => maps.group.get(g)?.groupCode ?? '').join(', ') : '',
                                      view !== 'room' ? roomLabel(it.roomId) : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                  {tag && <span className="mt-0.5 rounded bg-violet-100 px-1.5 text-[10px] font-semibold text-violet-800">{tag}</span>}
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <KindLegend />
          </div>
        )}
        <div className={`overflow-hidden rounded-xl border border-slate-200 bg-white ${tab === 'master' ? 'hidden' : ''}`}>
<div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-indigo-900 text-white">
                <th className="sticky left-0 z-10 bg-indigo-900 px-3 py-2 text-left font-semibold">วัน</th>
                {periods.map((t) => (
                  <th key={t.period} className={`px-2 py-2 text-center font-semibold ${t.period === lunch ? 'bg-gold-500 text-indigo-950' : ''}`}>
                    คาบ {t.period}
                    <div className="text-[10px] font-normal opacity-80">{t.period === lunch ? 'พักกลางวัน' : `${t.startTime.slice(0, 5)}–${t.endTime.slice(0, 5)}`}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody key={`${weekStart}-${view}-${target}`} className="anim-fade">
              {days.map((day) => {
                const date = addDays(weekStart, day - 1);
                const weekend = day >= 6;
                return (
                  <tr key={day} className={weekend ? 'bg-slate-50/70' : ''}>
                    <th className={`sticky left-0 z-10 border border-slate-200 px-3 text-left ${weekend ? 'bg-gold-100' : 'bg-slate-50'} ${date === today ? 'text-indigo-800' : 'text-slate-700'}`}>
                      <div className="font-bold">{DAY_NAMES_TH[day]}</div>
                      <div className="text-[10px] font-normal text-slate-500">{thDate(date)}</div>
                      {weekend && <div className="text-[10px] font-normal text-gold-600">วันสอนชดเชย</div>}
                    </th>
                    {blocksOf(day).map(({ period, span, here, away }) => {
                      const m = moveAt.get(`${day}:${period}`);
                      const actionable = !!m && !!(placing ?? (selected && canAct(selected)));
                      const tone = actionable
                        ? m!.ok
                          ? 'bg-emerald-50 hover:bg-emerald-100 cursor-pointer anim-glow'
                          : m!.altRooms?.length
                            ? 'bg-amber-50 hover:bg-amber-100 cursor-pointer'
                            : 'bg-slate-100'
                        : period === lunch && span === 1
                          ? 'bg-gold-100/50'
                          : '';
                      return (
                        <td
                          key={period}
                          colSpan={span}
                          title={actionable && !m!.ok ? (m!.altRooms?.length ? `ย้ายได้ถ้าเปลี่ยนห้อง (${m!.altRooms.length} ห้องว่าง) — ${m!.reason}` : m!.reason) : undefined}
                          onClick={() => actionable && clickCell(day, period)}
                          className={`h-16 min-w-28 border border-slate-200 p-1 align-top ${tone}`}
                        >
                          <div className="flex h-full flex-col gap-1">
                            {actsAt(date, period).map((a) => (
                              <button
                                key={`act-${a.id}`}
                                type="button"
                                disabled={!isAdmin}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeActivity(a);
                                }}
                                title={isAdmin ? 'คลิกเพื่อลบกิจกรรมและคืนคาบเรียนเดิม' : a.note ?? a.name}
                                className="anim-fade flex min-h-12 flex-1 flex-col items-center justify-center rounded-md border border-violet-300 bg-violet-50 px-2 py-1 text-center text-[11px] leading-snug text-violet-900"
                              >
                                <span className="inline-flex items-center gap-1 font-bold">
                                  <Flag className="h-3 w-3" /> {a.name}
                                </span>
                                <span className="text-[10px] text-violet-700">
                                  กิจกรรมเฉพาะสัปดาห์ · {a.groupIds.length === ctx.studentGroups.length ? 'ทุกกลุ่มเรียน' : `${a.groupIds.length} กลุ่ม`}
                                  {a.roomId ? ` · ${roomLabel(a.roomId)}` : ''}
                                </span>
                              </button>
                            ))}
                            {away.map((o) => (
                              <button
                                key={`away-${o.id}`}
                                type="button"
                                disabled={isStudent}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPlacingId(null);
                                  setSelectedId(o.id);
                                }}
                                title={o.date ? `ย้ายไป ${slotText(o.date, o.period)}` : o.kind === 'removed' ? 'ลบคาบนี้ในสัปดาห์นี้' : actOf(o) ? `ติดกิจกรรม ${actOf(o)!.name} — รอจัดลงคาบ` : 'งดสอน — รอสอนชดเชย'}
                                className={`anim-fade flex min-h-12 flex-1 flex-col items-center justify-center rounded-md border border-dashed px-2 py-1 text-center text-[11px] leading-snug transition ${
                                  o.id === selectedId ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-300 bg-slate-50/80 hover:bg-slate-100'
                                }`}
                              >
                                <span className="font-semibold text-slate-400 line-through decoration-rose-500/80 decoration-2">
                                  {subjectOf(o)?.subjectCode} {subjectOf(o)?.subjectName}
                                </span>
                                <span className={`mt-0.5 rounded px-1.5 text-[10px] font-semibold ${o.date ? 'bg-sky-50 text-sky-700' : o.kind === 'removed' ? 'bg-slate-200 text-slate-600' : 'bg-rose-50 text-rose-600'}`}>
                                  {o.date ? `ย้ายไป ${slotText(o.date, o.period)}` : o.kind === 'removed' ? 'ลบคาบแล้ว (สัปดาห์นี้)' : actOf(o) ? `ติดกิจกรรม ${actOf(o)!.name} · รอจัดลงคาบ` : 'งดสอน · รอสอนชดเชย'}
                                </span>
                              </button>
                            ))}
                            {here.map((o) => {
                              const vt = named.has(o.id) ? undefined : (named.add(o.id), `c${o.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`);
                              const s = subjectOf(o);
                              const sw = swapWith.get(o.id);
                              const ring =
                                o.id === selectedId
                                  ? 'ring-2 ring-indigo-600 border-indigo-600'
                                  : selected && sw && canAct(selected)
                                    ? sw.ok
                                      ? 'ring-2 ring-sky-500 border-sky-400'
                                      : 'opacity-45'
                                    : '';
                              const unit = unitOf(o);
                              const badge = BADGE[o.kind];
                              const kind = kindOf(o);
                              return (
                                <button
                                  key={o.id}
                                  type="button"
                                  title={selected && sw && !sw.ok ? sw.reason : undefined}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    clickCard(o);
                                  }}
                                  style={vt ? ({ viewTransitionName: vt } as React.CSSProperties) : undefined}
                                  className={`lift flex min-h-14 flex-1 flex-col items-center justify-center rounded-md border px-2 py-1 text-center text-[11px] leading-snug ${KIND_CARD[kind]} ${ring}`}
                                >
                                  <KindBadge kind={kind} />
                                  {(() => {
                                    const n = maps.off.get(o.item.offeringId)?.splitPattern?.length ?? 1;
                                    return n > 1 ? (
                                      <span className="mb-0.5 rounded bg-indigo-100 px-1 text-[10px] font-bold text-indigo-800" title="ช่วงของวิชานี้ในสัปดาห์">
                                        ช่วง {o.item.segmentIndex + 1}/{n}
                                      </span>
                                    ) : null;
                                  })()}
                                  {badge && <span className={`mb-0.5 rounded px-1.5 text-[10px] font-semibold ${badge.cls}`}>{badge.text}</span>}
                                  {combinedText(o) && (
                                    <span className="mb-0.5 rounded bg-teal-100 px-1.5 text-[10px] font-semibold text-teal-800" title="กลุ่มเรียนเหล่านี้เรียนพร้อมกันในห้องเดียวกัน">
                                      👥 {combinedText(o)}
                                    </span>
                                  )}
                                  {o.roomId !== o.item.roomId && <span className="mb-0.5 rounded bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800">เปลี่ยนห้อง</span>}
                                  {pendingKeys.has(o.id) && <span className="mb-0.5 rounded bg-indigo-100 px-1.5 text-[10px] font-semibold text-indigo-800">⏳ รออนุมัติ</span>}
                                  <span className="font-semibold text-slate-800">
                                    {s?.subjectCode} {s?.subjectName}
                                  </span>
                                  <span className="text-slate-500">
                                    {[view !== 'teacher' ? teachers(o) : '', view !== 'group' ? groupsText(o) : '', view !== 'room' ? roomText(o) : ''].filter(Boolean).join(' · ')}
                                  </span>
                                  {unit && <span className="mt-0.5 text-[10px] text-indigo-700">📘 {unit}</span>}
                                </button>
                              );
                            })}
                            {actionable && m!.ok && here.length === 0 && <span className="pt-3 text-center text-[10px] font-semibold text-emerald-700">ลงที่นี่</span>}
                            {actionable && !m!.ok && !!m!.altRooms?.length && here.length === 0 && (
                              <span className="pt-3 text-center text-[10px] font-semibold text-amber-700">เปลี่ยนห้อง</span>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <KindLegend />
        </div>

        {tab === 'special' && (
          <section className="rounded-xl border border-violet-200 bg-white p-4">
            <h2 className="flex items-center gap-2 text-sm font-bold text-violet-900">
              <CalendarClock className="h-4 w-4" /> สิ่งที่ต่างจากตารางหลัก · สัปดาห์ที่ {weekNo} ({thDate(weekStart)} – {thDate(weekEnd)})
            </h2>
            {changeCount === 0 ? (
              <p className="mt-2 text-sm text-emerald-700">✓ สัปดาห์นี้เรียนตามตารางหลักทุกคาบ ไม่มีการปรับหรือกิจกรรมพิเศษ</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {weekActivities.map((a) => (
                  <li key={`act-${a.id}`} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className="rounded bg-violet-100 px-1.5 text-xs font-semibold text-violet-800">กิจกรรมพิเศษ</span>
                    <span className="font-semibold text-slate-800">{a.name}</span>
                    <span className="text-slate-600">
                      {slotText(a.date, a.startPeriod)}
                      {a.duration > 1 ? `–${a.startPeriod + a.duration - 1}` : ''}
                      {' · '}
                      {a.groupIds.length === ctx.studentGroups.length ? 'ทุกกลุ่มเรียน' : a.groupIds.map((g) => maps.group.get(g)?.groupCode ?? '').join(', ')}
                      {a.roomId ? ` · ${roomLabel(a.roomId)}` : ''}
                      {a.note ? ` · ${a.note}` : ''}
                    </span>
                  </li>
                ))}
                {changes.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 py-1.5">
                    <span className={`rounded px-1.5 text-xs font-semibold ${c.cls}`}>{c.tag}</span>
                    <span className="font-semibold text-slate-800">{c.what}</span>
                    <span className="text-slate-600">{c.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        </div>

        <aside className={`anim-stagger space-y-4 ${isStudent || tab === 'master' ? 'hidden' : ''}`}>
          {selected && (
            <section className="rounded-xl border-2 border-indigo-200 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-indigo-700">คาบที่เลือก · {slotText(selected.date, selected.period)}</div>
                  <div className="font-bold text-slate-900">
                    {subjectOf(selected)?.subjectCode} {subjectOf(selected)?.subjectName}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {groupsText(selected)} · {teachers(selected)} · {roomText(selected)} · {selected.item.duration} คาบ
                  </div>
                </div>
                <button type="button" onClick={() => setSelectedId(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="ยกเลิกการเลือก">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 rounded-lg bg-indigo-50/60 p-2 text-xs">
                <div className="flex items-center gap-1 font-semibold text-indigo-800">
                  <BookOpen className="h-3.5 w-3.5" /> หน่วยการเรียน สัปดาห์ที่ {termWeekOf(weekly.termStart, selected.originalDate)}
                </div>
                {unitDraft === null ? (
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="text-slate-700">{unitOf(selected) ?? 'ยังไม่ได้กำหนด'}</span>
                    {canAct(selected) && (
                      <button type="button" onClick={() => setUnitDraft(unitOf(selected) ?? '')} className="shrink-0 text-indigo-700 underline">
                        แก้ไข
                      </button>
                    )}
                  </div>
                ) : (
                  <form
                    className="mt-1 flex gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveUnit(selected, unitDraft);
                    }}
                  >
                    <input
                      autoFocus
                      value={unitDraft}
                      onChange={(e) => setUnitDraft(e.target.value)}
                      maxLength={300}
                      placeholder="เช่น หน่วยที่ 3 ตัวแปรและชนิดข้อมูล"
                      className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1"
                    />
                    <button type="submit" className="rounded bg-indigo-700 px-2 text-white" aria-label="บันทึกหน่วยการเรียน">
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </form>
                )}
                <p className="mt-1 text-[10px] text-slate-500">เนื้อหาผูกกับสัปดาห์เดิมของคาบ — ย้ายหรือชดเชยแล้วเนื้อหาตามไปด้วย</p>
              </div>

              {!canAct(selected) ? (
                <p className="mt-3 text-xs text-slate-500">
                  {role === 'teacher' && !me ? 'เลือก "ใช้งานในนามครู" ด้านบนก่อน' : 'คุณดูได้อย่างเดียว — ปรับได้เฉพาะคาบที่ตนเองสอน หรือฝ่ายวิชาการ'}
                </p>
              ) : (
                <>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {selected.exception && isAdmin && (
                      <button type="button" onClick={() => restore(selected)} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
                        <RotateCcw className="h-3.5 w-3.5" /> คืนตามตารางหลัก
                      </button>
                    )}
                    {!selected.item.isLocked && selected.date && (
                      <button type="button" onClick={() => cancel(selected)} className="inline-flex items-center gap-1 rounded-md border border-rose-300 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50">
                        <XCircle className="h-3.5 w-3.5" /> {isAdmin ? 'งดสอน (ครูไม่ว่าง) → คาบค้าง' : 'ของดสอน (ครูไม่ว่าง)'}
                      </button>
                    )}
                    <button type="button" onClick={() => setShowPermanent(!showPermanent)} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
                      <CalendarClock className="h-3.5 w-3.5" /> {isAdmin ? 'ย้าย / สลับถาวร' : 'ขอย้ายถาวร'}
                    </button>
                    {isAdmin && !selected.item.id.startsWith('tmp:') && (
                      <button type="button" onClick={() => toggleLock(selected.item)} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50">
                        {selected.item.isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />} {selected.item.isLocked ? 'ปลดล็อก' : 'ล็อกคาบ'}
                      </button>
                    )}
                    {!selected.item.isLocked && selected.date && (
                      <button type="button" onClick={() => removeOne(selected)} className="inline-flex items-center gap-1 rounded-md border border-rose-300 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50">
                        <Eraser className="h-3.5 w-3.5" /> {isAdmin ? 'ลบคาบ (สัปดาห์นี้)' : 'ขอลบคาบ (สัปดาห์นี้)'}
                      </button>
                    )}
                    {!selected.item.id.startsWith('tmp:') && (
                      <button type="button" onClick={() => removeSubject(selected.item)} className="inline-flex items-center gap-1 rounded-md border border-rose-300 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50">
                        <Trash2 className="h-3.5 w-3.5" /> {role === 'admin' ? 'ลบวิชานี้' : 'ขอลบวิชานี้'}
                      </button>
                    )}
                  </div>

                  {showPermanent && (
                    <div className="mt-2 rounded-lg border border-slate-200 p-2">
                      <div className="text-xs font-semibold text-slate-700">
                        {isAdmin ? 'ย้ายในตารางหลัก (มีผลทุกสัปดาห์):' : 'เลือกช่องที่ต้องการ — คำขอจะส่งถึงฝ่ายวิชาการเพื่ออนุมัติ:'}
                      </div>
                      <div className="mt-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                        {permanentMoves.length === 0 && <span className="text-xs text-slate-500">ไม่มีช่องว่างในตารางหลัก</span>}
                        {permanentMoves.map((m) => (
                          <button
                            key={`${m.day}:${m.period}`}
                            type="button"
                            onClick={() =>
                              m.ok ? permanent(selected, m.day, m.period) : setRoomPick({ date: '', day: m.day, period: m.period, rooms: m.altRooms!, permanent: true })
                            }
                            className={`rounded border px-1.5 py-0.5 text-[11px] ${m.ok ? 'border-slate-300 hover:bg-slate-50' : 'border-amber-300 bg-amber-50 text-amber-900'}`}
                            title={m.ok ? undefined : 'ต้องเปลี่ยนห้อง'}
                          >
                            {DAY_SHORT[m.day]} คาบ {m.period}
                            {!m.ok && ' 🚪'}
                          </button>
                        ))}
                        {masterPlan && masterPlan.rooms.length > 0 && selected.item.dayOfWeek && (
                          <button
                            type="button"
                            onClick={() =>
                              setRoomPick({ date: '', day: selected.item.dayOfWeek!, period: selected.item.startPeriod!, rooms: masterPlan.rooms, permanent: true })
                            }
                            className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-900"
                          >
                            เปลี่ยนห้องถาวร (เวลาเดิม)
                          </button>
                        )}
                      </div>
                      {isAdmin && masterPlan && (
                        <>
                          <div className="mt-2 text-xs font-semibold text-slate-700">สลับถาวรกับคาบอื่น:</div>
                          <div className="mt-1 max-h-28 space-y-1 overflow-y-auto">
                            {masterPlan.swaps.filter((w) => w.ok).length === 0 && <span className="text-xs text-slate-500">ไม่มีคาบที่สลับกันได้ทั้ง 2 ฝั่ง</span>}
                            {masterPlan.swaps
                              .filter((w) => w.ok)
                              .map((w) => {
                                const other = ctx.items.find((i) => i.id === w.otherItemId);
                                return other ? (
                                  <button
                                    key={w.otherItemId}
                                    type="button"
                                    onClick={() => swapPermanent(selected.item, other)}
                                    className="block w-full rounded border border-sky-300 bg-sky-50 px-2 py-1 text-left text-[11px] transition hover:translate-x-0.5 hover:bg-sky-100"
                                  >
                                    <b>{DAY_SHORT[w.day]} คาบ {w.period}</b> · {codeOf(other)}
                                  </button>
                                ) : null;
                              })}
                          </div>
                          {!selected.item.isLocked && (
                            <button type="button" onClick={() => toTray(selected.item)} className="mt-2 inline-flex items-center gap-1 text-[11px] text-slate-600 underline">
                              <Inbox className="h-3 w-3" /> เอาออกไปถาดรอจัด (ทุกสัปดาห์)
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {isAdmin && !selected.item.id.startsWith('tmp:') && (selected.item.duration >= 2 || canJoin(selected.item)) && (
                    <div className="anim-fade mt-3 rounded-lg border border-gold-500/60 bg-gold-100/40 p-2.5">
                      <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                        <Scissors className="h-4 w-4 text-gold-600" /> แบ่งคาบ ({selected.item.duration} คาบติดกัน{partOf(selected.item) ? ` · ช่วง ${partOf(selected.item)}` : ''})
                      </h3>
                      {pendingFor(selected.item) ? (
                        <p className="mt-0.5 text-[11px] text-slate-600">มีคำขอของครูเกี่ยวกับคาบนี้รออนุมัติ — ตัดสินคำขอที่เมนู "อนุมัติการลา &amp; ย้ายคาบ" ก่อน จึงแบ่งหรือรวมได้</p>
                      ) : selected.item.isLocked ? (
                        <p className="mt-0.5 text-[11px] text-slate-600">ปลดล็อกก่อนจึงแบ่งหรือรวมได้</p>
                      ) : (
                        <>
                          {selected.item.duration >= 2 && (
                            <>
                              <p className="mt-0.5 text-[11px] text-slate-500">เลือกว่าจะแบ่งเป็นช่วงละกี่คาบ (คาบละ 1 ชม.) มีผลทุกสัปดาห์ แล้วย้ายแต่ละช่วงแยกกันได้</p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {cutsOf(selected.item.duration).map((sizes) => (
                                  <button
                                    key={sizes.join('+')}
                                    type="button"
                                    onClick={() => split(selected.item, sizes)}
                                    className="rounded-md border border-gold-500 bg-white px-2 py-1 text-xs font-semibold text-slate-800 transition hover:-translate-y-0.5 hover:bg-gold-100 hover:shadow-sm"
                                  >
                                    {sizes.join(' + ')}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                          {canJoin(selected.item) && (
                            <button
                              type="button"
                              onClick={() => join(selected.item)}
                              className="mt-2 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium transition hover:-translate-y-0.5 hover:bg-slate-50"
                            >
                              <Link2 className="h-3.5 w-3.5" />{' '}
                              {(() => {
                                const a = joinFrom(selected.item)!;
                                const b = nextPiece(a)!;
                                return touching(a, b)
                                  ? `รวม ${partOf(a)} กับ ${partOf(b)} → ${a.duration + b.duration} คาบติดกัน`
                                  : `รวม ${partOf(a)} กับ ${partOf(b)} กลับเป็นบล็อกเดียว (${a.duration + b.duration} คาบ) — ระบบหาช่องว่างให้`;
                              })()}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  <h3 className="mt-4 flex items-center gap-1.5 text-sm font-bold text-emerald-800">
                    <MoveRight className="h-4 w-4" /> {isAdmin ? 'ย้ายเฉพาะสัปดาห์นี้' : 'ขอย้ายเฉพาะสัปดาห์นี้'} ({okMoves.length})
                  </h3>
                  <div className="mt-1.5 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                    {okMoves.length === 0 && <span className="text-xs text-slate-500">ไม่มีช่องที่ครู กลุ่ม และห้องว่างพร้อมกัน</span>}
                    {okMoves.map((m) => (
                      <button
                        key={`${m.day}:${m.period}`}
                        type="button"
                        onClick={() => moveTo(selected, addDays(weekStart, m.day - 1), m.period)}
                        className={`rounded-md border px-2 py-1 text-xs font-medium ${m.day >= 6 ? 'border-gold-500 bg-gold-100 text-slate-800' : 'border-emerald-300 bg-emerald-50 text-emerald-800'} hover:brightness-95`}
                      >
                        {DAY_SHORT[m.day]} คาบ {m.period}
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const viaRoom = (plan?.moves ?? []).filter((m) => !m.ok && m.altRooms?.length);
                    const here = selected.date && selected.period ? (plan?.rooms ?? []) : [];
                    return (
                      <>
                        <h3 className="mt-4 flex items-center gap-1.5 text-sm font-bold text-amber-800">
                          <DoorOpen className="h-4 w-4" /> {isAdmin ? 'เปลี่ยนห้องเรียน' : 'ขอเปลี่ยนห้องเรียน'}
                        </h3>
                        <p className="text-[11px] text-slate-500">ห้องอื่นที่ว่าง จุคนพอ รวมโดม/ห้องใช้ร่วม</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={here.length === 0}
                            onClick={() => setRoomPick({ date: selected.date!, day: dayOfWeekOf(selected.date!), period: selected.period!, rooms: here, permanent: false })}
                            className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                          >
                            เวลาเดิม ({here.length} ห้อง)
                          </button>
                          {viaRoom.map((m) => (
                            <button
                              key={`${m.day}:${m.period}`}
                              type="button"
                              onClick={() => setRoomPick({ date: addDays(weekStart, m.day - 1), day: m.day, period: m.period, rooms: m.altRooms!, permanent: false })}
                              className="rounded-md border border-amber-300 bg-white px-2 py-1 text-xs text-amber-900 hover:bg-amber-50"
                            >
                              {DAY_SHORT[m.day]} คาบ {m.period}
                            </button>
                          ))}
                        </div>
                      </>
                    );
                  })()}

                  <h3 className="mt-4 flex items-center gap-1.5 text-sm font-bold text-sky-800">
                    <ArrowRightLeft className="h-4 w-4" /> {isAdmin ? 'สลับกับคาบอื่นในสัปดาห์นี้' : 'ขอสลับกับคาบอื่นในสัปดาห์นี้'} ({okSwaps.length})
                  </h3>
                  <div className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
                    {okSwaps.length === 0 && <span className="text-xs text-slate-500">ไม่มีคาบที่สลับกันได้ทั้งสองฝั่ง</span>}
                    {okSwaps.map((s) => {
                      const o = occs.find((x) => x.id === s.otherItemId)!;
                      const needsPeer = !isAdmin;
                      return (
                        <button key={s.otherItemId} type="button" onClick={() => swap(selected, o)} className="flex w-full items-center justify-between gap-2 rounded-md border border-sky-300 bg-sky-50 px-2 py-1.5 text-left text-xs hover:bg-sky-100">
                          <span>
                            <b className="text-sky-900">{slotText(o.date, o.period)}</b> · {subjectOf(o)?.subjectCode} · {teachers(o)}
                          </span>
                          {needsPeer && <Send className="h-3.5 w-3.5 shrink-0 text-sky-700" aria-label="ส่งคำขอ" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </section>
          )}

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
              <Send className="h-4 w-4 text-indigo-700" /> {isAdmin ? `คำขอจากครู (${waitingCount} รออนุมัติ)` : 'คำขอของฉัน'}
            </h2>
            {isAdmin && <p className="mt-1 text-xs text-slate-500">อนุมัติหรือปฏิเสธได้ที่เมนู “อนุมัติการลา &amp; ย้ายคาบ”</p>}
            {!isAdmin && mine.length === 0 && <p className="mt-1 text-xs text-slate-400">ยังไม่ได้ส่งคำขอ</p>}
            {mine.length > 0 && (
              <ul className="mt-2 space-y-1 text-[11px] text-slate-600">
                {mine.map((r) => (
                  <li key={r.id} className="rounded bg-slate-50 px-2 py-1">
                    {describeRequest(ctx, r)} — <b>{REQUEST_STATUS[r.status]}</b>
                    {r.note && <div className="text-slate-500">เหตุผล: {r.note}</div>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {isAdmin && trayItems.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
                <Inbox className="h-4 w-4 text-gold-600" /> ถาดคาบรอจัด ({trayItems.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">คาบที่ยังไม่ได้ลงตารางหลัก — เลือกช่องที่ว่างเพื่อลง (มีผลทุกสัปดาห์)</p>
              {role === 'admin' && (
                <button
                  type="button"
                  onClick={() =>
                    masterSave(`จัดคาบในถาด ${trayItems.length} บล็อกลงตารางอัตโนมัติ`, async () => {
                      const r = await api.autoPlace(weekly.versionId);
                      if (r.failed.length) throw new Error(`ลงอัตโนมัติได้ ${r.placed.length} บล็อก · ลงไม่ได้ ${r.failed.length} บล็อก (ไม่มีช่องว่างที่ไม่ชนกัน — วางเองหรือย้ายคาบอื่นออกก่อน)`);
                    })
                  }
                  className="mt-2 inline-flex items-center gap-1 rounded-md bg-indigo-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-800"
                >
                  <Wand2 className="h-3.5 w-3.5" /> จัดลงตารางอัตโนมัติทั้งหมด
                </button>
              )}
              <ul className="mt-2 space-y-1.5 text-xs">
                {trayItems.map((it) => {
                  const open = trayPickId === it.id;
                  const moves = open ? planCellActions(ctx, it.id).moves.filter((m) => m.ok) : [];
                  return (
                    <li key={it.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                      <div className="font-medium text-slate-800">
                        {codeOf(it)} · {it.duration} คาบ · {(maps.gByOff.get(it.offeringId) ?? []).map((g) => maps.group.get(g)?.groupCode).join(', ')}
                      </div>
                      <button type="button" onClick={() => setTrayPickId(open ? null : it.id)} className="mt-1 rounded bg-indigo-700 px-2 py-0.5 font-semibold text-white hover:bg-indigo-800">
                        {open ? 'ปิด' : 'เลือกช่องที่จะลง'}
                      </button>
                      {open && (
                        <div className="anim-fade mt-1.5 flex flex-wrap gap-1">
                          {moves.length === 0 && <span className="text-slate-500">ไม่มีช่องที่ว่างพร้อมกัน</span>}
                          {moves.map((m) => (
                            <button
                              key={`${m.day}:${m.period}`}
                              type="button"
                              onClick={() => {
                                setTrayPickId(null);
                                placeItem(it, m.day, m.period);
                                masterSave(`ลง ${codeOf(it)} ที่${DAY_NAMES_TH[m.day]} คาบ ${m.period} (ทุกสัปดาห์)`, () =>
                                  api.moveItems(weekly.versionId, [{ itemId: it.id, dayOfWeek: m.day, startPeriod: m.period, status: 'scheduled' }]),
                                );
                              }}
                              className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[11px] text-emerald-800 hover:bg-emerald-100"
                            >
                              {DAY_SHORT[m.day]} คาบ {m.period}
                            </button>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="flex items-center gap-1.5 font-bold text-slate-900">
              <Inbox className="h-4 w-4 text-indigo-700" /> คาบค้างสอน ({owed.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">คาบที่งดสอนแล้วยังไม่ได้ชดเชย — กด "ลงชดเชย" แล้วเลือกช่องว่าง (เสาร์–อาทิตย์ได้)</p>
            {owed.length === 0 ? (
              <p className="mt-2 text-xs text-emerald-700">ไม่มีคาบค้าง ✓</p>
            ) : (
              <ul className="mt-2 space-y-1.5 text-xs">
                {owed.map((o) => (
                  <li key={o.id} className={`rounded-lg border p-2 ${o.id === placingId ? 'border-gold-500 bg-gold-100' : 'border-slate-200 bg-slate-50'}`}>
                    <div className="font-medium text-slate-800">
                      {subjectOf(o)?.subjectCode} {subjectOf(o)?.subjectName}
                    </div>
                    <div className="text-slate-500">
                      {groupsText(o)} · เดิม {DAY_SHORT[dayOfWeekOf(o.originalDate)]} {thDate(o.originalDate)} · {o.item.duration} คาบ
                      {unitOf(o) && <> · 📘 {unitOf(o)}</>}
                    </div>
                    {canAct(o) && (
                      <div className="mt-1 flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(null);
                            setPlacingId(o.id === placingId ? null : o.id);
                          }}
                          className="rounded bg-indigo-700 px-2 py-0.5 font-semibold text-white hover:bg-indigo-800"
                        >
                          {o.id === placingId ? 'ยกเลิก' : isAdmin ? 'ลงชดเชย' : 'ขอลงชดเชย'}
                        </button>
                        {isAdmin && (
                          <button type="button" onClick={() => restore(o)} className="text-slate-500 underline">
                            ยกเลิกการงดสอน
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {awayHere.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="font-bold text-slate-900">ไม่ได้สอนตามเวลาเดิมในสัปดาห์นี้ ({awayHere.length})</h2>
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {awayHere.map((o) => (
                  <li key={o.id} className="rounded bg-slate-50 px-2 py-1">
                    {subjectOf(o)?.subjectCode} ({DAY_SHORT[dayOfWeekOf(o.originalDate)]} คาบ {o.item.startPeriod}) → {o.date ? slotText(o.date, o.period) : o.kind === 'removed' ? 'ลบคาบ (ไม่ต้องชดเชย)' : actOf(o) ? `ติดกิจกรรม ${actOf(o)!.name} (รอจัดลงคาบ)` : 'งดสอน (ค้างสอน)'}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>

      {actForm && (
        <div className="anim-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="act-title">
          <form
            className="anim-pop max-h-[90vh] w-full max-w-lg space-y-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
            onSubmit={(e) => {
              e.preventDefault();
              saveActivity();
            }}
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 id="act-title" className="flex items-center gap-1.5 text-lg font-bold text-slate-900">
                  <Flag className="h-5 w-5 text-violet-700" /> เพิ่มกิจกรรมเฉพาะสัปดาห์
                </h2>
                <p className="text-xs text-slate-500">
                  คาบเรียนของกลุ่มที่เลือกในช่วงนี้จะถูกดึงออกเป็น "รอจัดลงคาบ" เฉพาะสัปดาห์นี้ · สัปดาห์ถัดไปเรียนตามปกติ · ลบกิจกรรมเมื่อไรคาบเดิมกลับที่เดิม
                </p>
              </div>
              <button type="button" onClick={() => setActForm(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="ปิด">
                <X className="h-5 w-5" />
              </button>
            </div>
            <label className="block text-sm">
              <span className="font-medium text-slate-700">ชื่อกิจกรรม</span>
              <input required minLength={2} maxLength={150} value={actForm.name} onChange={(e) => setActForm({ ...actForm, name: e.target.value })} placeholder="เช่น ประชุมสี" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="block text-sm">
                <span className="font-medium text-slate-700">วัน</span>
                <select value={actForm.date} onChange={(e) => setActForm({ ...actForm, date: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2">
                  {days.map((d) => {
                    const iso = addDays(weekStart, d - 1);
                    return (
                      <option key={iso} value={iso}>
                        {DAY_SHORT[d]} {thDate(iso)}
                      </option>
                    );
                  })}
                </select>
              </label>
              <label className="block text-sm">
                <span className="font-medium text-slate-700">เริ่มคาบ</span>
                <select value={actForm.start} onChange={(e) => setActForm({ ...actForm, start: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2">
                  {periods.map((t) => (
                    <option key={t.period} value={t.period}>
                      คาบ {t.period} ({t.startTime.slice(0, 5)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="font-medium text-slate-700">จำนวนคาบ</span>
                <select value={actForm.duration} onChange={(e) => setActForm({ ...actForm, duration: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2">
                  {periods
                    .filter((t) => t.period >= Number(actForm.start))
                    .slice(0, 4) // an activity takes at most 4 periods
                    .map((t, i) => (
                      <option key={t.period} value={i + 1}>
                        {i + 1} คาบ
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <fieldset className="text-sm">
              <legend className="font-medium text-slate-700">กลุ่มเรียน</legend>
              <label className="mt-1 flex items-center gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-2 py-1.5 text-xs font-semibold text-violet-800">
                <input type="checkbox" checked={actForm.all} onChange={(e) => setActForm({ ...actForm, all: e.target.checked })} />
                ทุกกลุ่มเรียน ({ctx.studentGroups.length} กลุ่ม) — เรียนพร้อมกันทุกห้อง
              </label>
              {!actForm.all && (
                <div className="mt-1 grid max-h-40 grid-cols-2 gap-1 overflow-y-auto">
                  {ctx.studentGroups.map((g) => (
                    <label key={g.id} className="flex items-center gap-1.5 rounded-md border border-slate-200 px-2 py-1 text-xs">
                      <input
                        type="checkbox"
                        checked={actForm.groupIds.includes(g.id)}
                        onChange={(e) =>
                          setActForm({ ...actForm, groupIds: e.target.checked ? [...actForm.groupIds, g.id] : actForm.groupIds.filter((x) => x !== g.id) })
                        }
                      />
                      {g.groupCode}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            <label className="block text-sm">
              <span className="font-medium text-slate-700">สถานที่ (ไม่บังคับ)</span>
              <select value={actForm.roomId} onChange={(e) => setActForm({ ...actForm, roomId: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="">— ไม่ระบุ —</option>
                {[...ctx.rooms]
                  .sort((a, b) => Number(Boolean(b.allowMultiGroup)) - Number(Boolean(a.allowMultiGroup)) || b.capacity - a.capacity)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {roomLabel(r.id)} · จุ {r.capacity} คน
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="font-medium text-slate-700">หมายเหตุ</span>
              <input maxLength={300} value={actForm.note} onChange={(e) => setActForm({ ...actForm, note: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setActForm(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
                ยกเลิก
              </button>
              <button type="submit" className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-800">
                เพิ่มกิจกรรม
              </button>
            </div>
          </form>
        </div>
      )}

      {roomPick && selected && (
        <div className="anim-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="เลือกห้องเรียน">
          <div className="anim-pop w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">เลือกห้องเรียน</h2>
                <p className="text-xs text-slate-500">
                  {subjectOf(selected)?.subjectCode} · {roomPick.permanent ? `${DAY_NAMES_TH[roomPick.day]} คาบ ${roomPick.period} (ทุกสัปดาห์)` : slotText(roomPick.date, roomPick.period)} · ตอนนี้ {roomText(selected)}
                </p>
              </div>
              <button type="button" onClick={() => setRoomPick(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="ปิด">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 grid max-h-72 grid-cols-2 gap-2 overflow-y-auto">
              {roomPick.rooms.length === 0 && <p className="col-span-2 text-sm text-slate-500">ไม่มีห้องว่างในช่วงนี้</p>}
              {roomPick.rooms.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() =>
                    roomPick.permanent ? permanent(selected, roomPick.day, roomPick.period, r.id) : moveTo(selected, roomPick.date, roomPick.period, r.id)
                  }
                  className={`rounded-lg border p-2 text-left text-sm hover:brightness-95 ${r.shared ? 'border-gold-500 bg-gold-100' : 'border-slate-200 bg-slate-50'}`}
                >
                  <div className="font-semibold text-slate-800">{r.shared ? `🏟️ ${r.code}` : `ห้อง ${r.code}`}</div>
                  <div className="text-[11px] text-slate-500">
                    จุ {r.capacity} คน{r.shared ? ' · ใช้ร่วมหลายกลุ่มได้' : ''}
                  </div>
                </button>
              ))}
            </div>
            {!isAdmin && <p className="mt-2 text-[11px] text-slate-500">เลือกห้องแล้วระบบจะส่งคำขอถึงฝ่ายวิชาการเพื่ออนุมัติ</p>}
            {isAdmin &&
              (newRoom ? (
                <form
                  className="mt-3 space-y-2 rounded-lg border border-slate-200 p-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const capacity = Number(newRoom.capacity);
                    void run(`เพิ่ม${newRoom.shared ? 'โดม/ห้องใช้ร่วม' : 'ห้อง'} "${newRoom.code}" แล้ว — คลิกคาบอีกครั้งเพื่อย้ายไปห้องนี้`, async () => {
                      await api.addRoom(newRoom.code.trim(), capacity, newRoom.shared);
                      setNewRoom(null);
                      setData(await api.scheduleLatest(profile, true));
                    });
                  }}
                >
                  <div className="text-xs font-semibold text-slate-700">เพิ่มห้องหรือโดมของวิทยาลัย</div>
                  <input
                    required
                    maxLength={30}
                    value={newRoom.code}
                    onChange={(e) => setNewRoom({ ...newRoom, code: e.target.value })}
                    placeholder="ชื่อ/รหัสห้อง เช่น โดมวิทยาลัย"
                    className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      required
                      type="number"
                      min={1}
                      max={5000}
                      value={newRoom.capacity}
                      onChange={(e) => setNewRoom({ ...newRoom, capacity: e.target.value })}
                      placeholder="ความจุ (คน)"
                      className="w-32 rounded border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <label className="flex items-center gap-1 text-xs text-slate-700">
                      <input type="checkbox" checked={newRoom.shared} onChange={(e) => setNewRoom({ ...newRoom, shared: e.target.checked })} />
                      ใช้ร่วมหลายกลุ่มพร้อมกัน (โดม)
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setNewRoom(null)} className="rounded border border-slate-300 px-2.5 py-1 text-xs">
                      ยกเลิก
                    </button>
                    <button type="submit" className="rounded bg-indigo-700 px-2.5 py-1 text-xs font-semibold text-white">
                      บันทึกห้อง
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setNewRoom({ code: 'โดมวิทยาลัย', capacity: '500', shared: true })}
                  className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline"
                >
                  <Plus className="h-3.5 w-3.5" /> เพิ่มห้องหรือโดมของวิทยาลัย
                </button>
              ))}
          </div>
        </div>
      )}

      {asking && (
        <div className="anim-fade fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="reason-title">
          <form
            className="anim-pop w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
            onSubmit={(e) => {
              e.preventDefault();
              sendAsk();
            }}
          >
            <h2 id="reason-title" className="text-lg font-bold text-slate-900">
              ระบุเหตุผลของคำขอ
            </h2>
            <p className="mt-1 text-sm text-slate-600">{asking.label}</p>
            <label className="mt-3 block text-sm font-medium text-slate-700">
              เหตุผล <span className="text-rose-600">*</span>
              <textarea
                autoFocus
                required
                maxLength={500}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="เช่น ติดประชุมคณะกรรมการ, ห้องเดิมแอร์เสีย, ต้องใช้ห้องแล็บ"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
              />
            </label>
            <p className="mt-1 text-[11px] text-slate-500">ผู้ดูแลระบบจะเห็นเหตุผลนี้ตอนพิจารณาอนุมัติ</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setAsking(null)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
                ยกเลิก
              </button>
              <button type="submit" disabled={!reason.trim()} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">
                ส่งคำขอ
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
