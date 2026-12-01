import { getDb } from '../db/schema';
import { readLearningParents, type EpisodeParent } from './episode-store';
import type { FactoryPage } from './types';

/** Check current source permissions, then return the already prepared display. */
export async function readConsolidatedProposal(id: string, signal: AbortSignal): Promise<FactoryPage['proposals'][number] | null> {
  signal.throwIfAborted();
  const row = getDb().prepare(`SELECT c.task_parents_json,d.display_json FROM workflow_consolidations c
    JOIN workflow_discoveries d ON d.id=c.workflow_id WHERE c.workflow_id=?`).get(id) as { task_parents_json: string; display_json: string } | undefined;
  if (!row) return null;
  await readLearningParents(JSON.parse(row.task_parents_json) as EpisodeParent[], signal);
  return JSON.parse(row.display_json);
}
