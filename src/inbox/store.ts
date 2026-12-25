import path from 'node:path';
import { getDb } from '../db/schema';
import { listRepositories } from '../factory/repositories';
import { connectorName } from '../connectors';
import { PERIODIC_CONNECTOR, periodicFor } from '../connectors/periodic-store';
import { recordedCost } from '../sync/cost';
import type { IncomingMessage } from '../connectors/types';
import type { ModelCallMetric } from '../types';

/** The model and its accounting for the call an entry records. */
export type Usage = Pick<ModelCallMetric, 'model' | 'accounting'>;
import type { InboxEvent, InboxFilter, InboxItem, InboxPage, InboxStatus, InboxSummary } from './types';

export interface MessageRow { id: number; connector: string; source_ref: string; sender: string; title: string | null; request: string; context: string | null; repository: string | null; status: InboxStatus;
  workflow_id: string | null; workflow_name: string | null; run_id: string | null; created_at: string; updated_at: string }
interface EventRow { id: number; message_id: number; author: 'user' | 'factory'; kind: InboxEvent['kind']; text: string; data_json: string; usage_json: string | null; created_at: string }

/** Statuses in which Factory is working on the message; replies and Retry wait. */
export const ACTIVE: InboxStatus[] = ['selecting', 'queued', 'running'];
const ATTENTION: InboxStatus[] = ['needs_reply', 'needs_workflow', 'cannot_start', 'interrupted'];
/** "Needs you" is what the topbar counts. */
const FILTERS: Record<Exclude<InboxFilter, 'periodic'>, InboxStatus[]> = { needs_you: ATTENTION, working: ['new', ...ACTIVE], stopped: ['blocked', 'failed', 'cancelled'], done: ['completed', 'declined'] };
const now = () => new Date().toISOString();

/** `run` is given for the thread of a run that is already going: the message is not waiting to be picked up, it follows that run. */
export function insertMessage(message: IncomingMessage, run?: { id: string; workflowId?: string; workflowName: string }): { id: number; created: boolean } {
  const db = getDb(), at = now();
  const result = db.prepare(`INSERT INTO inbox_messages(connector,source_ref,sender,title,request,context,repository,status,run_id,workflow_id,workflow_name,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(connector,source_ref) DO NOTHING`).run(message.connector, message.sourceRef, message.sender, message.title?.trim() || null, message.request, message.context || null, message.repository || null,
    run ? 'running' : 'new', run?.id ?? null, run?.workflowId ?? null, run?.workflowName ?? null, at, at);
  if (result.changes) return { id: Number(result.lastInsertRowid), created: true };
  return { id: (db.prepare('SELECT id FROM inbox_messages WHERE connector=? AND source_ref=?').get(message.connector, message.sourceRef) as { id: number }).id, created: false };
}
/** A message that waits for approval gets its question in the same transaction, so it is never found without it. */
export function insertForApproval(message: IncomingMessage, question: string): { id: number; created: boolean } {
  return getDb().transaction(() => {
    const inserted = insertMessage(message);
    if (inserted.created) { addEvent(inserted.id, 'factory', 'question', question, { beforeStart: true }); setStatus(inserted.id, 'needs_reply'); }
    return inserted;
  })();
}
export const readMessage = (id: number) => getDb().prepare('SELECT * FROM inbox_messages WHERE id=?').get(id) as MessageRow | undefined;
export function setStatus(id: number, status: InboxStatus, extra: { workflow_id?: string; workflow_name?: string; run_id?: string } = {}): void {
  getDb().prepare(`UPDATE inbox_messages SET status=?,updated_at=?,workflow_id=COALESCE(?,workflow_id),workflow_name=COALESCE(?,workflow_name),run_id=COALESCE(?,run_id) WHERE id=?`)
    .run(status, now(), extra.workflow_id ?? null, extra.workflow_name ?? null, extra.run_id ?? null, id);
}
export function addEvent(messageId: number, author: 'user' | 'factory', kind: InboxEvent['kind'], text: string, data: InboxEvent['data'] = {}, usage?: Usage): void {
  getDb().prepare('INSERT INTO inbox_events(message_id,author,kind,text,data_json,usage_json,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(messageId, author, kind, text, JSON.stringify(data), usage ? JSON.stringify(usage) : null, now());
}
export function readEvents(messageId: number): InboxEvent[] {
  return (getDb().prepare('SELECT * FROM inbox_events WHERE message_id=? ORDER BY id').all(messageId) as EventRow[]).map(row => ({
    id: row.id, author: row.author, kind: row.kind, text: row.text, data: JSON.parse(row.data_json), createdAt: row.created_at,
    costUsd: row.usage_json ? recordedCost(JSON.parse(row.usage_json)).usd : null }));
}
/** What is recorded with the thread's latest entry when that is a question the person has not answered; otherwise empty. */
function openQuestion(message: MessageRow): InboxEvent['data'] {
  if (message.status !== 'needs_reply') return {};
  const last = getDb().prepare('SELECT kind,data_json FROM inbox_events WHERE message_id=? ORDER BY id DESC LIMIT 1').get(message.id) as Pick<EventRow, 'kind' | 'data_json'> | undefined;
  return last?.kind === 'question' ? JSON.parse(last.data_json) : {};
}
/** The message waits for the person's approval before any work. */
export const awaitsApproval = (message: MessageRow) => !!openQuestion(message).beforeStart;
/** The question a going run of this message waits at: the thread needs the person, and its latest entry is that run's question. */
export function pendingAsk(message: MessageRow): { runId: string; block: string; label: string; visit: number } | null {
  if (!message.run_id) return null;
  const data = openQuestion(message);
  // The run that asks is the message's run, or a run that it started at a call block (`firstRun` then names the message's run).
  return data.ask && data.runId && (data.firstRun || data.runId) === message.run_id ? { runId: data.runId, ...data.ask } : null;
}
/** Queued messages in the order they will start. */
export const queued = () => (getDb().prepare("SELECT id FROM inbox_messages WHERE status='queued' ORDER BY updated_at,id").all() as { id: number }[]).map(r => r.id);
export const messagesIn = (statuses: InboxStatus[]) => getDb().prepare(`SELECT * FROM inbox_messages WHERE status IN (${statuses.map(() => '?').join()})`).all(...statuses) as MessageRow[];

/** The folder of the repository each message's work is in: that of the workflow chosen last, or else the one its connector named.
 * Empty while Factory runs in one repository only, where the name would say nothing. One query for all the messages. */
function repositoriesFor(rows: MessageRow[]): Map<number, string> {
  const found = new Map<number, string>();
  if (!rows.length || listRepositories().length < 2) return found;
  for (const row of rows) if (row.repository) found.set(row.id, row.repository);
  const chosen = getDb().prepare(`SELECT message_id id,json_extract(data_json,'$.repository') repository FROM inbox_events
    WHERE kind='selected' AND message_id IN (${rows.map(() => '?').join()}) ORDER BY id`).all(...rows.map(row => row.id)) as { id: number; repository: string | null }[];
  for (const event of chosen) if (event.repository) found.set(event.id, event.repository);
  return found;
}
export function item(row: MessageRow, order = queued(), periodic = periodicFor([row]), repositories = repositoriesFor([row])): InboxItem {
  const place = order.indexOf(row.id), repository = repositories.get(row.id);
  return { id: row.id, connector: { id: row.connector, name: connectorName(row.connector) }, sender: row.sender, title: row.title, preview: row.request.slice(0, 200), status: row.status,
    workflowName: row.workflow_name, repository: repository ? path.basename(repository) : null, createdAt: row.created_at, updatedAt: row.updated_at, place: place < 0 ? null : place + 1,
    periodic: periodic.get(row.source_ref) || null };
}
/** Latest activity first, 20 at a time. One query each for the page, the queue order and the repositories; no run folders. */
export function listMessages(before?: string, filter?: InboxFilter): InboxPage {
  const [at, id] = before ? [before.slice(0, before.lastIndexOf('_')), Number(before.slice(before.lastIndexOf('_') + 1))] : ['', 0];
  // Periodic is a filter by connector; the others are groups of statuses.
  const statuses = filter && filter !== 'periodic' ? FILTERS[filter] : [], connector = filter === 'periodic' ? [PERIODIC_CONNECTOR] : [];
  const conditions = [...(statuses.length ? [`status IN (${statuses.map(() => '?').join()})`] : []), ...(connector.length ? ['connector=?'] : []), ...(before ? ['(updated_at<? OR (updated_at=? AND id<?))'] : [])];
  const rows = getDb().prepare(`SELECT * FROM inbox_messages ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY updated_at DESC,id DESC LIMIT 21`)
    .all(...statuses, ...connector, ...(before ? [at, at, id] : [])) as MessageRow[];
  const order = queued(), page = rows.slice(0, 20), periodic = periodicFor(page), repositories = repositoriesFor(page);
  return { items: page.map(row => item(row, order, periodic, repositories)), next: rows.length > 20 ? `${page[19].updated_at}_${page[19].id}` : null };
}
export function summary(): InboxSummary {
  const row = getDb().prepare(`SELECT SUM(status IN (${ATTENTION.map(() => '?').join()})) attention, SUM(status IN (${ACTIVE.map(() => '?').join()})) active FROM inbox_messages`)
    .get(...ATTENTION, ...ACTIVE) as { attention: number | null; active: number | null };
  return { attention: row.attention || 0, active: !!row.active };
}
