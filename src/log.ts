import fs from 'fs';
import path from 'path';
import { getDataDir } from './data-dir';

const LIMIT_BYTES = 1024 * 1024;
/** Report a failure on the terminal and append it as one JSON line to errors.jsonl in the data directory, with
 * whatever identifies the affected request, run or message. Past 1 MiB the file is renamed to errors.jsonl.1,
 * replacing the previous one, and a new file starts. */
export function logFailure(message: string, fields: Record<string, string | number | null | undefined> = {}, error?: unknown): void {
  const detail = error === undefined ? '' : error instanceof Error ? error.message : String(error);
  console.error(detail ? `${message}: ${detail}` : message);
  try {
    const file = path.join(getDataDir(), 'errors.jsonl');
    try { if (fs.statSync(file).size > LIMIT_BYTES) fs.renameSync(file, `${file}.1`); } catch { /* there is no log file yet */ }
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), message, ...fields, ...(detail ? { error: detail } : {}) }) + '\n', { mode: 0o600 });
  } catch { /* the terminal message above still reports the failure */ }
}
