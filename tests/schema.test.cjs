const { test } = require('node:test');
const assert = require('node:assert/strict');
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

test('a sync item is saved once however many syncs include it, reads back exactly as saved, and an upgrade keeps every saved item', () => {
  const db = new Database(':memory:');
  try {
    initSchema(db);
    const now = new Date().toISOString(), sync = () => Number(db.prepare("INSERT INTO syncs(created_at,snapshot_at,snapshot_version,briefing) VALUES (?,?,2,'')").run(now, now).lastInsertRowid);
    const item = (key, ref, extra = {}) => JSON.stringify({ agent: 'pi', event_key: key, session_id: 's1', session_name: 'Says "ref":"E1" and "ref":"" in its name', entry_id: key, ...(ref === undefined ? {} : { ref }), source_key: 'K' + key,
      source_pointer: { version: 1, original: { record_offset: 10, record_bytes: 20, record_hash: 'h' + key }, normalization: 2, text_hash: 't' + key }, ...extra });
    const rows = () => db.prepare('SELECT sync_id,event_key,evidence_json FROM sync_items ORDER BY id').all(), count = table => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
    // As saved before the change: one full copy per sync, differing only in each sync's own reference.
    const first = sync(), second = sync(), third = sync();
    db.exec('DROP VIEW sync_items; DROP TABLE sync_item_links; DROP TABLE saved_evidence; CREATE TABLE sync_items (sync_id INTEGER NOT NULL REFERENCES syncs(id), event_key TEXT NOT NULL, evidence_json TEXT NOT NULL, PRIMARY KEY(sync_id, event_key)); CREATE INDEX sync_items_event ON sync_items(event_key);');
    const before = [[first, 'a', item('a', 'E1')], [first, 'b', item('b', 'E2')], [second, 'b', item('b', 'E1')], [second, 'a', item('a', 'E2')], [second, 'c', item('c')],
      [third, 'a', item('a', 'E7')], [third, 'b', item('b', 'E8', { agent: 'codex' })], [third, 'c', item('c')]];
    for (const row of before) db.prepare('INSERT INTO sync_items VALUES (?,?,?)').run(...row);
    // The database is as it was after change 3: the later changes (this one, the worktree folders of change 5, the workflow states of change 6, the plans of change 7 and the sites of changes 8 and 9) are not made yet.
    db.exec('DROP TABLE repository_worktrees; DROP VIEW listed_workflow_discoveries; DROP VIEW known_workflow_discoveries; DROP TABLE workflow_states; DROP TABLE plan_work; DROP TABLE plan_items; DROP TABLE plans; DROP TABLE site_domains; DROP TABLE sites');
    db.pragma('user_version=3'); const made = initSchema(db);
    assert.equal(made.length, 6, 'the caller is told which changes were made to existing data'); assert.equal(db.pragma('user_version', { simple: true }), 9);
    assert.deepEqual(db.prepare('PRAGMA table_info(repository_worktrees)').all().map(column => column.name), ['folder', 'repository']);
    assert.deepEqual(rows().map(row => [row.sync_id, row.event_key, row.evidence_json]), before, 'every saved item reads back exactly, in the order it was saved');
    assert.equal(count('sync_item_links'), 8); assert.equal(count('saved_evidence'), 4, 'a, b, b as another agent saw it, and c: each once');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name IN ('sync_items_per_sync','sync_items_event')").get().n, 0, 'the copies are gone');
    assert.ok(db.prepare('SELECT body FROM saved_evidence').all().every(row => !/"ref":"E\d/.test(row.body.replace(/\\"/g, ''))), 'no sync\'s reference is kept with the shared item');
    // Saving goes through the same view.
    const save = (id, key, json) => db.prepare('INSERT INTO sync_items(sync_id,event_key,evidence_json) VALUES (?,?,?)').run(id, key, json);
    const fourth = sync(); save(fourth, 'a', item('a', 'E400')); save(fourth, 'd', item('d', 'C1')); save(fourth, 'c', item('c'));
    assert.equal(count('saved_evidence'), 5, 'only the new record is added'); assert.equal(count('sync_item_links'), 11);
    assert.deepEqual(rows().slice(-3).map(row => row.evidence_json), [item('a', 'E400'), item('d', 'C1'), item('c')]);
    assert.throws(() => save(fourth, 'a', item('a', 'E401')), /UNIQUE constraint failed: sync_items\.sync_id, sync_items\.event_key/, 'a sync includes a record once');
    assert.throws(() => save(fourth, 'e', item('e', 'E5', { note: { ref: '' } })), /must read back exactly as it was saved/, 'an item that could not be put back together is refused, not saved wrongly');
    assert.equal(count('sync_item_links'), 11); assert.equal(db.prepare("SELECT COUNT(*) n FROM saved_evidence WHERE event_key='e'").get().n, 0);
    // A fresh database gets the same tables and has nothing to give back.
    const fresh = new Database(':memory:'); try { assert.deepEqual(initSchema(fresh), []); assert.deepEqual(fresh.prepare('PRAGMA table_info(sync_item_links)').all().map(c => c.name), ['id', 'sync_id', 'evidence_id', 'ref']); } finally { fresh.close(); }
  } finally { db.close(); }
});

test('a site that was public before versions waited for the user stays public after the upgrade', () => {
  const db = new Database(':memory:');
  try {
    initSchema(db);
    // As it was after change 8.
    db.exec("DROP TABLE site_domains; DROP TABLE sites; CREATE TABLE sites (name TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, online INTEGER NOT NULL, updated_at TEXT NOT NULL); CREATE TABLE site_domains (domain TEXT PRIMARY KEY, site TEXT NOT NULL REFERENCES sites(name)); INSERT INTO sites VALUES ('bakery','message:1',1,'2026-12-25T10:00:00.000Z')");
    db.pragma('user_version=8'); initSchema(db);
    assert.deepEqual(db.prepare('SELECT * FROM sites').all(), [{ name: 'bakery', owner: 'message:1', online: 1, draft_at: null, published_at: '2026-12-25T10:00:00.000Z' }]);
  } finally { db.close(); }
});
