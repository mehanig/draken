const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const Database = require('better-sqlite3');
const { initSchema } = require('../dist/db/schema');

/** Every table with its columns in order, and every index and trigger, without the spacing of the SQL that made them. */
function shape(db) {
  const tables = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
    tables[name] = db.prepare(`PRAGMA table_info(${name})`).all().map(c => `${c.name} ${c.type}${c.notnull ? ' NOT NULL' : ''}${c.dflt_value !== null ? ` DEFAULT ${c.dflt_value}` : ''}${c.pk ? ` PK${c.pk}` : ''}`);
  }
  const others = db.prepare("SELECT name,sql FROM sqlite_schema WHERE type IN ('index','trigger') AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => `${row.name}: ${(row.sql || '').replace(/\s+/g, '')}`);
  return { tables, others, sources: db.prepare('SELECT * FROM agent_sources ORDER BY id').all() };
}
const settings = db => Object.fromEntries(db.prepare('SELECT key,value FROM sync_settings').all().map(row => [row.key, row.value]));

test('a database created by Draken 0.2.0 opens and ends with the same tables, columns, indexes and triggers as a new one', () => {
  const fresh = new Database(':memory:'), old = new Database(':memory:');
  try {
    initSchema(fresh);
    // The schema and settings a new 0.2.0 installation writes, saved from a real 0.2.0 build.
    old.exec(fs.readFileSync(path.join(__dirname, 'fixtures/schema-0.2.0.sql'), 'utf8'));
    old.prepare("INSERT INTO agent_sessions(id,path,cwd,modified_at,external_id) VALUES ('s','/sessions/s.jsonl','/work','2026-11-07T00:00:00.000Z','s')").run();
    old.prepare("INSERT INTO syncs(id,created_at,briefing) VALUES (1,'2026-11-07T00:00:00.000Z','Kept briefing')").run();
    assert.equal(old.pragma('user_version', { simple: true }), 0);
    initSchema(old);
    assert.deepEqual(shape(old), shape(fresh));
    assert.equal(old.prepare('SELECT briefing FROM syncs WHERE id=1').get().briefing, 'Kept briefing');
    assert.equal(old.prepare("SELECT agent FROM agent_sessions WHERE id='s'").get().agent, 'pi');
    assert.deepEqual(settings(old), { storage_schema: 'pointer-v2', source_schema: 'agents-v1' }, 'an existing database is not given the defaults of a new one');
    assert.deepEqual(settings(fresh), { storage_schema: 'pointer-v2', source_schema: 'agents-v1', auto_index: 'true' });
  } finally { fresh.close(); old.close(); }
});

test('schema changes are numbered: a database records how many it has had, and starting again changes nothing', () => {
  const db = new Database(':memory:');
  try {
    initSchema(db);
    const version = db.pragma('user_version', { simple: true }); assert.ok(version >= 1);
    const changes = db.prepare('SELECT total_changes() n').get().n, before = JSON.stringify(shape(db));
    initSchema(db); initSchema(db);
    assert.equal(db.prepare('SELECT total_changes() n').get().n, changes);
    assert.equal(JSON.stringify(shape(db)), before); assert.equal(db.pragma('user_version', { simple: true }), version);
    db.pragma(`user_version=${version + 1}`);
    assert.throws(() => initSchema(db), /written by a newer Draken release/);
    assert.equal(db.pragma('user_version', { simple: true }), version + 1);
  } finally { db.close(); }
});
