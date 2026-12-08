import { Router } from 'express';
import { route } from '../routes/http';
import { HttpError } from '../errors';
import { receive } from '../inbox';
import { logFailure } from '../log';
import type { AuthenticatedRequest } from '../auth/middleware';
import { PERIODIC_MINIMUM_MINUTES } from '../inbox/types';
import { PERIODIC_CONNECTOR, createPeriodic, duePeriodic, isWaiting, listPeriodic, occurrenceRef, readPeriodic, setActive, setNext, type PeriodicRow } from './periodic-store';

/** inboxPeriodic: a message from the New message form that repeats. Each due time delivers one new Inbox message,
 * picked up like any other. The signed-in user wrote the request and chose to repeat it. */
const CHECK_MS = 60_000, LONGEST_MINUTES = 4 * 7 * 24 * 60;
let timer: NodeJS.Timeout | undefined;

/** The first due time after `now`, counted in whole intervals from the last one. After the server was off this skips
 * the missed times instead of running once for each. */
function following(row: PeriodicRow, now: number): string {
  const step = row.every_minutes * 60_000, due = Date.parse(row.next_at);
  return new Date(due + (Math.floor((now - due) / step) + 1) * step).toISOString();
}
/** Deliver one message for every repeating message that is due. While its latest message is still being worked on or
 * waits for the user, the due time passes without a new message. Delivering the same due time twice creates nothing. */
export function deliverDue(now = Date.now()): void {
  for (const row of duePeriodic(new Date(now).toISOString())) {
    if (isWaiting(row)) { setNext(row.id, following(row, now)); continue; }
    const message = receive({ connector: PERIODIC_CONNECTOR, sourceRef: occurrenceRef(row.id, row.next_at), sender: row.sender, title: row.title || undefined, request: row.request });
    setNext(row.id, following(row, now), message);
  }
}
export function startPeriodic(): void {
  const check = () => { try { deliverDue(); } catch (error) { logFailure('Repeating messages could not be delivered', {}, error); } };
  check(); timer = setInterval(check, CHECK_MS); timer.unref();
}
export function stopPeriodic(): void { clearInterval(timer); timer = undefined; }

const router = Router();
const existing = (value: string) => {
  const id = Number(value), row = Number.isSafeInteger(id) && id > 0 ? readPeriodic(id) : undefined;
  if (!row) throw new HttpError(404, 'Repeating message not found.');
  return row;
};
router.get('/schedules', route((_req, res) => { res.json(listPeriodic()); }));
router.post('/schedules', route((req, res) => {
  const body = req.body as { requestId?: unknown; title?: unknown; request?: unknown; everyMinutes?: unknown } | null;
  if (!body || typeof body.requestId !== 'string' || !/^[0-9a-f-]{36}$/.test(body.requestId)) throw new HttpError(400, 'A request ID is required.');
  const title = typeof body.title === 'string' ? body.title.trim() : '', request = typeof body.request === 'string' ? body.request.trim() : '';
  if (title.length > 200) throw new HttpError(400, 'Use a title of at most 200 characters.');
  if (!request || request.length > 20000) throw new HttpError(400, 'Write the request (at most 20,000 characters).');
  const every = body.everyMinutes;
  if (typeof every !== 'number' || !Number.isSafeInteger(every) || every < PERIODIC_MINIMUM_MINUTES || every > LONGEST_MINUTES) throw new HttpError(400, 'Repeat every 10 minutes at the shortest and every 4 weeks at the longest.');
  const sender = (req as AuthenticatedRequest).user?.username || 'local';
  const saved = createPeriodic({ requestId: body.requestId, sender, title: title || null, request, everyMinutes: every }, new Date().toISOString());
  // The first message goes out now; later ones follow at the chosen interval.
  deliverDue();
  res.status(201).json({ id: saved.id, messageId: readPeriodic(saved.id)!.last_message_id });
}));
router.post('/schedules/:id/stop', route((req, res) => { setActive(existing(String(req.params.id)).id, false); res.status(204).end(); }));
router.post('/schedules/:id/resume', route((req, res) => {
  const row = existing(String(req.params.id));
  // Repeating again starts one interval from now; it does not send a message at once.
  if (!row.active) setActive(row.id, true, new Date(Date.now() + row.every_minutes * 60_000).toISOString());
  res.status(204).end();
}));
export default router;
