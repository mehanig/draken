import { digest } from '../sync/normalize';
import { readLearningParents } from './episode-store';
import { getDb } from '../db/schema';
import type { Discovery } from '../factory-enrichment';
import type { FactoryPage } from './types';
import { readTaskProposal, type DiscoveryRow } from './task-store';
import { readConsolidatedProposal } from './consolidation';

/** Convert the saved workflow definition without repeating its preparation. */
export function discoveryFromProposal(proposal: FactoryPage['proposals'][number]): Discovery {
  const workflow = proposal.task?.workflow || proposal.decision?.assessment.workflow;
  if ((!proposal.task && !proposal.decision?.sameWorkflow) || !workflow || proposal.location.kind === 'unavailable') throw Error('Verified workflow proposal required');
  const { id, model, createdAt, decision, evidence, location } = proposal;
  return { id: proposal.id, revision: digest(JSON.stringify({ id, model, createdAt, decision, evidence, location, ...(proposal.task ? { task: proposal.task } : {}) })), locationKey: proposal.location.key,
    purpose: workflow.purpose, appliesWhen: workflow.appliesWhen, method: [...workflow.method],
    limitations: [...new Set([...(proposal.task?.limitations || proposal.decision!.assessment.limitations), ...proposal.evidence.flatMap(input => [...(input.limitations || []), ...input.gaps])])] };
}
export async function readDiscovery(id: string, signal: AbortSignal): Promise<Discovery> {
  return discoveryFromProposal(await readProposal(id, signal));
}
export async function readProposal(id: string, signal: AbortSignal): Promise<FactoryPage['proposals'][number]> {
  return await readConsolidatedProposal(id, signal) || readOriginalProposal(id, signal);
}
async function readOriginalProposal(id: string, signal: AbortSignal): Promise<FactoryPage['proposals'][number]> {
  const saved = getDb().prepare('SELECT * FROM workflow_discoveries WHERE id=?').get(id) as (DiscoveryRow & { display_json: string }) | undefined;
  if (!saved) throw Error('Workflow proposal unavailable');
  if (saved.origin === 'requested') return readTaskProposal(saved, signal);
  const row = getDb().prepare("SELECT source_dependencies_json FROM process_extractions WHERE id=? AND kind='comparison' AND status='completed'").get(id) as { source_dependencies_json: string } | undefined;
  if (!row) throw Error('Workflow proposal unavailable');
  await readLearningParents(JSON.parse(row.source_dependencies_json).parents, signal);
  return JSON.parse(saved.display_json);
}
