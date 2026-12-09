import { Router } from 'express';
import { route, connected } from './http';
import { readFactory } from '../factory/service';
import { readWorkspaces, readRuns, readRun, saveExecutionSettings, startWorkspace, cancelWorkspace, workspaceLog, runScript } from '../factory/workspace';
import { prepareWorkflowEnrichment } from '../sync/summary-preparation';
import { requestGraphRebuild, savedScript } from '../factory/graph-store';
import { saveWrittenWorkflow } from '../factory/written-workflow';
const router = Router();
router.post('/workflows', route((req, res) => { const saved = saveWrittenWorkflow(req.body?.dot, req.body?.scripts ?? {}); res.status(saved.created ? 201 : 200).json(saved); }));
router.post('/:id/enrichment', route((req, res) => connected(res, async signal => {
  res.json(await prepareWorkflowEnrichment(String(req.params.id), req.body, signal));
})));
router.get('/:id/scripts/:name', route((req, res) => { res.json(savedScript(String(req.params.id), String(req.params.name))); }));
router.post('/:id/graph/rebuild', route((req, res) => { requestGraphRebuild(String(req.params.id)); res.status(204).end(); }));
router.post('/workspaces/settings', route((req, res) => { saveExecutionSettings(req.body); res.status(204).end(); }));
router.get('/workspaces', route(async (_req, res) => { res.json(await readWorkspaces()); }));
router.get('/workspaces/runs', route(async (req, res) => { res.json(await readRuns(req.query.before === undefined ? undefined : String(req.query.before))); }));
router.get('/workspaces/:id', route(async (req, res) => { res.json(await readRun(String(req.params.id))); }));
router.get('/workspaces/:id/scripts/:folder/:name', route((req, res) => { res.json(runScript(String(req.params.id), `${String(req.params.folder)}/${String(req.params.name)}`)); }));
router.get('/workspaces/:id/log', route(async (req, res) => { res.json(await workspaceLog(String(req.params.id))); }));
router.post('/workspaces', route(async (req, res) => { res.status(202).json(await startWorkspace(req.body, req.headers.authorization?.replace(/^Bearer /, '') || '')); }));
router.post('/workspaces/:id/cancel', route((req, res) => { cancelWorkspace(String(req.params.id)); res.status(204).end(); }));
router.get('/', route((req, res) => connected(res, async signal => {
  res.json(await readFactory(req.query.before === undefined ? undefined : Number(req.query.before), signal));
})));
export default router;
