import path from 'node:path';
import { getDb } from '../db/schema';
import { getDataDir } from '../data-dir';
import { recordedCost } from '../sync/cost';
import type { ModelCallMetric } from '../types';
import type { InboxStatus } from '../inbox/types';
import type { Plan, PlanItem } from './check';
import type { ItemState, PlanState, PlanSummary } from './types';

export type Usage = Pick<ModelCallMetric, 'model' | 'accounting'>;
export interface PlanRow { id: number; request: string; repository: string; sender: string; status: 'researching' | 'ready' | 'failed' | 'stopped';
  understood: string; not_in_plan_json: string; unknown_json: string; history_json: string; agents_file: number; problem: string | null; created_at: string; updated_at: string }
export interface ItemRow { id: number; plan_id: number; key: string; position: number; status: 'proposed' | 'approved' | 'removed'; body_json: string; change: string | null; message_id: number | null;
  /** The status of the item's Inbox message, when it has one. */
  message_status: InboxStatus | null }
const now = () => new Date().toISOString();

export function createPlan(request: string, repository: string, sender: string): number {
  const at = now();
  return Number(getDb().prepare("INSERT INTO plans(request,repository,sender,status,created_at,updated_at) VALUES (?,?,?,'researching',?,?)").run(request, repository, sender, at, at).lastInsertRowid);
}
export const planRow = (id: number) => getDb().prepare('SELECT * FROM plans WHERE id=?').get(id) as PlanRow | undefined;
export const planRows = () => getDb().prepare('SELECT * FROM plans ORDER BY id DESC').all() as PlanRow[];
export function setPlanStatus(id: number, status: PlanRow['status'], problem: string | null = null): void {
  getDb().prepare('UPDATE plans SET status=?,problem=?,updated_at=? WHERE id=?').run(status, problem, now(), id);
}
/** A plan's items in the plan's order, each with its Inbox message's status. */
export const itemRows = (plan: number) => getDb().prepare(`SELECT i.*,m.status message_status FROM plan_items i LEFT JOIN inbox_messages m ON m.id=i.message_id
  WHERE i.plan_id=? ORDER BY i.position,i.id`).all(plan) as ItemRow[];
export const bodyOf = (row: Pick<ItemRow, 'body_json'>) => JSON.parse(row.body_json) as PlanItem;
/** An item's text as it is saved and compared: the same item always gives the same text, in whatever order its fields were written. */
export function itemText(item: PlanItem): string {
  return JSON.stringify({ key: item.key, title: item.title, what: item.what, decisions: item.decisions.map(d => ({ choice: d.choice, instead: d.instead, reason: d.reason })), workflow: item.workflow, missing: item.missing,
    inputs: Object.fromEntries(Object.keys(item.inputs).sort().map(name => [name, item.inputs[name]])), allow: item.allow, dependsOn: item.dependsOn, startsFrom: item.startsFrom, doneWhen: item.doneWhen,
    evidence: item.evidence.map(e => ({ ref: e.ref, note: e.note })), images: (item.images || []).map(i => ({ file: i.file, caption: i.caption })) });
}
/** Where a plan's pictures are kept. */
export const imageFolder = (plan: number) => path.join(getDataDir(), 'plans', String(plan));

/** Where an item is, from its own record and its Inbox message's status. */
export function itemState(row: Pick<ItemRow, 'status' | 'body_json' | 'message_status'>): ItemState {
  if (row.status === 'removed') return 'removed';
  const status = row.message_status;
  if (status) return status === 'completed' ? 'done' : status === 'running' ? 'running' : status === 'needs_reply' ? 'needs_you'
    : ['new', 'selecting', 'queued'].includes(status) ? 'waiting' : 'blocked';
  if (row.status === 'proposed') return (JSON.parse(row.body_json) as PlanItem).workflow ? 'proposed' : 'no_workflow';
  return 'approved';
}
/** Where a plan is, from its own status and its items in the plan's order. It is Draken's turn (`running`) while an item is at
 * work, and also when the next item is approved: Draken is then checking it or starting it. Otherwise it is the person's turn. */
export function planState(plan: Pick<PlanRow, 'status'>, states: readonly ItemState[]): PlanState {
  if (plan.status !== 'ready') return plan.status;
  const live = states.filter(state => state !== 'removed');
  if (live.length && live.every(state => state === 'done')) return 'done';
  if (live.some(state => state === 'running' || state === 'waiting')) return 'running';
  if (live.some(state => state === 'needs_you' || state === 'blocked')) return 'review';
  return live.find(state => state !== 'done') === 'approved' ? 'running' : 'review';
}
export function summaryOf(plan: PlanRow, items: ItemRow[] = itemRows(plan.id)): PlanSummary {
  const states = items.map(itemState), live = states.filter(state => state !== 'removed');
  return { id: plan.id, request: plan.request, repository: plan.repository, repositoryName: path.basename(plan.repository), state: planState(plan, states),
    itemCount: live.length, doneCount: live.filter(state => state === 'done').length, createdAt: plan.created_at, updatedAt: plan.updated_at };
}

/** Save what a research run wrote. An item keeps its key through revisions: one that did not change keeps its approval, one whose
 * work started is left as it is, a changed or new one waits for approval, and one that is no longer in the plan is removed unless
 * its work started. `history` are the history references the plan may name. */
export function saveResearch(id: number, plan: Plan, history: string[], agentsFile: boolean): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare("UPDATE plans SET status='ready',problem=NULL,understood=?,not_in_plan_json=?,unknown_json=?,history_json=?,agents_file=?,updated_at=? WHERE id=?")
      .run(plan.understood, JSON.stringify(plan.notInPlan), JSON.stringify(plan.unknown), JSON.stringify(history), agentsFile ? 1 : 0, now(), id);
    const before = new Map(itemRows(id).map(row => [row.key, row]));
    plan.items.forEach((item, position) => {
      const body = itemText(item), existing = before.get(item.key);
      if (!existing) db.prepare("INSERT INTO plan_items(plan_id,key,position,status,body_json) VALUES (?,?,?,'proposed',?)").run(id, item.key, position, body);
      else if (existing.message_id !== null || itemText(bodyOf(existing)) === body) db.prepare('UPDATE plan_items SET position=? WHERE id=?').run(position, existing.id);
      else db.prepare("UPDATE plan_items SET position=?,status='proposed',body_json=?,change=NULL WHERE id=?").run(position, body, existing.id);
      before.delete(item.key);
    });
    let position = plan.items.length;
    for (const left of before.values()) {
      if (left.message_id === null) db.prepare("UPDATE plan_items SET status='removed',position=? WHERE id=?").run(position++, left.id);
      else db.prepare('UPDATE plan_items SET position=? WHERE id=?').run(position++, left.id);
    }
  })();
}
export function updateItem(id: number, fields: Partial<Pick<ItemRow, 'status' | 'body_json' | 'change' | 'message_id' | 'position'>>): void {
  const names = Object.keys(fields) as (keyof typeof fields)[];
  getDb().prepare(`UPDATE plan_items SET ${names.map(name => `${name}=?`).join()} WHERE id=?`).run(...names.map(name => fields[name]), id);
  getDb().prepare('UPDATE plans SET updated_at=? WHERE id=(SELECT plan_id FROM plan_items WHERE id=?)').run(now(), id);
}
export function addWork(plan: number, kind: 'search' | 'research' | 'check', extra: { itemKey?: string; runId?: string; usage?: Usage; note?: string } = {}): void {
  getDb().prepare('INSERT INTO plan_work(plan_id,kind,item_key,run_id,usage_json,note,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(plan, kind, extra.itemKey ?? null, extra.runId ?? null, extra.usage ? JSON.stringify(extra.usage) : null, extra.note ?? null, now());
}
export function workRows(plan: number) {
  return (getDb().prepare('SELECT kind,item_key,run_id,usage_json,note,created_at FROM plan_work WHERE plan_id=? ORDER BY id').all(plan) as
    { kind: 'search' | 'research' | 'check'; item_key: string | null; run_id: string | null; usage_json: string | null; note: string | null; created_at: string }[])
    .map(row => ({ kind: row.kind, itemKey: row.item_key, runId: row.run_id, note: row.note, createdAt: row.created_at, usd: row.usage_json ? recordedCost(JSON.parse(row.usage_json)).usd : null }));
}
/** What the run of a plan item is told before its first block, and the files it is given beside its inputs: that the person approved
 * the item, and the draft pictures the person approved it from. Undefined for a message that is no plan item. */
export function givenToRun(message: number): { files: Record<string, string>; preface: string } | undefined {
  const row = getDb().prepare('SELECT plan_id,body_json FROM plan_items WHERE message_id=?').get(message) as { plan_id: number; body_json: string } | undefined;
  if (!row) return undefined;
  const images = bodyOf(row).images || [];
  const approved = `This work is one item of a plan. The person read this item and APPROVED it in the plan, and Draken started it only after the items it depends on had finished. That approval is the person's go-ahead for this work and for the actions it allows. Where the inputs ask for the person's acceptance or approval, of this item or of the earlier items, that approval is it: do not look for other proof (a pull-request review, a comment), and do not stop to ask for it.`;
  if (!images.length) return { files: {}, preface: approved };
  return { files: Object.fromEntries(images.map(image => [image.file, path.join(imageFolder(row.plan_id), image.file)])),
    preface: `${approved}
The person approved it from DRAFT PICTURES of how the result should look. They are image files in /factory/given:
${images.map(image => `- /factory/given/${image.file}: ${image.caption}`).join('\n')}
Look at them before you start (read the image files). The result does not have to match a draft line for line, but it must look as FINISHED as the draft does: its layout, its sections, its spacing and its text sizes, in the application's own style. A control that works but looks unfinished, or looks like a debug page, is not done. Before you finish, run the application, take screenshots of the same screens in your real result, look at them beside the drafts, and repair what looks worse than the draft.` };
}
/** The plan and item an Inbox message does, if it does one. */
export function planOfMessage(message: number): { plan: number; key: string } | undefined {
  return getDb().prepare('SELECT plan_id plan,key FROM plan_items WHERE message_id=?').get(message) as { plan: number; key: string } | undefined;
}
/** Plans whose items may be able to go on: ready ones. */
export const readyPlans = () => (getDb().prepare("SELECT id FROM plans WHERE status='ready' ORDER BY id").all() as { id: number }[]).map(row => row.id);
