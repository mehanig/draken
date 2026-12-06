import { Router } from 'express';
import { route } from '../routes/http';
import { HttpError } from '../errors';
import { receive } from '../inbox';
import type { AuthenticatedRequest } from '../auth/middleware';

/** inboxManual: the Inbox page's New message form. The signed-in user writes the request, so it is their own request for work. */
const router = Router();
router.post('/messages', route((req, res) => {
  const body = req.body as { requestId?: unknown; title?: unknown; request?: unknown } | null;
  if (!body || typeof body.requestId !== 'string' || !/^[0-9a-f-]{36}$/.test(body.requestId)) throw new HttpError(400, 'A request ID is required.');
  const title = typeof body.title === 'string' ? body.title.trim() : '', request = typeof body.request === 'string' ? body.request.trim() : '';
  if (!title || title.length > 200) throw new HttpError(400, 'Write a title of at most 200 characters.');
  if (!request || request.length > 20000) throw new HttpError(400, 'Write the request (at most 20,000 characters).');
  const sender = (req as AuthenticatedRequest).user?.username || 'local';
  res.status(201).json({ id: receive({ connector: 'inboxManual', sourceRef: body.requestId, sender, title, request }) });
}));
export default router;
