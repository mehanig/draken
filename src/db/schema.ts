import Database from 'better-sqlite3';
import path from 'path';
import { getDataDir } from '../data-dir';
import fs from 'fs';
import { initProcessSchema } from './process-schema';
import { initInboxSchema } from './inbox-schema';
import { oneOf, SYNC_STATUSES } from './statuses';
import { config } from '../config';
import { logFailure } from '../log';
import { workflowLocation } from '../factory/location';

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    const dir = getDataDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    db = new Database(path.join(dir, 'draken.db'));
    // Set mode before SQLite creates WAL/SHM sidecars, which inherit database permissions.
    fs.chmodSync(path.join(dir, 'draken.db'), 0o600);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    let made: ReturnType<typeof initSchema>;
    try { made = initSchema(db); } catch (error) { db.close(); db = null; throw error; }
    // The copies that change removed leave the file as large as before until it is rewritten. This is done once, and a
    // failure (for example too little free disk space) leaves a working database that is only larger than it needs to be.
    // The rewrite goes through the write-ahead file, which would otherwise stay as large as the database was.
    if (made.includes(savedEvidenceOnce)) try { db.exec('VACUUM'); db.pragma('wal_checkpoint(TRUNCATE)'); } catch (error) { logFailure('The database could not be made smaller after the upgrade', {}, error); }
  }
  return db;
}

/** Schema changes in order. A database records how many it has had in SQLite's user_version, and each start runs
 * only the ones it lacks. To change the schema, append a function here; never edit one that has been released. */
const MIGRATIONS: ((database: Database.Database) => void)[] = [
  baseline,
  inboxContext,
  factoryRepositories,
  savedEvidenceOnce,
  repositoryWorktrees,
  workflowStates,
  plans,
  sites,
  siteVersions,
];

/** Returns the changes it made to a database that already held data, so the caller can give freed space back to the disk. */
export function initSchema(database: Database.Database): ((database: Database.Database) => void)[] {
  return database.transaction(() => {
    const version = database.pragma('user_version', { simple: true }) as number;
    if (version > MIGRATIONS.length) throw new Error('This database was written by a newer Draken release. Install that release or a newer one; nothing was changed.');
    for (const migrate of MIGRATIONS.slice(version)) migrate(database);
    if (version !== MIGRATIONS.length) database.pragma(`user_version = ${MIGRATIONS.length}`);
    return version ? MIGRATIONS.slice(version) : [];
  })();
}

/** 1: every table as of 0.18.0. */
function baseline(database: Database.Database): void {
  const fresh = !database.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").get();
  database.exec(`
    CREATE TABLE IF NOT EXISTS sync_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_sessions (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      cwd TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      included INTEGER NOT NULL DEFAULT 1,
      missing INTEGER NOT NULL DEFAULT 0,
      modified_at TEXT NOT NULL,
      file_identity TEXT NOT NULL DEFAULT '',
      byte_offset INTEGER NOT NULL DEFAULT 0,
      boundary_hash TEXT NOT NULL DEFAULT '',
      prefix_hash TEXT NOT NULL DEFAULT '',
      leaf_id TEXT,
      agent TEXT NOT NULL DEFAULT 'pi',
      external_id TEXT,
      scanned_bytes INTEGER NOT NULL DEFAULT -1,
      first_message_at TEXT,
      last_message_at TEXT,
      last_message_preview TEXT NOT NULL DEFAULT '',
      activity_stamp TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS agent_sessions_identity ON agent_sessions(agent,external_id);
    CREATE TABLE IF NOT EXISTS agent_sources(id TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
    INSERT OR IGNORE INTO agent_sources VALUES('pi',1),('codex',0),('claude',0);
    CREATE TABLE IF NOT EXISTS agent_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES agent_sessions(id),
      entry_id TEXT NOT NULL, parent_id TEXT, timestamp TEXT NOT NULL,
      type TEXT NOT NULL, role TEXT NOT NULL, event_key TEXT NOT NULL,
      is_activity INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 0,
      present INTEGER NOT NULL DEFAULT 1, target_id TEXT,
      record_offset INTEGER, record_bytes INTEGER, record_hash TEXT,
      text_length INTEGER NOT NULL DEFAULT 0, replacement_length INTEGER NOT NULL DEFAULT 0,
      effective_length INTEGER NOT NULL DEFAULT 0, effective_id INTEGER,
      normalization INTEGER NOT NULL DEFAULT 2,
      parser_version INTEGER NOT NULL DEFAULT 1,
      UNIQUE(session_id,entry_id)
    );
    CREATE INDEX IF NOT EXISTS agent_entries_pending ON agent_entries(active, is_activity, present);
    CREATE INDEX IF NOT EXISTS agent_entries_event ON agent_entries(event_key);
    CREATE TABLE IF NOT EXISTS syncs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'open' ${oneOf('status', SYNC_STATUSES)},
      created_at TEXT NOT NULL,
      completed_at TEXT,
      briefing TEXT NOT NULL DEFAULT '',
      decisions TEXT NOT NULL DEFAULT '',
      carry_forward TEXT NOT NULL DEFAULT '',
      context_json TEXT NOT NULL DEFAULT '[]',
      memory_json TEXT NOT NULL DEFAULT '[]',
      remaining_count INTEGER NOT NULL DEFAULT 0,
      snapshot_version INTEGER NOT NULL DEFAULT 1,
      snapshot_at TEXT,
      model_config_json TEXT NOT NULL DEFAULT '{}',
      compression_complete INTEGER NOT NULL DEFAULT 0,
      conversation_last_user_at TEXT,
      conversation_ended_at TEXT,
      conversation_before TEXT,
      briefing_coverage_json TEXT
    );
    CREATE TABLE IF NOT EXISTS sync_items (
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      event_key TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      PRIMARY KEY(sync_id, event_key)
    );
    CREATE INDEX IF NOT EXISTS sync_items_event ON sync_items(event_key);
    CREATE TABLE IF NOT EXISTS sync_presentations (
      sync_id INTEGER PRIMARY KEY REFERENCES syncs(id),
      request_id TEXT UNIQUE,
      memory_inputs_json TEXT NOT NULL DEFAULT '[]',
      recap TEXT NOT NULL DEFAULT '',
      recap_hash TEXT NOT NULL DEFAULT '',
      recap_state TEXT NOT NULL DEFAULT 'empty',
      recap_error TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS sync_recap_cache (
      key TEXT PRIMARY KEY,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_coverage (
      event_key TEXT PRIMARY KEY,
      sync_id INTEGER NOT NULL REFERENCES syncs(id)
    );
    CREATE TABLE IF NOT EXISTS summary_cache (
      key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      output_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    -- Complete verified leaf boundaries, independent of snapshot/transport labels.
    -- input_json contains frozen original pointers, not transcript text.
    CREATE TABLE IF NOT EXISTS summary_leaf_inputs (
      key TEXT PRIMARY KEY,
      model TEXT NOT NULL,
      recipe TEXT NOT NULL,
      batch INTEGER NOT NULL,
      input_json TEXT NOT NULL,
      output_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS summary_leaf_inputs_model ON summary_leaf_inputs(model);
    -- Planning context is immutable; extra citation dependencies are not planner inputs.
    CREATE TABLE IF NOT EXISTS summary_planning_context (
      sync_id INTEGER PRIMARY KEY REFERENCES syncs(id), refs_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS summary_leaf_plans (
      identity TEXT PRIMARY KEY, keys_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS summary_replay_attempts (
      identity TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS summary_pending_plans (
      identity TEXT PRIMARY KEY, inputs_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS summary_parent_inputs (
      key TEXT PRIMARY KEY, children_json TEXT NOT NULL, compact INTEGER NOT NULL, label TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sync_tree_nodes (
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      key TEXT NOT NULL,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      children_json TEXT NOT NULL,
      source_count INTEGER NOT NULL,
      error TEXT NOT NULL DEFAULT '',
      last_run_id INTEGER,
      PRIMARY KEY(sync_id, key)
    );
    CREATE TABLE IF NOT EXISTS sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      status TEXT NOT NULL DEFAULT 'running',
      stage TEXT NOT NULL DEFAULT 'Planning',
      summary_model TEXT NOT NULL,
      final_model TEXT NOT NULL,
      invocations INTEGER NOT NULL DEFAULT 0,
      max_invocations INTEGER NOT NULL,
      processed_entries INTEGER NOT NULL DEFAULT 0,
      total_entries INTEGER NOT NULL,
      cache_hits INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      question TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      metrics_json TEXT NOT NULL DEFAULT '[]',
      request_id TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS sync_run_request ON sync_runs(request_id) WHERE request_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS sync_runs_sync ON sync_runs(sync_id, id);
    -- Paid cache preparation has no snapshot, reservation or coverage identity.
    CREATE TABLE IF NOT EXISTS background_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'running',
      stage TEXT NOT NULL DEFAULT 'Planning',
      summary_model TEXT NOT NULL,
      final_model TEXT NOT NULL,
      invocations INTEGER NOT NULL DEFAULT 0,
      max_invocations INTEGER NOT NULL,
      processed_entries INTEGER NOT NULL DEFAULT 0,
      total_entries INTEGER NOT NULL,
      cache_hits INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      completed_at TEXT,
      metrics_json TEXT NOT NULL DEFAULT '[]',
      input_key TEXT NOT NULL,
      source_keys_json TEXT NOT NULL DEFAULT '{}',
      cache_receipt_json TEXT NOT NULL DEFAULT '[]',
      failure_events_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS background_runs_input ON background_runs(input_key, id);
    CREATE TABLE IF NOT EXISTS live_calls (
      id TEXT PRIMARY KEY,
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      status TEXT NOT NULL DEFAULT 'active',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      end_reason TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_live_call ON live_calls(status) WHERE status = 'active';
    CREATE TABLE IF NOT EXISTS live_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      call_id TEXT NOT NULL REFERENCES live_calls(id),
      request_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      text TEXT NOT NULL DEFAULT '',
      sources_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'streaming',
      observed_audio_ms INTEGER NOT NULL DEFAULT 0,
      first_audio_ms INTEGER,
      started_at TEXT NOT NULL,
      UNIQUE(call_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS live_messages_call ON live_messages(call_id, id);
    CREATE TABLE IF NOT EXISTS sync_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  initProcessSchema(database);
  initInboxSchema(database);
  // Automatic preparation is on for a new installation; an existing one keeps what it has.
  if (fresh) database.prepare("INSERT INTO sync_settings(key,value) VALUES ('auto_index','true')").run();
}

/** 2: what a connector knew besides the request, kept with the message. */
function inboxContext(database: Database.Database): void {
  database.exec('ALTER TABLE inbox_messages ADD COLUMN context TEXT');
}

/** 3: the repositories Factory runs in are saved here and set in Settings, and a message can name its repository.
 * An installation that named its repository in the environment until now has it copied in, this once. */
function factoryRepositories(database: Database.Database): void {
  database.exec(`
    CREATE TABLE factory_repositories (path TEXT PRIMARY KEY, remote TEXT NOT NULL, env_file TEXT NOT NULL, script_env_file TEXT NOT NULL);
    ALTER TABLE inbox_messages ADD COLUMN repository TEXT;
  `);
  const before = config.retiredWorkspace, location = before.repository ? workflowLocation(before.repository) : null;
  if (location?.kind === 'repository') database.prepare('INSERT INTO factory_repositories(path,remote,env_file,script_env_file) VALUES (?,?,?,?)')
    .run(location.path, before.remote, before.envFile && path.resolve(before.envFile), before.scriptEnvFile && path.resolve(before.scriptEnvFile));
}

/** 5: the worktree folders that saved repositories had. A worktree is often removed after its change is merged, and
 * history that names its folder is read later. */
function repositoryWorktrees(database: Database.Database): void {
  database.exec('CREATE TABLE repository_worktrees (folder TEXT PRIMARY KEY, repository TEXT NOT NULL)');
}

/** 6: a workflow can be disabled or deleted in Factory (`src/factory/workflow-state.ts`). `listed_workflow_discoveries`
 * are the enabled ones: offered, run and prepared. `known_workflow_discoveries` adds the disabled ones: shown in Factory,
 * and given to learning with the saved workflows. A deleted workflow is in neither. */
function workflowStates(database: Database.Database): void {
  database.exec(`
    CREATE TABLE workflow_states (workflow_id TEXT PRIMARY KEY REFERENCES workflow_discoveries(id),
      state TEXT NOT NULL CHECK(state IN ('disabled','deleted')), changed_at TEXT NOT NULL);
    CREATE VIEW listed_workflow_discoveries AS SELECT d.* FROM active_workflow_discoveries d
      WHERE NOT EXISTS (SELECT 1 FROM workflow_states s WHERE s.workflow_id=d.id);
    CREATE VIEW known_workflow_discoveries AS SELECT d.* FROM active_workflow_discoveries d
      WHERE NOT EXISTS (SELECT 1 FROM workflow_states s WHERE s.workflow_id=d.id AND s.state='deleted');
  `);
}

/** 7: plans (`src/plans/`). A plan is Draken's proposal for one large request; its items are the parts a person approves.
 * An item that was started names its Inbox message; that message's thread and runs are the item's work. `plan_work` lists what
 * making and checking the plan cost: research runs by their run, model calls by their usage. A plan holds text that Draken wrote
 * and history references, never session content. */
function plans(database: Database.Database): void {
  database.exec(`
    CREATE TABLE plans (id INTEGER PRIMARY KEY, request TEXT NOT NULL, repository TEXT NOT NULL, sender TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('researching','ready','failed','stopped')),
      understood TEXT NOT NULL DEFAULT '', not_in_plan_json TEXT NOT NULL DEFAULT '[]', unknown_json TEXT NOT NULL DEFAULT '[]',
      history_json TEXT NOT NULL DEFAULT '[]', agents_file INTEGER NOT NULL DEFAULT 0, problem TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE plan_items (id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES plans(id), key TEXT NOT NULL, position INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('proposed','approved','removed')), body_json TEXT NOT NULL, change TEXT,
      message_id INTEGER REFERENCES inbox_messages(id), UNIQUE(plan_id,key));
    CREATE TABLE plan_work (id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES plans(id),
      kind TEXT NOT NULL CHECK(kind IN ('search','research','check')), item_key TEXT, run_id TEXT, usage_json TEXT, note TEXT, created_at TEXT NOT NULL);
    CREATE INDEX plan_work_plan ON plan_work(plan_id,id);
  `);
}

/** 8: public websites (`src/sites/`). A site belongs to the piece of work that first published it (`owner`): an Inbox message, or
 * a run started outside the Inbox. Only that work publishes to it. Its files are a folder of its name, not in the database. */
function sites(database: Database.Database): void {
  database.exec(`
    CREATE TABLE sites (name TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, online INTEGER NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE site_domains (domain TEXT PRIMARY KEY, site TEXT NOT NULL REFERENCES sites(name));
  `);
}

/** 9: a version of a site that a run hands over waits until the user publishes it. `draft_at` is when a version began to wait,
 * `published_at` when the user last published one; a site that was never published is not shown. */
function siteVersions(database: Database.Database): void {
  database.exec(`
    ALTER TABLE sites ADD COLUMN draft_at TEXT;
    ALTER TABLE sites ADD COLUMN published_at TEXT;
    UPDATE sites SET published_at=updated_at;
    ALTER TABLE sites DROP COLUMN updated_at;
  `);
}

/** 4: a sync's saved item is kept once, however many syncs include it. Until now every sync saved its own copy of each
 * item's pointer and description, which differ between syncs only in the sync's own reference (E12): one row per record
 * per sync. Now `saved_evidence` holds each distinct item once, with its reference left empty, and `sync_item_links` says
 * which syncs include it and under which reference. `sync_items` is a view that puts the two together and returns exactly
 * the text that was saved, so everything that reads it is unchanged; saving goes through the view as well. */
function savedEvidenceOnce(database: Database.Database): void {
  // The saved item with its reference emptied, and back. A reference is a short code (E12, C3), so its quoted form is plain.
  const emptied = `CASE WHEN json_extract(NEW.evidence_json,'$.ref') IS NULL THEN NEW.evidence_json
    ELSE replace(NEW.evidence_json, '"ref":' || json_quote(json_extract(NEW.evidence_json,'$.ref')), '"ref":""') END`;
  const restored = (body: string, ref: string) => `CASE WHEN ${ref} IS NULL THEN ${body} ELSE replace(${body}, '"ref":""', '"ref":' || json_quote(${ref})) END`;
  database.exec(`
    ALTER TABLE sync_items RENAME TO sync_items_per_sync;
    CREATE TABLE saved_evidence (id INTEGER PRIMARY KEY, event_key TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX saved_evidence_event ON saved_evidence(event_key);
    CREATE TABLE sync_item_links (
      id INTEGER PRIMARY KEY,
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      evidence_id INTEGER NOT NULL REFERENCES saved_evidence(id),
      ref TEXT,
      UNIQUE(sync_id, evidence_id)
    );
    CREATE INDEX sync_item_links_evidence ON sync_item_links(evidence_id);
    CREATE VIEW sync_items AS SELECT l.sync_id, e.event_key, ${restored('e.body', 'l.ref')} AS evidence_json, l.id
      FROM sync_item_links l JOIN saved_evidence e ON e.id=l.evidence_id;
    CREATE TRIGGER sync_items_save INSTEAD OF INSERT ON sync_items BEGIN
      SELECT RAISE(ABORT, 'UNIQUE constraint failed: sync_items.sync_id, sync_items.event_key')
        WHERE EXISTS (SELECT 1 FROM sync_item_links WHERE sync_id=NEW.sync_id AND evidence_id IN (SELECT id FROM saved_evidence WHERE event_key=NEW.event_key));
      SELECT RAISE(ABORT, 'A saved item must read back exactly as it was saved')
        WHERE ${restored(`(${emptied})`, `json_extract(NEW.evidence_json,'$.ref')`)} IS NOT NEW.evidence_json;
      INSERT INTO saved_evidence(event_key, body) SELECT NEW.event_key, ${emptied}
        WHERE NOT EXISTS (SELECT 1 FROM saved_evidence WHERE event_key=NEW.event_key AND body=${emptied});
      INSERT INTO sync_item_links(sync_id, evidence_id, ref)
        VALUES (NEW.sync_id, (SELECT id FROM saved_evidence WHERE event_key=NEW.event_key AND body=${emptied}), json_extract(NEW.evidence_json,'$.ref'));
    END;
    INSERT INTO sync_items(sync_id, event_key, evidence_json) SELECT sync_id, event_key, evidence_json FROM sync_items_per_sync ORDER BY rowid;
  `);
  // Each saved row is looked up by its record and then its sync, so the check stays quick however large one sync is.
  const kept = database.prepare(`SELECT (SELECT COUNT(*) FROM sync_items_per_sync) saved,
    (SELECT COUNT(*) FROM sync_items_per_sync b CROSS JOIN saved_evidence e ON e.event_key=b.event_key
      CROSS JOIN sync_item_links l ON l.sync_id=b.sync_id AND l.evidence_id=e.id WHERE ${restored('e.body', 'l.ref')}=b.evidence_json) same`).get() as { saved: number; same: number };
  if (kept.saved !== kept.same) throw new Error('Saved sync items could not be kept exactly. Nothing was changed.');
  database.exec('DROP TABLE sync_items_per_sync');
}

export function closeDb(): void {
  db?.close();
  db = null;
}
