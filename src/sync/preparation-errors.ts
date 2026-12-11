import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import { cleanText } from './normalize';
import { recentSession } from '../sources/activity-window';

export class SkippedPreparationOperation extends Error {}
export function isPreparationLimit(error: unknown): boolean {
  return error instanceof HttpError && error.status === 409 && error.message.startsWith('Invocation budget reached.');
}
/** retry_state: 0 failed, waiting for Retry · 1 queued by Retry · 2 retried automatically · 3 failed, and Retry found no current work for it. */
export function preparationOperationFailed(scope: string, key: string): boolean {
  const row = getDb().prepare('SELECT retry_state FROM preparation_errors WHERE scope=? AND operation_key=? ORDER BY id DESC LIMIT 1').get(scope, key) as { retry_state: number } | undefined;
  return row?.retry_state === 0 || row?.retry_state === 3;
}
/** Saved summary chunks whose step extraction failed with no later success, and whose session is in the activity window.
 * Two plain scans plus a lookup per remaining chunk: a correlated JSON query here took ~700 ms on real data. */
export function failedProcessLeaves(): string[] {
  const db = getDb(), leaf = "json_extract(source_dependencies_json,'$.leaf')";
  const done = new Set((db.prepare(`SELECT ${leaf} leaf FROM process_extractions WHERE kind='summary' AND status='completed'`).all() as { leaf: string }[]).map(row => row.leaf));
  const usable = db.prepare(`SELECT 1 FROM summary_leaf_inputs l JOIN summary_cache c ON c.key=l.key
    JOIN agent_sessions s ON s.id=json_extract(l.input_json,'$.session') WHERE l.key=? AND ${recentSession('s')}`);
  return (db.prepare(`SELECT DISTINCT ${leaf} leaf FROM process_extractions WHERE kind='summary' AND status='failed'`).all() as { leaf: string }[])
    .map(row => row.leaf).filter(key => !done.has(key) && usable.get(key));
}
export function preparationRetryRequested(scope: string, key: string): boolean {
  return (getDb().prepare('SELECT retry_state FROM preparation_errors WHERE scope=? AND operation_key=? ORDER BY id DESC LIMIT 1').get(scope, key) as { retry_state: number } | undefined)?.retry_state === 1;
}
/** Failures that Retry can re-run, each counted once: operations waiting for Retry; automatically retried
 * ones that failed in the last 24 hours; and failed step extractions of chunks Retry can re-extract. */
export function preparationErrorCount(): number {
  const leaves = failedProcessLeaves();
  return leaves.length + (getDb().prepare(`WITH receipts(scope,operation_key,run_id) AS (
    SELECT 'reconstruction',model||':'||current_extraction||':'||current_fragment,run_id FROM episode_reconstructions WHERE status='failed'
    UNION ALL SELECT 'enrichment',workflow_id||':'||revision||':'||model,run_id FROM workflow_enrichments WHERE status='failed' AND run_table='background_runs'
    UNION ALL SELECT CASE WHEN json_extract(source_dependencies_json,'$.phase')='select' THEN 'workflow-task' ELSE 'comparison' END,
      CASE WHEN json_extract(source_dependencies_json,'$.phase')='select' THEN model||':'||json_extract(source_dependencies_json,'$.parents[0].episode')||':'||json_extract(source_dependencies_json,'$.parents[0].revision')
      ELSE json_array(recipe_version,model,json_array(min(left_id,right_id),max(left_id,right_id))) END,json_extract(usage_json,'$.backgroundRun')
      FROM (SELECT *,json_extract(source_dependencies_json,'$.identities['||json_extract(source_dependencies_json,'$.pair[0]')||']') left_id,
        json_extract(source_dependencies_json,'$.identities['||json_extract(source_dependencies_json,'$.pair[1]')||']') right_id FROM process_extractions WHERE kind='comparison' AND status='failed')
  ) SELECT (SELECT COUNT(*) FROM preparation_errors WHERE id IN (SELECT MAX(id) FROM preparation_errors GROUP BY scope,operation_key)
      AND scope<>'process-extraction' AND (retry_state IN (0,1) OR (retry_state=2 AND created_at>=?)))
    + (SELECT COUNT(*) FROM receipts r WHERE NOT EXISTS
    (SELECT 1 FROM preparation_errors e WHERE e.scope=r.scope AND e.operation_key=r.operation_key AND e.run_id IS r.run_id)) n`).get(new Date(Date.now() - 86400000).toISOString()) as { n: number }).n;
}
export function preparationRetryPending(): boolean {
  return !!getDb().prepare("SELECT 1 FROM preparation_errors WHERE retry_state=1 UNION ALL SELECT 1 FROM sync_settings WHERE key='process_retry_requested' AND value='true' LIMIT 1").get();
}
/** Step extractions are re-run once per Retry. */
export function takeProcessRetry(): boolean {
  return getDb().prepare("DELETE FROM sync_settings WHERE key='process_retry_requested' AND value='true'").run().changes > 0;
}
export function finishPreparationRetries(): void {
  // Retry found no current work for these: keep them failed and out of the count, not queued forever.
  getDb().prepare('UPDATE preparation_errors SET retry_state=3 WHERE retry_state=1').run();
}
export function retryPreparationErrors(): void {
  const db = getDb();
  db.prepare("UPDATE work_episodes SET learning_status='pending' WHERE superseded_by IS NULL AND id IN (SELECT entity_id FROM preparation_errors WHERE retry_state IN (0,3))").run();
  db.prepare('UPDATE preparation_errors SET retry_state=1 WHERE retry_state IN (0,3)').run();
  db.prepare("INSERT INTO sync_settings(key,value) VALUES ('process_retry_requested','true') ON CONFLICT(key) DO UPDATE SET value='true'").run();
}
export function recordPreparationError(run: number | undefined, scope: string, key: string, error: unknown, entity?: string, details: unknown = {}, retryState = 0): void {
  const db = getDb(), at = new Date().toISOString();
  const message = cleanText(error instanceof Error ? error.message : String(error), 1500);
  db.transaction(() => {
    db.prepare('UPDATE preparation_errors SET retry_state=2 WHERE scope=? AND operation_key=? AND retry_state=1').run(scope, key);
    const id = Number(db.prepare('INSERT INTO preparation_errors(scope,operation_key,run_id,entity_id,error,created_at,details_json,retry_state) VALUES (?,?,?,?,?,?,?,?)')
      .run(scope, key, run ?? null, entity ?? null, message, at, JSON.stringify(details), retryState).lastInsertRowid);
    if (run !== undefined) db.prepare("UPDATE background_runs SET failure_events_json=json_insert(failure_events_json,'$[#]',json(?)) WHERE id=?")
      .run(JSON.stringify({ status: 'failed', at, scope, error_id: id }), run);
    console.warn(`Preparation error #${id} (${scope}) recorded. Continuing independent work.`);
  })();
}
/** Sessions with saved records whose original text local indexing could not read. Each session is recorded once;
 * the records are left out of local search and everything else is indexed. */
export function recordUnreadableSessions(sessions: string[]): void {
  for (const session of sessions) {
    const key = `Unreadable records: ${session}`;
    if (getDb().prepare("SELECT 1 FROM preparation_errors WHERE scope='local-preparation' AND operation_key=?").get(key)) continue;
    recordPreparationError(undefined, 'local-preparation', key, new Error('Some saved records of this session could not be read from its original session file, or the file changed. They are left out of local search; everything else was indexed.'), session, {}, 2);
  }
}
export async function preparationOperation<T>(run: number | undefined, scope: string, key: string, signal: AbortSignal, work: () => Promise<T>, entity?: string, details?: () => unknown): Promise<{ ok: true; value: T } | { ok: false }> {
  const check = () => { if (signal.aborted) throw new HttpError(409, 'Generation cancelled'); };
  check();
  if (preparationOperationFailed(scope, key)) return { ok: false };
  try {
    const value = await work(); check();
    getDb().prepare('UPDATE preparation_errors SET retry_state=2 WHERE scope=? AND operation_key=? AND retry_state=1').run(scope, key);
    return { ok: true, value };
  } catch (error) {
    check();
    if (isPreparationLimit(error)) throw error;
    if (error instanceof SkippedPreparationOperation) return { ok: false };
    recordPreparationError(run, scope, key, error, entity, details?.());
    return { ok: false };
  }
}
