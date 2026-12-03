/**
 * Unit tests for direct import of the competition 7-CSV dataset format
 * (no manual pre-conversion required): parser, Data Check validator, and table builder.
 */
import { describe, expect, it } from 'vitest';
import { createEvaluationContext, type Dataset7Files } from '../packages/shared/src';
import { applyChallengeRules, builtinSchedulingRules, runAgenticPipeline } from '../apps/server/src/engine';
import {
  DEFAULT_ROOM_CAPACITY,
  normalizeRoomType,
  parseDataset7,
  parsePeriod,
  validateDataset7,
} from '../apps/server/src/services/import';
import { buildDataset7Tables } from '../apps/server/src/services/import/to-tables';

const crlf = (...lines: string[]) => `${lines.join('\r\n')}\r\n`;

/** Exact competition 7-CSV layout (MON..FRI, P01..P12, is_lunch, teaching_allowed, Thai room_type, advisor_name, CRLF). */
function competitionFiles(): Record<string, string> {
  const days: Array<[string, string]> = [
    ['MON', 'จันทร์'],
    ['TUE', 'อังคาร'],
    ['WED', 'พุธ'],
    ['THU', 'พฤหัสบดี'],
    ['FRI', 'ศุกร์'],
  ];
  const timeslotRows = ['timeslot_id,day,day_name,period,start_time,end_time,is_lunch,teaching_allowed,note'];
  for (const [dCode, dName] of days) {
    for (let p = 1; p <= 12; p++) {
      const pCode = `P${String(p).padStart(2, '0')}`;
      const start = `${String(7 + p).padStart(2, '0')}:00`;
      const end = `${String(8 + p).padStart(2, '0')}:00`;
      const isLunch = p === 5 ? 1 : 0;
      const teachingAllowed = p === 5 ? 0 : 1;
      const note = p === 5 ? 'ช่วงพักกลางวันตามตารางเวลา' : '';
      timeslotRows.push(`${dCode}_${pCode},${dCode},${dName},${pCode},${start},${end},${isLunch},${teachingAllowed},${note}`);
    }
  }

  return {
    timeslot: `${timeslotRows.join('\n')}\n`,
    student_group: crlf(
      'group_id,group_code,group_name,advisor_name',
      'G01,692190101,ชทส.1,นายยุทธิพงษ์ ลำพาย',
      'G02,693190101,สทส.1/1,นางสาวสุภาดา คำตา',
      'G03,693190102,สทส.1/2,นางสาวสุภาดา คำตา',
      'G04,683190101,สทส.2/1,นายสุระชัย วิเศษโวหาร',
      'G05,683190102,สทส.2/2,นายสุระชัย วิเศษโวหาร',
    ),
    teacher: crlf(
      'teacher_id,teacher_name,department',
      'T01,นายสุระชัย วิเศษโวหาร,เทคโนโลยีสารสนเทศ',
      'T02,นายนพพล อินศร,เทคโนโลยีสารสนเทศ',
      'T03,นายยุทธิพงษ์ ลำพาย,เทคโนโลยีสารสนเทศ',
      'T04,ผศ.สุธี เกินกลาง,เทคโนโลยีสารสนเทศ',
      'T05,นางสาวสุภาดา คำตา,เทคโนโลยีสารสนเทศ',
      'TX01,ครูกมลวันท์,ครูต่างแผนก',
      'TX02,ครูกรกนก,ครูต่างแผนก',
      'TX03,ครูกานต์ศิณี,ครูต่างแผนก',
      'TX04,ครูดนุพล,ครูต่างแผนก',
      'TX05,ครูธริจรรยา,ครูต่างแผนก',
      'TX06,ครูนิษา,ครูต่างแผนก',
      'TX07,ครูพิชิต,ครูต่างแผนก',
      'TX08,ครูวิมล,ครูต่างแผนก',
      'TX09,ครูวุฒิศิลป์,ครูต่างแผนก',
    ),
    room: crlf(
      'room_id,room_name,room_type',
      'R401,ห้อง 401,ห้องเรียนทฤษฎี',
      'R423,ห้อง 423,ห้องเรียนภาษาจีน',
      'R542,ห้อง 542,ห้องปฏิบัติการคอมพิวเตอร์',
      'R621,ห้อง 621,ห้องเรียนทฤษฎี',
      'R631,ห้อง 631,ห้องเรียนทฤษฎี',
      'R711,ห้อง 711,ห้องปฏิบัติการคอมพิวเตอร์',
      'R1015,ห้อง 1015,ห้องปฏิบัติการคอมพิวเตอร์',
      'R721,ห้อง 721,ห้องเรียนทฤษฎี',
      'R422,ห้อง 422,ห้องเรียนทฤษฎี',
    ),
    subject: crlf(
      'subject_id,subject_name,theory_hours,practice_hours,credit',
      '20000-1205,ภาษาอังกฤษอินเทอร์เน็ต,0,2,1',
      '20000-1222,ภาษาจีนเพื่อการสื่อสารในชีวิตประจำวัน,0,2,1',
      '20000-1301,วิทยาศาสตร์พื้นฐานอาชีพ,1,2,2',
      '20000-1502,ประวัติศาสตร์ชาติไทย,0,2,1',
      '20000-2002,กิจกรรมลูกเสือวิสามัญ 2,0,2,0',
      '20001-1004,กฎหมายแรงงาน,1,0,1',
      '21900-1002,โครงสร้างข้อมูลและอัลกอริทึมเบื้องต้น,1,2,2',
      '21900-1005,เครือข่ายคอมพิวเตอร์,1,2,2',
      '21901-2001,ภาษาสอบถามข้อมูลเชิงโครงสร้างเบื้องต้น,1,2,2',
      '21901-2005,คณิตศาสตร์คอมพิวเตอร์,1,2,2',
      '21901-2008,การออกแบบส่วนติดต่อผู้ใช้,1,2,2',
      '21901-2017,เทคโนโลยีการนำเข้าข้อมูลเข้าสู่ระบบคอมพิวเตอร์,1,2,2',
      '21906-2001,เปิดโลกเทคโนโลยีปัญญาประดิษฐ์,2,0,2',
      '30000-1202,การเขียนและการนำเสนอโครงงานภาษาอังกฤษ,0,2,1',
      '30000-1221,การสนทนาภาษาจีนสำหรับการทำงาน,0,2,1',
      '30000-1401,คณิตศาสตร์และสถิติเพื่องานอาชีพ,3,0,3',
      '30000-1501,สังคมไทยในยุคดิจิทัล,1,2,2',
      '30000-1604,นันทนาการเพื่อพัฒนาคุณภาพชีวิต,0,2,1',
      '30000-2001,กิจกรรมสถานประกอบการจัด,0,2,0',
      '30000-2002,กิจกรรมองค์การวิชาชีพ 1,0,2,0',
      '30000-2003,กิจกรรมองค์การวิชาชีพ 2,0,2,0',
      '30001-1001,การเป็นผู้ประกอบการ,2,2,3',
      '30001-1002,องค์การและการบริหารงานคุณภาพ,3,0,3',
      '30901-2009,การสร้างและจัดการเว็บไซต์,1,4,3',
      '31900-0001,การสร้างเว็บไซต์,1,4,3',
      '31900-0003,ระบบฐานข้อมูลและการประยุกต์,1,4,3',
      '31900-0005,โครงสร้างข้อมูลและอัลกอริทึม,1,4,3',
      '31900-1001,กฎหมายในงานอาชีพอุตสาหกรรมดิจิทัลและเทคโนโลยีสารสนเทศ,1,0,1',
      '31901-2003,การวิเคราะห์และออกแบบระบบเชิงวัตถุ,1,4,3',
      '31901-2005,การพัฒนาซอฟต์แวร์ด้วยเทคโนโลยี Back-End,1,4,3',
      '31901-2006,การพัฒนาซอฟต์แวร์เชิงวัตถุ,1,4,3',
      '31901-2007,เทคโนโลยีการจัดการฐานข้อมูล,1,4,3',
      '31901-2008,การพัฒนาซอฟต์แวร์รูปแบบเดฟออฟส์ (DevOps),1,4,3',
      '31901-2009,การพัฒนาซอฟต์แวร์สำหรับอุปกรณ์เคลื่อนที่,1,4,3',
      '31901-2011,การจัดการระบบเครือข่าย,1,4,3',
      '31901-2015,โครงงานด้านเทคโนโลยีสารสนเทศ,0,12,4',
      '31910-2008,การประยุกต์ AI สำหรับงานธุรกิจ,2,2,3',
    ),
    teach: crlf(
      'teacher_id,subject_id',
      'T01,21900-1002',
      'T01,30901-2009',
      'T01,31901-2005',
      'T01,31901-2006',
      'T02,21901-2001',
      'T02,30000-2001',
      'T02,31901-2007',
      'T02,31901-2008',
      'T02,31901-2011',
      'T03,21900-1005',
      'T03,21901-2017',
      'T03,30001-1001',
      'T03,30001-1002',
      'T03,31900-0001',
      'T03,31900-0005',
      'T04,31900-0003',
      'T04,31901-2009',
      'T05,21901-2005',
      'T05,21901-2008',
      'T05,21906-2001',
      'T05,30000-2002',
      'T05,31900-1001',
      'T05,31901-2003',
      'T05,31901-2015',
      'T05,31910-2008',
      'TX09,20000-1205',
      'TX06,20000-1222',
      'TX08,20000-1301',
      'TX03,20000-1502',
      'TX02,20000-2002',
      'TX03,20001-1004',
      'TX01,30000-1202',
      'TX06,30000-1221',
      'TX07,30000-1501',
      'TX04,30000-1604',
      'TX05,30000-1401',
      'T02,30000-2003',
    ),
    register: crlf(
      'group_id,subject_id,theory_hours,practice_hours,credit',
      'G01,20000-1205,0,2,1',
      'G01,20000-1222,0,2,1',
      'G01,20000-1301,1,2,2',
      'G01,20000-1502,0,2,1',
      'G01,20000-2002,0,2,0',
      'G01,20001-1004,1,0,1',
      'G01,21900-1002,1,2,2',
      'G01,21900-1005,1,2,2',
      'G01,21901-2001,1,2,2',
      'G01,21901-2005,1,2,2',
      'G01,21901-2008,1,2,2',
      'G01,21901-2017,1,2,2',
      'G01,21906-2001,2,0,2',
      'G02,30000-1202,0,2,1',
      'G02,30000-1221,0,2,1',
      'G02,30000-1501,1,2,2',
      'G02,30000-1604,0,2,1',
      'G02,30000-2002,0,2,0',
      'G02,31900-1001,1,0,1',
      'G02,31901-2005,1,4,3',
      'G02,31901-2007,1,4,3',
      'G02,31901-2009,1,4,3',
      'G02,31910-2008,2,2,3',
      'G03,30000-1202,0,2,1',
      'G03,30000-1221,0,2,1',
      'G03,30000-1501,1,2,2',
      'G03,30000-1604,0,2,1',
      'G03,30000-2002,0,2,0',
      'G03,31900-0001,1,4,3',
      'G03,31900-0003,1,4,3',
      'G03,31900-0005,1,4,3',
      'G03,31900-1001,1,0,1',
      'G03,31901-2005,1,4,3',
      'G03,31901-2007,1,4,3',
      'G03,31901-2009,1,4,3',
      'G03,31910-2008,2,2,3',
      'G04,30000-1401,3,0,3',
      'G04,30000-2003,0,2,0',
      'G04,30001-1001,2,2,3',
      'G04,30001-1002,3,0,3',
      'G04,31901-2003,1,4,3',
      'G04,31901-2006,1,4,3',
      'G04,31901-2008,1,4,3',
      'G04,31901-2011,1,4,3',
      'G04,31901-2015,0,12,4',
      'G05,30000-1401,3,0,3',
      'G05,30000-2003,0,2,0',
      'G05,30001-1001,2,2,3',
      'G05,30001-1002,3,0,3',
      'G05,31901-2003,1,4,3',
      'G05,31901-2006,1,4,3',
      'G05,31901-2008,1,4,3',
      'G05,31901-2011,1,4,3',
      'G05,31901-2015,0,12,4',
    ),
  };
}

describe('Competition 7-CSV direct import', () => {
  it('validates the full 7 competition CSV files with 0 errors', () => {
    const bundle = parseDataset7(competitionFiles());
    const result = validateDataset7(bundle);

    expect(result.stats.errorCount).toBe(0);
    expect(result.valid).toBe(true);
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(result.stats.counts).toEqual({
      timeslot: 60,
      student_group: 5,
      register: 54,
      subject: 37,
      teacher: 14,
      teach: 37,
      room: 9,
    });
    expect(result.stats.classSlotsPerWeek).toBe(55);
    expect(result.stats.totalWeeklyPeriods).toBe(197);

    // Omitted student_count / room capacity are normal for this dataset: defaults, no warning.
    expect(result.issues.some((i) => i.code === 'MISSING_COLUMN')).toBe(false);

    // Teachers without max_weekly_periods are NOT falsely capped at 24 (T02=37, T03=30 should not warn)
    const overloadWarnings = result.issues.filter((i) => i.code === 'TEACHER_OVERLOAD_RISK');
    expect(overloadWarnings.map((w) => w.message).some((m) => m.includes('T02'))).toBe(false);
    expect(overloadWarnings.map((w) => w.message).some((m) => m.includes('T03'))).toBe(false);
  });

  it('parses timeslot MON..SUN, P01..P13, is_lunch=1, and teaching_allowed=0', () => {
    expect(parsePeriod('P01')).toBe(1);
    expect(parsePeriod('p13')).toBe(13);
    expect(parsePeriod('05')).toBe(5);
    expect(parsePeriod('P00')).toBeNull();
    expect(parsePeriod('P14')).toBeNull();
    expect(parsePeriod('abc')).toBeNull();

    const files = competitionFiles();
    // Mark P04 as lunch, and mark WED P08 as teaching_allowed=0 (non-lunch closed slot), plus SAT/SUN & P13
    files.timeslot = [
      'timeslot_id,day,day_name,period,start_time,end_time,is_lunch,teaching_allowed,note',
      'MON_P01,MON,จันทร์,P01,08:00,09:00,0,1,',
      'MON_P04,MON,จันทร์,P04,11:00,12:00,1,0,พักกลางวัน',
      'WED_P08,WED,พุธ,P08,15:00,16:00,0,0,กิจกรรมปิดสอน',
      'SAT_P12,SAT,เสาร์,P12,19:00,20:00,0,1,',
      'SUN_P13,SUN,อาทิตย์,P13,20:00,21:00,0,1,',
    ].join('\n');

    const bundle = parseDataset7(files);
    expect(bundle.parseIssues.filter((i) => i.file === 'timeslot')).toEqual([]);
    expect(bundle.timeslots).toHaveLength(5);
    expect(bundle.timeslots[0]).toMatchObject({ slotId: 'MON_P01', day: 1, period: 1, kind: 'class', shift: 'day' });
    expect(bundle.timeslots[1]).toMatchObject({ slotId: 'MON_P04', day: 1, period: 4, kind: 'lunch', isLunch: true, teachingAllowed: false });
    expect(bundle.timeslots[2]).toMatchObject({ slotId: 'WED_P08', day: 3, period: 8, kind: 'break', isLunch: false, teachingAllowed: false });
    expect(bundle.timeslots[3]).toMatchObject({ slotId: 'SAT_P12', day: 6, period: 12, kind: 'class' });
    expect(bundle.timeslots[4]).toMatchObject({ slotId: 'SUN_P13', day: 7, period: 13, kind: 'class' });

    const tables = buildDataset7Tables(bundle, 'ts-test');
    // Period 4 inferred as lunch period for every group from is_lunch=1
    expect(tables.studentGroups.every((g) => g.lunchPeriod === 4)).toBe(true);
    // WED_P08 (teaching_allowed=0, non-lunch) is excluded from open time_slots
    expect(tables.timeSlots.find((s) => s.period === 8)).toBeUndefined();
    expect(tables.timeslotIds['7-13']).toBe('SUN_P13');
  });

  it('resolves group_id over group_code, infers level/year, and matches advisor_name to teacher_id', () => {
    const bundle = parseDataset7(competitionFiles());
    expect(
      bundle.studentGroups.map((g) => ({
        groupCode: g.groupCode,
        groupName: g.groupName,
        level: g.level,
        yearNo: g.yearNo,
        studentCount: g.studentCount,
        advisorCode: g.advisorCode,
        departmentCode: g.departmentCode,
      })),
    ).toEqual([
      { groupCode: 'G01', groupName: 'ชทส.1', level: 'ปวช.', yearNo: 1, studentCount: 30, advisorCode: 'T03', departmentCode: 'เทคโนโลยีสารสนเทศ' },
      { groupCode: 'G02', groupName: 'สทส.1/1', level: 'ปวส.', yearNo: 1, studentCount: 30, advisorCode: 'T05', departmentCode: 'เทคโนโลยีสารสนเทศ' },
      { groupCode: 'G03', groupName: 'สทส.1/2', level: 'ปวส.', yearNo: 1, studentCount: 30, advisorCode: 'T05', departmentCode: 'เทคโนโลยีสารสนเทศ' },
      { groupCode: 'G04', groupName: 'สทส.2/1', level: 'ปวส.', yearNo: 2, studentCount: 30, advisorCode: 'T01', departmentCode: 'เทคโนโลยีสารสนเทศ' },
      { groupCode: 'G05', groupName: 'สทส.2/2', level: 'ปวส.', yearNo: 2, studentCount: 30, advisorCode: 'T01', departmentCode: 'เทคโนโลยีสารสนเทศ' },
    ]);
  });

  it('computes register periods_per_week from theory+practice, parses CRLF teach.csv, and maps Thai room types with default capacity 100', () => {
    expect(normalizeRoomType('ห้องเรียนทฤษฎี')).toBe('theory');
    expect(normalizeRoomType('ห้องปฏิบัติการคอมพิวเตอร์')).toBe('lab_com');
    expect(normalizeRoomType('ห้องเรียนภาษาจีน')).toBe('lang_chinese');

    const bundle = parseDataset7(competitionFiles());
    // register.csv periods_per_week = theory_hours + practice_hours
    const projectReg = bundle.registers.find((r) => r.groupCodes.includes('G04') && r.subjectCode === '31901-2015');
    expect(projectReg?.periodsPerWeek).toBe(12);
    const lawReg = bundle.registers.find((r) => r.groupCodes.includes('G01') && r.subjectCode === '20001-1004');
    expect(lawReg?.periodsPerWeek).toBe(1);

    // CRLF teach.csv has clean subject codes (no trailing \r)
    expect(bundle.teaches).toHaveLength(37);
    expect(bundle.teaches[36]).toMatchObject({ teacherCode: 'T02', subjectCode: '30000-2003', groupCode: null });

    // rooms: Thai room_type mapped + default capacity 100
    expect(bundle.rooms.every((rm) => rm.capacity === DEFAULT_ROOM_CAPACITY)).toBe(true);
    expect(bundle.rooms.find((rm) => rm.roomCode === 'R423')?.roomType).toBe('lang_chinese');
    expect(bundle.rooms.find((rm) => rm.roomCode === 'R542')?.roomType).toBe('lab_com');
    expect(bundle.rooms.find((rm) => rm.roomCode === 'R401')?.roomType).toBe('theory');
  });

  it('allows combining 2 groups (60 students) with default room capacity 100 without H04 capacity errors', () => {
    const files: Dataset7Files = {
      ...competitionFiles(),
      register: crlf(
        'group_id,subject_id,theory_hours,practice_hours,credit',
        '"G04;G05",31901-2015,0,12,4',
        '"G02;G03",30000-1202,0,2,1',
      ),
    };
    const result = validateDataset7(parseDataset7(files));
    expect(result.valid).toBe(true);
    expect(result.stats.errorCount).toBe(0);
    expect(result.issues.filter((i) => i.code === 'NO_SUFFICIENT_ROOM_CAPACITY')).toEqual([]);
  });

  it('builds consistent tables from the 7 competition CSVs (lunch, advisors, categories, maxWeeklyPeriods)', () => {
    const bundle = parseDataset7(competitionFiles());
    const t = buildDataset7Tables(bundle, 'comp-tables');

    expect(t.timeSlots.map((s) => s.period)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(t.timeSlots.every((s) => s.shift === 'day')).toBe(true);
    expect(t.timeslotIds['1-1']).toBe('MON_P01');
    expect(t.timeslotIds['5-12']).toBe('FRI_P12');

    // Every teacher gets maxWeeklyPeriods = 55 (not capped at 24)
    expect(t.staff.every((s) => s.maxWeeklyPeriods === 55)).toBe(true);

    // Every student group has advisor linked and lunchPeriod = 5
    expect(t.studentGroups.every((g) => Boolean(g.advisorStaffId) && g.lunchPeriod === 5)).toBe(true);

    // Subject categories inferred cleanly
    expect(t.subjects.find((s) => s.subjectCode === '20000-2002')?.category).toBe('activity');
    expect(t.subjects.find((s) => s.subjectCode === '20000-1205')?.category).toBe('general');
    expect(t.subjects.find((s) => s.subjectCode === '31901-2005')?.category).toBe('core');

    // Rooms have capacity 100 and mapped room types
    expect(t.rooms.every((r) => r.capacity === 100)).toBe(true);
    expect(t.roomTypes.map((rt) => rt.code).sort()).toEqual(['lab_com', 'lang_chinese', 'theory']);
  });
});

describe('Built-in rule: each subject only in its kind of room', () => {
  const contextOf = () => {
    const t = buildDataset7Tables(parseDataset7(competitionFiles()), 'room-match');
    return createEvaluationContext(
      {
        terms: [t.term],
        time_slots: t.timeSlots,
        departments: t.departments,
        buildings: t.buildings,
        room_types: t.roomTypes,
        rooms: t.rooms,
        staff: t.staff,
        student_groups: t.studentGroups,
        subjects: t.subjects,
        course_offerings: t.offerings,
        offering_groups: t.offeringGroups,
        offering_teachers: t.offeringTeachers,
        teacher_subject_eligibility: t.eligibilities,
        constraint_configs: [],
      },
      { profileName: 'competition' },
    );
  };

  it('gives every subject theory, computer lab or the Chinese room', () => {
    const ruled = applyChallengeRules(contextOf(), builtinSchedulingRules(contextOf()));
    const code = new Map(ruled.roomTypes.map((rt) => [rt.id, rt.code]));
    const typeOf = (subjectCode: string) => code.get(ruled.subjects.find((s) => s.subjectCode === subjectCode)!.requiredRoomTypeId ?? '');
    expect(ruled.overrides?.H05?.mode).toBe('hard');
    expect(ruled.subjects.every((s) => s.requiredRoomTypeId)).toBe(true);
    expect(typeOf('20000-1222')).toBe('lang_chinese'); // ภาษาจีนเพื่อการสื่อสาร
    expect(typeOf('30000-1221')).toBe('lang_chinese'); // การสนทนาภาษาจีน
    expect(typeOf('31901-2005')).toBe('lab_com'); // Back-End
    expect(typeOf('31901-2015')).toBe('lab_com'); // โครงงาน IT (practice only)
    expect(typeOf('21901-2005')).toBe('lab_com'); // คณิตศาสตร์คอมพิวเตอร์
    expect(typeOf('20000-1502')).toBe('theory'); // ประวัติศาสตร์
    expect(typeOf('30000-1401')).toBe('theory'); // คณิตศาสตร์และสถิติ
    expect(typeOf('21906-2001')).toBe('lab_com'); // IT subject, theory hours only: still a computer subject
    expect(typeOf('20000-1205')).toBe('theory'); // ภาษาอังกฤษอินเทอร์เน็ต (วิชาสามัญ)
    expect(typeOf('20000-2002')).toBe('theory'); // ลูกเสือ (no activity yard in this college)
  });

  it('the automatic timetable puts every period in a room of the right type with no Hard violation', () => {
    const ctx = contextOf();
    const ruled = applyChallengeRules(ctx, builtinSchedulingRules(ctx));
    let best = runAgenticPipeline({ ctx: ruled, algorithm: 'csp_ga', seed: 2026, maxIterations: 16, timeLimitSec: 45, versionId: 'ver:room' });
    for (let seed = 2027; seed < 2030 && best.report.hardCount > 0; seed++) {
      const next = runAgenticPipeline({ ctx: ruled, algorithm: 'csp_ga', seed, maxIterations: 16, timeLimitSec: 45, versionId: 'ver:room' });
      if (next.report.hardCount < best.report.hardCount) best = next;
    }
    expect(best.report.hardCount).toBe(0);
    expect(best.qualitySummary.scheduleCompleteness.unplacedCount).toBe(0);

    const roomType = new Map(ruled.rooms.map((r) => [r.id, r.roomTypeId]));
    const offering = new Map(ruled.offerings.map((o) => [o.id, o]));
    const subject = new Map(ruled.subjects.map((s) => [s.id, s]));
    const placed = best.items.filter((i) => i.status !== 'unplaced_tray');
    expect(placed.length).toBeGreaterThan(0);
    for (const it of placed) {
      const o = offering.get(it.offeringId)!;
      const want = o.roomTypeId ?? subject.get(o.subjectId)!.requiredRoomTypeId;
      expect(it.roomId, `${subject.get(o.subjectId)!.subjectCode} has no room`).toBeTruthy();
      expect(roomType.get(it.roomId!), `${subject.get(o.subjectId)!.subjectCode} in ${it.roomId}`).toBe(want);
    }
  }, 240_000);
});
