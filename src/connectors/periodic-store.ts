import { getDb } from '../db/schema';
import type { InboxStatus, Periodic, PeriodicSchedule } from '../inbox/types';

/** Repeating messages: what the Periodic connector saves and the Inbox reads to label its messages. No Inbox imports. */
export const PERIODIC_CONNECTOR = 'inboxPeriodic';
/** The latest message holds back the next one while Factory works on it or it waits for the user. */
const OPEN: InboxStatus[] = ['new', 'selecting', 'queued', 'running', 'needs_reply', 'needs_workflow', 'cannot_start', 'interrupted'];
export interface PeriodicRow { id: number; request_id: string; sender: string; title: string | null; request: string; every_minutes: number; active: number;
  next_at: string; last_message_id: number | null; created_at: string; last_status: InboxStatus | null }
const SELECT = 'SELECT p.*,m.status last_status FROM inbox_periodic p LEFT JOIN inbox_messages m ON m.id=p.last_message_id';
const view = (row: PeriodicRow): Periodic => ({ id: row.id, everyMinutes: row.every_minutes, active: !!row.active, nextAt: row.next_at,
  waiting: !!row.last_status && OPEN.includes(row.last_status) });

/** Each delivered message is named by its repeating message and the time it was due. */
export const occurrenceRef = (id: number, dueAt: string) => `${id}:${dueAt}`;
const periodicId = (sourceRef: string) => Number(sourceRef.slice(0, sourceRef.indexOf(':')));
export const isWaiting = (row: PeriodicRow) => view(row).waiting;

export function createPeriodic(input: { requestId: string; sender: string; title: string | null; request: string; everyMinutes: number }, at: string): PeriodicRow {
  const db = getDb();
  db.prepare(`INSERT INTO inbox_periodic(request_id,sender,title,request,every_minutes,next_at,created_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(request_id) DO NOTHING`).run(input.requestId, input.sender, input.title, input.request, input.everyMinutes, at, at);
  return db.prepare(`${SELECT} WHERE p.request_id=?`).get(input.requestId) as PeriodicRow;
}
export const readPeriodic = (id: number) => getDb().prepare(`${SELECT} WHERE p.id=?`).get(id) as PeriodicRow | undefined;
export const duePeriodic = (at: string) => getDb().prepare(`${SELECT} WHERE p.active=1 AND p.next_at<=? ORDER BY p.next_at,p.id`).all(at) as PeriodicRow[];
export function setNext(id: number, nextAt: string, lastMessageId?: number): void {
  getDb().prepare('UPDATE inbox_periodic SET next_at=?,last_message_id=COALESCE(?,last_message_id) WHERE id=?').run(nextAt, lastMessageId ?? null, id);
}
export function setActive(id: number, active: boolean, nextAt?: string): void {
  getDb().prepare('UPDATE inbox_periodic SET active=?,next_at=COALESCE(?,next_at) WHERE id=?').run(active ? 1 : 0, nextAt ?? null, id);
}
export const activePeriodicCount = () => (getDb().prepare('SELECT COUNT(*) n FROM inbox_periodic WHERE active=1').get() as { n: number }).n;
/** Repeating ones first, then stopped ones, newest first; at most 50. */
export function listPeriodic(): PeriodicSchedule[] {
  return (getDb().prepare(`${SELECT} ORDER BY p.active DESC,p.id DESC LIMIT 50`).all() as PeriodicRow[])
    .map(row => ({ ...view(row), title: row.title, preview: row.request.slice(0, 200), lastMessageId: row.last_message_id }));
}
/** For a page of Inbox messages: the repeating message behind each one the Periodic connector sent. One query. */
export function periodicFor(messages: readonly { connector: string; source_ref: string }[]): Map<string, Periodic> {
  const refs = messages.filter(message => message.connector === PERIODIC_CONNECTOR).map(message => message.source_ref);
  if (!refs.length) return new Map();
  const ids = [...new Set(refs.map(periodicId))];
  const rows = new Map((getDb().prepare(`${SELECT} WHERE p.id IN (${ids.map(() => '?').join()})`).all(...ids) as PeriodicRow[]).map(row => [row.id, view(row)]));
  return new Map(refs.flatMap(ref => { const found = rows.get(periodicId(ref)); return found ? [[ref, found] as const] : []; }));
}
