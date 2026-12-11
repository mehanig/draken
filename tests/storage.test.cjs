const { test, beforeEach, afterEach } = require('node:test');
const { replaceItem } = require('./fixtures/sync-items.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const Database = require('better-sqlite3');
const { getDb, closeDb, initSchema } = require('../dist/db/schema');
const { scanSessions } = require('../dist/sync/collector');
const { EntryReader } = require('../dist/sync/source-files');
const { fileRecords } = require('../dist/sync/jsonl');
const { normalizeEntry, digest } = require('../dist/sync/normalize');
const { EvidenceReader } = require('../dist/db/evidence');
const { historySources } = require('../dist/memory/sources');
const { HistoryIndex } = require('../dist/memory/index');
const store = require('../dist/sync/store');
const { seedIndex } = require('./fixtures/search-index.cjs');
let root, db, caches;
const at = '2020-01-01T00:00:00.000Z';
const event = (id, parentId, text) => ({ type: 'message', id, parentId, timestamp: at, message: { role: 'assistant', content: text } });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-storage-test-')); fs.mkdirSync(path.join(root, 'sessions'));
  Object.assign(process.env, { DRAKEN_DATA_DIR: path.join(root, 'state'), DRAKEN_PI_SESSIONS_DIR: path.join(root, 'sessions') });
  db = getDb(); caches = [];
  db.prepare("INSERT INTO sync_settings VALUES('activity_days','null')").run();
});
afterEach(() => { for (const cache of caches) cache.close(); closeDb(); fs.rmSync(root, { recursive: true, force: true }); });
function source(records, id = 'demo') {
  const file = path.join(root, 'sessions', id + '.jsonl'), header = { type: 'session', version: 3, id, cwd: '/demo', timestamp: at };
  fs.writeFileSync(file, [header, ...records].map(JSON.stringify).join('\n') + '\n'); return { file, header };
}
function read(id) { const reader = new EntryReader(db); try { return reader.effective(id); } finally { reader.close(); } }
function model() { return { fingerprint: 'synthetic-pointer-v1', calls: 0, ready: () => true, setup: async () => {}, async embed() { this.calls++; const v = new Float32Array(384); v[0] = 1; return v; } }; }
function cache() { const value = new Database(':memory:'); caches.push(value); return value; }
function thaw(value) { const reader = new EvidenceReader(db); try { return reader.read(value); } finally { reader.close(); } }

test('live entries and frozen evidence contain only verified pointers; unavailable sources are explicit', async () => {
  const s = source([event('one', null, 'Unicode 🐉: deployment NOT checked.')]); await scanSessions();
  const row = db.prepare('SELECT * FROM agent_entries').get(), bytes = fs.readFileSync(s.file);
  assert.equal(row.text, undefined); assert.equal(row.effective_text, undefined); assert.equal(row.replacement, undefined);
  assert.equal(row.record_hash, digest(bytes.subarray(row.record_offset, row.record_offset + row.record_bytes)));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='retained_text'").get().n, 0);
  const first = store.startSync(), frozen = first.items;
  store.discardSync(first.id); const second = store.startSync();
  assert.deepEqual(second.items, frozen);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='retained_text'").get().n, 0, 'repeat snapshots do not store any pi bodies');
  assert.ok(db.prepare('SELECT evidence_json FROM sync_items').all().every(row => !('text' in JSON.parse(row.evidence_json))));
  fs.unlinkSync(s.file);
  assert.ok(store.getSync(first.id).items[0].unavailable); assert.equal(store.getSync(second.id).items[0].text, '');
  assert.throws(() => read(row.id), /unavailable/);
  assert.throws(() => store.completeSync(second.id, '', '', true), /Original session evidence/);
  store.saveNotes(second.id, 'Explicit note still editable', ''); assert.equal(store.getSync(second.id).decisions, 'Explicit note still editable');
  assert.equal(require('../dist/sync/normalize').sourceKey(store.getSync(second.id).items[0]), require('../dist/sync/normalize').sourceKey(frozen[0]));
  fs.writeFileSync(s.file, bytes); assert.deepEqual(store.getSync(first.id).items, frozen);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sync_coverage').get().n, 0);
});

test('rewritten/truncated/replaced pointers fail closed; a middle rewrite plus append is recovered by scanning', async () => {
  const records = Array.from({ length: 8 }, (_, i) => event(String(i), i ? String(i - 1) : null, `${i}: ` + 'x'.repeat(600)));
  const s = source(records); await scanSessions(); const first = store.startSync(), row = db.prepare("SELECT id FROM agent_entries WHERE entry_id='3'").get();
  records[3] = event('3', '2', '3: ' + 'y'.repeat(600)); records.push(event('8', '7', 'New tail'));
  fs.writeFileSync(s.file, [s.header, ...records].map(JSON.stringify).join('\n') + '\n');
  assert.throws(() => read(row.id), /unavailable/);
  assert.ok(store.getSync(first.id).items[3].unavailable);
  await scanSessions(); assert.match(read(row.id), /yyy/);
  const bytes = fs.readFileSync(s.file), replacement = s.file + '.new'; fs.writeFileSync(replacement, bytes); fs.renameSync(replacement, s.file);
  assert.throws(() => read(row.id), /unavailable/, 'matching content in a replacement inode still needs a scan');
  await scanSessions(); assert.match(read(row.id), /yyy/);
  fs.truncateSync(s.file, 20); assert.throws(() => read(row.id), /unavailable/);
  assert.equal(store.getSync(first.id).items.length, 8); assert.equal(db.prepare('SELECT COUNT(*) n FROM sync_coverage').get().n, 0);
});

test('source resolution refuses outside-root paths and changed headers, and handles a moved file after scanning', async () => {
  const s = source([event('one', null, 'Original evidence')]); await scanSessions(); const row = db.prepare('SELECT id FROM agent_entries').get();
  const moved = path.join(root, 'sessions', 'moved.jsonl'); fs.renameSync(s.file, moved);
  assert.throws(() => read(row.id), /unavailable/); await scanSessions(); assert.equal(read(row.id), 'Original evidence');
  const bytes = fs.readFileSync(moved), outside = path.join(root, 'outside.jsonl'); fs.writeFileSync(outside, bytes);
  const stat = fs.statSync(outside); db.prepare('UPDATE agent_sessions SET path=?,file_identity=?').run(outside, `${stat.dev}:${stat.ino}`);
  assert.throws(() => read(row.id), /unavailable/);
  const originalStat = fs.statSync(moved); db.prepare('UPDATE agent_sessions SET path=?,file_identity=?').run(moved, `${originalStat.dev}:${originalStat.ino}`);
  fs.writeFileSync(moved, bytes.toString().replace('"id":"demo"', '"id":"evil"'));
  const reader = new EntryReader(db);
  try { assert.throws(() => reader.effective(row.id), /unavailable/); assert.throws(() => reader.effective(row.id), /unavailable/); } finally { reader.close(); }
});

test('saved search vectors are reused by ordinary preparation and prepared-only lookup without re-embedding', async () => {
  const { fingerprint, records: frozenRecords, chunks: frozenChunks } = require('./fixtures/search-cache.cjs');
  const { sourceEntry } = require('./fixtures/source-entry.cjs');
  for (const chunk of frozenChunks) {
    assert.match(chunk.hash, /^[a-f0-9]{64}$/);
    assert.equal(Buffer.from(chunk.bytes, 'hex').length, 1536);
  }
  for (const record of frozenRecords) sourceEntry(db, process.env.DRAKEN_PI_SESSIONS_DIR, record.text,
    { session: record.session, name: record.title, role: record.role, timestamp: at });
  const records = [...historySources(db)];
  assert.equal(records.length, 2);
  for (const record of records) {
    const expected = frozenRecords.find(item => item.session === record.session_id);
    assert.equal(record.title, expected.title); assert.equal(record.role, expected.role); assert.equal(record.text, expected.text);
  }
  const old = cache(), embeddings = frozenChunks.map(chunk => ({ hash: chunk.hash, embedding: Buffer.from(chunk.bytes, 'hex') }));
  const chunks = frozenChunks.map((chunk, i) => ({ ...chunk, id: i + 1, embedded: 1,
    ref: records.find(record => record.session_id === chunk.session).ref }));
  seedIndex(old, records, chunks.filter(chunk => chunk.keep), embeddings, fingerprint);
  const bytes = () => old.prepare('SELECT hash,lower(hex(embedding)) bytes FROM embedding_cache ORDER BY hash').all();
  const expectedBytes = frozenChunks.filter(chunk => chunk.keep).map(({ hash, bytes }) => ({ hash, bytes })).sort((a, b) => a.hash.localeCompare(b.hash));
  const links = () => old.prepare('SELECT ref,offset,hash,embedded FROM chunks ORDER BY ref,offset').all();
  const expectedLinks = sources => sources.flatMap(record => frozenChunks
    .filter(chunk => chunk.keep && chunk.session === record.session_id)
    .map(chunk => ({ ref: record.ref, offset: chunk.offset, hash: chunk.hash, embedded: 1 })))
    .sort((a, b) => a.ref.localeCompare(b.ref) || a.offset - b.offset);
  let queries = 0;
  const embedder = { fingerprint, ready: () => true, setup: async () => {},
    async embed(_body, query) {
      assert.equal(query, true, 'Historical passage vectors must be reused, never re-embedded');
      queries++; const vector = new Float32Array(384); vector[0] = 1; return vector;
    } };
  const restored = new HistoryIndex(old, db, embedder);
  assert.equal(queries, 0);
  assert.deepEqual(bytes(), expectedBytes);
  assert.deepEqual(links(), expectedLinks(records));
  assert.deepEqual(old.prepare('SELECT id FROM chunks ORDER BY id').all().map(row => row.id), [1, 2, 4, 5]);
  assert.equal(old.prepare("SELECT COUNT(*) n FROM words WHERE words MATCH 'Frozen'").get().n, 4);
  await restored.prepare(); assert.equal(queries, 0);
  assert.deepEqual(links(), expectedLinks(records));

  // A sync saves pointers to these records; the index does not list them a second time.
  store.startSync(); assert.deepEqual([...historySources(db)], records);
  await restored.prepare(); assert.equal(queries, 0);
  assert.deepEqual(links(), expectedLinks(records)); assert.deepEqual(bytes(), expectedBytes);
  assert.ok((await restored.search({ question: 'Frozen', session_id: 'frozen-multi' })).results.length);
  assert.equal(queries, 1, 'ordinary search embeds only its question');

  const cutoff = '2021-01-01T00:00:00.000Z';
  const cold = new HistoryIndex(old, db, { ...embedder, setup: async (_report, allowDownload) => assert.equal(allowDownload, false) });
  const writes = old.prepare('SELECT total_changes() n').get().n;
  const canonical = JSON.stringify(['agent_entries', 'syncs', 'sync_items', 'sync_coverage'].map(table => db.prepare(`SELECT * FROM ${table}`).all()));
  for (const scope of [{ session_id: 'frozen-multi' }, { session_id: 'frozen-unicode' }]) {
    const found = await cold.search({ question: 'Frozen', before: cutoff, ...scope }, undefined, true);
    assert.ok(found.results.length);
    for (const result of found.results) {
      assert.ok(records.some(record => record.ref === result.ref));
      for (const [key, value] of Object.entries(scope)) assert.equal(result[key], value);
    }
  }
  assert.equal(queries, 3, 'two prepared queries, no passage inference');
  for (const record of records) {
    const page = cold.read(record.ref, 700, cutoff);
    assert.equal(page.record.ref, record.ref); assert.equal(page.offset, 700);
    assert.equal(page.record.text, record.text.slice(700)); assert.equal(page.total, record.text.length);
  }
  assert.equal(old.prepare('SELECT total_changes() n').get().n, writes, 'prepared lookups and source reads do not rewrite the cache');
  assert.deepEqual(bytes(), expectedBytes); assert.deepEqual(links(), expectedLinks(records));
  assert.equal(JSON.stringify(['agent_entries', 'syncs', 'sync_items', 'sync_coverage'].map(table => db.prepare(`SELECT * FROM ${table}`).all())), canonical);

  const file = db.prepare("SELECT path FROM agent_sessions WHERE id='frozen-multi'").get().path;
  const original = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, original.replace('a'.repeat(699), 'z'.repeat(699)));
  await assert.rejects(cold.search({ question: 'Frozen', session_id: 'frozen-multi', before: cutoff }, undefined, true), /unavailable/);
  assert.equal(queries, 4, 'query inference precedes selected-source verification');
  assert.deepEqual(bytes(), expectedBytes);
  fs.writeFileSync(file, original);
  db.prepare("UPDATE agent_sessions SET included=0 WHERE id='frozen-multi'").run();
  assert.deepEqual((await cold.search({ question: 'Frozen', session_id: 'frozen-multi', before: cutoff }, undefined, true)).results, []);
  assert.throws(() => cold.read(records.find(record => record.session_id === 'frozen-multi').ref, 0, cutoff), /unavailable|no longer admitted/);
  old.prepare("INSERT INTO words(words,rank) VALUES('integrity-check',1)").run();
  assert.deepEqual(old.pragma('foreign_key_check'), []);
});

test('context-edit pointers verify both the target attribution and replacement record', async () => {
  const s = source([event('one', null, 'Original attribution'), { type: 'context_edit', id: 'edit', parentId: 'one', targetId: 'one', replacement: 'Corrected statement', timestamp: at }]);
  await scanSessions(); const row = db.prepare("SELECT id FROM agent_entries WHERE entry_id='one'").get(), bytes = fs.readFileSync(s.file, 'utf8');
  assert.equal(read(row.id), 'Corrected statement');
  fs.writeFileSync(s.file, bytes.replace('Original attribution', 'Modified attribution')); assert.throws(() => read(row.id), /unavailable/);
  fs.writeFileSync(s.file, bytes.replace('Corrected statement', 'Different statement')); assert.throws(() => read(row.id), /unavailable/);
  fs.writeFileSync(s.file, bytes); assert.equal(read(row.id), 'Corrected statement');
  assert.ok(db.prepare("SELECT effective_id FROM agent_entries WHERE entry_id='one'").get().effective_id);
});

test('a database from a newer release and a search index in an unknown layout are refused and left as they are', async () => {
  const version = db.pragma('user_version', { simple: true });
  db.pragma(`user_version=${version + 1}`); assert.throws(() => initSchema(db), /written by a newer Draken release/);
  assert.equal(db.pragma('user_version', { simple: true }), version + 1); db.pragma(`user_version=${version}`);
  for (const sql of ['CREATE TABLE records(ref TEXT)', "CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL); INSERT INTO meta VALUES('schema','another-layout')"]) {
    const derived = cache(); derived.exec(sql); assert.throws(() => new HistoryIndex(derived, db, model()), /Unknown history storage/);
    assert.equal(derived.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='passages'").get().n, 0);
  }
});

test('frozen pointers pin edits and excerpts, survive appends/branch changes, and follow verified moved files', async () => {
  const initial=event('one',null,'Original claim'),edit={type:'context_edit',id:'edit-a',parentId:'one',targetId:'one',replacement:'First correction; NOT verified.',timestamp:at};
  const s=source([initial,edit]);await scanSessions();const first=store.startSync();
  const encoded=db.prepare('SELECT evidence_json FROM sync_items WHERE sync_id=?').get(first.id).evidence_json;
  assert.equal(JSON.parse(encoded).source_pointer.edit.entry_id,'edit-a');
  fs.appendFileSync(s.file,JSON.stringify({...edit,id:'edit-b',parentId:'edit-a',replacement:'Later correction; verified.'})+'\n');await scanSessions();
  assert.equal(read(db.prepare("SELECT id FROM agent_entries WHERE entry_id='one'").get().id),'Later correction; verified.');
  assert.equal(store.getSync(first.id).items[0].text,'First correction; NOT verified.');
  fs.appendFileSync(s.file,JSON.stringify(event('other','one','Different branch'))+'\n');await scanSessions();
  assert.equal(read(db.prepare("SELECT id FROM agent_entries WHERE entry_id='one'").get().id),'Original claim');
  assert.deepEqual(store.getSync(first.id).items,first.items);
  const moved=path.join(root,'sessions','renamed.jsonl');fs.renameSync(s.file,moved);await scanSessions();assert.deepEqual(store.getSync(first.id).items,first.items);
  assert.equal(db.prepare('SELECT evidence_json FROM sync_items WHERE sync_id=?').get(first.id).evidence_json,encoded);
});

test('a whole text exactly as long as a clipped one is saved and read back whole, also when an earlier version marked it as clipped', async () => {
  const whole='w'.repeat(2020),other='o'.repeat(2021);
  source([event('exact',null,whole),event('longer','exact',other)]);await scanSessions();
  const first=store.startSync(),saved=()=>db.prepare("SELECT event_key,evidence_json FROM sync_items WHERE sync_id=? AND json_extract(evidence_json,'$.entry_id')='exact'").get(first.id);
  assert.equal(first.items.find(item=>item.entry_id==='exact').text,whole);
  assert.equal(JSON.parse(saved().evidence_json).source_pointer.clip,undefined,'not marked as clipped');
  assert.equal(store.getSync(first.id).items.find(item=>item.entry_id==='exact').text,whole);
  // As saved by the earlier version: the hash of the whole text, with the clipped mark.
  const marked=JSON.parse(saved().evidence_json);marked.source_pointer.clip={limit:2000,normalization:2};
  replaceItem(db,JSON.stringify(marked),first.id,saved().event_key);
  assert.equal(store.getSync(first.id).items.find(item=>item.entry_id==='exact').text,whole);
  assert.deepEqual([...historySources(db)].filter(record=>record.text===whole).map(record=>record.kind),['session'],'the index lists the record once, as a session record');
  // A text that really changed is still refused.
  marked.source_pointer.text_hash=digest('something else');replaceItem(db,JSON.stringify(marked),first.id,saved().event_key);
  assert.throws(()=>thaw(saved().evidence_json),/unavailable or changed/);
});

test('a sync item whose session record was rewritten is shown as unavailable in its sync and does not touch local indexing', async () => {
  source([event('good', null, 'Readable deployment note')], 'readable'); const broken = source([event('bad', null, 'Rewritten release note')], 'rewritten');
  await scanSessions(); const first = store.startSync();
  // The session file is rewritten, and a scan sees it: the saved sync item now points at a record that no longer exists.
  fs.writeFileSync(broken.file, fs.readFileSync(broken.file, 'utf8').replace('Rewritten release note', 'Entirely different text')); await scanSessions();
  assert.ok(store.getSync(first.id).items.find(item => item.session_id === 'rewritten').unavailable);
  const derived = cache(), embedder = model(), index = new HistoryIndex(derived, db, embedder);
  assert.deepEqual(await index.prepare({}, undefined, true), { unreadable: [] }, 'the index reads session records, not the sync\'s saved items');
  const { indexReadiness } = require('../dist/memory/readiness'); assert.equal(indexReadiness(derived, db, false).ready, true, 'preparation completed');
  const texts = (await index.search({ question: 'note' })).results.map(item => item.text);
  assert.ok(texts.some(text => /Readable deployment note/.test(text)), 'the readable session is indexed and found');
  assert.ok(texts.some(text => /Entirely different text/.test(text)), 'the rewritten session is indexed with its current text');
  assert.ok(texts.every(text => !/Rewritten release note/.test(text)), 'text that can no longer be read is not served');
  const calls = embedder.calls; assert.deepEqual(await index.prepare({}, undefined, true), { unreadable: [] }); assert.equal(embedder.calls, calls, 'the next pass does no work again');
});

test('background clipping and legacy normalization are pinned without retaining text bodies', async () => {
  const s=source([event('old',null,'Long 🐉 '+ 'detail '.repeat(600)),{...event('new','old','Current progress'),timestamp:'2021-01-01T00:00:00.000Z'}]);
  await scanSessions();const first=store.startSync('2021-01-01T00:00:00.000Z');assert.equal(first.context.length,1);assert.match(first.context[0].text,/excerpt truncated/);
  assert.equal(JSON.parse(db.prepare('SELECT context_json FROM syncs WHERE id=?').get(first.id).context_json)[0].source_pointer.clip.limit,2000);
  fs.appendFileSync(s.file,JSON.stringify(event('tail','new','Another arrival'))+'\n');await scanSessions();assert.deepEqual(store.getSync(first.id).context,first.context);
  store.discardSync(first.id);db.prepare("UPDATE sync_settings SET value='' WHERE key='history_since'").run();
  require('./fixtures/source-entry.cjs').sourceEntry(db,process.env.DRAKEN_PI_SESSIONS_DIR,'**Password:** `synthetic-legacy-only`',{session:'legacy',normalization:1});
  const second=store.startSync();
  assert.equal(db.prepare("SELECT normalization FROM agent_entries WHERE session_id='legacy'").get().normalization,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='retained_text'").get().n,0);
  const e=store.getSync(second.id).items.find(item=>item.session_id==='legacy');assert.match(e.text,/synthetic-legacy-only/);
  assert.doesNotMatch(require('../dist/sync/normalize').cleanText(e.text),/synthetic-legacy-only/,'current model-facing redaction is unchanged');
});

test('missing source blocks generation, calls and review, not conversations or explicit notes', async () => {
  const s=source([event('one',null,'Original result')]);await scanSessions();const first=store.startSync();
  db.prepare('INSERT INTO sync_messages(sync_id,role,content,created_at) VALUES(?,?,?,?)').run(first.id,'user','Retain this discussion',at);
  fs.unlinkSync(s.file);
  const unavailable=store.getSync(first.id);assert.ok(unavailable.items[0].unavailable);assert.equal(unavailable.messages[0].content,'Retain this discussion');
  const manager=require('../dist/sync/manager');assert.throws(()=>manager.launchReply(first.id),/Original session evidence/);
  await assert.rejects(manager.generateReply(first.id),/Original session evidence/);
  await assert.rejects(require('../dist/voice/live').createLiveCall(first.id,new AbortController().signal),/Original session evidence/);
  assert.throws(()=>store.completeSync(first.id,'','',true),/Original session evidence/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sync_runs').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM live_calls').get().n,0);
  store.saveNotes(first.id,'Explicit saved note','Unresolved');assert.equal(store.getSync(first.id).decisions,'Explicit saved note');
  await scanSessions();const sources=[...historySources(db)];assert.ok(sources.some(item=>item.kind==='discussion'));assert.ok(!sources.some(item=>item.kind==='snapshot'));
  store.discardSync(first.id);assert.equal(db.prepare('SELECT COUNT(*) n FROM sync_coverage').get().n,0);
});

test('contentless search preserves embeddings and keywords but stores no source bodies; exclusion deletes postings safely', async () => {
  const s=source([event('one',null,'Unique archival phrase: deployment NOT verified.')]);await scanSessions();const first=store.startSync();
  const derived=cache(),index=new HistoryIndex(derived,db,model());const result=await index.search({question:'archival'});assert.ok(result.results.length);
  assert.ok(!derived.pragma('table_info(passages)').some(column=>column.name==='body'));
  assert.equal(derived.prepare('SELECT COUNT(*) n FROM words WHERE body IS NOT NULL').get().n,0);
  assert.equal(derived.prepare("SELECT COUNT(*) n FROM words WHERE words MATCH 'archival'").get().n,1,'one posting: the sync adds none');
  fs.unlinkSync(s.file);await scanSessions();assert.deepEqual((await index.search({question:'archival'})).results,[]);
  assert.equal(derived.prepare("SELECT COUNT(*) n FROM words WHERE words MATCH 'archival'").get().n,0);
  assert.ok(store.getSync(first.id).items[0].unavailable);
  derived.prepare("INSERT INTO words(words) VALUES('integrity-check')").run();
});

test('normalization reuse always re-verifies source bytes and cannot hide rewrites or unavailable originals', async () => {
  const s=source([event('one',null,'Original result')]);await scanSessions();store.startSync();
  const {NormalizationCache}=require('../dist/sync/jsonl'),cache=new NormalizationCache(),normalize=require('../dist/sync/normalize'),original=normalize.normalizeEntry;
  let calls=0;normalize.normalizeEntry=(...args)=>{calls++;return original(...args);};
  try {
    const before=[...historySources(db,process.env.DRAKEN_PI_SESSIONS_DIR,cache)];assert.equal(calls,1,'snapshot and live projection share normalization after separate verification');
    assert.deepEqual([...historySources(db,process.env.DRAKEN_PI_SESSIONS_DIR,cache)],before);assert.equal(calls,1);
    const stat=fs.statSync(s.file),bytes=fs.readFileSync(s.file);fs.writeFileSync(s.file,bytes.toString().replace('Original result','Modified result'));fs.utimesSync(s.file,stat.atime,stat.mtime);
    // A rewritten record is left out, never served from the reused normalization; reading that one record fails.
    const unreadable=[];assert.deepEqual([...historySources(db,process.env.DRAKEN_PI_SESSIONS_DIR,cache,{},undefined,session=>unreadable.push(session))],[]);assert.deepEqual([...new Set(unreadable)],['demo']);
    assert.throws(()=>[...historySources(db,process.env.DRAKEN_PI_SESSIONS_DIR,cache,{},before[0])],/unavailable/);
    fs.writeFileSync(s.file,bytes);assert.deepEqual([...historySources(db,process.env.DRAKEN_PI_SESSIONS_DIR,cache)],before);assert.equal(calls,1);
    fs.unlinkSync(s.file);assert.deepEqual([...historySources(db,process.env.DRAKEN_PI_SESSIONS_DIR,cache)],[]);assert.throws(()=>[...historySources(db,process.env.DRAKEN_PI_SESSIONS_DIR,cache,{},before[0])],/unavailable/);
  }finally{normalize.normalizeEntry=original;}
});

test('search never serves stale derived text after a source changes and still works; the frozen page says its text is unavailable', async () => {
  const s = source([event('one', null, 'Original reported result')]); await scanSessions(); const frozen = store.startSync();
  const derived = cache(), index = new HistoryIndex(derived, db, model()); const result = await index.search({ question: 'result' });
  fs.writeFileSync(s.file, fs.readFileSync(s.file, 'utf8').replace('Original', 'Modified'));
  assert.throws(() => index.read(result.results[0].ref), /no longer admitted or its text changed/);
  // After the next scan has seen the changed file, search works again and never returns the old text.
  await scanSessions(); const after = await index.search({ question: 'result' });
  assert.ok(after.results.every(item => !/Original/.test(item.text) && item.ref !== result.results[0].ref), 'the changed record is no longer found; the search itself works');
  assert.ok(store.getSync(frozen.id).items[0].unavailable); assert.equal(store.getSync(frozen.id).items[0].ref, frozen.items[0].ref);
});
