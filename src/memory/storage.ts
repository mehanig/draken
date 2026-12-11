import type Database from 'better-sqlite3';
import { EMBEDDING_DIMENSIONS } from './embedding-contract';

export const HISTORY_STORAGE_VERSION = 'history-index-v4-records-once';
/** The version before: it also held one record for every item of every sync, copies of the session records. */
const WITH_SYNC_ITEM_RECORDS = 'history-index-v3-contentless';

/** Create the search index tables, or accept an index this version already made. The index holds attribution,
 * passage hashes, vectors and word postings; never passage text. A different embedding model empties it.
 * Returns true when it removed the previous version's per-sync records, so the caller can give the space back to the disk. */
export function initHistoryStorage(db: Database.Database, fingerprint: string): boolean {
  const version = HISTORY_STORAGE_VERSION;
  db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const get = db.prepare('SELECT value FROM meta WHERE key=?');
  const prior = (get.get('schema') as { value: string } | undefined)?.value, model = (get.get('model') as { value: string } | undefined)?.value;
  if (prior === version && model === fingerprint) return false;
  if (prior === WITH_SYNC_ITEM_RECORDS) {
    // Session records, their passages and vectors stay as they are; a passage only the removed records used goes with them.
    db.transaction(() => {
      db.exec(`DELETE FROM records WHERE json_extract(json,'$.kind')='snapshot'; DELETE FROM passages WHERE id NOT IN (SELECT passage_id FROM chunk_links)`);
      db.prepare("UPDATE meta SET value=? WHERE key='schema'").run(version);
    })();
    if (model === fingerprint) return true;
  }
  else if ((prior && prior !== version) || (!prior && db.prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('records','chunks','vectors','passages')").get())) throw new Error('Unknown history storage version; existing data was not reset');
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS records(ref TEXT PRIMARY KEY,json TEXT NOT NULL,session_id TEXT,sync_id INTEGER,at TEXT,group_id TEXT NOT NULL,position INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS records_group ON records(group_id,at,position);
      CREATE TABLE IF NOT EXISTS passages(id INTEGER PRIMARY KEY AUTOINCREMENT,hash TEXT NOT NULL UNIQUE,embedded INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS chunk_links(id INTEGER PRIMARY KEY AUTOINCREMENT,ref TEXT NOT NULL REFERENCES records(ref) ON DELETE CASCADE,offset INTEGER NOT NULL,passage_id INTEGER NOT NULL REFERENCES passages(id));
      CREATE INDEX IF NOT EXISTS links_ref ON chunk_links(ref);
      CREATE INDEX IF NOT EXISTS links_passage ON chunk_links(passage_id);
      CREATE INDEX IF NOT EXISTS passages_incomplete ON passages(id) WHERE embedded=0;
      CREATE VIRTUAL TABLE IF NOT EXISTS passage_vectors USING vec0(embedding float[${EMBEDDING_DIMENSIONS}] distance_metric=cosine);
      CREATE VIEW IF NOT EXISTS chunks AS SELECT c.id,c.ref,c.offset,p.hash,p.embedded FROM chunk_links c JOIN passages p ON p.id=c.passage_id;
      CREATE VIEW IF NOT EXISTS embedding_cache AS SELECT p.hash,v.embedding FROM passages p JOIN passage_vectors v ON v.rowid=p.id;
      CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(body,content='',contentless_delete=1);
      CREATE TRIGGER IF NOT EXISTS links_delete AFTER DELETE ON chunk_links BEGIN DELETE FROM words WHERE rowid=old.id; END;
      CREATE TRIGGER IF NOT EXISTS passage_delete AFTER DELETE ON passages BEGIN DELETE FROM passage_vectors WHERE rowid=old.id; END;
    `);
    if (model && model !== fingerprint) db.exec('DELETE FROM records; DELETE FROM passages');
    const metadata = db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE meta.value!=excluded.value');
    metadata.run('schema', version); metadata.run('model', fingerprint);
  })();
  return prior === WITH_SYNC_ITEM_RECORDS;
}
