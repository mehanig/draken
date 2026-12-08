require('./fixtures/fake-memory.cjs');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { getDb, closeDb } = require('../dist/db/schema');
const { createApp } = require('../dist/server');
const { liveEvidence } = require('../dist/voice/live-context');
const { getSync } = require('../dist/sync/store');
let root, syncId, server;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-voice-boundary-'));
  Object.assign(process.env, { DRAKEN_DATA_DIR: root, DRAKEN_HOST: '127.0.0.1', DRAKEN_NO_AUTH: 'true',
    DRAKEN_CODEX_HOME: path.join(root, 'account'), DRAKEN_CODEX_BIN: path.join(__dirname, 'fixtures/fake-codex.cjs') });
  delete process.env.DRAKEN_VOICE_MODE;
  syncId = Number(getDb().prepare("INSERT INTO syncs(created_at,snapshot_at,snapshot_version) VALUES (?,?,2)").run('2020-01-01', '2020-01-01').lastInsertRowid);
});
afterEach(async () => {
  if (server) await new Promise(resolve => server.close(resolve)); server = undefined;
  closeDb(); fs.rmSync(root, { recursive: true, force: true });
  for (const key of ['DRAKEN_VOICE_MODE', 'DRAKEN_CODEX_HOME', 'DRAKEN_CODEX_BIN']) delete process.env[key];
});

test('voice status answers without a helper installed and without starting a call', async () => {
  server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/voice/status`);
  assert.equal(response.status, 200); const status = await response.json();
  assert.equal(status.mode, 'native'); assert.equal(status.installed, false); assert.equal(status.activeCall, null);
});

test('native context retains late briefing references within its byte limit', () => {
  const refs = require('./fixtures/voice-sources.cjs')(getDb(), syncId);
  const packet = liveEvidence(getSync(syncId), '', true), input = JSON.parse(packet.text);
  assert.ok(Buffer.byteLength(packet.text) <= 24000);
  for (const ref of refs) assert.ok(packet.refs.includes(ref), `Missing ${ref}`);
  for (const match of packet.text.matchAll(/\[([EC]\d+)\]/g)) assert.ok(packet.refs.includes(match[1]));
  assert.equal(input.historical_quotes_not_current_requests, undefined);
});
