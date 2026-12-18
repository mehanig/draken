import { getDb } from '../db/schema';
import { defaultModels } from '../sync/models';
import { preparationOperationFailed } from '../sync/preparation-errors';
import type { WorkflowCandidate } from '../workflow-learning';
import { LEARNING_FORMAT } from './process-store';

export { LEARNING_FORMAT, COMPARISON_FORMAT, learningInputKey, workflowComparisonPayload, readProcessParent, saveSummaryProcess, SAVED_LOCATION_COLUMNS, savedLocationKey, previousRepository } from './process-store';

export function savedWorkflowCandidates(location: string, id: string | null = null): WorkflowCandidate[] {
  const rows = getDb().prepare(`SELECT id,display_json FROM active_workflow_discoveries
    WHERE json_extract(display_json,'$.location.path')=? AND (? IS NULL OR id=?) ORDER BY cursor DESC LIMIT 24`)
    .all(location, id, id) as { id: string; display_json: string }[];
  return rows.map(row => {
    const display = JSON.parse(row.display_json);
    return { id: row.id, workflow: display.task?.workflow || display.decision?.assessment.workflow };
  });
}

export function workflowTaskFailures(episode: string, revision: number) {
  return (getDb().prepare(`SELECT operation_key,retry_state FROM preparation_errors WHERE scope='workflow-task' AND entity_id=?
    AND id IN (SELECT MAX(id) FROM preparation_errors WHERE scope='workflow-task' GROUP BY operation_key)`)
    .all(episode) as { operation_key: string; retry_state: number }[])
    .filter(row => row.retry_state !== 2 && row.operation_key.endsWith(`:${episode}:${revision}`));
}
export function pendingWorkflows(): boolean {
  const models = defaultModels();
  const rows = getDb().prepare(`SELECT e.id,e.revision,e.assembly,l.extraction_id,l.fragment_key FROM work_episodes e
    JOIN episode_extractions l ON l.episode_id=e.id JOIN process_extractions p ON p.id=l.extraction_id
    WHERE e.learning_status='pending' AND e.superseded_by IS NULL AND p.status='completed'
    AND json_extract(p.source_dependencies_json,'$.format')=? GROUP BY e.id`).all(LEARNING_FORMAT) as { id: string; revision: number; assembly: string; extraction_id: string; fragment_key: string }[];
  return rows.some(row => row.assembly === 'fragment'
    ? !preparationOperationFailed('reconstruction', `${models.final}:${row.extraction_id}:${row.fragment_key}`)
    : !workflowTaskFailures(row.id, row.revision).some(failure => failure.retry_state === 0));
}
