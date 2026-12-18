import { workflowLocation } from './location';
import { getDb } from '../db/schema';
import { preparationOperation } from '../sync/preparation-errors';
import { digest } from '../sync/normalize';
import { readWorkflowOriginals } from '../evidence-adapter';
import { EvidenceScope } from '../sync/evidence-scope';
import { assertRecentSessions } from '../sources/activity-window';
import { PROCESS_PROMPT, calledSkills, repositoryChoices } from '../workflow-learning';
import { listRepositories } from './repositories';
import { namedWorktrees, rememberWorktrees } from './worktrees';
import { LEARNING_FORMAT, saveSummaryProcess, previousRepository } from './learning-store';

/** Explicit preparation of selected old leaves. Never called by a page read or an ordinary background tick. */
export async function prepareCachedProcesses(keys: readonly string[], run: number, model: string,
  ask: (payload: unknown, system: string) => Promise<string>, signal: AbortSignal): Promise<void> {
  const db = getDb();
  const prepareLeaf = async (key: string) => {
    signal.throwIfAborted();
    const row = db.prepare('SELECT l.input_json,l.output_hash,c.output_json FROM summary_leaf_inputs l JOIN summary_cache c ON c.key=l.key WHERE l.key=?').get(key) as { input_json: string; output_hash: string; output_json: string } | undefined;
    if (!row || digest(row.output_json) !== row.output_hash) throw Error('Saved summary changed or is unavailable');
    const input = JSON.parse(row.input_json), pointers = [...input.evidence, ...input.background];
    const location = workflowLocation(input.workspace);
    if (location.kind === 'unavailable') throw Error('Working folder is unavailable');
    const records = await readWorkflowOriginals(pointers, signal);
    // Session files are append-only: the records just read are not read again around the model call.
    // Only current access to them is rechecked, from saved metadata.
    const scope = new EvidenceScope(db, []);
    const sessions = [...new Set(records.map(record => record.sessionId))];
    const assertAccess = () => {
      for (const pointer of pointers) scope.assertAccess(pointer);
      assertRecentSessions(db, sessions);
      const since = (db.prepare("SELECT value FROM sync_settings WHERE key='history_since'").get() as { value: string } | undefined)?.value || '';
      if (records.some(record => record.at < since)) throw Error('Workflow history baseline changed');
    };
    if (db.prepare("SELECT 1 FROM process_extractions WHERE kind='summary' AND status='completed' AND json_extract(source_dependencies_json,'$.format')=? AND json_extract(source_dependencies_json,'$.leaf')=?").get(LEARNING_FORMAT, key)) return;
    const unique = [...new Map(records.map(record => [record.ref, record])).values()];
    // The saved repositories the model can name as the place of this work. One list for the question and for its answer.
    const repositories = listRepositories().map(repository => repository.path);
    rememberWorktrees();
    const choices = repositoryChoices(repositories, namedWorktrees(unique.map(record => record.text).join('\n')));
    const previous = input.evidence[0] ? previousRepository(input.session, input.evidence[0].timestamp) : undefined;
    const references = unique.map(record => record.ref), roles = unique.map(record => record.role);
    let repair: { validation_error: string; previous_output: string } | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      assertAccess();
      if (workflowLocation(input.workspace).key !== location.key) throw Error('Process location changed before inference');
      const raw = await ask({ task: 'prepare_workflow_process', stage: 'workflow_process',
        workspace: input.workspace, repositories: choices, previous_repository: choices.find(choice => choice.folder === previous)?.id ?? null,
        records: unique.map((record, i) => ({ ...record, ref: `S${i + 1}` })), ...(repair ? { repair } : {}) }, PROCESS_PROMPT);
      signal.throwIfAborted();
      let sourceError: string | undefined;
      try { assertAccess(); }
      catch (error) { sourceError = error instanceof Error ? error.message : 'Source access changed during inference'; }
      let value: unknown;
      try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')); }
      catch { value = undefined; }
      const valid = db.transaction(() => saveSummaryProcess(key, model, { table: 'background_runs', id: run }, row.input_json,
        value, references, roles, calledSkills(records.map(record => record.text)), { separateCall: true, sourceError, location, rawOutputs: [raw], repositories }))();
      if (valid) break;
      const failed = db.prepare("SELECT output_json FROM process_extractions WHERE status='failed' AND json_extract(source_dependencies_json,'$.leaf')=? ORDER BY rowid DESC LIMIT 1").get(key) as { output_json: string };
      const message = JSON.parse(failed.output_json).failure.message as string;
      if (sourceError || attempt === 1) throw Error(`Process preparation failed: ${message}`);
      repair = { validation_error: message, previous_output: raw.slice(0, 60000) };
    }
  };
  for (const key of keys) await preparationOperation(run, 'process-extraction', `${model}:${key}`, signal, () => prepareLeaf(key));
}
