import { Router } from 'express';
import { route } from './http';
import { HttpError } from '../errors';
import { cancel, listMessages, readThread, reply, retry, summary } from '../inbox';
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
router.post('/:id/retry', route((req, res) => { retry(id(String(req.params.id))); res.status(204).end(); }));
router.post('/:id/cancel', route((req, res) => { cancel(id(String(req.params.id))); res.status(204).end(); }));
export default router;
