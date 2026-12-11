import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import { digest } from '../sync/normalize';
import { parseWrittenWorkflow, scriptName } from '../workflow-learning';
import { discoveryFromProposal } from './discovery';
import { saveWorkflowDisplay } from './display-store';
import { saveWrittenGuidance } from './enrichment';
import { saveWrittenGraph } from './graph-store';
import { workflowLocation } from './location';
import { listRepositories } from './repositories';
import type { FactoryPage } from './types';

/** Save a workflow written by hand as a DOT file, for one of the repositories Factory runs in: the one named, or the
 * only one when there is just one. It becomes a saved workflow like
 * a learned one: shown in Factory, chosen for Inbox messages and run block by block. Nothing is learned and no model is
 * asked. The repository and the purpose (the graph's label) name the workflow, so saving a file with the same purpose
 * again updates that workflow. It takes no inputs: what a run should do is all in the blocks. A block can name a script that
 * a run executes instead of asking the model; those scripts are supplied with the file and replaced together with it. */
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
  const db = getDb(), id = digest(JSON.stringify(['written-workflow', location.path, written.purpose]));
  const blocks = new Map(written.blocks.map(block => [block.id, block])), path = written.mainPath.map(blockId => blocks.get(blockId)!);
  return db.transaction(() => {
    const existing = db.prepare('SELECT origin,created_at,source_json FROM workflow_discoveries WHERE id=?').get(id) as { origin: string; created_at: string; source_json: string | null } | undefined;
    const createdAt = existing?.created_at || new Date().toISOString();
    if (!existing) {
      db.prepare("INSERT INTO workflow_discoveries(id,origin,model,created_at,source_json) VALUES (?,'requested','written-by-hand',?,?)")
        .run(id, createdAt, JSON.stringify({ written: true, sessions: [], location }));
    }
    const proposal: FactoryPage['proposals'][number] = { id, model: 'written-by-hand', createdAt, location, decision: null, evidence: [],
      task: { workflow: { purpose: written.purpose, appliesWhen: written.appliesWhen || `When asked to: ${written.purpose}`, method: path.map(block => block.instruction) },
        limitations: [], reason: 'Written by hand; not learned from past tasks.', request: '' } };
    saveWorkflowDisplay(proposal);
    saveWrittenGuidance(discoveryFromProposal(proposal), {
      inputs: [],
      steps: path.map((block, index) => ({ step: index + 1, approach: block.instruction, checks: [written.checks[block.id] || `The result of "${block.label}" is stated in the run's report.`] })),
      review: ['Before finishing, compare what each block reported with what its instruction asked for.'],
      completion: [written.done || 'Every block on the path taken reported its result.'],
      risks: [],
    });
    return { id, created: !existing, file: saveWrittenGraph(proposal, written, scripts) };
  })();
}
function scriptFiles(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Scripts must be given as file names with their text.');
  for (const [name, text] of Object.entries(value)) {
    if (!scriptName(name)) throw new HttpError(400, `${name} cannot be a script: use a plain .mjs, .cjs or .js file name.`);
    if (typeof text !== 'string' || !text.trim() || text.length > 100000) throw new HttpError(400, `The script ${name} must be 1 to 100000 characters.`);
  }
  return value as Record<string, string>;
}
