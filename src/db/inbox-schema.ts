import type Database from 'better-sqlite3';

/** Inbox messages from connectors, and each message's thread. Run progress stays in the run folders. */
export function initInboxSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS inbox_messages (
      id INTEGER PRIMARY KEY,
      connector TEXT NOT NULL,
      source_ref TEXT NOT NULL,
      sender TEXT NOT NULL,
      title TEXT,
      request TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('new','selecting','needs_reply','needs_workflow','cannot_start','declined','queued','running',
        'completed','blocked','failed','cancelled','interrupted')),
      workflow_id TEXT,
      workflow_name TEXT,
      run_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(connector,source_ref)
    );
    CREATE INDEX IF NOT EXISTS inbox_messages_updated ON inbox_messages(updated_at,id);
    CREATE TABLE IF NOT EXISTS inbox_events (
      id INTEGER PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES inbox_messages(id),
      author TEXT NOT NULL CHECK(author IN ('user','factory')),
      kind TEXT NOT NULL CHECK(kind IN ('reply','question','declined','no_workflow','cannot_start','selected','queued','started',
        'finished','failed','interrupted','cancelled')),
      text TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      usage_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS inbox_events_message ON inbox_events(message_id,id);
    -- Messages that repeat. The Periodic connector delivers each due one to the Inbox as a new message.
    CREATE TABLE IF NOT EXISTS inbox_periodic (
      id INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      sender TEXT NOT NULL,
      title TEXT,
      request TEXT NOT NULL,
      every_minutes INTEGER NOT NULL CHECK(every_minutes >= 10),
      active INTEGER NOT NULL DEFAULT 1,
      next_at TEXT NOT NULL,
      last_message_id INTEGER REFERENCES inbox_messages(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS inbox_periodic_due ON inbox_periodic(active,next_at);
  `);
}
