import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { config } from '../config';
import { HttpError } from '../errors';
import { logFailure } from '../log';
import { ordersRouter } from '../connectors/website';
import { nameAt, ORDERS_NAME, sitesDir } from './publish';

/** Public websites. Each folder in the sites folder is one site, shown at DRAKEN_SITES_ADDRESS with the
 * folder's name for *. They have a listener of their own, on this machine only, for a tunnel to point at: it serves these folders and
 * takes website orders at the name `orders`. It answers no other host and has no route to Draken's pages, API or other files. */
export function createSitesApp() {
  const app = express(), orders = ordersRouter(), files = new Map<string, express.Handler>();
  app.disable('x-powered-by');
  app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
  app.use((req, res, next) => {
    const name = nameAt((req.headers.host || '').toLowerCase().replace(/:\d+$/, '')), root = path.join(sitesDir(), name);
    if (name === ORDERS_NAME) { orders(req, res, next); return; }
    if (!name || !fs.existsSync(root)) return next();
    let serve = files.get(root);
    // Browsers keep files but ask whether they changed, so a new version shows at once.
    if (!serve) files.set(root, serve = express.static(root, { setHeaders: response => { response.setHeader('Cache-Control', 'no-cache'); } }));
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
  listener = createSitesApp().listen(config.sitesPort, '127.0.0.1', () => console.log(`Public sites at http://127.0.0.1:${config.sitesPort} for ${config.sitesAddress}`));
  // Draken itself goes on without the public pages.
  listener.once('error', error => logFailure('Public sites could not be served', { port: config.sitesPort }, error));
}
export function stopSites(): void { listener?.close(); listener?.closeAllConnections(); listener = undefined; }
