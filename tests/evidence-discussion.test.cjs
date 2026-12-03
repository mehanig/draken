const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');

test('a text turn sees the reply saved in the same millisecond as the next message', () => {
  const prior = process.env.DRAKEN_DATA_DIR, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-discussion-'));
  process.env.DRAKEN_DATA_DIR = dir;
  const { getDb, closeDb } = require('../dist/db/schema'), { evidenceDiscussion } = require('../dist/evidence-adapter');
  try {
    const db = getDb(), sync = Number(db.prepare('INSERT INTO syncs(created_at) VALUES (?)').run('2026-01-01T00:00:00.000Z').lastInsertRowid);
    const at = '2026-01-01T00:00:01.000Z', add = (role, content) => Number(db.prepare('INSERT INTO sync_messages(sync_id,role,content,created_at) VALUES (?,?,?,?)').run(sync, role, content, at).lastInsertRowid);
    add('user', 'Run the parser workflow.'); add('assistant', 'Which branch should I use?'); const current = add('user', 'Use main.');
    assert.deepEqual(evidenceDiscussion(sync, current).map(m => m.text), ['Run the parser workflow.', 'Which branch should I use?']);
  } finally { closeDb(); fs.rmSync(dir, { recursive: true, force: true }); if (prior === undefined) delete process.env.DRAKEN_DATA_DIR; else process.env.DRAKEN_DATA_DIR = prior; }
});
