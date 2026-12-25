const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

test('connector catalogue lists the Manual, Periodic and Workflow connectors with their settings and keeps Inbox labels', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-connectors-')), previous = process.env.DRAKEN_DATA_DIR;
  process.env.DRAKEN_DATA_DIR = root;
  const { closeDb } = require('../dist/db/schema'), { connectorSettings, connectorName } = require('../dist/connectors');
  t.after(() => { closeDb(); if (previous === undefined) delete process.env.DRAKEN_DATA_DIR; else process.env.DRAKEN_DATA_DIR = previous; fs.rmSync(root, { recursive: true, force: true }); });
  const items = connectorSettings();
  assert.deepEqual(items.map(item => [item.id, item.name]), [['inboxManual', 'Manual'], ['inboxPeriodic', 'Periodic'], ['inboxWorkflow', 'Workflow'], ['factoryRun', 'Run'], ['plan', 'Plan'], ['github', 'GitHub']]);
  assert.equal(connectorName('inboxManual'), 'Manual'); assert.equal(connectorName('inboxPeriodic'), 'Periodic');
  assert.equal(connectorName('future'), 'future');
  assert.deepEqual(items[0].settings, []);
  assert.deepEqual(items[1].settings, [{ label: 'Repeating now', value: '0' }]);
});

test('the GitHub connector is off until turned on; then each labelled issue opened by someone who can write becomes one message for its repository', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-github-')), previous = { ...process.env };
  Object.assign(process.env, { DRAKEN_DATA_DIR: path.join(root, 'data'), DRAKEN_NO_AUTH: 'true' });
  const { closeDb, getDb } = require('../dist/db/schema'), { connectorSettings } = require('../dist/connectors');
  const { checkGithub } = require('../dist/connectors/github'), { setGithubEnabled, githubRepositories } = require('../dist/connectors/github-store');
  const { saveRepository } = require('../dist/factory/repositories');
  t.after(() => { closeDb(); for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous); fs.rmSync(root, { recursive: true, force: true }); });
  const folder = name => { const made = path.join(root, name); require('node:child_process').execFileSync('git', ['init', '-q', made]); return fs.realpathSync(made); };
  const issue = (number, extra = {}, project = 'project') => ({ number, html_url: `https://github.com/someone/${project}/issues/${number}`, title: `Issue ${number}`, body: `Do thing ${number}.`, author_association: 'OWNER', user: { login: 'someone' }, ...extra });
  const asked = [], listed = [issue(1), issue(2, { author_association: 'NONE' }), issue(3, { pull_request: {} }), issue(4, { body: null, author_association: 'COLLABORATOR' })];
  const fetchIssues = async (repository, label) => { if (label !== 'draken') return []; asked.push(repository); return repository === 'someone/project' ? listed : repository === 'someone/second' ? [issue(1, {}, 'second')] : []; };
  const card = () => connectorSettings().find(item => item.id === 'github'), rows = () => getDb().prepare('SELECT connector,source_ref,title,request,context,repository FROM inbox_messages ORDER BY id').all();
  setGithubEnabled(true); await checkGithub(fetchIssues);
  assert.deepEqual(asked, []); assert.match(card().settings.at(-1).value, /No repository has a GitHub address\. Give one in Settings → Repositories\.$/);
  assert.deepEqual(card().settings[1], { label: 'Repositories', value: 'None: give a repository its GitHub address in Settings → Repositories.' });
  setGithubEnabled(false);
  // Only repositories whose saved address is on GitHub are read: both ways of writing the address count, another host does not.
  const project = folder('project'), second = folder('second');
  saveRepository({ path: project, remote: 'https://github.com/someone/project.git' }); saveRepository({ path: second, remote: 'git@github.com:someone/second.git' });
  saveRepository({ path: folder('elsewhere'), remote: 'https://gitlab.com/someone/elsewhere.git' }); saveRepository({ path: folder('local') });
  assert.deepEqual(githubRepositories(), [{ name: 'someone/project', path: project }, { name: 'someone/second', path: second }]); assert.equal(card().enabled, false);
  assert.deepEqual(card().settings.slice(0, 2), [{ label: 'State', value: 'Off' }, { label: 'Repositories', value: 'someone/project, someone/second' }]);
  await checkGithub(fetchIssues); assert.deepEqual(asked, [], 'off: GitHub is not asked'); assert.equal(rows().length, 0);
  setGithubEnabled(true); await checkGithub(fetchIssues);
  assert.deepEqual(asked, ['someone/project', 'someone/second']);
  assert.deepEqual(rows(), [
    { connector: 'github', source_ref: 'https://github.com/someone/project/issues/1', title: 'Issue 1', request: 'Do thing 1.', context: 'GitHub issue #1 of someone/project, opened by someone: https://github.com/someone/project/issues/1', repository: project },
    { connector: 'github', source_ref: 'https://github.com/someone/project/issues/4', title: 'Issue 4', request: 'Issue 4', context: 'GitHub issue #4 of someone/project, opened by someone: https://github.com/someone/project/issues/4', repository: project },
    { connector: 'github', source_ref: 'https://github.com/someone/second/issues/1', title: 'Issue 1', request: 'Do thing 1.', context: 'GitHub issue #1 of someone/second, opened by someone: https://github.com/someone/second/issues/1', repository: second }],
  'not the issue from someone who cannot write, and not the pull request; the same issue number in another repository is another message');
  assert.equal(card().enabled, true); assert.match(card().settings.at(-1).value, /: 3 new$/);
  listed.push(issue(5)); await checkGithub(fetchIssues); assert.equal(rows().length, 4, 'an issue already taken is not taken again'); assert.match(card().settings.at(-1).value, /: 1 new$/);
  // One repository that cannot be read is reported, and the other is still read.
  listed.push(issue(6));
  await checkGithub(async repository => { if (repository === 'someone/second') throw Error('GitHub answered 401 for the issues of someone/second.'); return listed; });
  assert.match(card().settings.at(-1).value, /: GitHub answered 401 for the issues of someone\/second\.$/); assert.equal(rows().length, 5);
  setGithubEnabled(false); assert.equal(card().enabled, false);
});

test('an issue labelled draken-ask waits for approval, also when it carries both labels, and only from someone who can write', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-github-ask-')), previous = { ...process.env };
  Object.assign(process.env, { DRAKEN_DATA_DIR: path.join(root, 'data'), DRAKEN_NO_AUTH: 'true' });
  const { closeDb, getDb } = require('../dist/db/schema'), { checkGithub } = require('../dist/connectors/github'), { setGithubEnabled } = require('../dist/connectors/github-store');
  const { saveRepository } = require('../dist/factory/repositories'), { readThread } = require('../dist/inbox');
  t.after(() => { closeDb(); for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous); fs.rmSync(root, { recursive: true, force: true }); });
  const folder = path.join(root, 'works'); require('node:child_process').execFileSync('git', ['init', '-q', folder]);
  saveRepository({ path: folder, remote: 'https://github.com/someone/works.git' }); setGithubEnabled(true);
  const issue = (number, author_association = 'OWNER') => ({ number, html_url: `https://github.com/someone/works/issues/${number}`, title: `Order ${number}`, body: 'Build a site.', author_association, user: { login: 'someone' } });
  await checkGithub(async (_repository, label) => label === 'draken-ask' ? [issue(1), issue(2), issue(3, 'NONE')] : [issue(2)]);
  const rows = getDb().prepare('SELECT id,title,status FROM inbox_messages ORDER BY id').all();
  assert.deepEqual(rows.map(row => [row.title, row.status]), [['Order 1', 'needs_reply'], ['Order 2', 'needs_reply']]);
  for (const row of rows) { const thread = await readThread(row.id); assert.deepEqual(thread.ask, { label: 'Start this work' }); assert.deepEqual(thread.events.map(event => event.kind), ['question']); }
});
