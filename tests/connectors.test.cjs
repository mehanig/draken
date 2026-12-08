const { test } = require('node:test');
const assert = require('node:assert/strict');
const { connectorSettings, connectorName } = require('../dist/connectors');

test('connector catalogue describes only the existing manual connector and preserves Inbox labels', () => {
  const items = connectorSettings();
  assert.deepEqual(items.map(item => item.id), ['inboxManual']);
  assert.equal(connectorName('inboxManual'), 'Manual');
  assert.equal(connectorName('future'), 'future');
  assert.deepEqual(items[0].settings, []);
});
