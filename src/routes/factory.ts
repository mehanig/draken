import { Router } from 'express';
import { HttpError } from '../errors';
import { callFromRun, workOfRun } from '../inbox';
import { route, connected } from './http';
import { readFactory } from '../factory/service';
import { readWorkspaces, readRuns, readRun, saveExecutionSettings, startWorkspace, cancelWorkspace, publishFromRun, workspaceLog, runScript, removeRepository } from '../factory/workspace';
import { listRepositories, saveRepository } from '../factory/repositories';
import { siteBuildsFolder } from '../factory/site-builds';
import { prepareWorkflowEnrichment } from '../sync/summary-preparation';
import { requestGraphRebuild, savedScript } from '../factory/graph-store';
import { saveWrittenWorkflow } from '../factory/written-workflow';
import { disableWorkflow, enableWorkflow, deleteWorkflow } from '../factory/workflow-state';
const router = Router();
router.post('/workflows', route((req, res) => { const saved = saveWrittenWorkflow(req.body?.dot, req.body?.scripts ?? {}, req.body?.repository); res.status(saved.created ? 201 : 200).json(saved); }));
// The folder Draken builds websites in is its own: it is not shown with the user's repositories.
router.get('/repositories', route((_req, res) => { res.json(listRepositories().filter(repository => repository.path !== siteBuildsFolder())); }));
router.post('/repositories', route((req, res) => { res.json(saveRepository(req.body)); }));
router.post('/repositories/remove', route((req, res) => { removeRepository(req.body?.path); res.status(204).end(); }));
router.post('/:id/enrichment', route((req, res) => connected(res, async signal => {
  res.json(await prepareWorkflowEnrichment(String(req.params.id), req.body, signal));
})));
router.get('/:id/scripts/:name', route((req, res) => { res.json(savedScript(String(req.params.id), String(req.params.name))); }));
router.post('/:id/disable', route((req, res) => { disableWorkflow(req.params.id); res.status(204).end(); }));
router.post('/:id/enable', route((req, res) => { enableWorkflow(req.params.id); res.status(204).end(); }));
router.post('/:id/delete', route((req, res) => { deleteWorkflow(req.params.id); res.status(204).end(); }));
router.post('/:id/graph/rebuild', route((req, res) => { requestGraphRebuild(String(req.params.id)); res.status(204).end(); }));
router.post('/workspaces/settings', route((req, res) => { saveExecutionSettings(req.body); res.status(204).end(); }));
router.get('/workspaces', route(async (_req, res) => { res.json(await readWorkspaces()); }));
router.get('/workspaces/runs', route(async (req, res) => { res.json(await readRuns(req.query.before === undefined ? undefined : String(req.query.before))); }));
router.get('/workspaces/:id', route(async (req, res) => { res.json(await readRun(String(req.params.id))); }));
router.get('/workspaces/:id/scripts/:folder/:name', route((req, res) => { res.json(runScript(String(req.params.id), `${String(req.params.folder)}/${String(req.params.name)}`)); }));
router.get('/workspaces/:id/log', route(async (req, res) => { res.json(await workspaceLog(String(req.params.id))); }));
router.post('/workspaces', route(async (req, res) => { res.status(202).json(await startWorkspace(req.body, req.headers.authorization?.replace(/^Bearer /, '') || '')); }));
/** The run's host process calls this when the run reaches a call block whose workflow belongs to another repository. */
router.post('/workspaces/:id/calls', route((req, res) => {
  const body = req.body as { block?: unknown; visit?: unknown; inputs?: unknown; report?: unknown } | null;
  if (!body || typeof body.block !== 'string' || !Number.isInteger(body.visit)) throw new HttpError(400, 'A call block and the visit number are required.');
  callFromRun(String(req.params.id), body.block, body.visit as number, body.inputs, typeof body.report === 'string' ? body.report : '', req.headers.authorization?.replace(/^Bearer /, '') || '');
  res.status(202).end();
}));
/** The run's host process calls this when the run reaches a publish block. */
router.post('/workspaces/:id/publications', route((req, res) => {
  const body = req.body as { block?: unknown; visit?: unknown } | null;
  if (!body || typeof body.block !== 'string' || !Number.isInteger(body.visit)) throw new HttpError(400, 'A publish block and the visit number are required.');
  res.status(201).json(publishFromRun(String(req.params.id), body.block, body.visit as number, workOfRun(String(req.params.id))));
}));
router.post('/workspaces/:id/cancel', route((req, res) => { cancelWorkspace(String(req.params.id)); res.status(204).end(); }));
router.get('/', route((req, res) => connected(res, async signal => {
  res.json(await readFactory(req.query.before === undefined ? undefined : Number(req.query.before), signal));
})));
export default router;
