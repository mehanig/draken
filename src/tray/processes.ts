import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import type { ServerTarget, ServerToTray } from '../server-status';
import type { OwnedServer } from './controller';

export function launchServer(logPath: string): OwnedServer {
  const child = spawn(process.execPath, [path.join(__dirname, '../cli.js'), '--tray-server'], {
    env: process.env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
  });
  let target: ServerTarget | undefined, done = false, stopped: Promise<boolean> | undefined;
  let readyResolve: (target: ServerTarget) => void, readyReject: (error: Error) => void;
  const ready = new Promise<ServerTarget>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  let tail = Buffer.alloc(0);
  const log = (part: Buffer) => {
    tail = Buffer.concat([tail, part]).subarray(-64 * 1024);
    let fd: number | undefined;
    try {
      if (fs.existsSync(logPath) && fs.lstatSync(logPath).isSymbolicLink()) return;
      fd = fs.openSync(logPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW || 0), 0o600);
      fs.fchmodSync(fd, 0o600); fs.writeFileSync(fd, tail);
    } catch { /* failing to save the server's output tail must not stop the server */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  };
  child.stdout!.on('data', log); child.stderr!.on('data', log);
  const timer = setTimeout(() => readyReject(new Error('Server startup timed out')), 15_000);
  child.on('message', (received: unknown) => {
    const message = received as ServerToTray | null;
    if (message?.type !== 'draken-ready' || target) return;
    try {
      const { instance, url, open } = message.target || {};
      if (typeof instance !== 'string' || !/^[a-f0-9-]{36}$/.test(instance)) throw new Error('Invalid instance');
      if (typeof url !== 'string' || typeof open !== 'string') throw new Error('Invalid address');
      for (const address of [url, open]) {
        const parsed = new URL(address);
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== address) throw new Error('Invalid address');
      }
      const ready = { url, open, instance }; target = ready;
      clearTimeout(timer); readyResolve(ready);
    } catch { readyReject(new Error('Invalid server readiness message')); }
  });
  const exited = new Promise<void>(resolve => {
    const finish = () => { if (done) return; done = true; clearTimeout(timer); readyReject(new Error('Server exited')); resolve(); };
    child.once('error', finish); child.once('exit', finish);
  });
  return { ready, exited, stop() {
    if (done) return Promise.resolve(true);
    if (stopped) return stopped;
    stopped = (async () => {
      // IPC is private to this child. Windows kill(SIGTERM) is not graceful.
      if (child.connected) child.send({ type: 'draken-shutdown', instance: target?.instance }, () => {});
      if (child.connected) child.disconnect();
      let deadline: NodeJS.Timeout | undefined;
      const result = await Promise.race([exited.then(() => true), new Promise<boolean>(resolve => { deadline = setTimeout(() => resolve(false), 10_000); })]);
      clearTimeout(deadline); return result;
    })().finally(() => { stopped = undefined; });
    return stopped;
  } };
}

/** Open a fixed, validated HTTP origin without shell interpolation. No tokens in URLs. */
export function openBrowser(url: string, platform = process.platform): Promise<void> {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== url || /[\r\n"<>|]/.test(url)) return Promise.reject(new Error('Invalid browser URL'));
  const command = platform === 'darwin' ? '/usr/bin/open' : path.join(process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows', 'System32', 'rundll32.exe');
  const args = platform === 'darwin' ? [url] : ['url.dll,FileProtocolHandler', url];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { shell: false, windowsHide: true, stdio: 'ignore' });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Browser launch timed out')); }, 5000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', code => { clearTimeout(timeout); code === 0 ? resolve() : reject(new Error('Could not open browser')); });
  });
}
