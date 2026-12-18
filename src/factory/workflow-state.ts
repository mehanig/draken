import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import { callsOf, workflowPurpose } from './graph-store';

/** A workflow is enabled unless it was disabled or deleted in Factory.
 * - Disabled: shown in Factory as disabled, not offered for requests, cannot start a run, gets no preparation. Learning
 *   still gets it with the saved workflows, so the same kind of work is recognised as this workflow and not learned again.
 * - Deleted: not shown, and in no model input. The same kind of work can be learned again as a new workflow.
 * Nothing is erased in either state: past runs keep the name, and Draken would make the row again from its learning records. */
export type WorkflowState = 'enabled' | 'disabled' | 'deleted';

const valid = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const notFound = () => new HttpError(404, 'Workflow not found.');

/** The state of an active workflow; undefined when there is no such workflow. */
export function workflowState(id: string): WorkflowState | undefined {
  const row = getDb().prepare(`SELECT (SELECT state FROM workflow_states WHERE workflow_id=d.id) state FROM active_workflow_discoveries d WHERE d.id=?`).get(id) as { state: 'disabled' | 'deleted' | null } | undefined;
  return row ? row.state ?? 'enabled' : undefined;
}

/** The workflows, in the given states, whose saved graph runs `id` as a block: their purposes. */
function callers(id: string, states: readonly WorkflowState[]): string[] {
  const rows = getDb().prepare('SELECT id FROM known_workflow_discoveries ORDER BY cursor').all() as { id: string }[];
  return rows.filter(row => row.id !== id && states.includes(workflowState(row.id)!) && callsOf(row.id).includes(id)).map(row => workflowPurpose(row.id));
}
const names = (list: string[]) => list.map(name => `“${name}”`).join(', ');
function set(id: string, state: 'disabled' | 'deleted'): void {
  getDb().prepare('INSERT INTO workflow_states(workflow_id,state,changed_at) VALUES (?,?,?) ON CONFLICT(workflow_id) DO UPDATE SET state=excluded.state,changed_at=excluded.changed_at')
    .run(id, state, new Date().toISOString());
}

/** Disable an enabled workflow. A workflow that an enabled workflow runs as a block cannot be disabled: that run would stop there. */
export function disableWorkflow(id: unknown): void {
  if (!valid(id) || workflowState(id) !== 'enabled') throw notFound();
  const using = callers(id, ['enabled']);
  if (using.length) throw new HttpError(409, `${names(using)} ${using.length === 1 ? 'runs' : 'run'} this workflow as a block. Disable ${using.length === 1 ? 'that workflow' : 'those workflows'} first.`);
  set(id, 'disabled');
}

/** Enable a disabled workflow. The workflows it runs as blocks must be enabled. */
export function enableWorkflow(id: unknown): void {
  if (!valid(id) || workflowState(id) !== 'disabled') throw notFound();
  const needed = callsOf(id).filter(called => workflowState(called) !== 'enabled').map(workflowPurpose);
  if (needed.length) throw new HttpError(409, `This workflow runs ${names(needed)} as a block. Enable ${needed.length === 1 ? 'that workflow' : 'those workflows'} first.`);
  getDb().prepare('DELETE FROM workflow_states WHERE workflow_id=?').run(id);
}

/** Delete an enabled or disabled workflow. A workflow that another one, enabled or disabled, runs as a block cannot be deleted. */
export function deleteWorkflow(id: unknown): void {
  if (!valid(id) || !['enabled', 'disabled'].includes(workflowState(id)!)) throw notFound();
  const using = callers(id, ['enabled', 'disabled']);
  if (using.length) throw new HttpError(409, `${names(using)} ${using.length === 1 ? 'runs' : 'run'} this workflow as a block. Delete ${using.length === 1 ? 'that workflow' : 'those workflows'} first.`);
  set(id, 'deleted');
}
