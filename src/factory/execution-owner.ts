import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from '../data-dir';
import { HttpError } from '../errors';
const owners = new Set<string>();
/** Shown when no place is free; the Inbox keeps a message queued on it. */
export const NO_FREE_PLACE = 'All run places are in use.';
/** A run start takes one of `limit` places. Runs in progress, and runs that ended without a confirmed cleanup, hold one place each. */
export function claimFactoryExecution(id: string, limit: number): () => void {
  let held = owners.size;
  for (const folder of ['factory-runs', 'factory-workspaces']) {
    const root = path.join(getDataDir(), folder); if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root).filter(name => /^[a-f0-9-]{36}$/.test(name) && !owners.has(name))) {
      const dir = path.join(root, entry), result = path.join(dir, 'work/result.json');
      if (!fs.existsSync(path.join(dir, 'request.json'))) continue;
      if (fs.existsSync(result)) {
        let status: unknown; try { status = JSON.parse(fs.readFileSync(result, 'utf8')).status; } catch { /* an unreadable result counts as a run still held */ }
        if (!['completed', 'blocked', 'failed', 'cancelled'].includes(String(status))) held++;
        continue;
      }
      const exit = fs.existsSync(path.join(dir, 'exit.json'));
      const resources = fs.existsSync(path.join(dir, 'work/resources.json')) || fs.existsSync(path.join(dir, 'work/claim.json'));
      let cleaned = false;
      try { cleaned = JSON.parse(fs.readFileSync(path.join(dir, 'work/cleanup.json'), 'utf8')).completed === true; } catch { /* an unreadable cleanup record counts as not cleaned */ }
      if (!exit || (resources && !cleaned)) held++;
    }
  }
  if (held >= limit) throw new HttpError(409, NO_FREE_PLACE);
  owners.add(id); return () => { owners.delete(id); };
}
