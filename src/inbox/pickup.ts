import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors';
import { cleanText } from '../sync/normalize';
import { invokePi } from '../sync/pi';
import { defaultModels } from '../sync/models';
import { getAuthConfig, generateToken, isAuthEnabled } from '../auth/middleware';
import { selectWorkflow } from '../factory/select-workflow';
import { continuedRef } from '../factory/site-builds';
import { cancelWorkspace, onRunStopped, readRun, startWorkspace } from '../factory/workspace';
import { NO_FREE_PLACE } from '../factory/execution-owner';
import type { WorkspaceRun } from '../factory/workspace-types';
import { ACTIVE, addEvent, messagesIn, pendingAsk, queued, readEvents, readMessage, setStatus, type MessageRow, type Usage } from './store';
import type { InboxEvent, InboxStatus } from './types';
import { logFailure } from '../log';
import { givenToRun } from '../plans/store';

const selecting = new Map<number, AbortController>();
let stopping = false, draining = false, again = false, unsubscribe: (() => void) | undefined;
const RESULT: Record<string, InboxStatus> = { completed: 'completed', blocked: 'blocked', cancelled: 'cancelled', interrupted: 'interrupted', running: 'running' };
/** Selection outcomes that do not start work: the thread entry and the message status. */
const OUTCOME: Record<'clarify' | 'declined' | 'blocked' | 'no_workflow', [InboxEvent['kind'], InboxStatus]> = {
  clarify: ['question', 'needs_reply'], declined: ['declined', 'declined'], blocked: ['cannot_start', 'cannot_start'], no_workflow: ['no_workflow', 'needs_workflow'] };
const BUSY = ['Workspace execution is busy.', NO_FREE_PLACE];

/** What stops any run for this sender before a model call: sign-in for the run's permission checks. Factory setup is checked by selection. */
function missingPrerequisite(sender: string): string | null {
  if (!isAuthEnabled()) return 'Factory runs need dashboard sign-in. Local mode has no sign-in token for the run.';
  if (getAuthConfig()?.username !== sender) return `The sender's account (${sender}) no longer exists.`;
  return null;
}

/** The thread as selection input: the latest user text is the request; everything before it is the discussion. */
function selectionInput(message: MessageRow) {
  const entries = [...(message.context ? [{ role: 'assistant', text: message.context }] : []), { role: 'user', text: message.title ? `${message.title}\n\n${message.request}` : message.request },
    ...readEvents(message.id).map(e => ({ role: e.author === 'user' ? 'user' : 'assistant', text: e.text }))];
  const last = entries.map(e => e.role).lastIndexOf('user');
  return { request: entries[last].text, discussion: entries.filter((_, i) => i !== last).slice(-12).map(e => ({ role: e.role, text: cleanText(e.text, 4000) })) };
}

/** Choose a workflow for the message, then queue it. Runs right after a message, reply or Retry is saved. */
export function pickUp(id: number): void {
  const message = readMessage(id);
  if (!message || stopping || ACTIVE.includes(message.status)) return;
  const missing = missingPrerequisite(message.sender);
  if (missing) { addEvent(id, 'factory', 'cannot_start', missing); setStatus(id, 'cannot_start'); return; }
  const controller = new AbortController(); selecting.set(id, controller); setStatus(id, 'selecting');
  let usage: Usage | undefined, raw: string | undefined;
  void (async () => {
    // One message is one piece of work: when its previous run left changes, the next run continues from them on that run's commit.
    const earlier = message.run_id ? await readRun(message.run_id).catch(() => null) : null;
    const from = earlier?.patchBytes && earlier.commit ? earlier : null;
    const selected = await selectWorkflow({ ...selectionInput(message), signal: controller.signal,
      ...(from ? { continuing: { run: from.id, commit: from.commit, summary: from.detail.slice(0, 2000) } } : {}),
      // Work continues in the repository of the run it continues; otherwise in the one the connector named, if it named one.
      ...(from?.repository || message.repository ? { repository: from?.repository || message.repository! } : {}), check: () => controller.signal.throwIfAborted(), onRaw: output => { raw = output; },
      ask: (payload, system) => {
        const model = defaultModels().final; usage = { model };
        return invokePi(JSON.stringify(payload), { model, system, signal: controller.signal, thinking: 'medium', onAccounting: accounting => { usage = { model, accounting }; } });
      } });
    if (selected.kind !== 'start') {
      const [kind, status] = OUTCOME[selected.kind];
      addEvent(id, 'factory', kind, selected.message, selected.kind === 'no_workflow' ? { workflowId: selected.workflowId, closest: selected.closest } : {}, usage);
      setStatus(id, status);
    } else {
      const name = (selected.proposal.task?.workflow || selected.proposal.decision?.assessment.workflow)?.purpose || 'Unnamed workflow';
      const ref = from ? continuedRef(from) : selected.ref;
      const where = from ? `continuing run ${from.id.slice(0, 8)} with its changes (commit ${ref.slice(0, 8)})` : `on ${ref}`;
      addEvent(id, 'factory', 'selected', `Chose "${name}" ${where}.${selected.note ? ` ${selected.note}` : ''}`, { workflowId: selected.proposal.id, workflowName: name,
        repository: selected.proposal.location.path, ref, inputs: selected.inputs, allow: selected.allow, ...(selected.note ? { note: selected.note } : {}), ...(from ? { continueFrom: from.id } : {}), runId: randomUUID() }, usage);
      setStatus(id, 'queued', { workflow_id: selected.proposal.id, workflow_name: name });
      void drain();
    }
  })().catch(error => {
    if (stopping) return;
    // Recording the outcome can itself fail; that is logged, and the message is marked interrupted at the next start, never a server crash.
    try {
      if (controller.signal.aborted) { addEvent(id, 'factory', 'cancelled', 'Cancelled while choosing a workflow.', {}, usage); setStatus(id, 'cancelled'); return; }
      addEvent(id, 'factory', 'failed', `Choosing a workflow failed: ${cleanText(error instanceof Error ? error.message : String(error), 2000)}`, raw ? { note: cleanText(raw, 4000) } : {}, usage);
      setStatus(id, 'failed');
    } catch (failure) { logFailure('The workflow selection outcome for an inbox message could not be recorded', { inbox_message: id }, failure); }
  }).finally(() => selecting.delete(id));
}

const endListeners = new Set<() => void>();
/** Called after the end of a message's run is recorded in its thread. */
export function onThreadEnded(listener: () => void): () => void { endListeners.add(listener); return () => { endListeners.delete(listener); }; }
function finished(id: number, run: WorkspaceRun): void {
  if (readMessage(id)?.run_id !== run.id) return;
  addEvent(id, 'factory', 'finished', `Run ${run.status}.${run.detail ? ` ${cleanText(run.detail, 4000)}` : ''}`, { runId: run.id, status: run.status });
  setStatus(id, RESULT[run.status] || 'failed');
  for (const listener of endListeners) listener();
}

/** Record the result of every message whose run has ended. This runs whenever any run ends and at startup, so a result
 * that could not be recorded once is recorded the next time. */
async function recordEnded(): Promise<void> {
  // A run can also end while it waits for a person's answer: cancelled, or cut off by a restart.
  for (const message of messagesIn(['running', 'needs_reply'])) {
    if (message.status === 'needs_reply' && !pendingAsk(message)) continue;
    // A run record that cannot be read now is tried again at the next run end or restart.
    const run = await readRun(message.run_id!).catch(() => null);
    if (run && run.status !== 'running') finished(message.id, run);
  }
}
/** Record ended runs, then start queued messages, oldest first, while run places are free; the rest wait in order.
 * A call while one is in progress makes it go round once more, so no run end is missed. */
async function drain(): Promise<void> {
  if (stopping) return;
  if (draining) { again = true; return; }
  draining = true;
  try {
    do { again = false; await recordEnded(); await startNext(); } while (again && !stopping);
  } finally { draining = false; }
}
async function startNext(): Promise<void> {
  for (const id of queued()) {
    const message = readMessage(id)!, selected = [...readEvents(id)].reverse().find(e => e.kind === 'selected')!.data;
    const missing = missingPrerequisite(message.sender);
    if (missing) { addEvent(id, 'factory', 'cannot_start', missing); setStatus(id, 'cannot_start'); continue; }
    try {
      // The run ID is chosen at selection, so starting again after a restart returns the same run instead of a second one.
      const run = await startWorkspace({ requestId: selected.runId, workflowId: selected.workflowId, ref: selected.ref, inputs: selected.inputs, allow: selected.allow, ...(selected.continueFrom ? { continueFrom: selected.continueFrom } : {}) },
        // The run of a plan item is also told that the person approved the item, and given the draft pictures it was approved from.
        generateToken(message.sender), (given => given ? { given } : {})(givenToRun(id)));
      addEvent(id, 'factory', 'started', `Started run ${run.id.slice(0, 8)}.`, { runId: run.id }); setStatus(id, 'running', { run_id: run.id });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (error instanceof HttpError && BUSY.includes(text)) {
        // No free place: this and every later queued message wait for a run to end.
        for (const waiting of queued()) if (readEvents(waiting).at(-1)?.kind !== 'queued') addEvent(waiting, 'factory', 'queued', 'Waiting for a free run place. Starts automatically.');
        return;
      }
      addEvent(id, 'factory', error instanceof HttpError && error.status === 409 ? 'cannot_start' : 'failed', `Could not start the run: ${cleanText(text, 2000)}`);
      setStatus(id, error instanceof HttpError && error.status === 409 ? 'cannot_start' : 'failed');
    }
  }
}

/** Queue a message whose workflow, ref, inputs and allowed outside actions are already decided (an approved plan item), as if
 * selection had chosen them. No model is asked. It starts like any queued message, when a run place is free. */
export function queueDecided(id: number, decided: { workflowId: string; workflowName: string; repository: string; ref: string; inputs: Record<string, string>; allow: string[] }, text: string): void {
  addEvent(id, 'factory', 'selected', text, { ...decided, runId: randomUUID() });
  setStatus(id, 'queued', { workflow_id: decided.workflowId, workflow_name: decided.workflowName });
  void drain();
}
/** Cancel whatever Factory is doing for the message: choosing, waiting in the queue or running. */
export function cancel(id: number): void {
  const message = readMessage(id);
  if (!message) throw new HttpError(404, 'Message not found.');
  if (message.status === 'selecting') selecting.get(id)?.abort();
  else if (message.status === 'queued') { addEvent(id, 'factory', 'cancelled', 'Removed from the queue.'); setStatus(id, 'cancelled'); }
  else if ((message.status === 'running' || pendingAsk(message)) && message.run_id) cancelWorkspace(message.run_id);
  else throw new HttpError(409, 'Factory is not working on this message.');
}

/** After a restart: nothing is replayed that was paid for. Cut-off selections wait for Retry; finished runs are recorded; the queue continues. */
export async function startInbox(): Promise<void> {
  stopping = false;
  unsubscribe = onRunStopped(() => void drain().catch(error => logFailure('Inbox could not record a run result', {}, error)));
  for (const message of messagesIn(['selecting'])) { addEvent(message.id, 'factory', 'interrupted', 'Choosing a workflow was cut off by a restart. Press Retry.'); setStatus(message.id, 'interrupted'); }
  for (const message of messagesIn(['new'])) pickUp(message.id);
  await drain();
}
export function stopInbox(): void {
  stopping = true; unsubscribe?.();
  for (const controller of selecting.values()) controller.abort();
}
