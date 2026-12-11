import { HttpError } from '../errors';
import { answerRunQuestion, readRun, readWorkspaces } from '../factory/workspace';
import type { RunDetail } from '../factory/workspace-types';
import { getDb } from '../db/schema';
import { cleanText } from '../sync/normalize';
import { RUN_CONNECTOR } from '../connectors';
import type { IncomingMessage } from '../connectors/types';
import { ACTIVE, addEvent, insertMessage, item, listMessages, pendingAsk, readEvents, readMessage, setStatus, summary, type MessageRow } from './store';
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
  if (pendingAsk(message)) throw new HttpError(409, 'A run is waiting for your answer here. Approve or reject it.');
  addEvent(id, 'user', 'reply', text); pickUp(id);
}
/** A going run reached a question block. The question goes into the run's thread, which then needs the person; a run started
 * outside the Inbox gets a thread for it. The question is the one written in the run's workflow, never the caller's: the caller
 * supplies only which block was reached and the previous block's report, shown as information. The same visit asks once. */
export function askFromRun(run: RunDetail, blockId: string, visit: number, report: string, sender: string): number {
  const block = run.graph?.blocks.find(b => b.id === blockId && b.ask);
  if (!block) throw new HttpError(404, 'This run has no such question block.');
  if (run.status !== 'running') throw new HttpError(409, 'Only a running run can ask.');
  const thread = getDb().prepare('SELECT * FROM inbox_messages WHERE run_id=?').get(run.id) as MessageRow | undefined;
  const id = thread?.id ?? insertMessage({ connector: RUN_CONNECTOR, sourceRef: run.id, sender, title: run.workflowName, ...(run.repository ? { repository: run.repository } : {}),
    request: `Run ${run.id.slice(0, 8)} of "${run.workflowName}" was started outside the Inbox. Its questions are answered here.` }, { id: run.id, workflowId: run.workflowId, workflowName: run.workflowName }).id;
  if (readEvents(id).some(event => event.kind === 'question' && event.data.runId === run.id && event.data.ask?.visit === visit)) return id;
  const text = cleanText(report, 4000);
  addEvent(id, 'factory', 'question', `${block.ask}${text ? `\n\nThe report of the step before, as information:\n${text}` : ''}`, { runId: run.id, ask: { block: block.id, label: block.label, visit } });
  setStatus(id, 'needs_reply');
  return id;
}
/** The person's answer to the question a run waits at: approved lets the run go on and gives it the note; rejected stops it. */
export function answer(id: number, approved: boolean, note: string): void {
  const ask = pendingAsk(existing(id));
  if (!ask) throw new HttpError(409, 'No run is waiting for an answer in this thread.');
  answerRunQuestion(ask.runId, ask.visit, approved, note);
  addEvent(id, 'user', 'reply', `${approved ? 'Approved' : 'Rejected'}${note ? `: ${note}` : '.'}`, { runId: ask.runId, approved });
  setStatus(id, 'running');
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
  const ask = pendingAsk(message);
  return { ...item(message), request: message.request, context: message.context, events: readEvents(id), runId: message.run_id, waitingFor, ask: ask && { label: ask.label } };
}
