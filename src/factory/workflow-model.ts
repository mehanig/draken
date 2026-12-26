import { getDb } from '../db/schema';
import { HttpError } from '../errors';

/** The model that runs a workflow, when it is not the one configured for every run (DRAKEN_PI_FINAL_MODEL). A workflow written by
 * hand names it in its file (`draken_model="provider/model"`); Draken's own website workflow takes it from the Sites page. It is
 * the model of the run's agent only: choosing the workflow and preparing it use the configured models. */
const key = (workflowId: string) => `workflow_model:${workflowId}`;

/** A model as pi names it: provider/model. */
export function modelName(value: unknown): string {
  const model = typeof value === 'string' ? value.trim() : '';
  if (model.length > 120 || !/^[a-z0-9][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(model)) throw new HttpError(400, 'Give the model as provider/model, such as anthropic/claude-sonnet-5, or leave it empty.');
  return model;
}
export const workflowModel = (workflowId: string) => (getDb().prepare('SELECT value FROM sync_settings WHERE key=?').get(key(workflowId)) as { value: string } | undefined)?.value || '';
/** Empty: the workflow runs with the configured model again. */
export function setWorkflowModel(workflowId: string, model: string): void {
  if (model) getDb().prepare('INSERT INTO sync_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key(workflowId), model);
  else getDb().prepare('DELETE FROM sync_settings WHERE key=?').run(key(workflowId));
}
