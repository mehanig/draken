import { Router } from 'express';
import { route } from './http';
import fs from 'fs';
import { X509Certificate } from 'crypto';
import { HttpError } from '../errors';
import { legacyCallHistory } from '../voice/legacy-history';
import { liveStatus, liveHistory } from '../voice/live';
import liveRouter from './live-voice';
import { config } from '../config';

const router = Router();

router.use('/live', liveRouter);
router.get('/status', route(async (_req, res) => res.json({
  ...await liveStatus(),
  certificateAvailable: Boolean(config.tlsCa && fs.existsSync(config.tlsCa)),
})));
router.get('/certificate', route((_req, res) => {
  const file = config.tlsCa;
  if (!file) throw new HttpError(404, 'No local certificate download is configured');
  const certificate = new X509Certificate(fs.readFileSync(file));
  res.set({ 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="draken-local-root.crt"', 'X-Content-Type-Options': 'nosniff' });
  res.send(certificate.raw);
}));
router.get('/syncs/:syncId/history', route((req, res) => {
  const syncId = Number(req.params.syncId);
  if (!Number.isSafeInteger(syncId) || syncId < 1) throw new HttpError(400, 'Invalid sync ID');
  res.json([...legacyCallHistory(syncId), ...liveHistory(syncId)].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 10));
}));

export default router;
