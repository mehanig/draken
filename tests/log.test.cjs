const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { logFailure } = require('../dist/log');

test('a failure is appended as one JSON line with its identifiers, and the file starts again past 1 MiB', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-log-')), previous = process.env.DRAKEN_DATA_DIR, file = path.join(root, 'errors.jsonl');
  process.env.DRAKEN_DATA_DIR = root;
  const printed = []; t.mock.method(console, 'error', line => printed.push(line));
  t.after(() => { if (previous === undefined) delete process.env.DRAKEN_DATA_DIR; else process.env.DRAKEN_DATA_DIR = previous; fs.rmSync(root, { recursive: true, force: true }); });
  logFailure('Workspace result could not be reported', { factory_run: 'run-1' }, new Error('disk full'));
  logFailure('Inbox could not resume');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines.map(({ at, ...rest }) => rest), [{ message: 'Workspace result could not be reported', factory_run: 'run-1', error: 'disk full' }, { message: 'Inbox could not resume' }]);
  assert.ok(lines.every(line => new Date(line.at).toISOString() === line.at));
  assert.deepEqual(printed, ['Workspace result could not be reported: disk full', 'Inbox could not resume']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.appendFileSync(file, 'x'.repeat(1024 * 1024));
  logFailure('After the limit');
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1);
  assert.ok(fs.statSync(file + '.1').size > 1024 * 1024);
  process.env.DRAKEN_DATA_DIR = path.join(root, 'missing');
  assert.doesNotThrow(() => logFailure('No data directory yet'));
  assert.equal(printed.at(-1), 'No data directory yet');
});
