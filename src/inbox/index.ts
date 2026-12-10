import { HttpError } from '../errors';
import { readRun, readWorkspaces } from '../factory/workspace';
import type { IncomingMessage } from '../connectors/types';
import { ACTIVE, addEvent, insertMessage, item, listMessages, readEvents, readMessage, summary } from './store';
import { cancel, pickUp, startInbox, stopInbox } from './pickup';
import type { InboxThread } from './types';

export { listMessages, summary, cancel, startInbox, stopInbox };
const RETRY = ['needs_workflow', 'cannot_start', 'interrupted', 'failed'];

/** The one way connectors deliver work. A repeated delivery returns the existing message and starts nothing new. */
export function receive(message: IncomingMessage, onCreated?: () => void): number {
  const { id, created } = insertMessage(message);
  if (created) { onCreated?.(); pickUp(id); }
  return id;
}
function existing(id: number) {
  const message = readMessage(id);
  if (!message) throw new HttpError(404, 'Message not found.');
  return message;
}
export function reply(id: number, text: string): void {
  const message = existing(id);
  if (ACTIVE.includes(message.status)) throw new HttpError(409, 'Factory is working on this message. Cancel it first to change the request.');
  addEvent(id, 'user', 'reply', text); pickUp(id);
}
export function retry(id: number): void {
  if (!RETRY.includes(existing(id).status)) throw new HttpError(409, 'Retry is only for messages that could not start.');
  // Retry is the user's own request to try again; recorded in the thread, selection does not ask whether to retry.
  addEvent(id, 'user', 'reply', 'Try again.'); pickUp(id);
}
/** The message with its thread. While queued, the run it waits for is read from the run folders. */
export async function readThread(id: number): Promise<InboxThread> {
  const message = existing(id);
  const page = message.status === 'queued' ? await readWorkspaces() : null, active = page ? page.runs.filter(r => ['running', 'interrupted'].includes(r.status)) : [];
  const waitingFor = page ? { places: page.parallelRuns, runs: await Promise.all(active.map(async r => ({ id: r.id, workflowName: (await readRun(r.id).catch(() => null))?.workflowName || 'another workflow' }))) } : null;
  return { ...item(message), request: message.request, context: message.context, events: readEvents(id), runId: message.run_id, waitingFor };
}
