import { createApp } from './app';
import { closePool, testConnection } from './db/client';
import { ensureAutoBackup } from './services/backup.service';

const port = Number(process.env.PORT || 4000);
const app = createApp();

const server = app.listen(port, async () => {
  try {
    const info = await testConnection();
    console.log(`✔ PTC Smart Schedule V4 API listening on http://localhost:${port} (DB: ${info.database})`);
  } catch (err) {
    console.warn(`⚠ API listening on http://localhost:${port}, DB check warning:`, err instanceof Error ? err.message : err);
  }
});

// Auto backup twice a day while this server runs (on Vercel the cron in vercel.json does it instead).
const backupTick = () =>
  ensureAutoBackup().then(
    (r) => r.created && console.log(`[backup] auto backup ${r.slot} saved`),
    (e) => console.warn('[backup] auto backup failed:', e instanceof Error ? e.message : e),
  );
const backupTimer = process.env.NODE_ENV === 'test' || process.env.AUTO_BACKUP === 'off' ? null : setInterval(backupTick, 10 * 60_000);
if (backupTimer) setTimeout(backupTick, 20_000);

process.on('SIGINT', async () => {
  if (backupTimer) clearInterval(backupTimer);
  server.close();
  await closePool();
  process.exit(0);
});
