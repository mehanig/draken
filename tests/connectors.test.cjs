const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

test('connector catalogue lists the Manual, Periodic and Workflow connectors with their settings and keeps Inbox labels', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-connectors-')), previous = process.env.DRAKEN_DATA_DIR;
  process.env.DRAKEN_DATA_DIR = root;
  const { closeDb } = require('../dist/db/schema'), { connectorSettings, connectorName } = require('../dist/connectors');
  t.after(() => { closeDb(); if (previous === undefined) delete process.env.DRAKEN_DATA_DIR; else process.env.DRAKEN_DATA_DIR = previous; fs.rmSync(root, { recursive: true, force: true }); });
  const items = connectorSettings();
  assert.deepEqual(items.map(item => [item.id, item.name]), [['inboxManual', 'Manual'], ['inboxPeriodic', 'Periodic'], ['inboxWorkflow', 'Workflow']]);
  assert.equal(connectorName('inboxManual'), 'Manual'); assert.equal(connectorName('inboxPeriodic'), 'Periodic');
  assert.equal(connectorName('future'), 'future');
  assert.deepEqual(items[0].settings, []);
  assert.deepEqual(items[1].settings, [{ label: 'Repeating now', value: '0' }]);
});
