import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import { digest } from '../sync/normalize';
import { parseWrittenWorkflow, scriptName } from '../workflow-learning';
import { saveWorkflowDisplay } from './display-store';
import { saveWrittenGraph, workflowPurpose, workflowRepository } from './graph-store';
import { workflowLocation } from './location';
import { listRepositories } from './repositories';
import { setWorkflowModel } from './workflow-model';
import type { FactoryPage } from './types';

/** Save a workflow written by hand as a DOT file, for one of the repositories Factory runs in: the one named, or the
 * only one when there is just one. It is a saved workflow like a learned one in everything but where its blocks come
 * from: the file gives them, so they are never learned or relearned from past tasks. Its guidance and inputs are prepared
 * as for any workflow (background preparation, or Enrich in Factory), and it can run once they are. The repository and the
 * purpose (the graph's label) name the workflow, so saving a file with the same purpose again updates that workflow. A
 * block can name a script that a run executes instead of asking the model; those scripts are supplied with the file and
 * replaced together with it. The file can name the model that runs the workflow (`workflow-model.ts`). */
export function saveWrittenWorkflow(source: unknown, supplied: unknown = {}, repository?: unknown): { id: string; created: boolean; file: string } {
  if (typeof source !== 'string' || !source.trim()) throw new HttpError(400, 'Provide the workflow file.');
  const repositories = listRepositories();
  if (!repositories.length) throw new HttpError(409, 'Factory has no repository to run in. Add one in Settings → Repositories before adding a workflow.');
  const chosen = repository === undefined && repositories.length === 1 ? repositories[0] : repositories.find(r => r.path === repository);
  if (!chosen) throw new HttpError(400, repository === undefined ? 'Say which repository the workflow is for.' : 'Factory does not run in that repository.');
  const location = workflowLocation(chosen.path);
  if (location.kind !== 'repository') throw new HttpError(409, `${chosen.path} is no longer a Git repository. Check it in Settings → Repositories.`);
  let written;
  try { written = parseWrittenWorkflow(source); } catch (error) { throw new HttpError(400, (error as Error).message); }
  // Script blocks: each names a file, and exactly those files come with the workflow.
  const scripts = scriptFiles(supplied), needed = [...new Set(written.blocks.flatMap(block => block.script ? [block.script] : []))];
  const missing = needed.filter(name => !(name in scripts)), extra = Object.keys(scripts).filter(name => !needed.includes(name));
  if (missing.length) throw new HttpError(400, `Add the script ${missing.join(', ')}: a block runs it.`);
  if (extra.length) throw new HttpError(400, `No block runs the script ${extra.join(', ')}.`);
  const db = getDb(), id = writtenWorkflowId(location.path, written.purpose);
  const blocks = new Map(written.blocks.map(block => [block.id, block])), path = written.mainPath.map(blockId => blocks.get(blockId)!);
  return db.transaction(() => {
    const existing = db.prepare('SELECT origin,created_at,source_json FROM workflow_discoveries WHERE id=?').get(id) as { origin: string; created_at: string; source_json: string | null } | undefined;
    const createdAt = existing?.created_at || new Date().toISOString();
    // Adding the file of a disabled or deleted workflow again brings that workflow back, enabled.
    db.prepare('DELETE FROM workflow_states WHERE workflow_id=?').run(id);
    if (!existing) {
      db.prepare("INSERT INTO workflow_discoveries(id,origin,model,created_at,source_json) VALUES (?,'requested','written-by-hand',?,?)")
        .run(id, createdAt, JSON.stringify({ written: true, sessions: [], location }));
    }
    // A step that calls a workflow of another repository is done by Draken, as a run of its own there. Preparation is told so:
    // otherwise it plans how the agent should do the step and asks the request for inputs that nothing uses.
    const stepOf = (block: typeof path[number]) => {
      const folder = block.call ? workflowRepository(block.call) : '';
      return folder && folder !== location.path ? `Draken does this step, not the agent: it runs the saved workflow "${workflowPurpose(block.call!)}" in its own repository as a separate run, waits for it and gives this run its report. That run can read this run's files. The agent only writes that workflow's input values when asked. This step needs no input from the request, no tool and no credential. What the step is for: ${block.instruction}` : block.instruction;
    };
    const proposal: FactoryPage['proposals'][number] = { id, model: 'written-by-hand', createdAt, location, decision: null, evidence: [],
      // What the author wrote about checking a step and about completion is part of the steps that preparation reads.
      task: { workflow: { purpose: written.purpose, appliesWhen: written.appliesWhen || `When asked to: ${written.purpose}`,
        method: path.map((block, index) => [stepOf(block), written.checks[block.id] && `Check: ${written.checks[block.id]}`,
          index === path.length - 1 && written.done && `The workflow is complete when: ${written.done}`].filter(Boolean).join(' ')) },
        limitations: [], reason: 'Written by hand; not learned from past tasks.', request: '' } };
    saveWorkflowDisplay(proposal);
    // The file says which model runs the workflow; a file that names none goes back to the configured one.
    setWorkflowModel(id, written.model);
    return { id, created: !existing, file: saveWrittenGraph(proposal, written, scripts) };
  })();
}
/** A written workflow is named by its repository and its purpose. */
export const writtenWorkflowId = (repository: string, purpose: string) => digest(JSON.stringify(['written-workflow', repository, purpose]));
function scriptFiles(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Scripts must be given as file names with their text.');
  for (const [name, text] of Object.entries(value)) {
    if (!scriptName(name)) throw new HttpError(400, `${name} cannot be a script: use a plain .mjs, .cjs or .js file name.`);
    if (typeof text !== 'string' || !text.trim() || text.length > 100000) throw new HttpError(400, `The script ${name} must be 1 to 100000 characters.`);
  }
  return value as Record<string, string>;
}
