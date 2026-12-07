import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { HistoryIndex } from './index';
import { EmbeddingPool } from './embedding-pool';
import { historyUpdate, type ReportHistory } from './types';
import { sourceRoots } from '../sources/registry';

process.umask(0o077);
const directory = process.argv[2];
if (!process.send || !directory || !path.isAbsolute(directory) || !process.argv[3]) process.exit(1);
const roots = sourceRoots(JSON.parse(process.argv[3]));
const folder = path.join(directory, 'memory');
fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
const source = new Database(path.join(directory, 'draken.db'), { readonly: true, fileMustExist: true });
source.pragma('query_only = ON'); source.pragma('busy_timeout = 5000');
const file = path.join(folder, 'index.sqlite'), db = new Database(file);
fs.chmodSync(file, 0o600);
const model = new EmbeddingPool(path.join(folder, 'model'));
const index = new HistoryIndex(db, source, model, roots);
let busy = false;
process.on('message', async (message: any) => {
  if (busy || !message || !Number.isSafeInteger(message.id)) return;
  busy = true;
  try {
    let lastSent = 0, stage = '';
    const report: ReportHistory = progress => {
      const now = Date.now();
      if (progress.stage !== stage || now - lastSent >= 250 || (progress.total > 0 && progress.completed === progress.total)) {
        stage = progress.stage; lastSent = now;
        process.send?.({ id: message.id, progress });
      }
    };
    let value;
    if (message.method === 'prepare') { await index.prepare({ before: message.before }, report, true); value = null; }
    else if (message.method === 'search') value = await index.search(message.query, report);
    else if (message.method === 'search-prepared') value = await index.search(message.query, report, true);
    else if (message.method === 'read' || message.method === 'read-prepared') { report(historyUpdate('reading')); value = index.read(message.ref, message.offset, message.method === 'read-prepared' ? message.before : undefined); }
    else if (message.method === 'embed' && Array.isArray(message.texts) && message.texts.length <= 200) {
      // Short texts for other features (workflow blocks, repository facts), embedded with the history model.
      const vectors: Float32Array[] = [];
      for (let i = 0; i < message.texts.length; i += 8) {
        const chunk = message.texts.slice(i, i + 8).map((text: unknown) => String(text).slice(0, 16000));
        if (message.query) for (const text of chunk) vectors.push(await model.embed(text, true)); else vectors.push(...await model.embedMany(chunk));
      }
      value = vectors.map(vector => Array.from(vector));
    }
    else throw new Error('Unknown history operation');
    process.send?.({ id: message.id, value });
  } catch {
    process.send?.({ id: message.id, error: true });
  } finally { busy = false; }
});
async function close() {
  try { await model.close(); db.close(); source.close(); } finally { process.exit(0); }
}
process.once('SIGTERM', close);
process.once('disconnect', close);
