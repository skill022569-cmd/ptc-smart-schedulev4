import type { Request, Response, Router } from 'express';
import { logActivity } from '../services/activity.service';
import { createManualBackup, ensureAutoBackup, KEEP_AUTO, KEEP_MANUAL, listBackups, readBackupFile, ROUND_HOURS } from '../services/backup.service';

const fail = (res: Response, e: unknown, status = 500) => res.status(status).json({ error: e instanceof Error ? e.message : String(e) });

/**
 * The auto-backup trigger, before the sign-in check: called by the Vercel cron (twice a day, see vercel.json).
 * With CRON_SECRET set, Vercel sends it as a Bearer token and nothing else may call this; without it the call is
 * harmless, since each round is made at most once.
 */
export function registerBackupCronRoute(router: Router) {
  router.get('/backups/auto', async (req: Request, res: Response) => {
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.authorization !== `Bearer ${secret}`) return void res.status(401).json({ error: 'unauthorized' });
    try {
      const r = await ensureAutoBackup();
      if (r.created) await logActivity(req, 'backup_auto', { slot: r.slot }, null);
      res.json({ ok: true, ...r });
    } catch (e) {
      fail(res, e);
    }
  });
}

/** Stored backups: list (also makes a missed round), make one now, download a file. Admin only (files hold personal data). */
export function registerBackupRoutes(router: Router, strParam: (v: string | string[] | undefined) => string) {
  const admin = (req: Request, res: Response) => {
    if (req.user && !req.user.isPublicGuest && req.user.role === 'admin') return true;
    res.status(403).json({ error: 'เฉพาะบัญชีผู้ดูแลระบบเท่านั้น' });
    return false;
  };
  router.get('/backups', async (req: Request, res: Response) => {
    if (!admin(req, res)) return;
    try {
      let autoError: string | null = null;
      try {
        const r = await ensureAutoBackup();
        if (r.created) await logActivity(req, 'backup_auto', { slot: r.slot });
      } catch (e) {
        autoError = e instanceof Error ? e.message : String(e);
      }
      res.json({ backups: await listBackups(), schedule: { roundHours: ROUND_HOURS, keepAuto: KEEP_AUTO, keepManual: KEEP_MANUAL }, autoError });
    } catch (e) {
      fail(res, e);
    }
  });
  router.post('/backups/now', async (req: Request, res: Response) => {
    if (!admin(req, res)) return;
    try {
      const r = await createManualBackup(req.user!.accountId);
      await logActivity(req, 'backup_now', { slot: r.slot });
      res.json({ ok: true, ...r });
    } catch (e) {
      fail(res, e);
    }
  });
  router.get('/backups/files/:id', async (req: Request, res: Response) => {
    if (!admin(req, res)) return;
    try {
      const f = await readBackupFile(strParam(req.params.id));
      if (!f) return void fail(res, new Error('ไม่พบไฟล์สำรองนี้ (อาจถูกลบตามรอบเก็บแล้ว)'), 404);
      await logActivity(req, 'backup', { file: f.fileName });
      res.setHeader('Content-Type', f.format === 'zip' ? 'application/zip' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
      res.send(f.data);
    } catch (e) {
      fail(res, e);
    }
  });
}
