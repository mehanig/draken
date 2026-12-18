import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import { workflowsCalling } from './graph-store';

/** Is this workflow removed from Factory? */
export function workflowRemoved(id: string): boolean {
  return !!getDb().prepare('SELECT 1 FROM removed_workflows WHERE workflow_id=?').get(id);
}

/** Remove a workflow from Factory. It leaves the list, is not offered for requests, cannot start a run and gets no more
 * preparation. Its records stay: the tasks it was learned from, its file, its guidance and its past runs. Learning still
 * knows it, so the same kind of work does not make the same workflow again. A workflow that another one runs as a block
 * cannot be removed while that block is there. */
export function removeWorkflow(id: unknown): void {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !getDb().prepare('SELECT 1 FROM listed_workflow_discoveries WHERE id=?').get(id)) throw new HttpError(404, 'Workflow not found.');
  const callers = workflowsCalling(id);
  if (callers.length) throw new HttpError(409, `${callers.map(name => `“${name}”`).join(', ')} ${callers.length === 1 ? 'runs' : 'run'} this workflow as a block. Remove ${callers.length === 1 ? 'that workflow' : 'those workflows'} first, or relearn ${callers.length === 1 ? 'it' : 'them'} without this block.`);
  getDb().prepare('INSERT INTO removed_workflows(workflow_id,removed_at) VALUES (?,?)').run(id, new Date().toISOString());
}
