import { Router } from 'express';
import { route } from './http';
import { HttpError } from '../errors';
import { approve, approveAll, editItem, startAgain, listPlans, moveItem, planImage, readPlan, removeItem, requestPlan, resumePlan, reviseItem, stopPlan } from '../plans';
import type { AuthenticatedRequest } from '../auth/middleware';

const router = Router();
const id = (value: string) => { const n = Number(value); if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'Invalid plan ID.'); return n; };
const key = (value: unknown) => String(value);
router.get('/', route((_req, res) => { res.json(listPlans()); }));
router.post('/', route(async (req, res) => {
  const body = req.body as { request?: unknown; repository?: unknown } | null, request = typeof body?.request === 'string' ? body.request.trim() : '';
  if (!request || request.length > 20000) throw new HttpError(400, 'Write what the plan is for (at most 20,000 characters).');
  if (body?.repository !== undefined && typeof body.repository !== 'string') throw new HttpError(400, 'The repository is its folder.');
  res.status(201).json(await requestPlan(request, body?.repository as string | undefined, (req as AuthenticatedRequest).user?.username || 'local'));
}));
router.get('/:id', route(async (req, res) => { res.json(await readPlan(id(String(req.params.id)))); }));
router.get('/:id/images/:name', route((req, res) => { res.sendFile(planImage(id(String(req.params.id)), String(req.params.name)), { headers: { 'Cache-Control': 'private, max-age=31536000, immutable' } }); }));
router.post('/:id/approve', route((req, res) => { approveAll(id(String(req.params.id))); res.status(204).end(); }));
router.post('/:id/stop', route((req, res) => { stopPlan(id(String(req.params.id))); res.status(204).end(); }));
router.post('/:id/resume', route(async (req, res) => { await resumePlan(id(String(req.params.id))); res.status(204).end(); }));
router.post('/:id/items/:key/approve', route((req, res) => { approve(id(String(req.params.id)), key(req.params.key)); res.status(204).end(); }));
router.post('/:id/items/:key/restart', route((req, res) => { startAgain(id(String(req.params.id)), key(req.params.key)); res.status(204).end(); }));
router.post('/:id/items/:key/remove', route((req, res) => { removeItem(id(String(req.params.id)), key(req.params.key)); res.status(204).end(); }));
router.post('/:id/items/:key/edit', route(async (req, res) => { await editItem(id(String(req.params.id)), key(req.params.key), req.body); res.status(204).end(); }));
router.post('/:id/items/:key/move', route(async (req, res) => {
  const before = req.body?.before;
  if (before !== undefined && typeof before !== 'string') throw new HttpError(400, 'Name the item to move before, or nothing to move to the end.');
  await moveItem(id(String(req.params.id)), key(req.params.key), before); res.status(204).end();
}));
router.post('/:id/items/:key/note', route(async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 20000) throw new HttpError(400, 'Write the note (at most 20,000 characters).');
  await reviseItem(id(String(req.params.id)), key(req.params.key), text); res.status(204).end();
}));
export default router;
