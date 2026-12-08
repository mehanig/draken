const { test } = require('node:test');
const assert = require('node:assert/strict');
const { connectorSettings, connectorName } = require('../dist/connectors');

test('connector catalogue describes only the existing manual connector and preserves Inbox labels', () => {
  const items = connectorSettings();
  assert.deepEqual(items.map(item => item.id), ['inboxManual']);
  assert.equal(connectorName('inboxManual'), 'Manual');
  assert.equal(connectorName('future'), 'future');
  assert.equal(items[0].configurationNote, 'No configuration required.');
  assert.deepEqual(items[0].settings, [
    { label: 'Destination', value: 'Inbox' },
    { label: 'Sender', value: 'Signed-in user (local when authentication is off)' },
  ]);
});
