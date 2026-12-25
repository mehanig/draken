import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import express, { Router } from 'express';
import { draftDir, sitesDir } from './publish';
import { existing, waits } from './store';

/** The user looks at a site before publishing it. A browser tab cannot send the dashboard's sign-in, so the signed-in user asks for
 * an address that holds a random key, good for 7 days or until the server restarts, whichever comes first. The pages are shown from Draken's own address, and
 * a site's scripts were written from a stranger's order: every answer tells the browser to treat the page as a foreign one
 * (`sandbox`), so its scripts cannot read the dashboard's sign-in or call Draken's API as the user. */
const WEEK = 7 * 24 * 3_600_000, keys = new Map<string, { name: string; until: number }>();

/** The address at which the signed-in user sees the site: the version that waits, or the published one when none waits. */
export function previewPath(name: string): string {
  existing(name);
  const now = Date.now(), key = randomBytes(24).toString('base64url');
  for (const [old, entry] of keys) if (entry.until <= now) keys.delete(old);
  keys.set(key, { name, until: now + WEEK });
  return `/site-preview/${key}/`;
}
export function previewRouter(): Router {
  const router = Router();
  router.use('/:key', (req, res) => {
    const entry = keys.get(String(req.params.key));
    if (!entry || entry.until <= Date.now()) { res.status(404).type('text/plain').send('This preview has ended. Open it again from Settings → Sites.'); return; }
    const root = waits(entry.name) ? draftDir(entry.name) : path.join(sitesDir(), entry.name);
    if (!fs.existsSync(root)) { res.status(404).type('text/plain').send('This site has no files.'); return; }
    // A sandboxed page has no address of its own, so its own scripts and fonts are let through by name; the key is kept out of
    // what it tells other websites.
    res.set({ 'Content-Security-Policy': 'sandbox allow-scripts allow-forms', 'Access-Control-Allow-Origin': '*', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    express.static(root)(req, res, () => { res.status(404).type('text/plain').send('There is nothing at this address.'); });
  });
  return router;
}
