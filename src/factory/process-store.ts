import type { WorkflowLocation } from './types';
import { workflowLocation } from './location';
import { getDb } from '../db/schema';
import { digest } from '../sync/normalize';
import { readWorkflowOriginals } from '../evidence-adapter';
import { EvidenceScope } from '../sync/evidence-scope';
import { SUMMARY_PROCESS_PROMPT, PROCESS_PROMPT, preparedProcess, contractMatchInput, type ProcessExtraction, type ContractMatchInput, type WorkflowCandidate } from '../workflow-learning';
import type { WorkStatus } from '../db/statuses';
import type { SavedEvidence } from '../db/evidence';

export const LEARNING_FORMAT = 'summary-workflows-v1';
export const COMPARISON_FORMAT = 'workflow-comparison-v1';
export interface ProcessParent { extraction: string; fragment: string }
export function workflowComparisonPayload(pair: ContractMatchInput[], saved: readonly WorkflowCandidate[] = []) {
  const wire = pair.map(input => ({ ...input, facts: input.facts.map(({ refs: _refs, ...fact }) => fact) }));
  return { task: 'compare_workflow_identity', stage: 'workflow_match', left: wire[0], right: wire[1], ...(saved.length ? { saved_workflows: saved } : {}) };
}
export function learningInputKey(deps: unknown, payload: unknown, model: string): string {
  return digest(JSON.stringify([deps, payload, model]));
}
interface ProcessRow { output_json: string; source_dependencies_json: string }
export function saveSummaryProcess(leaf: string, model: string, run: { table: 'sync_runs' | 'background_runs'; id: number }, input: string, value: unknown, references: string[], roles: string[], called: ReadonlySet<string>, options: { sourceError?: string; separateCall?: boolean; location?: WorkflowLocation; rawOutputs?: readonly string[] } = {}): boolean {
  const db = getDb(), recipe = digest(options.separateCall ? PROCESS_PROMPT : SUMMARY_PROCESS_PROMPT);
  const base = digest(JSON.stringify([LEARNING_FORMAT, leaf, model, recipe]));
  const previous = db.prepare('SELECT status FROM process_extractions WHERE id=?').get(base) as { status: WorkStatus } | undefined;
  if (previous && (!options.separateCall || previous.status === 'completed')) return previous.status === 'completed';
  const attempt = (db.prepare("SELECT COUNT(*) n FROM process_extractions WHERE recipe_version=? AND model=? AND json_extract(source_dependencies_json,'$.leaf')=?").get(recipe, model, leaf) as { n: number }).n;
  const id = previous ? digest(JSON.stringify([base, run, attempt])) : base;
  const frozen = JSON.parse(input), location = workflowLocation(frozen.workspace);
  const sourceError = options.sourceError || (options.location && JSON.stringify(options.location) !== JSON.stringify(location) ? 'Repository or folder changed during inference' : undefined);
  let output: ProcessExtraction | undefined, failure: { stage: string; message: string } | undefined;
  try {
    if (sourceError) throw Error(sourceError);
    if (value === undefined) throw Error('Summary response did not include process');
    output = preparedProcess(value, references, roles, called);
  } catch (error) {
    failure = { stage: sourceError ? 'source_verification' : 'process_validation', message: error instanceof Error ? error.message.slice(0, 500) : 'Invalid process result' };
  }
  const dependencies = JSON.stringify({ format: LEARNING_FORMAT, leaf, input: frozen, location: options.location || location });
  db.prepare(`INSERT INTO process_extractions(id,kind,input_key,recipe_version,model,status,source_dependencies_json,output_json,usage_json,created_at,completed_at)
    VALUES (?,'summary',?,?,?,?,?,?,?,?,?)`).run(id, digest(dependencies), recipe, model, output ? 'completed' : 'failed', dependencies,
      output ? JSON.stringify(output) : JSON.stringify({ failure, outputHash: digest(JSON.stringify(value) ?? 'missing'), raw_output: options.rawOutputs, process: value }), JSON.stringify({ summaryRun: run, includedInSummaryCall: !options.separateCall }), new Date().toISOString(), new Date().toISOString());
  if (output) for (const f of output.fragments) {
    const episode = digest(JSON.stringify([id, f.key]));
    db.prepare('INSERT INTO work_episodes(id,state,description_json) VALUES (?,?,?)').run(episode, f.state, JSON.stringify(f));
    db.prepare('INSERT INTO episode_extractions(episode_id,extraction_id,fragment_key) VALUES (?,?,?)').run(episode, id, f.key);
  }
  return !!output;
}
export async function readProcessParents(parents: ProcessParent[], signal: AbortSignal, includeRecords = true) {
  signal.throwIfAborted();
  const inputs = parents.map(parent => {
    const row = getDb().prepare("SELECT * FROM process_extractions WHERE id=? AND kind='summary' AND status='completed'").get(parent.extraction) as ProcessRow | undefined;
    if (!row) throw Error('Workflow parent unavailable');
    const deps = JSON.parse(row.source_dependencies_json);
    return { parent, row, deps, pointers: [...deps.input.evidence, ...deps.input.background] as SavedEvidence[] };
  });
  const pointers = inputs.flatMap(input => input.pointers), scope = new EvidenceScope(getDb(), []);
  for (const pointer of pointers) scope.assertAccess(pointer);
  const originals = includeRecords ? await readWorkflowOriginals(pointers, signal) : [];
  let offset = 0;
  return inputs.map(({ parent, row, deps, pointers }) => {
    const records = originals.slice(offset, offset += pointers.length);
    const output: ProcessExtraction = JSON.parse(row.output_json);
    const location = deps.location ? { ...deps.location, key: digest(JSON.stringify([deps.location.kind, deps.location.path])) } : workflowLocation(deps.input.workspace);
    const fragment = output.fragments.find(f => f.key === parent.fragment);
    if (!fragment) throw Error('Workflow fragment unavailable');
    return { location, fragment, records, input: { ...contractMatchInput(fragment), limitations: output.limitations }, identity: digest(JSON.stringify([parent.extraction, parent.fragment, row.output_json, row.source_dependencies_json])), leaf: deps.leaf as string, primary: (deps.input.evidence as { source_key: string }[]).map(pointer => pointer.source_key) };
  });
}
export async function readProcessParent(parent: ProcessParent, signal: AbortSignal) {
  return (await readProcessParents([parent], signal))[0];
}
