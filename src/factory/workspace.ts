import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getDataDir } from '../data-dir';
import { HttpError } from '../errors';
import { workflowLocation } from './location';
import { readProposal, discoveryFromProposal } from './discovery';
import { workflowState } from './workflow-state';
import { savedEnrichment } from './enrichment';
import { getDb } from '../db/schema';
import { sessionPlan, workflowRequest } from '../factory-enrichment';
import { claimFactoryExecution } from './execution-owner';
import { loadRunGraph, recordRunRevision } from './graph-store';
import { parseGraphDot } from '../workflow-learning';
import { deleteRepository, listRepositories } from './repositories';

import type { WorkspaceRun, WorkspacePage, RunsPage, RunDetail } from './workspace-types';
import { config as env } from '../config';
import { logFailure } from '../log';
interface Request { id: string; ref: string; propose?: boolean; location: string; repository?: string; createdAt: string; workflowId?: string; revision?: string; task?: string; inputs?: Record<string, string>; maxCalls?: number | null; graphRevision?: string; allow?: string[]; continueFrom?: string }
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
/** How many runs may go at the same time when not set. */
const PARALLEL_RUNS = 12;
export function saveExecutionSettings(body: unknown): void {
  const value = body as {maxCalls?: unknown; parallelRuns?: unknown} | null;
  if (!value || !Object.keys(value).length || Object.keys(value).some(key => !['maxCalls', 'parallelRuns'].includes(key))) throw new HttpError(400, 'Send maxCalls and/or parallelRuns.');
  if ('maxCalls' in value && value.maxCalls !== null && (!Number.isInteger(value.maxCalls) || Number(value.maxCalls) < 1)) throw new HttpError(400, 'Model call limit must be empty (no limit) or a whole number of at least 1.');
  if ('parallelRuns' in value && (!Number.isInteger(value.parallelRuns) || Number(value.parallelRuns) < 1 || Number(value.parallelRuns) > 100)) throw new HttpError(400, 'Runs at the same time must be a whole number from 1 to 100.');
  const db = getDb(), put = db.prepare('INSERT INTO sync_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  db.transaction(() => {
    if ('maxCalls' in value) { if (value.maxCalls === null) db.prepare("DELETE FROM sync_settings WHERE key='factory_max_calls'").run(); else put.run('factory_max_calls', String(value.maxCalls)); }
    if ('parallelRuns' in value) put.run('factory_parallel_runs', String(value.parallelRuns));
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
  return { maxCalls, parallelRuns: parallel ? Number(parallel.value) : PARALLEL_RUNS, repositories, paths: repositories.map(r => r.path), available: !!available, agentAvailable: !!available && !!env.factoryPiSdk && fs.existsSync(env.factoryPiSdk) };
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
    modelCalls: result ? result.modelCalls ?? null : accounting ? accounting.modelCalls ?? null : request.workflowId || request.propose ? null : 0, createdAt: request.createdAt, stages, patchBytes: fs.existsSync(patch) ? fs.statSync(patch).size : 0, ...(request.continueFrom ? { continueFrom: request.continueFrom } : {}) };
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
  return { maxCalls: settings.maxCalls, parallelRuns: settings.parallelRuns, available: settings.available, agentAvailable: settings.agentAvailable, repositories: settings.paths, runs };
}
/** The workflow's purpose, from its saved display record (also for older IDs a consolidated workflow replaced). */
function workflowName(id?: string): string {
  const row = id ? getDb().prepare('SELECT display_json FROM workflow_discoveries WHERE id=?').get(id) as { display_json: string | null } | undefined : undefined;
  const saved = row?.display_json ? JSON.parse(row.display_json) : null;
  return saved?.task?.workflow?.purpose || saved?.decision?.assessment?.workflow?.purpose || (id ? 'Unknown workflow' : 'Repository checks');
}
/** All runs in the repositories Factory runs in, newest first, 20 at a time. */
export async function readRuns(before?: string): Promise<RunsPage> {
  if (before !== undefined && Number.isNaN(Date.parse(before))) throw new HttpError(400, 'Invalid runs cursor.');
  const settings = config();
  const all = requests().filter(r => runsIn(r, settings.paths) && (before === undefined || r.createdAt < before));
  const page = all.slice(0, 20);
  return { runs: page.map(r => ({ ...view(r), workflowName: workflowName(r.workflowId) })), next: all.length > 20 ? page[19].createdAt : null };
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
  const callsIn = (file: string, prefix: string, depth: number) => {
    if (depth > 8 || !fs.existsSync(file)) return;
    let parsed; try { parsed = parseGraphDot(fs.readFileSync(file, 'utf8')); } catch { return; }
    for (const block of parsed.blocks.filter(b => b.call)) {
      calls.push({ prefix: `${prefix}${block.id}__`, name: workflowName(block.call) });
      callsIn(path.join(root(), id, `workflow-${block.call!.slice(0, 8)}.dot`), `${prefix}${block.id}__`, depth + 1);
    }
  };
  if (graph) callsIn(path.join(root(), id, 'workflow.dot'), '', 0);
  const run = view(request), progress = path.join(root(), id, 'work/progress.jsonl');
  const current = run.status === 'running' && fs.existsSync(progress) ? currentBlock(fs.readFileSync(progress, 'utf8')) : null;
  return { ...run, workflowName: workflowName(request.workflowId), allow: request.allow || [], costUsd: typeof cost === 'number' ? cost : null, graph, calls, blocks, current };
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
export async function startWorkspace(body: unknown, token = '', options: { signal?: AbortSignal; checkCurrent?: () => void; onFinished?: (run: WorkspaceRun) => void } = {}): Promise<WorkspaceRun> {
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
    const outside = new Set(runGraph.graph.blocks.filter(block => block.external).map(block => block.id));
    if (allow.some(id => !outside.has(id))) throw new HttpError(400, 'Allowed outside actions must be outside-effect blocks of this workflow.');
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
    const request: Request = { id: input.requestId, ref: input.ref, location: location.key, repository: repository.path, createdAt: new Date().toISOString(), workflowId: plan.workflow.id, revision: plan.workflow.revision, task: plan.task, inputs: execution.inputs, maxCalls: plan.policy.maxCalls, graphRevision: runGraph.revision, allow, ...(continued ? { continueFrom: continued.run } : {}) }; save(path.join(dir, 'request.json'), request);
    // Copied as a file, byte for byte and whatever its size; it is never read into memory here.
    if (continued) { fs.copyFileSync(continued.patch, path.join(dir, 'continue.patch'), fs.constants.COPYFILE_EXCL); fs.chmodSync(path.join(dir, 'continue.patch'), 0o600); }
    recordRunRevision(proposal.id, runGraph.revision);
    // The run keeps the exact workflow files it used; later edits or updates do not change its record.
    for (const file of runGraph.files) fs.writeFileSync(path.join(dir, file.workflowId === proposal.id ? 'workflow.dot' : `workflow-${file.workflowId.slice(0, 8)}.dot`), file.text, { mode: 0o600, flag: 'wx' });
    for (const script of runGraph.scripts) { const file = path.join(dir, 'scripts', script.name); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, script.text, { mode: 0o600, flag: 'wx' }); }
    const host = env.host, address = ['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host;
    save(path.join(dir, 'brief.json'), { plan, graph: runGraph.graph, allow, ...(continued ? { continued: { run: continued.run, summary: continued.summary } } : {}), authorization: { kind: 'discovery', origin: `http://${address.includes(':') ? `[${address}]` : address}:${env.port}` } });
    const log = fs.openSync(path.join(dir, 'run.log'), 'wx', 0o600);
    const child = spawn(process.execPath, [entry, repository.path, input.ref, path.join(dir, 'work'), path.join(dir, 'brief.json')], { cwd: path.resolve(__dirname, '../..'),
      // The run's process gets this repository's address and credentials files; they are saved settings, not the server's environment.
      env: { ...process.env, DRAKEN_WORKSPACE_LOCATION_KEY: request.location, DRAKEN_FACTORY_TOKEN: token,
        DRAKEN_WORKSPACE_REMOTE: repository.remote, DRAKEN_WORKSPACE_ENV_FILE: repository.envFile, DRAKEN_WORKSPACE_SCRIPT_ENV_FILE: repository.scriptEnvFile }, stdio: ['ignore', log, log] }); fs.closeSync(log);
    let cancelled = false; const releaseRun = release; release = undefined;
    const stopped = new Promise<void>(resolve => {
      const done = (code: number | null) => { try { if (!fs.existsSync(path.join(dir, 'exit.json'))) save(path.join(dir, 'exit.json'), { code, cancelled }); } catch (error) { logFailure('Workspace exit could not be recorded', { factory_run: request.id }, error); } jobs.delete(request.id); releaseRun?.(); resolve(); };
      child.once('error', () => done(1)); child.once('close', done);
    });
    jobs.set(request.id, { stopped, cancel: () => { cancelled = true; child.kill('SIGTERM'); } });
    if (options.onFinished) void stopped.then(() => options.onFinished!(view(request))).catch(error => logFailure('Workspace result could not be reported', { factory_run: request.id }, error));
    void stopped.then(() => { if (!stopping) for (const listener of stopListeners) listener(); });
    return view(request);
  } finally { release?.(); starting = false; }
}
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
