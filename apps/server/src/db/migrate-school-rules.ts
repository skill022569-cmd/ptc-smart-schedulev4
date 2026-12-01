/**
 * One-off, idempotent, additive migration of a live DB to the school timetable rules:
 *  - `student_groups.advisor_staff_id` (ครูที่ปรึกษา) column
 *  - lunch = period 5 for every group (H06 hard in every profile)
 *  - H22/H23 homeroom rules (hard) for every profile already in `constraint_configs`
 *  - `dome` room type + Thai names for room types that were imported with their code as name
 * Old deployments keep working against the migrated DB (they ignore the new column/codes).
 * Usage: pnpm.cmd --filter @ptc/server db:school-rules
 */
import type { RowDataPacket } from 'mysql2/promise';
import { ROOM_TYPE_LABELS_TH, SCHOOL_LUNCH_PERIOD, roomTypeLabelTh } from '@ptc/shared';
import { closePool, pool } from './client';
import { stableId } from './scenario-builder';

async function main(): Promise<void> {
  const [cols] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = 'student_groups' AND column_name = 'advisor_staff_id'`,
  );
  if (Number(cols[0]?.n ?? 0) === 0) {
    await pool.query('ALTER TABLE `student_groups` ADD COLUMN `advisor_staff_id` varchar(36) NULL');
    console.log('✔ added student_groups.advisor_staff_id');
  } else {
    console.log('• student_groups.advisor_staff_id already exists');
  }
  // --schema-only: add the column the new code reads, but leave live data/rules untouched.
  if (process.argv.includes('--schema-only')) return;

  const [lunch] = await pool.query('UPDATE `student_groups` SET `lunch_period` = ? WHERE `lunch_period` <> ?', [
    SCHOOL_LUNCH_PERIOD,
    SCHOOL_LUNCH_PERIOD,
  ]);
  console.log(`✔ lunch period → ${SCHOOL_LUNCH_PERIOD}: ${(lunch as { affectedRows: number }).affectedRows} group(s) changed`);

  const [types] = await pool.query<RowDataPacket[]>('SELECT `id`, `code`, `name` FROM `room_types`');
  if (!types.some((t) => t.code === 'dome')) {
    await pool.query('INSERT INTO `room_types` (`id`, `code`, `name`, `is_lab`) VALUES (?, ?, ?, FALSE)', [
      stableId('master', 'room_type', 'dome'),
      'dome',
      ROOM_TYPE_LABELS_TH.dome,
    ]);
    console.log('✔ added room type dome (โดมอเนกประสงค์)');
  }
  for (const t of types) {
    if (t.name === t.code && roomTypeLabelTh(t.code) !== t.code) {
      await pool.query('UPDATE `room_types` SET `name` = ? WHERE `id` = ?', [roomTypeLabelTh(t.code), t.id]);
      console.log(`✔ room type ${t.code} → ${roomTypeLabelTh(t.code)}`);
    }
  }

  const [profiles] = await pool.query<RowDataPacket[]>('SELECT DISTINCT `profile_name` AS p FROM `constraint_configs`');
  const lunchParams = JSON.stringify({ lunchPeriodByLevel: { 'ปวช.': SCHOOL_LUNCH_PERIOD, 'ปวส.': SCHOOL_LUNCH_PERIOD } });
  for (const { p } of profiles) {
    for (const code of ['H06', 'H22', 'H23']) {
      await pool.query(
        `INSERT INTO \`constraint_configs\` (\`id\`, \`profile_name\`, \`code\`, \`mode\`, \`weight\`, \`params\`)
         VALUES (?, ?, ?, 'hard', 0, ?)
         ON DUPLICATE KEY UPDATE \`mode\` = 'hard', \`params\` = VALUES(\`params\`)`,
        [stableId('school-rules', p, code), p, code, code === 'H06' ? lunchParams : null],
      );
    }
    console.log(`✔ profile ${p}: H06/H22/H23 = hard`);
  }
}

main()
  .catch((err) => {
    console.error('✖ school-rules migration failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closePool());
