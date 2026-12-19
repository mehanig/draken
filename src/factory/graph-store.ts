import fs from 'fs';
import path from 'path';
import { getDb } from '../db/schema';
import { getDataDir } from '../data-dir';
import { HttpError } from '../errors';
import { digest } from '../sync/normalize';
import { defaultModels } from '../sync/models';
import { preparationOperation, preparationOperationFailed, isPreparationLimit, recordPreparationError } from '../sync/preparation-errors';
import { GRAPH_GROUP_PROMPT, GRAPH_DRAW_PROMPT, GRAPH_PLACE_PROMPT, GRAPH_AMEND_PROMPT, graphTasks, taskBatches, validateGrouping, countGraph, mergeCounts, withSupport,
  validateGraph, validatePlacement, newEvidence, validateAmendment, placedSkills, withValidSkills, inlineCalls, callsReach, findCallLoop, GRAPH_REPOSITORY_PROMPT, validateRepositoryUpdate, renderGraphDot, parseGraphDot, scriptName, type WorkflowGraph, type GraphCounts } from '../workflow-learning';
import { savedTaskInput, workflowTaskKeys } from './display-store';
import { discoveryFromProposal } from './discovery';
import { savedEnrichment, reviseGuidance } from './enrichment';
import type { FactoryPage, NotRun, SavedGraph } from './types';
import type { RunTable, WorkStatus } from '../db/statuses';

type Proposal = FactoryPage['proposals'][number];
type Ask = (payload: unknown, system: string) => Promise<string>;
interface Row { id: number; workflow_id: string; kind: string; status: WorkStatus; graph_json: string | null; path: string | null; revision: string | null;
  counts_json: string | null; receipts_json: string; task_keys_json: string; reason: string | null; run_id: number }
const recipe = digest(GRAPH_GROUP_PROMPT + GRAPH_DRAW_PROMPT + GRAPH_PLACE_PROMPT + GRAPH_AMEND_PROMPT);
const workflowOf = (p: Proposal) => p.task?.workflow || p.decision?.assessment.workflow;
/** One request handles at most this many steps; a single answer assigning about 1,100 steps timed out. */
const STEPS_PER_REQUEST = 250;
const stepsOf = (task: { stages: unknown[] }) => task.stages.length;

/** Workflows Factory shows, from saved display records only. A workflow needs at least one recorded step to learn from. */
function learnable(): Proposal[] {
  const rows = getDb().prepare('SELECT display_json FROM listed_workflow_discoveries WHERE display_json IS NOT NULL ORDER BY cursor').all() as { display_json: string }[];
  return rows.map(row => JSON.parse(row.display_json) as Proposal).filter(p => workflowOf(p) && p.evidence.some(task => task.stages.length));
}
/** A saved workflow's purpose, from its display record. */
export function workflowPurpose(workflowId: string): string {
  const saved = getDb().prepare('SELECT display_json FROM workflow_discoveries WHERE id=?').get(workflowId) as { display_json: string | null } | undefined;
  return (saved?.display_json && workflowOf(JSON.parse(saved.display_json))?.purpose) || 'Saved workflow';
}
/** The folder of the repository a saved workflow belongs to; '' when its record does not say. */
export function workflowRepository(workflowId: string): string {
  const saved = getDb().prepare("SELECT json_extract(display_json,'$.location.path') path FROM workflow_discoveries WHERE id=?").get(workflowId) as { path: string | null } | undefined;
  return saved?.path || '';
}
/** A saved row's graph, as every reader uses it. */
const graphOf = (row: Row): WorkflowGraph => withValidSkills(JSON.parse(row.graph_json!));
const latest = (id: string) => getDb().prepare("SELECT * FROM workflow_graphs WHERE workflow_id=? AND status='completed' ORDER BY id DESC LIMIT 1").get(id) as Row | undefined;
/** The workflows a saved graph calls. */
export function callsOf(id: string): string[] {
  const row = latest(id);
  return row ? graphOf(row).blocks.filter(block => block.call).map(block => block.call!) : [];
}
/** The first chain of calls from a workflow that comes back to a workflow already on it, e.g. [A, B, A]; null when there is none. */
/** Graphs saved by versions before the no-circle rule can still contain a circle; Factory shows it and they cannot run. */
const callLoop = (id: string) => findCallLoop(id, callsOf);
const rebuildRequest = (id: string) => getDb().prepare('SELECT requested_at FROM workflow_graph_requests WHERE workflow_id=?').get(id) as { requested_at: string } | undefined;

/** Tasks matched to this workflow after its graph was saved: comparison receipts that reused its identity. */
function newTasks(proposal: Proposal, row: Row): { receipts: string[]; keys: string[] } {
  const known = new Set<string>(JSON.parse(row.task_keys_json)), seen = new Set<string>(JSON.parse(row.receipts_json));
  const rows = getDb().prepare(`SELECT id,json_extract(source_dependencies_json,'$.parents') parents,json_extract(source_dependencies_json,'$.pair') pair FROM process_extractions
    WHERE kind='comparison' AND status='completed' AND json_extract(output_json,'$.sameWorkflow')=1
    AND json_extract(output_json,'$.assessment.reuse') IN (SELECT value FROM json_each(?)) ORDER BY rowid`).all(JSON.stringify([proposal.id, ...(proposal.aliases || [])])) as { id: string; parents: string; pair: string }[];
  const receipts = rows.filter(r => !seen.has(r.id)), keys: string[] = [];
  for (const receipt of receipts) for (const i of JSON.parse(receipt.pair) as number[]) {
    const key = JSON.stringify(JSON.parse(receipt.parents)[i]);
    if (!known.has(key) && !keys.includes(key)) keys.push(key);
  }
  return { receipts: receipts.map(r => r.id), keys };
}
/** Match receipts whose tasks are all covered, so they are not placed again. */
function receiptsFor(proposal: Proposal, included: ReadonlySet<string>): string[] {
  const original = new Set(workflowTaskKeys(proposal.id));
  const rows = getDb().prepare(`SELECT id,json_extract(source_dependencies_json,'$.parents') parents,json_extract(source_dependencies_json,'$.pair') pair FROM process_extractions
    WHERE kind='comparison' AND status='completed' AND json_extract(output_json,'$.sameWorkflow')=1
    AND json_extract(output_json,'$.assessment.reuse') IN (SELECT value FROM json_each(?)) ORDER BY rowid`).all(JSON.stringify([proposal.id, ...(proposal.aliases || [])])) as { id: string; parents: string; pair: string }[];
  return rows.filter(r => (JSON.parse(r.pair) as number[]).every(i => { const key = JSON.stringify(JSON.parse(r.parents)[i]); return original.has(key) || included.has(key); })).map(r => r.id);
}
type Change = { id: number; commit_id: string; fact: string; block_id: string; reason: string };
type Work = { kind: 'learn' | 'rebuild'; key: string } | { kind: 'update'; key: string; row: Row; receipts: string[]; keys: string[] } | { kind: 'repository'; key: string; row: Row; changes: Change[] };
/** Repository facts confirmed to change this workflow, not yet applied. */
const openChanges = (id: string) => getDb().prepare("SELECT id,commit_id,fact,block_id,reason FROM workflow_changes WHERE workflow_id=? AND status='open' ORDER BY id").all(id) as Change[];
function work(proposal: Proposal, model: string): Work | undefined {
  const row = latest(proposal.id), rebuild = rebuildRequest(proposal.id);
  if (!row || rebuild) {
    const key = `${proposal.id}:${model}${rebuild ? `:rebuild:${rebuild.requested_at}` : ''}`;
    return preparationOperationFailed('workflow-graph', key) ? undefined : { kind: row ? 'rebuild' : 'learn', key };
  }
  const found = newTasks(proposal, row), key = `${proposal.id}:${model}:update:${row.id}`;
  if (found.receipts.length && !preparationOperationFailed('workflow-graph', key)) return { kind: 'update', key, row, ...found };
  const changes = openChanges(proposal.id), changeKey = `${proposal.id}:${model}:repository:${changes.at(-1)?.id}`;
  return changes.length && !preparationOperationFailed('workflow-graph', changeKey) ? { kind: 'repository', key: changeKey, row, changes } : undefined;
}
/** Reading never starts work; preparation checks this before deciding whether to run. */
/** A run started with this graph revision: its changed blocks are no longer marked as not run. An older run (from its folder, at
 * server start) only fills in a workflow that has no record yet. */
export function recordRunRevision(workflowId: string, revision: string, at = new Date().toISOString(), onlyIfMissing = false): void {
  getDb().prepare(`INSERT INTO workflow_run_revisions(workflow_id,revision,at) VALUES (?,?,?) ON CONFLICT(workflow_id) DO ${onlyIfMissing ? 'NOTHING' : 'UPDATE SET revision=excluded.revision,at=excluded.at'}`).run(workflowId, revision, at);
}
/** Blocks added, changed or removed since the version the workflow's latest run used. A workflow never run is all untested; nothing is marked. */
function notRun(id: string, current: Row): NotRun | undefined {
  const db = getDb(), ran = (db.prepare('SELECT revision FROM workflow_run_revisions WHERE workflow_id=?').get(id) as { revision: string } | undefined)?.revision;
  if (!ran || ran === current.revision) return undefined;
  const base = db.prepare("SELECT * FROM workflow_graphs WHERE workflow_id=? AND status='completed' AND revision=? ORDER BY id DESC LIMIT 1").get(id, ran) as Row | undefined;
  if (!base) return undefined;
  const before = graphOf(base), now = graphOf(current), old = new Map(before.blocks.map(b => [b.id, b]));
  const added = now.blocks.filter(b => !old.has(b.id)).map(b => b.id);
  const updated = now.blocks.filter(b => old.has(b.id) && (old.get(b.id)!.instruction !== b.instruction || old.get(b.id)!.label !== b.label)).map(b => ({ id: b.id, before: old.get(b.id)!.instruction }));
  const removed = before.blocks.filter(b => !now.blocks.some(n => n.id === b.id)).map(b => b.label);
  return added.length || updated.length || removed.length ? { added, updated, removed } : undefined;
}
/** A workflow revision whose steps reflect the repository's known facts: checked against them, or corrected from them. */
export function markChecked(workflowId: string, revision: string): void {
  getDb().prepare('INSERT OR IGNORE INTO workflow_fact_checks(workflow_id,revision,at) VALUES (?,?,?)').run(workflowId, revision, new Date().toISOString());
}
/** Each shown workflow's current graph with its repository and when that revision was saved. */
export function currentGraphs(): { workflowId: string; repository: string; purpose: string; revision: string; savedAt: string; graph: WorkflowGraph }[] {
  return learnable().flatMap(p => {
    const row = latest(p.id);
    if (!row || p.location.kind !== 'repository') return [];
    // "No change" updates save new rows with the same revision; the revision dates from its first row.
    const first = getDb().prepare("SELECT MIN(COALESCE(completed_at,created_at)) at FROM workflow_graphs WHERE workflow_id=? AND status='completed' AND revision=?").get(p.id, row.revision) as { at: string };
    return [{ workflowId: p.id, repository: p.location.path, purpose: workflowOf(p)!.purpose, revision: row.revision!, savedAt: first.at, graph: graphOf(row) }];
  });
}
export function pendingWorkflowGraphs(): boolean {
  const model = defaultModels().final;
  return learnable().some(p => work(p, model));
}

/** Where a workflow file's scripts are kept: review-prs-1a2b3c4d.dot has review-prs-1a2b3c4d.files/. */
const scriptFolder = (file: string) => file.replace(/\.dot$/, '') + '.files';
const slug = (value: string, max: number) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'workflow';
/** The rule every saved graph follows: no call may lead back to its own workflow, directly or through others. Checked right
 * before saving, against the other workflows' saved graphs, so no learning, update or hand edit can save a circle. */
function checkNoCircle(workflowId: string, graph: { blocks: readonly { label: string; call?: string }[] }): void {
  for (const block of graph.blocks.filter(b => b.call))
    if (callsReach(block.call!, workflowId, callsOf)) throw Error(`block "${block.label}" calls a workflow that leads back to this one; calls may not go in a circle`);
}
function writeFile(proposal: Proposal, dot: string, existing?: string): string {
  // Named by the canonical repository path: older workflows can carry a legacy location key for the same repository.
  const dir = path.join(getDataDir(), 'workflows', `${slug(proposal.location.name, 40)}-${digest(proposal.location.path || 'unknown').slice(0, 8)}`);
  const file = existing || path.join(dir, `${slug(workflowOf(proposal)!.purpose, 60)}-${proposal.id.slice(0, 8)}.dot`), temp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(temp, dot, { mode: 0o600 }); fs.renameSync(temp, file);
  return file;
}
function saveRow(attempt: number, graph: WorkflowGraph, counts: GraphCounts, file: string, revision: string, keys: string[], receipts: string[], reason: string) {
  const db = getDb();
  db.prepare("UPDATE workflow_graphs SET status='completed',graph_json=?,counts_json=?,path=?,revision=?,task_keys_json=?,receipts_json=?,reason=?,completed_at=? WHERE id=?")
    .run(JSON.stringify(graph), JSON.stringify(counts), file, revision, JSON.stringify(keys), JSON.stringify(receipts), reason, new Date().toISOString(), attempt);
  // Older graph failures of this workflow are replaced by this graph; Retry has nothing left to re-run for them.
  db.prepare("UPDATE preparation_errors SET retry_state=3 WHERE scope='workflow-graph' AND retry_state=0 AND entity_id=(SELECT workflow_id FROM workflow_graphs WHERE id=?)").run(attempt);
}

/** A hand edit becomes a new revision when the file is next used; an invalid file stops that use with the reason. */
function reconcile(row: Row): Row {
  let text: string;
  try { text = fs.readFileSync(row.path!, 'utf8'); } catch { throw new HttpError(409, `Workflow file is missing: ${row.path}. Rebuild the workflow's blocks in Factory.`); }
  if (digest(text) === row.revision) return row;
  let parsed;
  try { parsed = parseGraphDot(text); } catch (error) { throw new HttpError(409, `Workflow file ${row.path} cannot be used: ${(error as Error).message}`); }
  if (parsed.workflowId !== row.workflow_id) throw new HttpError(409, `Workflow file ${row.path} names a different workflow.`);
  try { checkNoCircle(row.workflow_id, parsed); } catch (error) { throw new HttpError(409, `Workflow file ${row.path} cannot be used: ${(error as Error).message}`); }
  const db = getDb(), graph = withSupport(parsed, JSON.parse(row.counts_json!));
  const id = Number(db.prepare(`INSERT INTO workflow_graphs(workflow_id,kind,recipe_version,model,run_id,status,graph_json,counts_json,path,revision,task_keys_json,receipts_json,reason,created_at,completed_at)
    VALUES (?,'edit',?,'',0,'completed',?,?,?,?,?,?,'Edited by hand',?,?)`).run(row.workflow_id, row.revision, JSON.stringify(graph), row.counts_json, row.path, digest(text),
    row.task_keys_json, row.receipts_json, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
  return db.prepare('SELECT * FROM workflow_graphs WHERE id=?').get(id) as Row;
}

type Owner = { table: RunTable; id: number };
async function attempt<T>(proposal: Proposal, kind: string, owner: Owner, model: string, signal: AbortSignal, body: (call: (payload: object, system: string) => Promise<string>, id: number) => Promise<T>, ask: Ask): Promise<T> {
  const db = getDb(), id = Number(db.prepare("INSERT INTO workflow_graphs(workflow_id,kind,recipe_version,model,run_id,run_table,status,created_at) VALUES (?,?,?,?,?,?,'running',?)")
    .run(proposal.id, kind, recipe, model, owner.id, owner.table, new Date().toISOString()).lastInsertRowid);
  const raws: string[] = [];
  const call = async (payload: object, system: string) => {
    const raw = await ask(payload, system); raws.push(raw);
    db.prepare('UPDATE workflow_graphs SET raw_outputs_json=? WHERE id=?').run(JSON.stringify(raws), id);
    signal.throwIfAborted(); return raw;
  };
  try { return await body(call, id); }
  catch (error) {
    db.prepare('UPDATE workflow_graphs SET status=?,error=?,completed_at=? WHERE id=?')
      .run(signal.aborted || (owner.table === 'background_runs' && isPreparationLimit(error)) ? 'cancelled' : 'failed', error instanceof Error ? error.message.slice(0, 2000) : 'Graph learning failed', new Date().toISOString(), id);
    throw error;
  }
}

/** Two calls from saved task records: group steps into blocks (other saved workflows may be called), then draw arrows with counts.
 * A rebuild uses every saved task of the workflow: its original evidence, tasks placed since, and matches still waiting. */
function learn(proposal: Proposal, kind: 'learn' | 'rebuild', owner: Owner, model: string, ask: Ask, signal: AbortSignal) {
  const original = workflowTaskKeys(proposal.id), prior = kind === 'rebuild' ? latest(proposal.id) : undefined;
  const known = [...(prior ? JSON.parse(prior.task_keys_json) as string[] : []), ...(prior ? newTasks(proposal, prior).keys : [])].filter((key, i, all) => !original.includes(key) && all.indexOf(key) === i);
  return attempt(proposal, kind, owner, model, signal, async (call, id) => {
    // Grouping sees the original tasks and the most recent others, up to one request's steps. Tasks left out are
    // matched tasks; their receipts stay unrecorded, so the next update places them into these blocks in batches.
    const extra: string[] = [], extraInputs: ReturnType<typeof savedTaskInput>[] = [];
    let steps = proposal.evidence.reduce((n, task) => n + stepsOf(task), 0);
    for (const key of [...known].reverse()) {
      const input = savedTaskInput(JSON.parse(key));
      if (steps + stepsOf(input) > STEPS_PER_REQUEST) break;
      steps += stepsOf(input); extra.unshift(key); extraInputs.unshift(input);
    }
    const included = new Set(extra), receipts = receiptsFor(proposal, included);
    const evidence = [...proposal.evidence, ...extraInputs];
    const workflow = workflowOf(proposal)!, tasks = graphTasks(evidence), subject = { purpose: workflow.purpose, method: workflow.method };
    // A workflow may call only workflows that do not already lead back to it; otherwise neither could run.
    const others = learnable().filter(p => p.id !== proposal.id && p.location.path === proposal.location.path && latest(p.id) && !callsReach(p.id, proposal.id, callsOf));
    const calls = new Map(others.map((p, i) => [`W${i + 1}`, p.id]));
    const grouping = validateGrouping(await call({ task: 'group_workflow_blocks', stage: 'workflow_graph', workflow: subject, tasks,
      saved_workflows: others.map((p, i) => ({ ref: `W${i + 1}`, purpose: workflowOf(p)!.purpose, appliesWhen: workflowOf(p)!.appliesWhen })) }, GRAPH_GROUP_PROMPT), tasks, calls);
    const counts = countGraph(tasks, grouping.assign);
    getDb().prepare('UPDATE workflow_graphs SET counts_json=? WHERE id=?').run(JSON.stringify(counts), id);
    const graph = validateGraph(await call({ task: 'draw_workflow_graph', stage: 'workflow_graph', workflow: subject, blocks: grouping.blocks, counts }, GRAPH_DRAW_PROMPT), grouping, counts);
    checkNoCircle(proposal.id, graph);
    const dot = renderGraphDot(graph, { label: workflow.purpose, workflowId: proposal.id }), previous = latest(proposal.id);
    const file = writeFile(proposal, dot, previous?.path || undefined);
    const left = known.length - extra.length;
    saveRow(id, graph, counts, file, digest(dot), [...original, ...extra], receipts,
      kind === 'learn' ? 'Learned from saved tasks' : `Rebuilt from ${original.length + extra.length} saved tasks${left ? `; ${left} more will be placed into these blocks next` : ''}`);
    getDb().prepare('DELETE FROM workflow_graph_requests WHERE workflow_id=?').run(proposal.id);
  }, ask);
}

/** New tasks go into the existing blocks. Nothing new keeps the file and revision; otherwise the smallest change is saved. */
function update(proposal: Proposal, found: Extract<Work, { kind: 'update' }>, run: number, model: string, ask: Ask, signal: AbortSignal) {
  // A hand edit is saved first, so the update that builds on it is the newest revision.
  const row = reconcile(found.row);
  return attempt(proposal, 'update', { table: 'background_runs', id: run }, model, signal, async (call, id) => {
    const graph = graphOf(row), prior: GraphCounts = JSON.parse(row.counts_json!);
    const tasks = graphTasks(found.keys.map(key => savedTaskInput(JSON.parse(key))), prior.tasks + 1);
    const keys = [...JSON.parse(row.task_keys_json) as string[], ...found.keys], receipts = [...JSON.parse(row.receipts_json) as string[], ...found.receipts];
    if (!tasks.some(task => task.steps.length)) {
      saveRow(id, graph, prior, row.path!, row.revision!, keys, receipts, 'No change: the new matches add no new tasks with steps');
      return;
    }
    const placed: Record<string, string> = {};
    for (const batch of taskBatches(tasks, STEPS_PER_REQUEST))
      Object.assign(placed, validatePlacement(await call({ task: 'place_workflow_tasks', stage: 'workflow_graph', blocks: graph.blocks, tasks: batch }, GRAPH_PLACE_PROMPT), graph, batch));
    const evidence = newEvidence(graph, tasks, placed);
    // Skills that placed steps used are added to their blocks without a model call.
    const withSkills = (blocks: WorkflowGraph['blocks'], assign: Record<string, string>) => {
      const added = placedSkills({ blocks }, tasks, assign);
      const next = blocks.map(block => { const more = added.filter(a => a.block === block.id).map(a => a.skill); return more.length ? { ...block, skills: [...(block.skills || []), ...more] } : block; });
      return { blocks: next, note: added.map(a => `Added skill ${a.skill} to "${next.find(b => b.id === a.block)!.label}" (used in ${a.tasks} new ${a.tasks === 1 ? 'task' : 'tasks'})`).join('. ') };
    };
    const save = (next: WorkflowGraph, counts: GraphCounts, reason: string) => {
      const dot = renderGraphDot(next, { label: workflowOf(proposal)!.purpose, workflowId: proposal.id });
      checkNoCircle(proposal.id, next);
      saveRow(id, next, counts, writeFile(proposal, dot, row.path!), digest(dot), keys, receipts, reason);
    };
    if (evidence.empty) {
      const counts = mergeCounts(prior, evidence.counts), skills = withSkills(graph.blocks, placed);
      if (!skills.note) saveRow(id, withSupport(graph, counts), counts, row.path!, row.revision!, keys, receipts, 'No change: new tasks fit the existing blocks and arrows');
      else save(withSupport({ ...graph, blocks: skills.blocks }, counts), counts, skills.note);
      return;
    }
    const amended = validateAmendment(await call({ task: 'amend_workflow_graph', stage: 'workflow_graph',
      graph: { start: graph.start, blocks: graph.blocks, edges: graph.edges.map(({ support: _support, ...edge }) => edge) },
      unplaced: evidence.unplaced, transitions: evidence.transitions, endings: evidence.endings }, GRAPH_AMEND_PROMPT), graph, evidence.unplaced.map(step => step.id),
      new Set(tasks.flatMap(task => task.steps.flatMap(step => step.skills || []))));
    const assign = { ...placed, ...amended.assign }, counts = mergeCounts(prior, countGraph(tasks, assign)), skills = withSkills(amended.blocks, assign);
    save(withSupport({ start: graph.start, ...amended, blocks: skills.blocks }, counts), counts, [amended.reason, skills.note].filter(Boolean).join(' '));
  }, ask);
}

/** The repository changed how work is done (confirmed facts): one call corrects the graph and the guidance steps that name the changed thing,
 * or answers that nothing changes, or that the repository no longer does this procedure (Out of date). */
function fromRepository(proposal: Proposal, found: Extract<Work, { kind: 'repository' }>, run: number, model: string, ask: Ask, signal: AbortSignal) {
  const row = reconcile(found.row), owner = { table: 'background_runs' as const, id: run };
  return attempt(proposal, 'update', owner, model, signal, async (call, id) => {
    const db = getDb(), graph = graphOf(row), counts: GraphCounts = JSON.parse(row.counts_json!), workflow = workflowOf(proposal)!;
    const keys = JSON.parse(row.task_keys_json) as string[], receipts = JSON.parse(row.receipts_json) as string[];
    const discovery = discoveryFromProposal(proposal), enrichment = savedEnrichment(discovery).value;
    const request = { task: 'update_workflow_from_repository', stage: 'workflow_graph', workflow: { purpose: workflow.purpose, method: workflow.method },
      graph: { start: graph.start, blocks: graph.blocks.map(({ call, ...block }) => call ? { ...block, runs: workflowPurpose(call) } : block), edges: graph.edges.map(({ support: _support, ...edge }) => edge) },
      guidance: enrichment ? { steps: enrichment.guidance.steps } : null,
      changes: found.changes.map(c => ({ commit: c.commit_id.slice(0, 12), fact: c.fact, step: c.block_id, reason: c.reason })) };
    const check = (raw: string) => validateRepositoryUpdate(raw, graph, enrichment?.guidance.steps.length || 0);
    // An answer that breaks a rule (a block's text too long, an arrow missing) is sent back once with what was wrong.
    // Without this the workflow kept its open changes: a failed correction is not tried again until the repository changes again.
    const first = await call(request, GRAPH_REPOSITORY_PROMPT);
    let answer: ReturnType<typeof check>;
    try { answer = check(first); }
    catch (error) { answer = check(await call({ ...request, previous_answer: first, problem: (error as Error).message }, `${GRAPH_REPOSITORY_PROMPT}\nYour previous answer (previous_answer) could not be used for the reason in problem. Return the complete corrected JSON.`)); }
    const close = () => db.prepare(`UPDATE workflow_changes SET status='closed',closed_at=? WHERE id IN (${found.changes.map(() => '?').join()})`).run(new Date().toISOString(), ...found.changes.map(c => c.id));
    if (answer.kind !== 'update') {
      db.transaction(() => {
        saveRow(id, graph, counts, row.path!, row.revision!, keys, receipts, `${answer.kind === 'no_change' ? 'No change' : 'Out of date'} after repository changes: ${answer.reason}`);
        markChecked(proposal.id, row.revision!);
        if (answer.kind === 'out_of_date') db.prepare('INSERT INTO workflow_out_of_date(workflow_id,revision,reason,at) VALUES (?,?,?,?) ON CONFLICT(workflow_id) DO UPDATE SET revision=excluded.revision,reason=excluded.reason,at=excluded.at')
          .run(proposal.id, row.revision, answer.reason, new Date().toISOString());
        close();
      })();
      return;
    }
    // Everything is checked before anything is saved.
    checkNoCircle(proposal.id, answer.graph);
    const saveGuidance = enrichment && answer.guidanceSteps.length ? reviseGuidance(discovery, enrichment, answer.guidanceSteps, owner) : undefined;
    const next = withSupport(answer.graph, counts), dot = renderGraphDot(next, { label: workflow.purpose, workflowId: proposal.id });
    const file = writeFile(proposal, dot, row.path!);
    db.transaction(() => { saveRow(id, next, counts, file, digest(dot), keys, receipts, `After repository changes: ${answer.reason}`); saveGuidance?.(); markChecked(proposal.id, digest(dot)); close(); })();
  }, ask);
}

/** Background preparation learns, rebuilds or updates graphs. Failures are recorded and skipped until Retry. */
export async function prepareWorkflowGraphs(run: number, model: string, ask: Ask, signal: AbortSignal): Promise<void> {
  for (const proposal of learnable()) {
    // A workflow can have several things waiting, for example new tasks to place and repository changes to apply. All are done
    // in this pass: the pass ends by closing every retry it did not reach, so work left for a later pass would lose its Retry.
    const done = new Set<string>();
    for (let next = work(proposal, model); next && !done.has(next.key); next = work(proposal, model)) {
      signal.throwIfAborted();
      const current = next; done.add(current.key);
      await preparationOperation(run, 'workflow-graph', current.key, signal,
        () => current.kind === 'update' ? update(proposal, current, run, model, ask, signal) : current.kind === 'repository' ? fromRepository(proposal, current, run, model, ask, signal)
          : learn(proposal, current.kind, { table: 'background_runs', id: run }, model, ask, signal), proposal.id);
    }
  }
}

/** A workflow created from a conversation learns its blocks in the same turn, under that turn's allowance. */
export async function prepareWorkflowGraph(id: string, owner: Owner, model: string, ask: Ask, signal: AbortSignal): Promise<void> {
  const proposal = learnable().find(p => p.id === id);
  if (!proposal || latest(id)) return;
  // A failure waits for Retry like any preparation failure; background preparation does not repeat it on its own.
  try { await learn(proposal, 'learn', owner, model, ask, signal); }
  catch (error) { if (!signal.aborted) recordPreparationError(undefined, 'workflow-graph', `${id}:${model}`, error, id); throw error; }
}

/** Save the graph of a workflow written by hand: its file and, when the text changed, a new revision. No model is asked.
 * Later hand edits of the saved file are picked up like those of any workflow. */
export function saveWrittenGraph(proposal: Proposal, written: { start: string; blocks: WorkflowGraph['blocks']; edges: Omit<WorkflowGraph['edges'][number], 'support'>[]; mainPath: string[] }, scripts: Record<string, string> = {}): string {
  const db = getDb();
  for (const block of written.blocks.filter(b => b.call)) {
    if (!db.prepare('SELECT 1 FROM listed_workflow_discoveries WHERE id=?').get(block.call)) throw new HttpError(400, `Block "${block.label}" calls a workflow that does not exist.`);
  }
  try { checkNoCircle(proposal.id, written); } catch (error) { throw new HttpError(400, (error as Error).message); }
  // No past tasks stand behind a hand-written graph, so every arrow has a count of zero.
  const counts: GraphCounts = { tasks: 0, transitions: [], starts: { complete: {}, incomplete: {} }, ends: { complete: {}, incomplete: {} } };
  const graph = withSupport(written, counts), previous = latest(proposal.id);
  const dot = renderGraphDot(graph, { label: workflowOf(proposal)!.purpose, workflowId: proposal.id }), revision = digest(dot);
  const file = writeFile(proposal, dot, previous?.path || undefined);
  // The scripts its script blocks run are kept in a folder beside the workflow file, replaced as a whole.
  fs.rmSync(scriptFolder(file), { recursive: true, force: true });
  if (Object.keys(scripts).length) fs.mkdirSync(scriptFolder(file), { mode: 0o700 });
  for (const [name, text] of Object.entries(scripts)) fs.writeFileSync(path.join(scriptFolder(file), name), text, { mode: 0o600 });
  if (previous?.revision !== revision) {
    const at = new Date().toISOString();
    db.prepare(`INSERT INTO workflow_graphs(workflow_id,kind,recipe_version,model,run_id,status,graph_json,counts_json,path,revision,reason,created_at,completed_at)
      VALUES (?,'edit','written-by-hand','',0,'completed',?,?,?,?,'Written by hand',?,?)`).run(proposal.id, JSON.stringify(graph), JSON.stringify(counts), file, revision, at, at);
  }
  return file;
}

/** The text of a script one of the workflow's blocks runs, as it is saved now. */
export function savedScript(id: string, name: string): { text: string } {
  const row = /^[a-f0-9]{64}$/.test(id) ? latest(id) : undefined;
  if (!row || !scriptName(name) || !graphOf(row).blocks.some(block => block.script === name)) throw new HttpError(404, 'Script not found.');
  try { return { text: fs.readFileSync(path.join(scriptFolder(row.path!), name), 'utf8') }; } catch { throw new HttpError(404, `The script file is missing: ${path.join(scriptFolder(row.path!), name)}`); }
}
export function requestGraphRebuild(id: string): void {
  if (!/^[a-f0-9]{64}$/.test(id) || !learnable().some(p => p.id === id)) throw new HttpError(404, 'Workflow not found.');
  // Asking again after a failed rebuild is a new request, so it runs again.
  getDb().prepare('INSERT INTO workflow_graph_requests(workflow_id,requested_at) VALUES (?,?) ON CONFLICT(workflow_id) DO UPDATE SET requested_at=excluded.requested_at').run(id, new Date().toISOString());
}

/** What Factory shows: the saved graph and the outside actions a run can allow, from the database only. */
export function savedGraph(id: string): SavedGraph | undefined {
  const db = getDb(), row = latest(id);
  const attempt = db.prepare(`SELECT g.status,g.kind,g.error,CASE g.run_table WHEN 'sync_runs' THEN s.status ELSE b.status END owner FROM workflow_graphs g
    LEFT JOIN background_runs b ON g.run_table='background_runs' AND b.id=g.run_id LEFT JOIN sync_runs s ON g.run_table='sync_runs' AND s.id=g.run_id
    WHERE g.workflow_id=? ORDER BY g.id DESC LIMIT 1`).get(id) as { status: WorkStatus; kind: string; error: string | null; owner: string | null } | undefined;
  const request = rebuildRequest(id), busy = attempt?.status === 'running' && attempt.owner === 'running';
  const rebuilding = !!request && !preparationOperationFailed('workflow-graph', `${id}:${defaultModels().final}:rebuild:${request.requested_at}`);
  if (!row) return !attempt || attempt.status === 'cancelled' ? (rebuilding ? { status: 'running' } : undefined) : { status: busy ? 'running' : 'failed' };
  const value = graphOf(row);
  let outside: { id: string; label: string }[];
  const loop = callLoop(id);
  try { if (loop) throw Error(); outside = inlineCalls(value, callee => graphOf(latest(callee)!)).blocks.filter(b => b.external).map(b => ({ id: b.id, label: b.label })); }
  catch { outside = value.blocks.filter(b => b.external).map(b => ({ id: b.id, label: b.label })); }
  // A called workflow of another repository is named with that repository: it runs there, as a run of its own.
  const home = workflowRepository(id), elsewhere = (callee: string) => { const folder = workflowRepository(callee); return folder && folder !== home ? ` (in ${path.basename(folder)})` : ''; };
  const calls = Object.fromEntries(value.blocks.filter(b => b.call).map(b => [b.call!, workflowPurpose(b.call!) + elsewhere(b.call!)]));
  return { status: 'ready', value, path: row.path!, revision: row.revision!, outside, calls, change: row.reason || '', updating: busy || rebuilding,
    ...(loop ? { loop: loop.map(workflowPurpose) } : {}),
    ...(() => {
      const stale = db.prepare('SELECT reason FROM workflow_out_of_date WHERE workflow_id=? AND revision=?').get(id, row.revision) as { reason: string } | undefined;
      const pending = openChanges(id).map(c => ({ fact: c.fact, reason: c.reason }));
      const changed = notRun(id, row);
      return { ...(stale ? { outOfDate: stale.reason } : {}), ...(pending.length ? { pendingChanges: pending } : {}), ...(changed ? { notRun: changed } : {}) };
    })(),
    ...(attempt?.status === 'failed' && attempt.kind !== 'learn' ? { problem: attempt.error || 'The last update failed' } : {}) };
}

/** Run start: the current file (hand edits checked and saved as a revision) with called workflows resolved, plus the file texts to keep with the run.
 * Script blocks then name their script as <first 8 of the workflow ID>/<file>, which is where the run keeps its text.
 * A called workflow of another repository is not resolved: its call block stays in `graph`, and the run starts a run of its own for it there.
 * `outside` names every outside action the request can allow, those of such runs included (as <call block>__<block>).
 * `whole` is the graph with every call resolved, for the drawing; it is set only when a call block stayed. */
export function loadRunGraph(id: string): { graph: WorkflowGraph; revision: string; files: { workflowId: string; text: string }[]; scripts: { name: string; text: string }[]; outside: string[]; whole?: WorkflowGraph } {
  const files: { workflowId: string; text: string }[] = [], scripts: { name: string; text: string }[] = [];
  const home = workflowRepository(id);
  const load = (workflowId: string, keepScripts = true): WorkflowGraph => {
    const saved = latest(workflowId);
    if (!saved) throw new HttpError(409, workflowId === id ? 'Workflow blocks are not learned yet. Wait for preparation, or use Retry if it failed.' : 'A workflow this one calls has no learned blocks yet.');
    const row = reconcile(saved);
    if (!files.some(f => f.workflowId === workflowId)) files.push({ workflowId, text: fs.readFileSync(row.path!, 'utf8') });
    const graph = graphOf(row);
    return { ...graph, blocks: graph.blocks.map(block => {
      if (!block.script) return block;
      const name = `${workflowId.slice(0, 8)}/${block.script}`, file = path.join(scriptFolder(row.path!), block.script);
      if (keepScripts && !scripts.some(s => s.name === name)) {
        try { scripts.push({ name, text: fs.readFileSync(file, 'utf8') }); } catch { throw new HttpError(409, `Block "${block.label}" runs a script that is missing: ${file}`); }
      }
      return { ...block, script: name };
    }) };
  };
  const own = load(id);
  let graph: WorkflowGraph;
  let whole: WorkflowGraph | undefined;
  try {
    graph = inlineCalls(own, load, [id], call => workflowRepository(call.call!) !== home);
    // The scripts of a run in another repository are kept by that run, not by this one.
    if (graph.blocks.some(block => block.call)) whole = inlineCalls(own, callee => load(callee, false), [id]);
  } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(409, (error as Error).message); }
  return { graph, revision: latest(id)!.revision!, files, scripts, outside: (whole || graph).blocks.filter(block => block.external).map(block => block.id), ...(whole ? { whole } : {}) };
}
