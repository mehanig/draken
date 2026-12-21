import path from 'node:path';
import { HttpError } from '../errors';
import { readEvents } from '../inbox/store';
import { listRepositories } from '../factory/repositories';
import { workflowPurpose, workflowRepository } from '../factory/graph-store';
import { cancelWorkspace, readRun } from '../factory/workspace';
import { logFailure } from '../log';
import { checkPlan, type Plan, type PlanItem, type PlanWorkflow } from './check';
import { advance, startPlans as startEngine, stopPlans as stopEngine } from './engine';
import { byId, planWorkflows, research, researchCutOff, stopAllResearch, stopResearch } from './research';
import { bodyOf, createPlan, imageFolder, itemRows, itemState, itemText, planRow, planRows, setPlanStatus, summaryOf, updateItem, workRows, type ItemRow } from './store';
import { imageName } from './check';
import type { PlanItemView, PlanSummary, PlanView } from './types';

/** The server stops: plans start nothing more. */
export function stopPlans(): void { stopEngine(); stopAllResearch(); }
const goOn = (id: number) => void advance(id).catch(error => logFailure('A plan could not go on', { plan: id }, error));
const signal = () => new AbortController().signal;

/** Ask for a plan: it is saved at once, and its research starts. Without a repository there must be only one to choose. */
export async function requestPlan(request: string, repository: string | undefined, sender: string): Promise<{ id: number }> {
  const saved = listRepositories();
  const chosen = repository === undefined && saved.length === 1 ? saved[0] : saved.find(known => known.path === repository);
  if (!chosen) throw new HttpError(400, saved.length ? 'Choose the repository the plan is for.' : 'Factory runs in no repository yet. Add one in Settings → Repositories.');
  const id = createPlan(request, chosen.path, sender);
  await research(id, () => goOn(id));
  return { id };
}
export const listPlans = (): PlanSummary[] => planRows().map(row => summaryOf(row));

function existing(id: number) { const plan = planRow(id); if (!plan) throw new HttpError(404, 'Plan not found.'); return plan; }
function itemOf(plan: number, key: string): ItemRow {
  const row = itemRows(plan).find(item => item.key === key);
  if (!row) throw new HttpError(404, 'This plan has no such item.');
  return row;
}
/** What the runs of an item's thread cost together; null when none has a known cost. */
async function threadCost(message: number): Promise<number | null> {
  let total: number | null = null;
  // A run that a run started in another repository is counted with the run that started it.
  for (const event of readEvents(message)) if (event.kind === 'started' && event.data.runId && !event.data.firstRun) {
    const run = await readRun(event.data.runId).catch(() => null);
    for (const cost of [run?.costUsd, ...(run?.children.map(child => child.costUsd) || [])]) if (typeof cost === 'number') total = (total || 0) + cost;
  }
  return total;
}
/** The plan as its page shows it, from saved records only: no model is asked and no work starts. */
export async function readPlan(id: number): Promise<PlanView> {
  const plan = existing(id), rows = itemRows(id), workflows = byId(await planWorkflows(signal()));
  const items: PlanItemView[] = [];
  for (const row of rows) {
    const item = bodyOf(row), workflow = workflows.find(known => known.id === item.workflow), folder = workflow?.repository || (item.workflow ? workflowRepository(item.workflow) : plan.repository);
    items.push({ ...item, images: item.images || [], state: itemState(row), change: row.change, messageId: row.message_id, costUsd: row.message_id === null ? null : await threadCost(row.message_id),
      workflowName: item.workflow ? workflow?.purpose || workflowPurpose(item.workflow) : '', repositoryName: path.basename(folder),
      outside: workflow ? workflow.outside.map(action => ({ ...action, allowed: item.allow.includes(action.id) })) : item.allow.map(action => ({ id: action, label: action, allowed: true })),
      inputFields: workflow ? workflow.inputs.map(input => ({ name: input.name, label: input.label, required: input.required })) : Object.keys(item.inputs).map(name => ({ name, label: name, required: false })) });
  }
  const work = [];
  for (const entry of workRows(id)) {
    const run = entry.runId ? await readRun(entry.runId).catch(() => null) : null;
    work.push({ kind: entry.kind, itemKey: entry.itemKey, runId: entry.runId, note: entry.note, createdAt: entry.createdAt, costUsd: entry.runId ? run?.costUsd ?? null : entry.usd });
  }
  const costs = [...work.map(entry => entry.costUsd), ...items.map(item => item.costUsd)].filter((cost): cost is number => typeof cost === 'number');
  return { ...summaryOf(plan, rows), understood: plan.understood, notInPlan: JSON.parse(plan.not_in_plan_json), unknown: JSON.parse(plan.unknown_json), agentsFile: !!plan.agents_file,
    problem: plan.problem, items, work, totalUsd: costs.length ? costs.reduce((sum, cost) => sum + cost, 0) : null };
}

/** The file of one of a plan's pictures. */
export function planImage(plan: number, name: string): string {
  existing(plan);
  if (!imageName(name) || !itemRows(plan).some(row => (bodyOf(row).images || []).some(image => image.file === name))) throw new HttpError(404, 'This plan has no such picture.');
  return path.join(imageFolder(plan), name);
}
/** The problems of the plan's items as they would be with `change` made to them. */
function problems(plan: number, workflows: PlanWorkflow[], change: (items: PlanItem[]) => PlanItem[] = items => items): string[] {
  const row = existing(plan), items = change(itemRows(plan).filter(item => item.status !== 'removed').map(bodyOf));
  // An item may depend on an item that was removed since: that is not a fault of the change that is checked.
  const kept = new Set(items.map(item => item.key));
  const shown: Plan = { understood: row.understood || '-', notInPlan: [], unknown: [], items: items.map(item => ({ ...item, dependsOn: item.dependsOn.filter(key => kept.has(key)), startsFrom: kept.has(item.startsFrom) ? item.startsFrom : '' })) };
  return checkPlan(shown, workflows, JSON.parse(row.history_json));
}
/** Make a change to the plan's items only when it brings no new problem; says the first new one otherwise. */
async function changed(plan: number, change: (items: PlanItem[]) => PlanItem[], save: () => void): Promise<void> {
  const workflows = byId(await planWorkflows(signal())), before = new Set(problems(plan, workflows));
  const added = problems(plan, workflows, change).filter(problem => !before.has(problem));
  if (added.length) throw new HttpError(400, added[0][0].toUpperCase() + added[0].slice(1) + '.');
  save();
}
const notStarted = (row: ItemRow) => { if (row.message_id !== null) throw new HttpError(409, 'This item’s work has started. Talk to it in its Inbox thread.'); };

/** Approve an item as it is shown: its work may start when its turn comes, with the outside actions it lists and no others. */
export function approve(plan: number, key: string): void {
  const row = itemOf(plan, key); notStarted(row);
  if (row.status !== 'proposed') throw new HttpError(409, 'This item is not waiting for approval.');
  if (!bodyOf(row).workflow) throw new HttpError(409, 'No saved workflow can do this item yet. It says what is missing.');
  updateItem(row.id, { status: 'approved', change: null }); goOn(plan);
}
export function approveAll(plan: number): void {
  existing(plan);
  for (const row of itemRows(plan)) if (row.status === 'proposed' && row.message_id === null && bodyOf(row).workflow) updateItem(row.id, { status: 'approved', change: null });
  goOn(plan);
}
/** The person changes an item themselves: its text, its inputs, what it allows, where it starts. The item keeps its place and its approval state. */
export async function editItem(plan: number, key: string, body: unknown): Promise<void> {
  const row = itemOf(plan, key); notStarted(row);
  const allowed = ['title', 'what', 'doneWhen', 'inputs', 'allow', 'startsFrom'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length || Object.keys(body).some(name => !allowed.includes(name))) throw new HttpError(400, `Send any of: ${allowed.join(', ')}.`);
  const next = { ...bodyOf(row), ...body as Partial<PlanItem> };
  await changed(plan, items => items.map(item => item.key === key ? next : item), () => updateItem(row.id, { body_json: itemText(next), change: null }));
}
/** Take an item out of the plan. An item whose work ended without success can be removed too; the plan then goes on. */
export function removeItem(plan: number, key: string): void {
  const row = itemOf(plan, key), state = itemState(row);
  if (!['proposed', 'no_workflow', 'approved', 'blocked'].includes(state)) throw new HttpError(409, state === 'removed' ? 'This item is already removed.' : 'This item is at work or done. Cancel its work in its Inbox thread first.');
  updateItem(row.id, { status: 'removed' }); goOn(plan);
}
/** Start an item's work again exactly as it was approved, after its work ended without success: the same workflow, inputs and
 * allowed outside actions, in a new Inbox message, from the start. No model chooses anything. The earlier thread stays in the
 * Inbox. (A reply in that thread is the other way on: it continues from that run's changes, and a workflow is chosen for it again.) */
export function startAgain(plan: number, key: string): void {
  const row = itemOf(plan, key);
  if (itemState(row) !== 'blocked') throw new HttpError(409, 'Only an item whose work ended without success can be started again.');
  updateItem(row.id, { message_id: null, status: 'approved', change: null }); goOn(plan);
}
/** Move an item that has not started to stand before another item (or to the end with no `before`). */
export async function moveItem(plan: number, key: string, before: string | undefined): Promise<void> {
  const row = itemOf(plan, key); notStarted(row);
  const order = itemRows(plan).filter(item => item.key !== key), at = before === undefined ? order.length : order.findIndex(item => item.key === before);
  if (at < 0) throw new HttpError(404, 'This plan has no such item to move before.');
  order.splice(at, 0, row);
  const keys = order.filter(item => item.status !== 'removed').map(item => item.key);
  await changed(plan, items => keys.map(wanted => items.find(item => item.key === wanted)!), () => order.forEach((item, position) => updateItem(item.id, { position })));
  goOn(plan);
}
/** Ask Draken to revise an item: a new research run that starts from the saved plan and the note. An item whose work ended
 * without success is taken back first; its earlier thread stays in the Inbox. */
export async function reviseItem(plan: number, key: string, note: string): Promise<void> {
  const row = itemOf(plan, key), state = itemState(row);
  if (!['proposed', 'no_workflow', 'approved', 'blocked'].includes(state)) throw new HttpError(409, 'This item is at work, done or removed.');
  if (existing(plan).status === 'researching') throw new HttpError(409, 'Research for this plan is going.');
  if (state === 'blocked') updateItem(row.id, { message_id: null, status: 'proposed', change: `Its earlier work ended without success (Inbox message ${row.message_id}).` });
  await research(plan, () => goOn(plan), { itemKey: key, text: note });
}
/** Stop a plan: research is cancelled and no further item starts. Work that is going is not touched; cancel it in its thread. */
export function stopPlan(plan: number): void {
  const row = existing(plan);
  if (row.status === 'researching') {
    stopResearch(plan);
    const run = workRows(plan).filter(entry => entry.runId).at(-1)?.runId;
    if (run) try { cancelWorkspace(run); } catch { /* it has ended */ }
  }
  setPlanStatus(plan, 'stopped');
}
/** Let a stopped plan go on, or research again after research failed. */
export async function resumePlan(plan: number): Promise<void> {
  const row = existing(plan);
  if (row.status === 'researching') throw new HttpError(409, 'Research for this plan is going.');
  if (row.status === 'failed' || !itemRows(plan).length) return research(plan, () => goOn(plan));
  setPlanStatus(plan, 'ready'); goOn(plan);
}
/** At startup: say which research was cut off, then let ready plans go on. */
export function startPlans(): void { for (const plan of planRows()) researchCutOff(plan.id); startEngine(); }
