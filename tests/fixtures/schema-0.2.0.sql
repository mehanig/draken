CREATE TABLE sync_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
CREATE TABLE agent_sessions (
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
      leaf_id TEXT
    , agent TEXT NOT NULL DEFAULT 'pi', external_id TEXT);
CREATE TABLE syncs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'completed', 'discarded')),
      created_at TEXT NOT NULL,
      completed_at TEXT,
      briefing TEXT NOT NULL DEFAULT '',
      decisions TEXT NOT NULL DEFAULT '',
      carry_forward TEXT NOT NULL DEFAULT '',
      context_json TEXT NOT NULL DEFAULT '[]',
      memory_json TEXT NOT NULL DEFAULT '[]',
      remaining_count INTEGER NOT NULL DEFAULT 0
    , snapshot_version INTEGER NOT NULL DEFAULT 1, snapshot_at TEXT, model_config_json TEXT NOT NULL DEFAULT '{}', compression_complete INTEGER NOT NULL DEFAULT 0);
CREATE TABLE sync_items (
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      event_key TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      PRIMARY KEY(sync_id, event_key)
    );
CREATE INDEX sync_items_event ON sync_items(event_key);
CREATE TABLE sync_presentations (
      sync_id INTEGER PRIMARY KEY REFERENCES syncs(id),
      request_id TEXT UNIQUE,
      memory_inputs_json TEXT NOT NULL DEFAULT '[]',
      recap TEXT NOT NULL DEFAULT '',
      recap_hash TEXT NOT NULL DEFAULT '',
      recap_state TEXT NOT NULL DEFAULT 'empty',
      recap_error TEXT NOT NULL DEFAULT ''
    );
CREATE TABLE sync_recap_cache (
      key TEXT PRIMARY KEY,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
CREATE TABLE sync_coverage (
      event_key TEXT PRIMARY KEY,
      sync_id INTEGER NOT NULL REFERENCES syncs(id)
    );
CREATE TABLE summary_cache (
      key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_version TEXT NOT NULL,
      output_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
CREATE TABLE sync_tree_nodes (
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      key TEXT NOT NULL,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      children_json TEXT NOT NULL,
      source_count INTEGER NOT NULL,
      error TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(sync_id, key)
    );
CREATE TABLE sync_runs (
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
      completed_at TEXT
    , metrics_json TEXT NOT NULL DEFAULT '[]');
CREATE INDEX sync_runs_sync ON sync_runs(sync_id, id);
CREATE TABLE voice_calls (
      id TEXT PRIMARY KEY,
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      status TEXT NOT NULL DEFAULT 'active',
      model TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      end_reason TEXT NOT NULL DEFAULT ''
    );
CREATE UNIQUE INDEX one_voice_call ON voice_calls(status) WHERE status = 'active';
CREATE TABLE voice_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      call_id TEXT NOT NULL REFERENCES voice_calls(id),
      request_id TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL DEFAULT '',
      evidence_json TEXT NOT NULL DEFAULT '[]',
      heard_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'thinking',
      error TEXT NOT NULL DEFAULT '',
      messages_saved INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      model_ms INTEGER,
      first_audio_ms INTEGER,
      UNIQUE(call_id, request_id)
    );
CREATE INDEX voice_turns_call ON voice_turns(call_id, id);
CREATE TABLE live_calls (
      id TEXT PRIMARY KEY,
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      status TEXT NOT NULL DEFAULT 'active',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      end_reason TEXT NOT NULL DEFAULT ''
    );
CREATE UNIQUE INDEX one_live_call ON live_calls(status) WHERE status = 'active';
CREATE TABLE live_messages (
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
CREATE INDEX live_messages_call ON live_messages(call_id, id);
CREATE TABLE sync_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sync_id INTEGER NOT NULL REFERENCES syncs(id),
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
CREATE TABLE "agent_entries" (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES agent_sessions(id),
    entry_id TEXT NOT NULL, parent_id TEXT, timestamp TEXT NOT NULL,
    type TEXT NOT NULL, role TEXT NOT NULL, event_key TEXT NOT NULL,
    is_activity INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 0,
    present INTEGER NOT NULL DEFAULT 1, target_id TEXT,
    record_offset INTEGER, record_bytes INTEGER, record_hash TEXT,
    text_length INTEGER NOT NULL DEFAULT 0, replacement_length INTEGER NOT NULL DEFAULT 0,
    effective_length INTEGER NOT NULL DEFAULT 0, effective_id INTEGER,
    normalization INTEGER NOT NULL DEFAULT 2, parser_version INTEGER NOT NULL DEFAULT 1,
    
    UNIQUE(session_id,entry_id)
  );
CREATE INDEX agent_entries_pending ON agent_entries(active,is_activity,present);
CREATE INDEX agent_entries_event ON agent_entries(event_key);
CREATE TABLE agent_sources(id TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
CREATE UNIQUE INDEX agent_sessions_identity ON agent_sessions(agent,external_id);
INSERT INTO sync_settings(key,value) VALUES('source_schema','agents-v1');
INSERT INTO sync_settings(key,value) VALUES('storage_schema','pointer-v2');
INSERT INTO agent_sources VALUES('claude',0);
INSERT INTO agent_sources VALUES('codex',0);
INSERT INTO agent_sources VALUES('pi',1);
