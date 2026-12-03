import { Fragment, useLayoutEffect, useRef } from 'react';
import { DAY_NAMES_TH, SCHOOL_LUNCH_PERIOD, groupNumber, type ScheduleItem, type Subject } from '@ptc/shared';
import { COLLEGE_NAME, groupLevelLabel, hhmm, type ScheduleIndex, type SheetKind } from '../lib/timetable';

const TITLE: Record<SheetKind, string> = { group: 'ตารางเรียน', teacher: 'ตารางสอน', room: 'ตารางการใช้ห้อง' };
/** Printable height of A4 landscape with 8mm margins (210 - 16), in CSS px. */
const PAGE_HEIGHT_PX = (194 * 96) / 25.4;
/** Keep a little room: print layout is measured on screen and can come out a few px taller. */
const FIT_MARGIN = 0.97;

/** Scale one sheet down (CSS zoom) so its height fits one A4-landscape page. */
export function fitSheetToPage(el: HTMLElement): void {
  el.style.zoom = '1';
  const h = el.offsetHeight;
  const max = PAGE_HEIGHT_PX * FIT_MARGIN;
  if (h > max) el.style.zoom = String(Math.floor((max / h) * 1000) / 1000);
}

const SIGNERS = ['หัวหน้าแผนกวิชา', 'หัวหน้างานพัฒนาหลักสูตรและการจัดการเรียนรู้', 'รองผู้อำนวยการฝ่ายวิชาการ', 'ผู้อำนวยการ'];

/**
 * One A4-landscape timetable in the college's official layout (ตารางเรียน/ตารางสอน/ตารางการใช้ห้อง):
 * header with seal + subject list, week grid with the flag-ceremony and lunch columns, signatures.
 */
export function TimetableSheet({ ix, kind, targetId }: { ix: ScheduleIndex; kind: SheetKind; targetId: string }) {
  const { c } = ix;
  const sheetRef = useRef<HTMLElement>(null);
  const items = ix.itemsFor(kind, targetId);
  const group = kind === 'group' ? ix.groupById.get(targetId) : undefined;
  const lunch = group?.lunchPeriod ?? SCHOOL_LUNCH_PERIOD;

  const slots = [...c.timeSlots].sort((a, b) => a.period - b.period);
  const openDays = [...new Set(slots.flatMap((s) => s.openDays))].sort((a, b) => a - b);
  const days = openDays.length > 0 ? openDays : [1, 2, 3, 4, 5];
  const teaching = slots.filter((s) => s.period !== lunch);
  const lunchSlot = slots.find((s) => s.period === lunch);

  // Subjects on this sheet: everything the target is registered for (group) or actually has (teacher/room).
  const subjectIds = new Set<string>();
  if (group) {
    for (const [offeringId, groupIds] of ix.groupsByOffering) {
      const o = ix.offById.get(offeringId);
      if (o && o.termId === c.term.id && groupIds.includes(targetId)) subjectIds.add(o.subjectId);
    }
  }
  for (const i of items) {
    const s = ix.subjectOf(i);
    if (s) subjectIds.add(s.id);
  }
  const subjects = [...subjectIds].map((id) => ix.subjById.get(id)!).filter(Boolean).sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
  const rowsPerSide = Math.max(5, Math.ceil(subjects.length / 2));
  const sides = [subjects.slice(0, rowsPerSide), subjects.slice(rowsPerSide)];
  const total = subjects.reduce(
    (t, s) => ({ t: t.t + (s.theoryHours ?? 0), p: t.p + (s.practiceHours ?? 0), n: t.n + s.credits }),
    { t: 0, p: 0, n: 0 },
  );

  const info: Array<[string, string]> = [['ภาคเรียนที่', `${c.term.semester}/${c.term.academicYear}`]];
  if (group) {
    const advisor = ix.advisorOf(group);
    info.push(
      ['ครูที่ปรึกษา', advisor?.fullName ?? 'ยังไม่กำหนด'],
      ['รหัสกลุ่มเรียน', groupNumber(group, c.displayNames)],
      ['ชื่อกลุ่มเรียน', `${ix.groupName(group.id)} (${groupLevelLabel(group)})`],
      ['แผนกวิชา', (ix.deptById.get(group.departmentId)?.name ?? '').replace(/^แผนกวิชา\s*/, '')],
    );
  } else if (kind === 'teacher') {
    const t = ix.staffById.get(targetId);
    const periods = items.reduce((n, i) => n + i.duration, 0);
    const advising = c.studentGroups.filter((g) => g.advisorStaffId === targetId).map((g) => ix.groupName(g.id));
    info.push(
      ['ชื่อ-สกุล', t?.fullName ?? '-'],
      ['ตำแหน่ง', t?.position ?? 'ครู'],
      ['แผนกวิชา', (t?.departmentId ? ix.deptById.get(t.departmentId)?.name ?? '' : '').replace(/^แผนกวิชา\s*/, '') || '-'],
      ['ครูที่ปรึกษา', advising.length > 0 ? advising.join(', ') : '-'],
      ['ภาระสอน', `${periods} คาบ/สัปดาห์`],
    );
  } else {
    const r = ix.roomById.get(targetId);
    info.push(
      ['ห้อง', r ? ix.roomName(r.id) : '-'],
      ['อาคาร', r ? ix.buildingById.get(r.buildingId)?.name ?? '-' : '-'],
      ['ประเภทห้อง', r ? ix.roomTypeById.get(r.roomTypeId)?.name ?? '-' : '-'],
      ['ความจุ', r ? `${r.capacity} ที่นั่ง` : '-'],
    );
  }

  const cellText = (i: ScheduleItem, s: Subject | undefined) => {
    const teachers = (ix.teachersByItem.get(i.id) ?? []).map((t) => ix.staffById.get(t)?.fullName ?? '').filter(Boolean).join(', ');
    const groups = ix.groupsOf(i).map((g) => ix.groupName(g)).join(', ');
    const room = i.roomId ? ix.roomName(i.roomId) : '';
    const sub = i.subgroupId ? `กลุ่ม ${ix.subgroupById.get(i.subgroupId)?.code ?? ''} · ` : '';
    const gIds = ix.groupsOf(i);
    // Combined class: say which group(s) study together with this one.
    const together =
      gIds.length > 1
        ? kind === 'group'
          ? `เรียนรวมกับ ${gIds.filter((g) => g !== targetId).map((g) => ix.groupName(g)).join(', ')}`
          : 'เรียนรวม'
        : '';
    const line = kind === 'group' ? [teachers, room, together] : kind === 'teacher' ? [groups, room, together] : [groups, teachers, together];
    return { name: s?.subjectName ?? '-', code: s?.subjectCode ?? '', detail: sub + line.filter(Boolean).join(' - ') };
  };

  const dayRow = (day: number) => {
    const cells: React.ReactNode[] = [];
    for (let idx = 0; idx < teaching.length; ) {
      const period = teaching[idx]!.period;
      const here = items.filter((i) => i.dayOfWeek === day && i.startPeriod === period);
      if (here.length === 0) {
        cells.push(<td key={period} className="tt-cell" />);
        idx++;
        continue;
      }
      // Span the longest item, but never across the lunch column or past the last period.
      let span = 1;
      const want = Math.max(...here.map((i) => i.duration));
      while (span < want && teaching[idx + span] && teaching[idx + span]!.period === period + span) span++;
      cells.push(
        <td key={period} colSpan={span} className="tt-cell tt-filled">
          {here.map((i) => {
            const t = cellText(i, ix.subjectOf(i));
            return (
              <div key={i.id} className="tt-entry">
                <strong>{t.name}</strong>
                <span>{t.code}</span>
                <span>{t.detail}</span>
              </div>
            );
          })}
        </td>,
      );
      idx += span;
    }
    return cells;
  };

  const lunchIndex = teaching.findIndex((s) => s.period > lunch);
  const before = lunchSlot ? (lunchIndex === -1 ? teaching : teaching.slice(0, lunchIndex)) : teaching;
  const after = lunchSlot && lunchIndex !== -1 ? teaching.slice(lunchIndex) : [];

  // Shrink a long sheet (many subjects, stacked subgroups) so it always prints on one page.
  // PrintPortal fits every sheet again once the Sarabun font and the seal have loaded (they make it taller).
  useLayoutEffect(() => {
    if (sheetRef.current) fitSheetToPage(sheetRef.current);
  });

  return (
    <article ref={sheetRef} className="tt-sheet">
      <table className="tt-head">
        <tbody>
          <tr>
            <td className="tt-id" rowSpan={rowsPerSide + 2}>
              <div className="tt-brand">
                <img src="/college-logo.png" alt={`ตราสัญลักษณ์${COLLEGE_NAME}`} />
                <span>
                  {TITLE[kind]} {COLLEGE_NAME}
                </span>
              </div>
              <dl>
                {info.map(([k, v]) => (
                  <Fragment key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </Fragment>
                ))}
              </dl>
            </td>
            {[0, 1].map((side) => (
              <Fragment key={side}>
                <th className="tt-code">รหัสวิชา</th>
                <th>ชื่อรายวิชา</th>
                <th className="tt-n">ท.</th>
                <th className="tt-n">ป.</th>
                <th className="tt-n">น.</th>
                <th className="tt-n">ช.</th>
              </Fragment>
            ))}
          </tr>
          {Array.from({ length: rowsPerSide }, (_, r) => (
            <tr key={r}>
              {sides.map((list, side) => {
                const s = list[r];
                return (
                  <Fragment key={side}>
                    <td className="tt-code">{s?.subjectCode}</td>
                    <td>{s?.subjectName}</td>
                    <td className="tt-n">{s ? s.theoryHours ?? 0 : ''}</td>
                    <td className="tt-n">{s ? s.practiceHours ?? 0 : ''}</td>
                    <td className="tt-n">{s ? s.credits : ''}</td>
                    <td className="tt-n">{s ? (s.theoryHours ?? 0) + (s.practiceHours ?? 0) : ''}</td>
                  </Fragment>
                );
              })}
            </tr>
          ))}
          <tr>
            <td colSpan={2} className="tt-total">
              รวม
            </td>
            <td className="tt-n">{total.t}</td>
            <td className="tt-n">{total.p}</td>
            <td className="tt-n">{total.n}</td>
            <td className="tt-n">{total.t + total.p}</td>
            <td colSpan={6} />
          </tr>
        </tbody>
      </table>

      {/* One tbody: rowSpan of the flag/lunch columns cannot cross a thead/tbody boundary. */}
      <table className="tt-grid">
        <tbody>
          <tr className="tt-hrow">
            <th className="tt-day">เวลา</th>
            <th className="tt-flag-time">
              07:40
              <br />
              08:00
            </th>
            {before.map((s) => (
              <th key={s.period}>
                {hhmm(s.startTime)} - {hhmm(s.endTime)}
              </th>
            ))}
            {lunchSlot && (
              <th className="tt-lunch-time">
                {hhmm(lunchSlot.startTime)}
                <br />
                {hhmm(lunchSlot.endTime)}
              </th>
            )}
            {after.map((s) => (
              <th key={s.period}>
                {hhmm(s.startTime)} - {hhmm(s.endTime)}
              </th>
            ))}
          </tr>
          <tr className="tt-hrow">
            <th className="tt-day">วัน/คาบ</th>
            <td className="tt-vertical" rowSpan={days.length + 1}>
              <span>กิจกรรมหน้าเสาธง</span>
            </td>
            {before.map((s) => (
              <th key={s.period}>{s.period}</th>
            ))}
            {lunchSlot && (
              <td className="tt-vertical" rowSpan={days.length + 1}>
                <span>พักกลางวัน</span>
              </td>
            )}
            {after.map((s) => (
              <th key={s.period}>{s.period}</th>
            ))}
          </tr>
          {days.map((day) => (
            <tr key={day}>
              <th className="tt-day">วัน{DAY_NAMES_TH[day]}</th>
              {dayRow(day)}
            </tr>
          ))}
        </tbody>
      </table>

      <footer className="tt-signs">
        {SIGNERS.map((role) => (
          <div key={role}>
            <p>ลงชื่อ..................................................</p>
            <p>(..................................................)</p>
            <p>{role}</p>
          </div>
        ))}
      </footer>
    </article>
  );
}
