import path from 'node:path';
import { PLAN_CONNECTOR } from '../connectors';
import { insertMessage, readMessage } from '../inbox/store';
import { onThreadEnded, queueDecided } from '../inbox/pickup';
import { invokePi } from '../sync/pi';
import { defaultModels } from '../sync/models';
import { cleanText } from '../sync/normalize';
import { defaultBranch, publishedBranch } from '../factory/git';
import { listRepositories } from '../factory/repositories';
import { readRun } from '../factory/workspace';
import { logFailure } from '../log';
import { checkItem, type PlanItem, type PlanWorkflow } from './check';
import { byId, planWorkflows } from './research';
import { addWork, bodyOf, itemRows, itemState, itemText, planRow, readyPlans, updateItem, type ItemRow, type Usage } from './store';

const CHECK_PROMPT = `A plan was approved item by item before any work was done. Some items are now done. Before the next item starts, say whether it still holds given what really happened.
Input: item (the approved item), workflow (the saved workflow that does it, with its inputs and outside actions), finished (the items done before it, each with the final report of its work), needs_branch (true when the item starts from the branch that an earlier item pushed; starts_from names that item).
The item HOLDS when the finished work is what the item assumed: what it builds on exists, its inputs are still right, and nothing that was done makes it wrong or already done. Small differences in wording do not matter. Do not improve the item; only say whether it holds.
Return exactly one JSON object and nothing else.
When it holds: {"holds":true,"branch":"name"} where branch is the branch that the starts_from item pushed, copied from its report, or "" when needs_branch is false.
When it does not hold, or needs_branch is true and no report names the branch: {"holds":false,"changed":"what is different from the plan and why the item must change, in plain sentences for the person who approved it","item":{...}} where item is the whole item, changed as little as needed, with the same fields and the same key. Keep the workflow unless it can no longer do the work. To say that the item is no longer needed, keep the item as it is and say so in changed.`;

const advancing = new Set<number>();
/** Start the plan's next item when it can start: the plan is ready, no item of it is at work or waits for a person, and the next
 * item in order is approved. Before an item that follows finished work starts, it is checked against that work's reports; an item
 * that no longer holds is proposed again, changed, and waits. One call at a time for a plan. */
export async function advance(planId: number): Promise<void> {
  if (advancing.has(planId)) return;
  advancing.add(planId);
  try {
    const plan = planRow(planId);
    if (!plan || plan.status !== 'ready') return;
    const rows = itemRows(planId).filter(row => row.status !== 'removed'), states = rows.map(itemState);
    if (states.some(state => ['waiting', 'running', 'needs_you', 'blocked'].includes(state))) return;
    const next = rows.find(row => row.message_id === null);
    if (!next || next.status !== 'approved') return;
    const item = bodyOf(next), signal = new AbortController().signal;
    const workflow = byId(await planWorkflows(signal)).find(known => known.id === item.workflow);
    if (!workflow) return updateItem(next.id, { status: 'proposed', change: 'The saved workflow of this item is no longer ready or no longer exists. Choose again when it is ready, or remove the item.' });
    const finished = rows.filter(row => row.message_id !== null && item.dependsOn.includes(row.key));
    let branch = '';
    if (finished.length) {
      const checked = await check(planId, item, workflow, finished);
      // What the page shows may have changed while the model was asked: only an item that is still as it was goes on.
      const current = itemRows(planId).find(row => row.id === next.id);
      if (!current || current.status !== 'approved' || current.body_json !== next.body_json || planRow(planId)?.status !== 'ready') return;
      // A check changes what an item does, not its pictures: those stay as research made them.
      if (!checked.holds) return updateItem(next.id, { status: 'proposed', change: checked.changed, body_json: itemText({ ...checked.item, images: item.images }) });
      branch = checked.branch;
    }
    start(plan.sender, planId, next, item, workflow, branch);
  } finally { advancing.delete(planId); }
}

type Checked = { holds: true; branch: string } | { holds: false; changed: string; item: PlanItem };
/** One model call: does the item still hold after what the finished items reported? An answer that cannot be used is a reason to ask the person. */
async function check(planId: number, item: PlanItem, workflow: PlanWorkflow, finished: ItemRow[]): Promise<Checked> {
  const reports = [];
  for (const row of finished) {
    const message = readMessage(row.message_id!), run = message?.run_id ? await readRun(message.run_id).catch(() => null) : null, done = bodyOf(row);
    reports.push({ key: row.key, title: done.title, done_when: done.doneWhen, report: cleanText(run?.detail || 'No report was kept.', 6000) });
  }
  const model = defaultModels().final; let usage: Usage = { model }, raw = '';
  const ask = { holds: false as const, item };
  try {
    raw = await invokePi(JSON.stringify({ task: 'check_plan_item', item, workflow: { purpose: workflow.purpose, inputs: workflow.inputs, outside: workflow.outside }, finished: reports,
      needs_branch: !!item.startsFrom, starts_from: item.startsFrom }), { model, system: CHECK_PROMPT, thinking: 'medium', onAccounting: accounting => { usage = { model, accounting }; } });
    const answer = JSON.parse(raw.trim()) as { holds?: unknown; branch?: unknown; changed?: unknown; item?: unknown };
    if (answer.holds === true && typeof answer.branch === 'string' && !!answer.branch.trim() === !!item.startsFrom && !/[\s\0]/.test(answer.branch.trim()) && !answer.branch.trim().startsWith('-')) {
      addWork(planId, 'check', { itemKey: item.key, usage, note: 'The item still holds.' });
      return { holds: true, branch: answer.branch.trim() };
    }
    if (answer.holds === false && typeof answer.changed === 'string' && answer.changed.trim()) {
      const changed = answer.item as PlanItem, problems = checkItem(changed, [workflow], []).filter(problem => !problem.includes('is not one of the history references'));
      const usable = !problems.length && changed.key === item.key && JSON.stringify(changed.dependsOn) === JSON.stringify(item.dependsOn);
      addWork(planId, 'check', { itemKey: item.key, usage, note: cleanText(answer.changed, 2000) });
      return { holds: false, changed: cleanText(answer.changed, 2000) + (usable ? '' : ' (Draken could not use the changed item it wrote, so the item is shown as it was. Change it yourself, or write a note to have it revised.)'), item: usable ? changed : item };
    }
    throw Error('unusable answer');
  } catch (error) {
    addWork(planId, 'check', { itemKey: item.key, usage, note: `The check before this item gave no usable answer: ${cleanText(error instanceof Error ? error.message : String(error), 300)}` });
    return { ...ask, changed: 'Draken could not check this item against the finished work (the check gave no usable answer). Read the reports of the items before it, then approve the item again or change it.' };
  }
}

/** The item becomes an Inbox message with its workflow, ref, inputs and allowed outside actions decided. */
function start(sender: string, planId: number, row: ItemRow, item: PlanItem, workflow: PlanWorkflow, branch: string): void {
  const repository = listRepositories().find(saved => saved.path === workflow.repository)!;
  const ref = publishedBranch(repository, branch || defaultBranch(repository.path));
  // A new message for each start of the item: an item that was proposed again after its work was blocked starts a new thread.
  const { id } = insertMessage({ connector: PLAN_CONNECTOR, sourceRef: `${planId}:${row.key}:${Date.now()}`, sender, title: item.title, repository: repository.path,
    request: `${item.what}\n\nDone when: ${item.doneWhen}`, context: `Item "${item.title}" of plan ${planId}. Its workflow, inputs and allowed outside actions were approved on the plan's page.` });
  updateItem(row.id, { message_id: id });
  queueDecided(id, { workflowId: workflow.id, workflowName: workflow.purpose, repository: repository.path, ref, inputs: item.inputs, allow: item.allow },
    `Approved in plan ${planId}: "${workflow.purpose}" in ${path.basename(repository.path)} on ${ref}.`);
}

let unsubscribe: (() => void) | undefined;
const advanceAll = () => { for (const id of readyPlans()) void advance(id).catch(error => logFailure('A plan could not go on', { plan: id }, error)); };
/** Plans go on whenever the work of an Inbox message ends, and once at startup. */
export function startPlans(): void { unsubscribe = onThreadEnded(advanceAll); advanceAll(); }
export function stopPlans(): void { unsubscribe?.(); }
