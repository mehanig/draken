import { getDb } from '../db/schema';
import { HttpError } from '../errors';
import { preparationErrorCount } from '../sync/preparation-errors';
import { discoveryFromProposal } from './discovery';
import { savedEnrichment } from './enrichment';
import { savedGraph } from './graph-store';
import type { FactoryPage } from './types';

export async function readFactory(cursor: number | undefined, signal: AbortSignal): Promise<FactoryPage> {
  if (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor < 1)) throw new HttpError(400, 'Invalid Factory cursor');
  signal.throwIfAborted();
  const db = getDb();
  const setting = (key: string) => (db.prepare('SELECT value FROM sync_settings WHERE key=?').get(key) as { value: string } | undefined)?.value;
  const enabled = setting('auto_index') === 'true' && setting('auto_summary') !== 'false';
  const rows = db.prepare('SELECT cursor,id,display_json FROM known_workflow_discoveries WHERE cursor<? ORDER BY cursor DESC LIMIT 21')
    .all(cursor ?? Number.MAX_SAFE_INTEGER) as { id: string; cursor: number; display_json: string | null }[];
  const disabled = new Set((db.prepare("SELECT workflow_id id FROM workflow_states WHERE state='disabled'").all() as { id: string }[]).map(state => state.id));
  const result: FactoryPage = { proposals: [], nextCursor: rows.length > 20 ? rows[19].cursor : null, unavailable: 0,
    learning: !enabled ? 'paused' : 'enabled', preparationErrors: preparationErrorCount() };
  for (const row of rows.slice(0, 20)) {
    try {
      const proposal: FactoryPage['proposals'][number] = JSON.parse(row.display_json!);
      signal.throwIfAborted();
      if (proposal.task || proposal.decision?.sameWorkflow) {
        // A disabled workflow is shown by its name only: its guidance and blocks are not read.
        if (disabled.has(row.id)) result.proposals.push({ ...proposal, disabled: true });
        // The same saved guidance a run would use: that of the workflow as it is now, not of an earlier text of it.
        else result.proposals.push({ ...proposal, enrichment: savedEnrichment(discoveryFromProposal(proposal)), graph: savedGraph(row.id) });
      }
    } catch {
      signal.throwIfAborted();
      result.unavailable++;
    }
  }
  return result;
}
