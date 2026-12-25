import { Router } from 'express';
import { route } from './http';
import { config } from '../config';
import { deleteSite, discardWaiting, publishWaiting } from '../sites/publish';
import { previewPath } from '../sites/preview';
import { addDomain, listSites, removeDomain, setOnline, setSitesAddress, sitesAddress } from '../sites/store';
import type { SitesPage } from '../sites/types';

/** Settings → Sites. */
const router = Router();
router.get('/', route((_req, res) => { res.json({ port: config.sitesPort, address: sitesAddress(), sites: listSites() } satisfies SitesPage); }));
router.put('/address', route((req, res) => { setSitesAddress(req.body?.address); res.status(204).end(); }));
router.put('/:name', route((req, res) => { setOnline(String(req.params.name), req.body?.online); res.status(204).end(); }));
router.delete('/:name', route((req, res) => { deleteSite(String(req.params.name)); res.status(204).end(); }));
router.post('/:name/preview', route((req, res) => { res.json({ path: previewPath(String(req.params.name)) }); }));
router.post('/:name/publish', route((req, res) => { publishWaiting(String(req.params.name)); res.status(204).end(); }));
router.post('/:name/discard', route((req, res) => { discardWaiting(String(req.params.name)); res.status(204).end(); }));
router.post('/:name/domains', route((req, res) => { addDomain(String(req.params.name), req.body?.domain); res.status(204).end(); }));
router.delete('/:name/domains/:domain', route((req, res) => { removeDomain(String(req.params.name), String(req.params.domain)); res.status(204).end(); }));
export default router;
