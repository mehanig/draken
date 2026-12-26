import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import https from 'https';
import { randomUUID } from 'crypto';
import { rememberServer } from './server-state';
import { getDataDir } from './data-dir';
import { configureStartupWindow } from './sources/activity-startup';
import { ownServerDirectory } from './server-ownership';
import { activity } from './sync/activity';
import { getDb, closeDb } from './db/schema';
import { saveMissingWorkflowDisplays } from './factory/display-store';
import { authMiddleware, isLoopbackHost, isNoAuthMode, validateAuthConfig } from './auth/middleware';
import authRouter from './routes/auth';
import syncRouter from './routes/sync';
import memoryRouter from './routes/memory';
import factoryRouter from './routes/factory';
import inboxRouter from './routes/inbox';
import { connectorSettings } from './connectors';
import inboxManualRouter from './connectors/inbox-manual';
import inboxWorkflowRouter from './connectors/inbox-workflow';
import inboxPeriodicRouter, { startPeriodic, stopPeriodic } from './connectors/inbox-periodic';
import githubRouter, { startGithub, stopGithub } from './connectors/github';
import { startInbox, stopInbox } from './inbox';
import { startSites, stopSites } from './sites/listener';
import { answerAt } from './sites/store';
import { ensureSiteBuilds, siteBuildsFolder } from './factory/site-builds';
import sitesRouter from './routes/sites';
import { previewRouter } from './sites/preview';
import { ORDERS_NAME, ordersRouter } from './connectors/website';
import plansRouter from './routes/plans';
import { startPlans, stopPlans } from './plans';
import { stopWorkspaces, recordPastRunRevisions } from './factory/workspace';
import { shutdownHistory } from './memory/service';
import { startBackgroundIndexing, stopBackgroundIndexing } from './sync/background';
import voiceRouter from './routes/voice';
import { recoverLiveCalls, shutdownLiveVoice } from './voice/live';
import { recoverInterruptedRuns } from './sync/store';
import { HttpError } from './errors';
import { stopManagerProcesses } from './sync/pi';
import { stopPiChecks } from './pi/runtime';
import { config } from './config';
import { logFailure } from './log';
import type { TrayToServer } from './server-status';

export function createApp(options: { staticDir?: string; instanceId?: string } = {}) {
  const app = express();
  app.locals.drakenInstance = options.instanceId;
  const staticDir = options.staticDir || path.join(__dirname, '../public');
  app.disable('x-powered-by');
  // A written workflow arrives with the scripts its blocks run.
  app.use('/api/factory/workflows', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '32kb' }));
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.headers.host) return res.status(403).json({ error: 'Cross-origin requests are not allowed' });
      } catch { return res.status(403).json({ error: 'Invalid origin' }); }
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ error: 'Cross-site requests are not allowed' });
    if (isNoAuthMode()) {
      const hostname = (req.headers.host || '').replace(/:\d+$/, '');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return res.status(403).json({ error: 'Local mode requires a loopback host' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return next();
  });
  app.use('/api/auth', authRouter);
  app.use('/api/voice', authMiddleware, voiceRouter);
  app.use('/api/memory', authMiddleware, memoryRouter);
  app.use('/api/factory', authMiddleware, factoryRouter);
  app.use('/api/inbox', authMiddleware, inboxRouter);
  app.use('/api/plans', authMiddleware, plansRouter);
  app.use('/api/sites', authMiddleware, sitesRouter);
  app.get('/api/connectors', authMiddleware, (_req, res) => res.json(connectorSettings()));
  app.use('/api/connectors/inbox-manual', authMiddleware, inboxManualRouter);
  app.use('/api/connectors/github', authMiddleware, githubRouter);
  app.use('/api/connectors/inbox-workflow', authMiddleware, inboxWorkflowRouter);
  app.use('/api/connectors/inbox-periodic', authMiddleware, inboxPeriodicRouter);
  app.use('/api', authMiddleware, syncRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found' }));
  app.use('/site-preview', previewRouter());
  app.use(express.static(staticDir));
  app.get('*', (_req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    // Express's own body-parser errors carry a status; anything else unexpected is a 500.
    const parser = (error as { status?: unknown } | null)?.status;
    const status = error instanceof HttpError ? error.status : parser === 400 || parser === 413 ? parser : 500;
    if (status === 500) logFailure('Draken request failed', { method: req.method, path: req.path }, error);
    res.status(status).json({ error: status === 500 || !(error instanceof Error) ? 'Internal error. See the local server log.' : error.message });
  });
  return app;
}

export function startServer(trayOwned = false, options: { historyDays?: number | null; yes?: boolean } = {}): void {
  if (trayOwned && (!process.send || !process.connected)) throw new Error('The tray launcher disconnected. No server was started.');
  validateAuthConfig();
  const hosts = config.hosts;
  const port = config.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DRAKEN_PORT must be between 1 and 65535');
  if (isNoAuthMode() && !hosts.every(isLoopbackHost)) {
    throw new Error('No-auth mode may only bind to loopback. Configure authentication before exposing Draken.');
  }
  const httpsPort = config.httpsPort;
  if (!Number.isInteger(httpsPort) || httpsPort < 0 || httpsPort > 65535 || (httpsPort !== 0 && httpsPort === port)) throw new Error('DRAKEN_HTTPS_PORT must be a different valid port');
  const tls = httpsPort ? { cert: fs.readFileSync(config.tlsCert || ''), key: fs.readFileSync(config.tlsKey || '') } : null;
  let ready = false, listening = 0, stopping = false;
  let releaseDirectory: (() => void) | undefined;
  const instanceId = randomUUID();
  const app = express();
  app.use((_req, res, next) => ready ? next() : res.status(503).json({ error: 'Draken is starting or stopping.' }));
  app.use(createApp({ instanceId }));
  const bound = async () => {
    if (++listening !== hosts.length * (tls ? 2 : 1) || stopping) return;
    try {
      releaseDirectory = ownServerDirectory(getDataDir());
      const db = getDb();
      saveMissingWorkflowDisplays();
      if (options.historyDays !== undefined) await configureStartupWindow(db, options.historyDays, options.yes);
      if (stopping) return;
      recoverInterruptedRuns(); recoverLiveCalls(); recordPastRunRevisions();
      const httpAddress = servers[0].address(), secureAddress = secureServers[0]?.address();
      if (!httpAddress || typeof httpAddress === 'string' || typeof secureAddress === 'string') throw new Error('Cannot record the listening address');
      const target = rememberServer(instanceId, httpAddress, secureAddress || undefined);
      ready = true;
      if (trayOwned) process.send!({ type: 'draken-ready', target }, error => { if (error) shutdown(1); });
      const display = hosts.map(host => host.includes(':') && !host.startsWith('[') ? `[${host}]` : host);
      console.log(`Draken sync running at ${display.map(host => `http://${host}:${port}`).join(', ')}`);
      if (tls) console.log(`Draken voice page: ${display.map(host => `https://${host}:${httpsPort}`).join(', ')}`);
      console.log((trayOwned ? 'Managed by Draken tray. Use its menu to stop the server; closing the browser does not.\n' : 'Keep this terminal open. Ctrl+C stops the server; closing the browser does not.\n') + 'First use / missing pi: draken setup → draken login (inside pi, type /login, then /quit).\nAlready have pi? Keep your configured installation; draken doctor checks summary setup.\nVoice: draken voice setup → draken voice login (separate ChatGPT sign-in).\nUse the same server user and environment for these commands. Select history in Settings → Agents & sessions, then Sync with Draken.\nCheck server connectivity with draken status. No startup login, model download, provider call or microphone capture is performed.');
      startBackgroundIndexing();
      void startInbox().then(() => { startPeriodic(); startGithub(); startPlans(); answerAt(ORDERS_NAME, ordersRouter()); startSites();
        if (config.sitesPort) void ensureSiteBuilds().catch(error => logFailure('The folder for building websites could not be made', { folder: siteBuildsFolder() }, error)); }).catch(error => logFailure('Inbox could not resume', {}, error));
    } catch (error) { console.error(error instanceof Error ? error.message : 'Draken startup failed'); shutdown(1); }
  };
  const secureServers = tls ? hosts.map(host => https.createServer(tls, app).listen(httpsPort, host, bound)) : [];
  const servers = hosts.map(host => app.listen(port, host, bound));
  const shutdown = (code = 0) => {
    if (stopping) return; stopping = true; ready = false;
    stopPeriodic(); stopGithub(); stopSites(); stopPlans(); stopInbox();
    const activityStopped = activity.shutdown();
    // SQLite ownership alone does not keep Node's event loop alive.
    const keepAlive = setInterval(() => {}, 60_000);
    let reported = false;
    const unconfirmed = () => {
      if (!reported) console.error('Shutdown is unconfirmed. This process retains data-directory ownership; no replacement server may start. Inspect the owned resources before forcing termination.');
      reported = true; process.exitCode = 1;
    };
    const deadline = setTimeout(unconfirmed, 6500);
    const closed = [...servers, ...secureServers].map(listener => new Promise<void>(resolve => listener.close(() => resolve())));
    void Promise.allSettled([...closed, activityStopped, stopBackgroundIndexing(),
      stopWorkspaces(), stopManagerProcesses(), shutdownHistory(), shutdownLiveVoice(), stopPiChecks()]).then(results => {
      if (results.some(result => result.status === 'rejected')) { unconfirmed(); return; }
      try { closeDb(); releaseDirectory?.(); }
      catch { unconfirmed(); return; }
      clearTimeout(deadline); clearInterval(keepAlive); process.exit(code);
    });
  };
  const failed = (error: NodeJS.ErrnoException) => {
    console.error(error.code === 'EADDRINUSE' ? 'Draken could not bind: a configured port is already in use. Run draken status; do not start a second server.' : `Draken could not listen (${error.code || 'unknown error'}). Check the bind address, ports and server log.`);
    shutdown(1);
  };
  for (const listener of [...servers, ...secureServers]) listener.once('error', failed);
  if (trayOwned) {
    process.on('message', (received: unknown) => {
      const message = received as TrayToServer | null;
      if (message?.type === 'draken-shutdown' && message.instance === instanceId) shutdown();
    });
    process.once('disconnect', () => shutdown());
  }
  process.once('SIGINT', () => shutdown());
  process.once('SIGTERM', () => shutdown());
}

if (require.main === module) {
  try { startServer(); }
  catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
