import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { config } from '../config';
import { HttpError } from '../errors';
import { logFailure } from '../log';
import { sitesDir } from './publish';
import { hostTarget } from './store';

/** Public websites have a listener of their own, on this machine only, for a tunnel or proxy to point at. It answers the hosts saved
 * on the Sites page (a site's name at the shared address, or a site's own domain) with that site's files and nothing else. It has
 * no route to Draken's pages, API or other files. Every site is its own host, so a browser keeps the sites apart. */
export function createSitesApp() {
  const app = express(), files = new Map<string, express.Handler>();
  app.disable('x-powered-by');
  app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  app.use((req, res, next) => {
    const target = hostTarget((req.headers.host || '').toLowerCase().replace(/:\d+$/, ''));
    if (typeof target === 'function') { target(req, res, next); return; }
    if (!target) return next();
    let serve = files.get(target);
    // Browsers keep files but ask whether they changed, so a new version shows at once. `private` is for a proxy in front:
    // Cloudflare replaces a bare `no-cache` on styles, scripts and pictures with four hours, and a page then shows its new
    // text with its old styles. It leaves `private` as it is.
    if (!serve) files.set(target, serve = express.static(path.join(sitesDir(), target), { setHeaders: response => { response.setHeader('Cache-Control', 'private, no-cache'); } }));
    serve(req, res, next);
  });
  app.use((_req, res) => { res.status(404).type('text/plain').send('There is nothing at this address.'); });
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const parser = (error as { status?: unknown } | null)?.status;
    const status = error instanceof HttpError ? error.status : typeof parser === 'number' && parser >= 400 && parser < 500 ? parser : 500;
    if (status === 500) logFailure('A public page or order failed', {}, error);
    res.status(status).end();
  });
  return app;
}
let listener: http.Server | undefined;
export function startSites(): void {
  if (!config.sitesPort) return;
  listener = createSitesApp().listen(config.sitesPort, '127.0.0.1', () => console.log(`Public sites at http://127.0.0.1:${config.sitesPort}`));
  // Draken itself goes on without the public pages.
  listener.once('error', error => logFailure('Public sites could not be served', { port: config.sitesPort }, error));
}
export function stopSites(): void { listener?.close(); listener?.closeAllConnections(); listener = undefined; }
