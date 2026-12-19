import { Router } from 'express';
import { route } from './http';
import { HttpError } from '../errors';
import { answer, askFromRun, cancel, listMessages, readThread, reply, retry, summary } from '../inbox';
import { firstRun, readRun } from '../factory/workspace';
import type { AuthenticatedRequest } from '../auth/middleware';
import { INBOX_FILTERS, type InboxFilter } from '../inbox/types';

const router = Router();
const id = (value: string) => { const n = Number(value); if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'Invalid message ID.'); return n; };
router.get('/', route((req, res) => {
  const filter = req.query.filter;
  if (filter !== undefined && (typeof filter !== 'string' || !INBOX_FILTERS.includes(filter as InboxFilter))) throw new HttpError(400, 'Invalid Inbox filter.');
  res.json(listMessages(req.query.before === undefined ? undefined : String(req.query.before), filter as InboxFilter | undefined));
}));
router.get('/summary', route((_req, res) => { res.json(summary()); }));
router.get('/:id', route(async (req, res) => { res.json(await readThread(id(String(req.params.id)))); }));
router.post('/:id/reply', route((req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 20000) throw new HttpError(400, 'Write a reply (at most 20,000 characters).');
  reply(id(String(req.params.id)), text); res.status(204).end();
}));
/** The run's host process calls this when the run reaches a question block. */
router.post('/questions', route(async (req, res) => {
  const body = req.body as { runId?: unknown; block?: unknown; visit?: unknown; report?: unknown } | null;
  if (!body || typeof body.runId !== 'string' || typeof body.block !== 'string' || !Number.isInteger(body.visit) || (body.visit as number) < 1 || (body.visit as number) > 100) throw new HttpError(400, 'A run, its block and the visit number are required.');
  res.status(201).json({ id: askFromRun(await readRun(body.runId), await readRun(firstRun(body.runId)), body.block, body.visit as number, typeof body.report === 'string' ? body.report : '', (req as AuthenticatedRequest).user?.username || 'local') });
}));
router.post('/:id/answer', route((req, res) => {
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (typeof req.body?.approved !== 'boolean' || note.length > 20000) throw new HttpError(400, 'Say whether it is approved; a note is at most 20,000 characters.');
  answer(id(String(req.params.id)), req.body.approved, note); res.status(204).end();
}));
router.post('/:id/retry', route((req, res) => { retry(id(String(req.params.id))); res.status(204).end(); }));
router.post('/:id/cancel', route((req, res) => { cancel(id(String(req.params.id))); res.status(204).end(); }));
export default router;
