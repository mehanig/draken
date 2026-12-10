const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

test('connector catalogue lists the Manual, Periodic and Workflow connectors with their settings and keeps Inbox labels', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-connectors-')), previous = process.env.DRAKEN_DATA_DIR;
  process.env.DRAKEN_DATA_DIR = root;
  const { closeDb } = require('../dist/db/schema'), { connectorSettings, connectorName } = require('../dist/connectors');
  t.after(() => { closeDb(); if (previous === undefined) delete process.env.DRAKEN_DATA_DIR; else process.env.DRAKEN_DATA_DIR = previous; fs.rmSync(root, { recursive: true, force: true }); });
  const items = connectorSettings();
  assert.deepEqual(items.map(item => [item.id, item.name]), [['inboxManual', 'Manual'], ['inboxPeriodic', 'Periodic'], ['inboxWorkflow', 'Workflow'], ['github', 'GitHub']]);
  assert.equal(connectorName('inboxManual'), 'Manual'); assert.equal(connectorName('inboxPeriodic'), 'Periodic');
  assert.equal(connectorName('future'), 'future');
  assert.deepEqual(items[0].settings, []);
  assert.deepEqual(items[1].settings, [{ label: 'Repeating now', value: '0' }]);
});

test('the GitHub connector is off until turned on; then each labelled issue opened by someone who can write becomes one message', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-github-')), previous = { ...process.env };
  Object.assign(process.env, { DRAKEN_DATA_DIR: root, DRAKEN_NO_AUTH: 'true', DRAKEN_WORKSPACE_REMOTE: 'https://github.com/someone/project.git' });
  const { closeDb, getDb } = require('../dist/db/schema'), { connectorSettings } = require('../dist/connectors');
  const { checkGithub } = require('../dist/connectors/github'), { setGithubEnabled, githubRepository } = require('../dist/connectors/github-store');
  t.after(() => { closeDb(); for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous); fs.rmSync(root, { recursive: true, force: true }); });
  const issue = (number, extra = {}) => ({ number, html_url: `https://github.com/someone/project/issues/${number}`, title: `Issue ${number}`, body: `Do thing ${number}.`, author_association: 'OWNER', user: { login: 'someone' }, ...extra });
  const asked = [], listed = [issue(1), issue(2, { author_association: 'NONE' }), issue(3, { pull_request: {} }), issue(4, { body: null, author_association: 'COLLABORATOR' })];
  const fetchIssues = async repository => { asked.push(repository); return listed; };
  const card = () => connectorSettings().find(item => item.id === 'github'), rows = () => getDb().prepare('SELECT connector,source_ref,title,request,context FROM inbox_messages ORDER BY id').all();
  assert.equal(githubRepository(), 'someone/project'); assert.equal(card().enabled, false);
  assert.deepEqual(card().settings.slice(0, 2), [{ label: 'State', value: 'Off' }, { label: 'Repository', value: 'someone/project' }]);
  await checkGithub(fetchIssues); assert.deepEqual(asked, [], 'off: GitHub is not asked'); assert.equal(rows().length, 0);
  setGithubEnabled(true); await checkGithub(fetchIssues);
  assert.deepEqual(asked, ['someone/project']);
  assert.deepEqual(rows(), [
    { connector: 'github', source_ref: 'https://github.com/someone/project/issues/1', title: 'Issue 1', request: 'Do thing 1.', context: 'GitHub issue #1 of someone/project, opened by someone: https://github.com/someone/project/issues/1' },
    { connector: 'github', source_ref: 'https://github.com/someone/project/issues/4', title: 'Issue 4', request: 'Issue 4', context: 'GitHub issue #4 of someone/project, opened by someone: https://github.com/someone/project/issues/4' }],
  'not the issue from someone who cannot write, and not the pull request');
  assert.equal(card().enabled, true); assert.match(card().settings.at(-1).value, /: 2 new$/);
  listed.push(issue(5)); await checkGithub(fetchIssues); assert.equal(rows().length, 3, 'an issue already taken is not taken again'); assert.match(card().settings.at(-1).value, /: 1 new$/);
  await checkGithub(async () => { throw Error('GitHub answered 401 for the issues of someone/project.'); });
  assert.match(card().settings.at(-1).value, /: GitHub answered 401/); assert.equal(rows().length, 3);
  setGithubEnabled(false); assert.equal(card().enabled, false);
});
