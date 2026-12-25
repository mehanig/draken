import { HttpError } from '../errors';
import path from 'node:path';
import { answerRunQuestion, firstRun, readRun, readWorkspaces, startChildRun } from '../factory/workspace';
import type { RunDetail } from '../factory/workspace-types';
import { getDb } from '../db/schema';
import { cleanText } from '../sync/normalize';
import { RUN_CONNECTOR } from '../connectors';
import type { IncomingMessage } from '../connectors/types';
import { ACTIVE, addEvent, awaitsApproval, insertForApproval, insertMessage, item, listMessages, pendingAsk, readEvents, readMessage, setStatus, summary, type MessageRow } from './store';
import { cancel, pickUp, startInbox, stopInbox } from './pickup';
import type { InboxThread } from './types';
import { planOfMessage } from '../plans/store';

export { listMessages, summary, cancel, startInbox, stopInbox };
const RETRY = ['needs_workflow', 'cannot_start', 'interrupted', 'failed'];

/** The one way connectors deliver work. A repeated delivery returns the existing message and starts nothing new.
 * A message that needs approval waits in its thread; picking it up is the person's answer there. */
export function receive(message: IncomingMessage, onCreated?: () => void): number {
  const { id, created } = message.needsApproval ? insertForApproval(message, 'Start this work? It was sent from outside. Nothing has been done with it yet.') : insertMessage(message);
  if (created) { onCreated?.(); if (!message.needsApproval) pickUp(id); }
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
  if (awaitsApproval(message)) throw new HttpError(409, 'This message waits for your approval. Approve or reject it.');
  addEvent(id, 'user', 'reply', text); pickUp(id);
}
const threadOf = (runId: string) => getDb().prepare('SELECT * FROM inbox_messages WHERE run_id=?').get(runId) as MessageRow | undefined;
/** A going run reached a question block. The question goes into the run's thread, which then needs the person; a run started
 * outside the Inbox gets a thread for it. The question is the one written in the run's workflow, never the caller's: the caller
 * supplies only which block was reached and the previous block's report, shown as information. The same visit asks once.
 * A run that another run started at a call block asks in that run's thread: `first` is the run the person's request started. */
export function askFromRun(run: RunDetail, first: RunDetail, blockId: string, visit: number, report: string, sender: string): number {
  const block = run.graph?.blocks.find(b => b.id === blockId && b.ask);
  if (!block) throw new HttpError(404, 'This run has no such question block.');
  if (run.status !== 'running') throw new HttpError(409, 'Only a running run can ask.');
  const id = threadOf(first.id)?.id ?? insertMessage({ connector: RUN_CONNECTOR, sourceRef: first.id, sender, title: first.workflowName, ...(first.repository ? { repository: first.repository } : {}),
    request: `Run ${first.id.slice(0, 8)} of "${first.workflowName}" was started outside the Inbox. Its questions are answered here.` }, { id: first.id, workflowId: first.workflowId, workflowName: first.workflowName }).id;
  if (readEvents(id).some(event => event.kind === 'question' && event.data.runId === run.id && event.data.ask?.visit === visit)) return id;
  const text = cleanText(report, 4000), other = run.id !== first.id;
  addEvent(id, 'factory', 'question', `${other ? `From "${run.workflowName}" in ${path.basename(run.repository)}: ` : ''}${block.ask}${text ? `\n\nThe report of the step before, as information:\n${text}` : ''}`,
    { runId: run.id, ask: { block: block.id, label: block.label, visit }, ...(other ? { firstRun: first.id } : {}) });
  setStatus(id, 'needs_reply');
  return id;
}
/** A going run reached a call block whose workflow belongs to another repository. Draken runs that workflow there and the first
 * run waits for its report. What happens to that run is told in the thread of the run the person's request started. */
export function callFromRun(runId: string, blockId: string, visit: number, inputs: unknown, report: string, token: string): void {
  const first = firstRun(runId);
  startChildRun(runId, blockId, visit, inputs, report, token, event => {
    const thread = threadOf(first); if (!thread) return;
    if (event.kind === 'waiting') addEvent(thread.id, 'factory', 'queued', 'The run in the other repository waits for a free run place. Starts automatically.', { firstRun: first });
    else if (event.kind === 'failed') addEvent(thread.id, 'factory', 'failed', `The run in the other repository could not start: ${cleanText(event.reason, 2000)}`, { firstRun: first });
    else {
      const run = event.run, where = `run ${run.id.slice(0, 8)} in ${path.basename(run.repository)}`;
      addEvent(thread.id, 'factory', event.kind, // A completed run's report is the call block's result, shown in the first run; only a run that did not complete says why here.
        event.kind === 'started' ? `Started ${where} on ${run.ref}.` : `Ended ${where}: ${run.status}.${run.status !== 'completed' && run.detail ? ` ${cleanText(run.detail, 4000)}` : ''}`,
        { runId: run.id, firstRun: first, ...(event.kind === 'started' ? { inputs: event.inputs } : { status: run.status }) });
    }
  });
}
/** The piece of work a run belongs to: the Inbox message whose thread it is in, or the run itself when it was started outside the
 * Inbox. A site that a run publishes belongs to this, so later runs of the same thread publish to the same site. */
export function workOfRun(runId: string): string {
  const first = firstRun(runId), thread = threadOf(first);
  return thread && thread.connector !== RUN_CONNECTOR ? `message:${thread.id}` : `run:${first}`;
}
/** The person's answer to the question a run waits at: approved lets the run go on and gives it the note; rejected stops it.
 * For a message that waits for approval, approved makes its request the person's own and picks it up; rejected declines it. */
export function answer(id: number, approved: boolean, note: string): void {
  const message = existing(id);
  if (awaitsApproval(message)) {
    addEvent(id, 'user', 'reply', approved ? `Approved. Start the work this message asks for.${note ? ` ${note}` : ''}` : `Rejected${note ? `: ${note}` : '.'}`, { approved });
    if (approved) pickUp(id); else setStatus(id, 'declined');
    return;
  }
  const ask = pendingAsk(message);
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
  const plan = planOfMessage(id);
  return { ...item(message), request: message.request, context: message.context, events: readEvents(id), runId: message.run_id, waitingFor, plan: plan ? { id: plan.plan, key: plan.key } : null, ask: ask ? { label: ask.label } : awaitsApproval(message) ? { label: 'Start this work' } : null };
}
