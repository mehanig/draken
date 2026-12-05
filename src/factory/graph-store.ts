import fs from 'fs';
import path from 'path';
import { getDb } from '../db/schema';
import { getDataDir } from '../data-dir';
import { digest } from '../sync/normalize';
import { defaultModels } from '../sync/models';
import { preparationOperation, preparationOperationFailed, isPreparationLimit } from '../sync/preparation-errors';
import { GRAPH_GROUP_PROMPT, GRAPH_DRAW_PROMPT, graphTasks, validateGrouping, countGraph, validateGraph, renderGraphDot, type WorkflowGraph } from '../workflow-learning';
import type { FactoryPage, SavedGraph } from './types';

type Proposal = FactoryPage['proposals'][number];
const recipe = digest(GRAPH_GROUP_PROMPT + GRAPH_DRAW_PROMPT);
const workflowOf = (p: Proposal) => p.task?.workflow || p.decision?.assessment.workflow;

/** Workflows Factory shows, from saved display records only. A workflow needs at least one recorded step to learn from. */
function learnable(): Proposal[] {
  const rows = getDb().prepare('SELECT display_json FROM active_workflow_discoveries WHERE display_json IS NOT NULL ORDER BY cursor').all() as { display_json: string }[];
  return rows.map(row => JSON.parse(row.display_json) as Proposal)
    .filter(p => workflowOf(p) && p.evidence.some(task => task.stages.length));
}
const hasGraph = (id: string) => !!getDb().prepare("SELECT 1 FROM workflow_graphs WHERE workflow_id=? AND status='completed'").get(id);

/** Learning runs once per workflow; a failed attempt waits for Retry. Reading never starts work. */
export function pendingWorkflowGraphs(): boolean {
  const model = defaultModels().final;
  return learnable().some(p => !hasGraph(p.id) && !preparationOperationFailed('workflow-graph', `${p.id}:${model}`));
}

export function savedGraph(id: string): SavedGraph | undefined {
  const row = getDb().prepare(`SELECT g.status,g.graph_json,g.path,b.status owner FROM workflow_graphs g LEFT JOIN background_runs b ON b.id=g.run_id
    WHERE g.workflow_id=? ORDER BY g.id DESC LIMIT 1`).get(id) as { status: string; graph_json: string | null; path: string | null; owner: string | null } | undefined;
  if (!row || row.status === 'cancelled') return undefined;
  if (row.status === 'completed') return { status: 'ready', value: JSON.parse(row.graph_json!), path: row.path! };
  return { status: row.status === 'running' && row.owner === 'running' ? 'running' : 'failed' };
}

const slug = (value: string, max: number) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'workflow';
function writeGraph(proposal: Proposal, dot: string): string {
  const location = proposal.location, label = workflowOf(proposal)!.purpose;
  // Named by the canonical repository path: older workflows can carry a legacy location key for the same repository.
  const dir = path.join(getDataDir(), 'workflows', `${slug(location.name, 40)}-${digest(location.path || 'unknown').slice(0, 8)}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${slug(label, 60)}-${proposal.id.slice(0, 8)}.dot`), temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, dot, { mode: 0o600 }); fs.renameSync(temp, file);
  return file;
}

async function learnGraph(proposal: Proposal, run: number, model: string, ask: (payload: unknown, system: string) => Promise<string>, signal: AbortSignal): Promise<WorkflowGraph> {
  const db = getDb(), workflow = workflowOf(proposal)!, tasks = graphTasks(proposal.evidence);
  const attempt = Number(db.prepare(`INSERT INTO workflow_graphs(workflow_id,recipe_version,model,run_id,status,created_at) VALUES (?,?,?,?,'running',?)`)
    .run(proposal.id, recipe, model, run, new Date().toISOString()).lastInsertRowid);
  const raws: string[] = [];
  const call = async (payload: object, system: string) => {
    const raw = await ask(payload, system); raws.push(raw);
    db.prepare('UPDATE workflow_graphs SET raw_outputs_json=? WHERE id=?').run(JSON.stringify(raws), attempt);
    signal.throwIfAborted(); return raw;
  };
  try {
    const subject = { purpose: workflow.purpose, method: workflow.method };
    const grouping = validateGrouping(await call({ task: 'group_workflow_blocks', stage: 'workflow_graph', workflow: subject, tasks }, GRAPH_GROUP_PROMPT), tasks);
    const counts = countGraph(tasks, grouping);
    db.prepare('UPDATE workflow_graphs SET counts_json=? WHERE id=?').run(JSON.stringify(counts), attempt);
    const graph = validateGraph(await call({ task: 'draw_workflow_graph', stage: 'workflow_graph', workflow: subject, blocks: grouping.blocks, counts }, GRAPH_DRAW_PROMPT), grouping, counts);
    const dot = renderGraphDot(graph, { label: workflow.purpose, workflowId: proposal.id });
    const file = writeGraph(proposal, dot);
    db.prepare("UPDATE workflow_graphs SET status='completed',graph_json=?,path=?,revision=?,completed_at=? WHERE id=?")
      .run(JSON.stringify(graph), file, digest(dot), new Date().toISOString(), attempt);
    return graph;
  } catch (error) {
    db.prepare('UPDATE workflow_graphs SET status=?,error=?,completed_at=? WHERE id=?')
      .run(signal.aborted || isPreparationLimit(error) ? 'cancelled' : 'failed', error instanceof Error ? error.message.slice(0, 2000) : 'Graph learning failed', new Date().toISOString(), attempt);
    throw error;
  }
}

/** Background preparation learns a graph for each shown workflow that has none. Failures are recorded and skipped. */
export async function prepareWorkflowGraphs(run: number, model: string, ask: (payload: unknown, system: string) => Promise<string>, signal: AbortSignal): Promise<void> {
  for (const proposal of learnable()) {
    signal.throwIfAborted();
    if (hasGraph(proposal.id)) continue;
    await preparationOperation(run, 'workflow-graph', `${proposal.id}:${model}`, signal, () => learnGraph(proposal, run, model, ask, signal), proposal.id);
  }
}
