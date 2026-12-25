import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getDataDir } from '../data-dir';
import { HttpError } from '../errors';
import { workflowLocation } from './location';
import { readProposal, discoveryFromProposal } from './discovery';
import { workflowState } from './workflow-state';
import { savedEnrichment } from './enrichment';
import { getDb } from '../db/schema';
import { enrich, sessionPlan, workflowRequest } from '../factory-enrichment';
import { claimFactoryExecution, NO_FREE_PLACE } from './execution-owner';
import { loadRunGraph, recordRunRevision, workflowRepository } from './graph-store';
import { defaultBranch } from './git';
import { withChildRuns } from './child-runs';
import type { WorkflowGraph } from '../workflow-learning';
import { parseGraphDot } from '../workflow-learning';
import { deleteRepository, listRepositories } from './repositories';

import type { WorkspaceRun, WorkspacePage, RunsPage, RunDetail } from './workspace-types';
import { config as env } from '../config';
import { logFailure } from '../log';
import { publishSite } from '../sites/publish';
interface Request { id: string; ref: string; propose?: boolean; location: string; repository?: string; createdAt: string; workflowId?: string; revision?: string; task?: string; inputs?: Record<string, string>; maxCalls?: number | null; graphRevision?: string; allow?: string[]; continueFrom?: string;
  /** Set on a run that another run started at a call block: that run, the call block and which visit of it. */
  parent?: { run: string; block: string; visit: number };
  /** Set on the research run of a plan: the plan. */
  plan?: number }
/** What a run tells its starter about the run it started in another repository. */
export type ChildEvent = { kind: 'waiting' } | { kind: 'started' | 'finished'; run: WorkspaceRun; inputs: Record<string, string> } | { kind: 'failed'; reason: string };
/** One line per run that this run started at a call block, in the run's own folder. */
interface ChildRecord { id: string; block: string; visit: number }
const childRecords = (id: string): ChildRecord[] => {
  const file = path.join(root(), id, 'children.jsonl');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as ChildRecord) : [];
};
const jobs = new Map<string, { cancel(): void; stopped: Promise<void> }>();
const stopListeners = new Set<() => void>();
/** Called after any run ends (after its own onFinished), so waiting work can start. */
export function onRunStopped(listener: () => void): () => void { stopListeners.add(listener); return () => { stopListeners.delete(listener); }; }
let starting = false, stopping = false;
const root = () => path.join(getDataDir(), 'factory-workspaces');
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const entry = path.resolve(__dirname, '../../scripts/factory-workspace.cjs');
function read<T>(file: string): T | undefined { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; } }
function save(file: string, value: unknown) { const fd = fs.openSync(file, 'wx', 0o600); try { fs.writeFileSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
/** The name research runs carry where a run names its workflow; no saved workflow has it. */
const RESEARCH_WORKFLOW = 'plan-research';
/** How much the model of a run thinks before it acts. A run's blocks ask for whole pieces of engineering work, so the model plans them unless this is set to off. */
const THINKING = ['off', 'low', 'medium', 'high'] as const;
type Thinking = typeof THINKING[number];
const DEFAULT_THINKING: Thinking = 'medium';
/** How many runs may go at the same time when not set. */
const PARALLEL_RUNS = 12;
export function saveExecutionSettings(body: unknown): void {
  const value = body as {maxCalls?: unknown; parallelRuns?: unknown; thinking?: unknown} | null;
  if (!value || !Object.keys(value).length || Object.keys(value).some(key => !['maxCalls', 'parallelRuns', 'thinking'].includes(key))) throw new HttpError(400, 'Send maxCalls, parallelRuns and/or thinking.');
  if ('thinking' in value && !THINKING.includes(value.thinking as Thinking)) throw new HttpError(400, `Thinking must be one of: ${THINKING.join(', ')}.`);
  if ('maxCalls' in value && value.maxCalls !== null && (!Number.isInteger(value.maxCalls) || Number(value.maxCalls) < 1)) throw new HttpError(400, 'Model call limit must be empty (no limit) or a whole number of at least 1.');
  if ('parallelRuns' in value && (!Number.isInteger(value.parallelRuns) || Number(value.parallelRuns) < 1 || Number(value.parallelRuns) > 100)) throw new HttpError(400, 'Runs at the same time must be a whole number from 1 to 100.');
  const db = getDb(), put = db.prepare('INSERT INTO sync_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  db.transaction(() => {
    if ('maxCalls' in value) { if (value.maxCalls === null) db.prepare("DELETE FROM sync_settings WHERE key='factory_max_calls'").run(); else put.run('factory_max_calls', String(value.maxCalls)); }
    if ('parallelRuns' in value) put.run('factory_parallel_runs', String(value.parallelRuns));
    if ('thinking' in value) put.run('factory_thinking', String(value.thinking));
  })();
}
function config() {
  const repositories = listRepositories();
  const available = process.platform !== 'win32' && !!repositories.length
    && !!env.dockerBin && !!env.dockerHost && fs.existsSync(entry);
  const saved = getDb().prepare("SELECT value FROM sync_settings WHERE key='factory_max_calls'").get() as {value: string} | undefined;
  const maxCalls = saved ? Number(saved.value) : null;
  if (maxCalls !== null && (!Number.isInteger(maxCalls) || maxCalls < 1)) throw new HttpError(409, 'Invalid execution call limit. Update execution settings.');
  const parallel = getDb().prepare("SELECT value FROM sync_settings WHERE key='factory_parallel_runs'").get() as {value: string} | undefined;
  const thinking = (getDb().prepare("SELECT value FROM sync_settings WHERE key='factory_thinking'").get() as {value: Thinking} | undefined)?.value;
  return { maxCalls, parallelRuns: parallel ? Number(parallel.value) : PARALLEL_RUNS, thinking: thinking && THINKING.includes(thinking) ? thinking : DEFAULT_THINKING, repositories, paths: repositories.map(r => r.path), available: !!available, agentAvailable: !!available && !!env.factoryPiSdk && fs.existsSync(env.factoryPiSdk) };
}
function requests(): Request[] {
  return fs.existsSync(root()) ? fs.readdirSync(root()).filter(validId).map(id => read<Request>(path.join(root(), id, 'request.json'))).filter((r): r is Request => !!r).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];
}
function view(request: Request): WorkspaceRun {
  const dir = path.join(root(), request.id), work = path.join(dir, 'work');
  const result = read<{ status: string; detail?: string; commit?: string; modelCalls: number | null; sessionId?: string }>(path.join(work, 'result.json'));
  const source = read<{ commit: string }>(path.join(work, 'source.json'));
  const exit = read<{ code: number | null; cancelled: boolean }>(path.join(dir, 'exit.json'));
  const stages: WorkspaceRun['stages'] = []; const progress = path.join(work, 'progress.jsonl');
  const file = fs.existsSync(progress) ? progress : path.join(work, 'events.jsonl');
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    let event: { type: string; name: string; code?: number; status?: string }; try { event = JSON.parse(line); } catch { continue; }
    if (event.type === 'stage-started') stages.push({ name: event.name, status: 'running' });
    if (event.type === 'stage-result') { const stage = [...stages].reverse().find(s => s.name === event.name); if (stage) stage.status = event.status === 'blocked' ? 'blocked' : event.code === 0 ? 'passed' : 'failed'; }
  }
  const status = result?.status || (jobs.has(request.id) ? 'running' : exit && !stages.length && !fs.existsSync(path.join(work, 'resources.json')) ? exit.cancelled ? 'cancelled' : 'failed' : 'interrupted');
  if (status !== 'running') for (const stage of stages) if (stage.status === 'running') stage.status = 'unverified';
  const patch = path.join(work, 'changes.patch');
  const accounting = read<{modelCalls: number}>(path.join(work, 'agent/status.json'));
  const session = read<{id: string}>(path.join(work, 'agent/session.json'));
  return { id: request.id, repository: repositoryOf(request), ref: request.ref, workflowId: request.workflowId, task: request.task, inputs: request.inputs, sessionId: session?.id || result?.sessionId, commit: source?.commit || '', status, detail: result?.detail || (status === 'interrupted' ? 'Cleanup is not confirmed. Inspect the workspace before another run.' : status === 'failed' ? 'Repository checks failed. See the private run log.' : ''),
    modelCalls: result ? result.modelCalls ?? null : accounting ? accounting.modelCalls ?? null : request.workflowId || request.propose ? null : 0, createdAt: request.createdAt, stages, patchBytes: fs.existsSync(patch) ? fs.statSync(patch).size : 0, ...(request.continueFrom ? { continueFrom: request.continueFrom } : {}), ...(request.parent ? { parent: { run: request.parent.run, block: request.parent.block } } : {}), ...(request.plan ? { plan: request.plan } : {}) };
}
/** The folder of the repository a run was in; '' when its record does not say. */
function repositoryOf(request: Request): string {
  // Older receipts store the repository path in the snapshot, not the request.
  const savedPath = request.repository || read<{ repo: string }>(path.join(root(), request.id, 'work/source.json'))?.repo
    || (getDb().prepare("SELECT json_extract(display_json,'$.location.path') path FROM workflow_discoveries WHERE json_extract(display_json,'$.location.key')=? LIMIT 1").get(request.location) as { path: string } | undefined)?.path;
  return savedPath || '';
}
/** Whether the run was in one of these repositories. */
function runsIn(request: Request, repositories: string[]): boolean {
  const savedPath = repositoryOf(request);
  return !!savedPath && (repositories.includes(savedPath) || repositories.includes(workflowLocation(savedPath).path));
}
export async function readWorkspaces(): Promise<WorkspacePage> {
  const settings = config(), runs = requests().filter(r => runsIn(r, settings.paths)).slice(0, 10).map(view);
  return { maxCalls: settings.maxCalls, parallelRuns: settings.parallelRuns, thinking: settings.thinking, available: settings.available, agentAvailable: settings.agentAvailable, repositories: settings.paths, runs };
}
/** The workflow's purpose, from its saved display record (also for older IDs a consolidated workflow replaced). */
function workflowName(id?: string): string {
  const row = id ? getDb().prepare('SELECT display_json FROM workflow_discoveries WHERE id=?').get(id) as { display_json: string | null } | undefined : undefined;
  const saved = row?.display_json ? JSON.parse(row.display_json) : null;
  return saved?.task?.workflow?.purpose || saved?.decision?.assessment?.workflow?.purpose || (id ? 'Unknown workflow' : 'Repository checks');
}
/** What a run is called in lists: its workflow's purpose, or that it is the research for a plan. */
const nameOf = (request: Request) => request.plan ? `Research for plan ${request.plan}` : workflowName(request.workflowId);
/** All runs in the repositories Factory runs in, newest first, 20 at a time. */
export async function readRuns(before?: string): Promise<RunsPage> {
  if (before !== undefined && Number.isNaN(Date.parse(before))) throw new HttpError(400, 'Invalid runs cursor.');
  const settings = config();
  const all = requests().filter(r => runsIn(r, settings.paths) && (before === undefined || r.createdAt < before));
  const page = all.slice(0, 20);
  return { runs: page.map(r => ({ ...view(r), workflowName: nameOf(r) })), next: all.length > 20 ? page[19].createdAt : null };
}
/** From a run's progress log: the block it is in (last started, no result yet), since when, and the agent's latest action in it. */
export function currentBlock(log: string): RunDetail['current'] {
  const events = log.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }) as
    { type: string; phase?: string; block?: string; name?: string; tool?: string; action?: string; at?: string }[];
  const started = events.map(e => e.type === 'stage-started' && e.phase === 'block').lastIndexOf(true);
  if (started < 0 || events.slice(started).some(e => e.type === 'stage-result' && e.phase === 'block')) return null;
  const open = events[started], tool = events.slice(started).filter(e => e.type === 'agent-tool').at(-1);
  return { id: open.block!, label: open.name!, startedAt: open.at || null, tool: tool?.tool || null, action: tool?.action || null, actionAt: tool?.at || null, asking: events.slice(started).some(e => e.type === 'ask-request') };
}
export async function readRun(id: string): Promise<RunDetail> {
  if (!validId(id)) throw new HttpError(400, 'Invalid workspace run ID.');
  const settings = config(), request = read<Request>(path.join(root(), id, 'request.json'));
  if (!request || !runsIn(request, settings.paths)) throw new HttpError(404, 'Run not found.');
  const agent = path.join(root(), id, 'work/agent');
  const graph = read<{ graph?: RunDetail['graph'] }>(path.join(root(), id, 'brief.json'))?.graph || null;
  const label = (block: string) => block === 'done' ? 'Done' : block === 'stop' ? 'Stop and report' : graph?.blocks.find(b => b.id === block)?.label || block;
  const files = fs.existsSync(agent) ? fs.readdirSync(agent).filter(f => /^block-\d+-.+\.json$/.test(f)).sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1])) : [];
  const blocks = files.map(f => read<{ block: string; label: string; status: string; next: string; why: string; summary: string }>(path.join(agent, f))!)
    .map(b => ({ id: b.block, label: b.label, status: b.status, nextId: b.next, next: label(b.next), why: b.why, summary: b.summary }));
  const cost = read<{ costUsd?: number }>(path.join(agent, 'status.json'))?.costUsd;
  // The run keeps the workflow files it used; their call blocks name the workflows whose blocks were put in their place.
  const calls: RunDetail['calls'] = [];
  const callsIn = (file: string, prefix: string, depth: number, home: string) => {
    if (depth > 8 || !fs.existsSync(file)) return;
    let parsed; try { parsed = parseGraphDot(fs.readFileSync(file, 'utf8')); } catch { return; }
    for (const block of parsed.blocks.filter(b => b.call)) {
      // A called workflow of another repository ran there, as a run of its own; its frame says where.
      const folder = workflowRepository(block.call!) || home;
      calls.push({ prefix: `${prefix}${block.id}__`, name: workflowName(block.call) + (folder !== home ? ` (in ${path.basename(folder)})` : '') });
      callsIn(path.join(root(), id, `workflow-${block.call!.slice(0, 8)}.dot`), `${prefix}${block.id}__`, depth + 1, folder);
    }
  };
  if (graph) callsIn(path.join(root(), id, 'workflow.dot'), '', 0, repositoryOf(request));
  const run = view(request), progress = path.join(root(), id, 'work/progress.jsonl');
  const current = run.status === 'running' && fs.existsSync(progress) ? currentBlock(fs.readFileSync(progress, 'utf8')) : null;
  const own = { ...run, workflowName: nameOf(request), allow: request.allow || [], costUsd: typeof cost === 'number' ? cost : null, graph, calls, blocks, current, children: [] };
  const records = childRecords(id);
  if (!graph || !records.length) return own;
  // Each run this one started at a call block, read like any run (with the runs it started in turn).
  const started: { record: ChildRecord; run: RunDetail }[] = [];
  for (const record of records) { const child = await readRun(record.id).catch(() => null); if (child) started.push({ record, run: child }); }
  const whole = read<WorkflowGraph>(path.join(root(), id, 'whole-graph.json'));
  const numbers = files.map(f => Number(f.split('-')[1]));
  return { ...own, ...withChildRuns({ graph, blocks, current, numbers }, whole, started),
    children: started.map(({ record, run: child }) => ({ id: child.id, block: record.block, workflowName: child.workflowName, repository: child.repository, status: child.status,
      modelCalls: child.modelCalls === null ? null : child.modelCalls + child.children.reduce((sum, c) => sum + (c.modelCalls || 0), 0),
      costUsd: child.costUsd === null ? null : child.costUsd + child.children.reduce((sum, c) => sum + (c.costUsd || 0), 0) })) };
}
/** The text of a script a run's block ran: the copy the run kept, whatever the workflow's script is now. */
export function runScript(id: string, name: string): { text: string } {
  if (!validId(id)) throw new HttpError(400, 'Invalid workspace run ID.');
  const item = read<Request>(path.join(root(), id, 'request.json')), graph = read<{ graph?: RunDetail['graph'] }>(path.join(root(), id, 'brief.json'))?.graph;
  if (!item || !runsIn(item, config().paths) || !graph?.blocks.some(block => block.script === name)) throw new HttpError(404, 'Script not found.');
  return { text: fs.readFileSync(path.join(root(), id, 'scripts', name), 'utf8') };
}
export async function workspaceLog(id: string): Promise<{ text: string }> {
  if (!validId(id)) throw new HttpError(400, 'Invalid workspace run ID.');
  const settings = config(), item = read<Request>(path.join(root(), id, 'request.json'));
  if (!item || !runsIn(item, settings.paths)) throw new HttpError(404, 'Workspace log unavailable.');
  const file = path.join(root(), id, 'work/events.jsonl'); let text = '';
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    try { const event = JSON.parse(line); if (event.type === 'stage-result') text = (text + `\n${event.name} — exit ${event.code}\n${event.stdout || ''}${event.stderr || ''}`).slice(-64000); }
    catch { /* skip a partly written log line */ }
  }
  const agent = read<{summary?: string; detail?: string}>(path.join(root(), id, 'work/agent/result.json'));
  const enriched = read<{guidance: unknown; requirements: string[]}>(path.join(root(), id, 'work/agent/enrichment.json'));
  if (enriched) text += '\nEnriched workflow (Draken additions, not historical observations):\n' + JSON.stringify({ guidance: enriched.guidance, requirements: enriched.requirements }, null, 2);
  if (agent) text += '\nAgent: ' + (agent.summary || agent.detail || 'No final summary');
  if (!text) text = view(item).detail || 'No completed command output yet.';
  return { text: text.slice(-64000) };
}
/** Runs saved before run versions were recorded: their folders say which graph version they used. Fills in workflows with no record yet. */
export function recordPastRunRevisions(): void {
  const settings = config();
  for (const run of requests().filter(r => r.workflowId && r.graphRevision && runsIn(r, settings.paths)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
    recordRunRevision(run.workflowId!, run.graphRevision!, run.createdAt, true);
}
export async function startWorkspace(body: unknown, token = '', options: { signal?: AbortSignal; checkCurrent?: () => void; onFinished?: (run: WorkspaceRun) => void;
  /** Set by Draken for the run of a plan item: files the run can read under /factory/given (name → file on this machine), and what
   * the session is told about them before its first block. Never taken from a request body. */
  given?: { files: Record<string, string>; preface: string };
  /** Set by Draken when a going run starts this one at a call block; never taken from a request body. `report` is that run's previous block's report. */
  parent?: { run: string; block: string; visit: number; workflowName: string; report: string;
    /** The Docker volume with that run's files; this run gets it as a folder it can read and cannot change. */
    volume: string } } = {}): Promise<WorkspaceRun> {
  const check = () => { options.signal?.throwIfAborted(); options.checkCurrent?.(); };
  const input = body as { requestId?: unknown; ref?: unknown; workflowId?: unknown; inputs?: unknown; allow?: unknown; continueFrom?: unknown } | null;
  if (!input || !validId(input.requestId) || typeof input.ref !== 'string' || !input.ref || input.ref.startsWith('-') || input.ref.length > 200 || /[\0\r\n]/.test(input.ref) || Object.keys(input).some(key => !['requestId', 'ref', 'workflowId', 'inputs', 'allow', 'continueFrom'].includes(key))) throw new HttpError(400, 'Provide a commit or branch and a run request ID.');
  if (input.continueFrom !== undefined && !validId(input.continueFrom)) throw new HttpError(400, 'Invalid run to continue.');
  if (input.allow !== undefined && (!Array.isArray(input.allow) || input.allow.some(id => typeof id !== 'string') || new Set(input.allow).size !== input.allow.length)) throw new HttpError(400, 'Allowed outside actions must be a list of block IDs.');
  if (starting || stopping) throw new HttpError(409, 'Workspace execution is busy.');
  if (typeof input.workflowId !== 'string' || !/^[a-f0-9]{64}$/.test(input.workflowId)) throw new HttpError(400, 'Select a workflow.');
  const state = workflowState(input.workflowId);
  if (state === 'disabled') throw new HttpError(409, 'This workflow is disabled. Enable it in Factory first.');
  if (state === 'deleted') throw new HttpError(409, 'This workflow was deleted.');
  starting = true; let release: (() => void) | undefined;
  try {
    const settings = config(); if (!settings.available) throw new HttpError(409, 'Repository workspace is not configured or is unavailable.');
    if (!settings.agentAvailable || !token) throw new HttpError(409, 'An authenticated session and configured Factory Pi agent are required.');
    const proposal = await readProposal(input.workflowId, options.signal || new AbortController().signal), discovery = discoveryFromProposal(proposal);
    check();
    const repository = settings.repositories.find(r => r.path === proposal.location.path);
    if (!repository) throw new HttpError(409, `Factory does not run in this workflow’s repository (${proposal.location.path}). Add it in Settings → Repositories.`);
    const location = workflowLocation(repository.path);
    if (location.kind !== 'repository' || location.path !== repository.path) throw new HttpError(409, `${repository.path} is no longer a Git repository. Check it in Settings → Repositories.`);
    const enrichment = savedEnrichment(discovery).value;
    if (!enrichment) throw new HttpError(409, 'Workflow enrichment is not ready. Prepare it in Factory before running a task.');
    let execution;
    try { execution = workflowRequest(enrichment, input.inputs); } catch (error) { throw new HttpError(400, (error as Error).message); }
    const plan = sessionPlan(discovery, execution.task, discovery.locationKey, enrichment, settings.maxCalls);
    const runGraph = loadRunGraph(proposal.id), allow = [...(input.allow as string[] | undefined) || []].sort();
    const outside = new Set(runGraph.outside);
    if (allow.some(id => !outside.has(id))) throw new HttpError(400, 'Allowed outside actions must be outside-effect blocks of this workflow.');
    // Call blocks left in the graph run their workflow in another repository. What the run's model is given at such a block: the workflow's inputs.
    const calls: Record<string, { workflowId: string; name: string; repository: string; inputs: unknown }> = {};
    for (const block of runGraph.graph.blocks.filter(b => b.call)) {
      const folder = workflowRepository(block.call!), name = workflowName(block.call);
      if (!settings.paths.includes(folder)) throw new HttpError(409, `Block "${block.label}" runs "${name}" in ${folder || 'a repository that is not known'}. Add that repository in Settings → Repositories.`);
      const prepared = savedEnrichment(discoveryFromProposal(await readProposal(block.call!, options.signal || new AbortController().signal))).value;
      if (!prepared) throw new HttpError(409, `Block "${block.label}" runs "${name}", which is not prepared yet. Prepare it in Factory first.`);
      calls[block.id] = { workflowId: block.call!, name, repository: folder, inputs: prepared.guidance.inputs };
    }
    check();
    // A run that continues an earlier one starts on that run's commit with its uncommitted changes applied.
    let continued: { run: string; summary: string; patch: string } | undefined; // patch: the file with the earlier run's changes
    if (input.continueFrom) {
      const earlier = read<Request>(path.join(root(), input.continueFrom as string, 'request.json')), work = path.join(root(), input.continueFrom as string, 'work');
      const commit = read<{ commit: string }>(path.join(work, 'source.json'))?.commit;
      if (!earlier || !runsIn(earlier, [repository.path]) || !commit || !fs.existsSync(path.join(work, 'changes.patch'))) throw new HttpError(409, 'The run to continue has no saved changes.');
      if (input.ref !== commit) throw new HttpError(400, "A continued run starts on the commit of the run it continues.");
      continued = { run: earlier.id, summary: (view(earlier).detail || '').slice(0, 4000), patch: path.join(work, 'changes.patch') };
    }
    const existing = requests(), prior = existing.find(r => r.id === input.requestId);
    if (prior) {
      if (prior.ref !== input.ref || !runsIn(prior, [repository.path]) || prior.workflowId !== input.workflowId || prior.task !== plan.task || prior.revision !== plan.workflow.revision || (prior.maxCalls === undefined ? 16 : prior.maxCalls) !== plan.policy.maxCalls || (prior.graphRevision !== undefined && prior.graphRevision !== runGraph.revision) || JSON.stringify(prior.allow || []) !== JSON.stringify(allow) || prior.continueFrom !== continued?.run) throw new HttpError(409, 'Run request ID already used.');
      return view(prior);
    }
    check();
    release = claimFactoryExecution(input.requestId, settings.parallelRuns);
    fs.mkdirSync(root(), { recursive: true, mode: 0o700 }); const dir = path.join(root(), input.requestId); fs.mkdirSync(dir, { mode: 0o700 });
    const request: Request = { id: input.requestId, ref: input.ref, location: location.key, repository: repository.path, createdAt: new Date().toISOString(), workflowId: plan.workflow.id, revision: plan.workflow.revision, task: plan.task, inputs: execution.inputs, maxCalls: plan.policy.maxCalls, graphRevision: runGraph.revision, allow, ...(continued ? { continueFrom: continued.run } : {}),
      ...(options.parent ? { parent: { run: options.parent.run, block: options.parent.block, visit: options.parent.visit } } : {}) }; save(path.join(dir, 'request.json'), request);
    if (runGraph.whole) save(path.join(dir, 'whole-graph.json'), runGraph.whole);
    if (options.given && Object.keys(options.given.files).length) {
      // The container's user reads these through a read-only mount, so they are readable by others; the run's folder is not.
      fs.mkdirSync(path.join(dir, 'given'), { mode: 0o755 });
      for (const [name, file] of Object.entries(options.given.files)) { fs.copyFileSync(file, path.join(dir, 'given', path.basename(name)), fs.constants.COPYFILE_EXCL); fs.chmodSync(path.join(dir, 'given', path.basename(name)), 0o644); }
    }
    // Copied as a file, byte for byte and whatever its size; it is never read into memory here.
    if (continued) { fs.copyFileSync(continued.patch, path.join(dir, 'continue.patch'), fs.constants.COPYFILE_EXCL); fs.chmodSync(path.join(dir, 'continue.patch'), 0o600); }
    recordRunRevision(proposal.id, runGraph.revision);
    // The run keeps the exact workflow files it used; later edits or updates do not change its record.
    for (const file of runGraph.files) fs.writeFileSync(path.join(dir, file.workflowId === proposal.id ? 'workflow.dot' : `workflow-${file.workflowId.slice(0, 8)}.dot`), file.text, { mode: 0o600, flag: 'wx' });
    for (const script of runGraph.scripts) { const file = path.join(dir, 'scripts', script.name); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, script.text, { mode: 0o600, flag: 'wx' }); }
    const host = env.host, address = ['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host;
    save(path.join(dir, 'brief.json'), { plan, graph: runGraph.graph, allow, calls, ...(options.given ? { preface: options.given.preface } : {}), ...(continued ? { continued: { run: continued.run, summary: continued.summary } } : {}),
      ...(options.parent ? { parent: { run: options.parent.run, workflow: options.parent.workflowName, report: options.parent.report } } : {}), authorization: { kind: 'discovery', origin: `http://${address.includes(':') ? `[${address}]` : address}:${env.port}` } });
    const releaseRun = release; release = undefined;
    launch(request, dir, { DRAKEN_FACTORY_THINKING: settings.thinking, DRAKEN_FACTORY_TOKEN: token, DRAKEN_WORKSPACE_REMOTE: repository.remote, DRAKEN_WORKSPACE_ENV_FILE: repository.envFile, DRAKEN_WORKSPACE_SCRIPT_ENV_FILE: repository.scriptEnvFile,
      DRAKEN_WORKSPACE_CALLER_VOLUME: options.parent?.volume || '' }, releaseRun, options.onFinished);
    return view(request);
  } finally { release?.(); starting = false; }
}
/** A going run reached a call block whose workflow belongs to another repository. That workflow runs there as a run of its own:
 * its repository's image, copy and credentials. What it may do comes from the first run's request (the allowed outside actions
 * under this call block); `inputs` are what the first run's model wrote for it, and they allow nothing. This returns once the
 * call is accepted; the result is written where the first run's runner waits for it, as a script's result is. */
export function startChildRun(parentId: string, blockId: string, visit: number, inputs: unknown, report: string, token: string, tell: (event: ChildEvent) => void): void {
  if (!validId(parentId) || !Number.isInteger(visit) || visit < 1 || visit > 100) throw new HttpError(400, 'Invalid run call.');
  if (!jobs.has(parentId)) throw new HttpError(409, 'Only a going run can start another run.');
  const dir = path.join(root(), parentId), parent = read<Request>(path.join(dir, 'request.json'))!;
  const block = read<{ graph?: WorkflowGraph }>(path.join(dir, 'brief.json'))?.graph?.blocks.find(b => b.id === blockId && b.call);
  if (!block) throw new HttpError(404, 'This run has no such call block.');
  const file = path.join(dir, 'work/agent', `script-${visit}.json`);
  // The same visit starts one run.
  if (fs.existsSync(file) || childRecords(parentId).some(child => child.visit === visit)) return;
  const answer = (code: number, output: string) => {
    if (!jobs.has(parentId) || fs.existsSync(file)) return;
    fs.writeFileSync(file + '.tmp', JSON.stringify({ code, output: output.slice(0, 8000) })); fs.renameSync(file + '.tmp', file);
  };
  const fail = (reason: string) => { answer(1, reason); tell({ kind: 'failed', reason }); };
  // The run of this call block in the run this one continues, if it left changes: the work goes on from them.
  let earlier: Request | undefined;
  for (let from = parent.continueFrom, hops = 0; from && !earlier && hops < 50; hops++) {
    const before = childRecords(from).filter(child => child.block === blockId).map(child => read<Request>(path.join(root(), child.id, 'request.json'))).filter((r): r is Request => !!r).at(-1);
    if (before && fs.existsSync(path.join(root(), before.id, 'work/changes.patch')) && view(before).commit) earlier = before;
    else from = read<Request>(path.join(root(), from, 'request.json'))?.continueFrom;
  }
  // The files of the run that calls: its container's volume. The other run reads them; credentials are not in it (they are the container's environment).
  const volume = read<{ volume: string }>(path.join(dir, 'work/resources.json'))?.volume;
  if (!volume) throw new HttpError(409, 'The run has no files yet.');
  const prefix = `${blockId}__`, id = randomUUID();
  const body = { requestId: id, workflowId: block.call, inputs, allow: (parent.allow || []).filter(allowed => allowed.startsWith(prefix)).map(allowed => allowed.slice(prefix.length)),
    ...(earlier ? { ref: view(earlier).commit, continueFrom: earlier.id } : {}) };
  fs.appendFileSync(path.join(dir, 'children.jsonl'), JSON.stringify({ id, block: blockId, visit } satisfies ChildRecord) + '\n', { mode: 0o600 });
  void (async () => {
    let waiting = false;
    while (jobs.has(parentId) && !stopping) {
      try {
        const ref = body.ref || block.ref || defaultBranch(workflowRepository(block.call!));
        const run = await startWorkspace({ ...body, ref }, token, { parent: { run: parentId, block: blockId, visit, workflowName: workflowName(parent.workflowId), report, volume },
          onFinished: child => { answer(child.status === 'completed' ? 0 : 1, child.detail || `The run ended as ${child.status}.`); tell({ kind: 'finished', run: child, inputs: child.inputs || {} }); } });
        tell({ kind: 'started', run, inputs: run.inputs || {} }); return;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (!(error instanceof HttpError) || !['Workspace execution is busy.', NO_FREE_PLACE].includes(reason)) { fail(reason); return; }
        // No free run place: wait for a run to end. Another start in progress ends on its own, so that is tried again after a second.
        if (reason === NO_FREE_PLACE && !waiting) { waiting = true; tell({ kind: 'waiting' }); }
        await new Promise<void>(resolve => { const stop = onRunStopped(() => { clearTimeout(timer); stop(); resolve(); }), timer = setTimeout(() => { stop(); resolve(); }, 1000); });
      }
    }
  })().catch(error => logFailure('A run in another repository could not be started', { factory_run: parentId }, error));
}
/** A going run reached a publish block. Its files were copied out of the container into the run's folder; the one website in them is
 * published. Work that continues an earlier run replaces the site that run published. The same visit publishes once. */
export function publishFromRun(id: string, blockId: string, visit: number): { url: string } {
  if (!validId(id) || !Number.isInteger(visit) || visit < 1 || visit > 100) throw new HttpError(400, 'Invalid publication.');
  if (!jobs.has(id)) throw new HttpError(409, 'Only a going run can publish.');
  const dir = path.join(root(), id), request = read<Request>(path.join(dir, 'request.json'))!;
  const block = read<{ graph?: WorkflowGraph }>(path.join(dir, 'brief.json'))?.graph?.blocks.find(b => b.id === blockId && b.publish);
  if (!block) throw new HttpError(404, 'This run has no such publish block.');
  if (!request.allow?.includes(block.id)) throw new HttpError(403, `This run was not allowed to "${block.label}".`);
  const record = path.join(dir, `published-${visit}.json`), done = read<{ name: string; url: string }>(record);
  if (done) return { url: done.url };
  const files = path.join(dir, 'work', `publish-${visit}`);
  if (!fs.existsSync(files)) throw new HttpError(409, 'The files to publish were not copied from the run.');
  let earlier: string | undefined;
  for (let run: string | undefined = id, hops = 0; run && !earlier && hops < 50; hops++) {
    const folder = path.join(root(), run), last = fs.readdirSync(folder).find(name => /^published-\d+\.json$/.test(name));
    earlier = last && read<{ name: string }>(path.join(folder, last))?.name; run = read<Request>(path.join(folder, 'request.json'))?.continueFrom;
  }
  const published = publishSite(files, earlier); save(record, published);
  return { url: published.url };
}
/** The run a person's request started: this run, or the one that started it at a call block, and so on up. */
export function firstRun(id: string): string {
  for (let hops = 0; hops < 50; hops++) { const parent = validId(id) ? read<Request>(path.join(root(), id, 'request.json'))?.parent?.run : undefined; if (!parent) break; id = parent; }
  return id;
}
/** Start the process of a run whose folder, request and brief are saved. `settings` are the run's own: its repository's address and
 * credentials files, never the server's environment. `release` gives the run's place back when it ends. */
function launch(request: Request, dir: string, settings: Record<string, string>, release: () => void, onFinished?: (run: WorkspaceRun) => void): void {
  const log = fs.openSync(path.join(dir, 'run.log'), 'wx', 0o600);
  const child = spawn(process.execPath, [entry, request.repository!, request.ref, path.join(dir, 'work'), path.join(dir, 'brief.json')], { cwd: path.resolve(__dirname, '../..'),
    env: { ...process.env, DRAKEN_WORKSPACE_LOCATION_KEY: request.location, ...settings }, stdio: ['ignore', log, log] }); fs.closeSync(log);
  let cancelled = false;
  const stopped = new Promise<void>(resolve => {
    const done = (code: number | null) => { try { if (!fs.existsSync(path.join(dir, 'exit.json'))) save(path.join(dir, 'exit.json'), { code, cancelled }); } catch (error) { logFailure('Workspace exit could not be recorded', { factory_run: request.id }, error); } jobs.delete(request.id); release(); resolve(); };
    child.once('error', () => done(1)); child.once('close', done);
  });
  jobs.set(request.id, { stopped, cancel: () => { cancelled = true; child.kill('SIGTERM'); } });
  if (onFinished) void stopped.then(() => onFinished(view(request))).catch(error => logFailure('Workspace result could not be reported', { factory_run: request.id }, error));
  // A run that ends takes the runs it started at call blocks with it.
  void stopped.then(() => { for (const started of childRecords(request.id)) jobs.get(started.id)?.cancel(); });
  void stopped.then(() => { if (!stopping) for (const listener of stopListeners) listener(); });
}
/** The research for a plan: a run in the repository's container that reads the code and writes a plan, and nothing else.
 * It has one block with the given instruction, no outside action and no credentials file, so it cannot push or publish.
 * `preface` is what the session is told before its block; `given` are files it can read under /factory/given.
 * What it wrote is in the folder that `researchFolder` names. */
export async function startResearchRun(input: { id: string; plan: number; repository: string; ref: string; instruction: string; preface: string; given: Record<string, string> }, onFinished: (run: WorkspaceRun) => void): Promise<WorkspaceRun> {
  if (!validId(input.id)) throw new HttpError(400, 'Invalid run request ID.');
  if (starting || stopping) throw new HttpError(409, 'Workspace execution is busy.');
  starting = true; let release: (() => void) | undefined;
  try {
    const settings = config(); if (!settings.agentAvailable) throw new HttpError(409, 'Repository workspace or the Factory Pi agent is not configured.');
    const repository = settings.repositories.find(r => r.path === input.repository);
    if (!repository) throw new HttpError(409, `Factory does not run in ${input.repository}. Add it in Settings → Repositories.`);
    const location = workflowLocation(repository.path);
    if (location.kind !== 'repository' || location.path !== repository.path) throw new HttpError(409, `${repository.path} is no longer a Git repository. Check it in Settings → Repositories.`);
    const purpose = 'Research a request and write a plan for it', method = ['Read the code and what was given, and write the plan.'];
    const discovery = { id: RESEARCH_WORKFLOW, revision: '1', locationKey: location.key, purpose, appliesWhen: 'A person asked for a plan.', method, limitations: [] };
    const guidance = enrich(discovery, { inputs: [], steps: [{ step: 1, approach: 'Follow the instruction of the block.', checks: ['The plan check reports no problem.'] }],
      review: ['Read the plan as its reviewer will: each item is small and says why.'], completion: ['The plan files are written and the plan check reports no problem.'], risks: [] });
    const plan = sessionPlan(discovery, 'Research and write the plan. Change nothing in the repository and publish nothing.', location.key, guidance, settings.maxCalls);
    const graph: WorkflowGraph = { start: 'research', tasks: 0, mainPath: ['research'], blocks: [{ id: 'research', label: 'Research and write the plan', instruction: input.instruction, external: false }],
      edges: [{ from: 'research', to: 'done', kind: 'main', when: '', support: 0 }] };
    release = claimFactoryExecution(input.id, settings.parallelRuns);
    fs.mkdirSync(root(), { recursive: true, mode: 0o700 }); const dir = path.join(root(), input.id); fs.mkdirSync(dir, { mode: 0o700 });
    const request: Request = { id: input.id, ref: input.ref, location: location.key, repository: repository.path, createdAt: new Date().toISOString(), task: plan.task, maxCalls: plan.policy.maxCalls, allow: [], plan: input.plan };
    save(path.join(dir, 'request.json'), request);
    // The container's user reads these through a read-only mount, so they are readable by others; the run's folder is not.
    fs.mkdirSync(path.join(dir, 'given'), { mode: 0o755 });
    for (const [name, text] of Object.entries(input.given)) fs.writeFileSync(path.join(dir, 'given', name), text, { mode: 0o644, flag: 'wx' });
    save(path.join(dir, 'brief.json'), { plan, graph, allow: [], calls: {}, preface: input.preface, authorization: { kind: 'operator' } });
    const releaseRun = release; release = undefined;
    launch(request, dir, { DRAKEN_FACTORY_THINKING: settings.thinking, DRAKEN_FACTORY_TOKEN: '', DRAKEN_WORKSPACE_REMOTE: repository.remote, DRAKEN_WORKSPACE_ENV_FILE: '', DRAKEN_WORKSPACE_SCRIPT_ENV_FILE: '', DRAKEN_WORKSPACE_CALLER_VOLUME: '' }, releaseRun, onFinished);
    return view(request);
  } finally { release?.(); starting = false; }
}
/** Where a research run wrote its plan. */
export const researchFolder = (id: string) => path.join(root(), id, 'work/agent/plan');
/** Factory stops running in a repository. Refused while one of its runs is going: that run's result could no longer be read. */
export function removeRepository(folder: unknown): void {
  const going = [...jobs.keys()].some(id => { const request = read<Request>(path.join(root(), id, 'request.json')); return !!request && repositoryOf(request) === folder; });
  if (going) throw new HttpError(409, 'A run is going in this repository. Cancel it or wait for it to end, then remove the repository.');
  deleteRepository(folder);
}
/** A person's answer to the question a going run waits at. The runner in the container reads it where it reads a script's result:
 * approved continues the run and gives it the note; rejected stops it. An answer already given is not replaced. */
export function answerRunQuestion(id: string, visit: number, approved: boolean, note: string): void {
  if (!validId(id) || !Number.isInteger(visit) || visit < 1 || visit > 100) throw new HttpError(400, 'Invalid run question.');
  if (!jobs.has(id)) throw new HttpError(409, 'The run is no longer waiting: it has ended.');
  const file = path.join(root(), id, 'work/agent', `script-${visit}.json`);
  if (fs.existsSync(file)) throw new HttpError(409, 'This question was already answered.');
  fs.writeFileSync(file + '.tmp', JSON.stringify({ code: approved ? 0 : 1, output: note })); fs.renameSync(file + '.tmp', file);
}
export function cancelWorkspace(id: string): void {
  if (!validId(id)) throw new HttpError(400, 'Invalid workspace run ID.');
  const job = jobs.get(id); if (!job) throw new HttpError(409, 'Workspace is no longer running.'); job.cancel();
}
export async function stopWorkspaces(): Promise<void> { stopping = true; for (const job of jobs.values()) job.cancel(); await Promise.all([...jobs.values()].map(job => job.stopped)); }
