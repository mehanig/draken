const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { getDb, closeDb } = require('../dist/db/schema');
const { listRepositories, saveRepository } = require('../dist/factory/repositories');
const { saveWrittenWorkflow } = require('../dist/factory/written-workflow');
const prepared = require('./fixtures/prepared-workflow.cjs');
const { selectWorkflow } = require('../dist/factory/select-workflow');
const workspace = require('../dist/factory/workspace');
const { createApp } = require('../dist/server');

const small = label => `digraph workflow {
  graph [label="${label}"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  act [label="Act", prompt="Change the thing."]
  start -> act
  act -> done
}`;
let root, prior;
const folder = name => { const made = path.join(root, name); fs.mkdirSync(made, { recursive: true }); childProcess.execFileSync('git', ['init', '-q', '-b', 'main', made]); return fs.realpathSync(made); };
const refused = (body, status, message) => assert.throws(() => saveRepository(body), error => error.status === status && message.test(error.message), String(message));
beforeEach(() => {
  closeDb(); prior = { ...process.env }; root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-repositories-'));
  for (const key of ['DRAKEN_WORKSPACE_REPO', 'DRAKEN_WORKSPACE_REMOTE', 'DRAKEN_WORKSPACE_ENV_FILE', 'DRAKEN_WORKSPACE_SCRIPT_ENV_FILE']) delete process.env[key];
  Object.assign(process.env, { DRAKEN_DATA_DIR: path.join(root, 'data'), DRAKEN_NO_AUTH: 'true', DRAKEN_HOST: '127.0.0.1',
    DRAKEN_DOCKER_BIN: '/not-called', DRAKEN_DOCKER_HOST: 'unix:///not-called', DRAKEN_FACTORY_PI_SDK: __filename });
});
afterEach(() => { closeDb(); for (const key of Object.keys(process.env)) if (!(key in prior)) delete process.env[key]; Object.assign(process.env, prior); fs.rmSync(root, { recursive: true, force: true }); });

test('a repository is saved by its folder; a folder inside it is the same repository; saving again changes its settings', () => {
  getDb(); assert.deepEqual(listRepositories(), []);
  const first = folder('first'), second = folder('second'), credentials = path.join(root, 'agent.env'); fs.writeFileSync(credentials, 'TOKEN=fixture\n'); fs.mkdirSync(path.join(first, 'src'));
  assert.deepEqual(saveRepository({ path: path.join(first, 'src'), remote: ' https://github.com/someone/first.git ', envFile: credentials }),
    { path: first, name: 'first', remote: 'https://github.com/someone/first.git', envFile: credentials, scriptEnvFile: '' });
  saveRepository({ path: second });
  assert.deepEqual(listRepositories().map(r => r.path), [first, second]);
  saveRepository({ path: first, scriptEnvFile: credentials });
  assert.deepEqual(listRepositories()[0], { path: first, name: 'first', remote: '', envFile: '', scriptEnvFile: credentials }, 'saving again replaces every setting of that repository');
  refused(null, 400, /Give the repository’s folder/); refused({ path: ' ' }, 400, /Give the repository’s folder/);
  refused({ path: path.join(root, 'missing') }, 400, /is not a Git repository on this machine/); refused({ path: root }, 400, /is not a Git repository on this machine/);
  refused({ path: 'first' }, 400, /is not a Git repository on this machine/);
  refused({ path: first, remote: 'one two' }, 400, /must be one URL/); refused({ path: first, remote: 7 }, 400, /must be one URL/);
  refused({ path: first, envFile: 'agent.env' }, 400, /credentials file for the agent must be the absolute path/);
  refused({ path: first, scriptEnvFile: path.join(root, 'missing.env') }, 400, /credentials file for script blocks: .*missing\.env is not a file/);
  refused({ path: first, envFile: root }, 400, /is not a file on this machine/);
  assert.deepEqual(listRepositories()[0].scriptEnvFile, credentials, 'a refused save changes nothing');
});

test('the repository named in the environment before the upgrade is copied in once; later changes to those variables do nothing', () => {
  const before = folder('before');
  Object.assign(process.env, { DRAKEN_WORKSPACE_REPO: path.join(before, '.git'), DRAKEN_WORKSPACE_REMOTE: 'https://github.com/someone/before.git', DRAKEN_WORKSPACE_ENV_FILE: '/secrets/agent.env', DRAKEN_WORKSPACE_SCRIPT_ENV_FILE: '/secrets/scripts.env' });
  getDb();
  assert.deepEqual(listRepositories(), [{ path: before, name: 'before', remote: 'https://github.com/someone/before.git', envFile: '/secrets/agent.env', scriptEnvFile: '/secrets/scripts.env' }]);
  closeDb(); process.env.DRAKEN_WORKSPACE_REPO = folder('later'); getDb();
  assert.deepEqual(listRepositories().map(r => r.path), [before]);
  // A folder that is not a repository was never usable; nothing is copied for it.
  closeDb(); process.env.DRAKEN_DATA_DIR = path.join(root, 'other-data'); process.env.DRAKEN_WORKSPACE_REPO = root; getDb();
  assert.deepEqual(listRepositories(), []);
});

test('the Repositories API lists, saves and removes; Factory reports every repository it runs in', async () => {
  getDb(); const first = folder('first'), second = folder('second');
  const server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const call = async (url, body) => { const response = await fetch(`http://127.0.0.1:${server.address().port}/api/factory${url}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, data: response.status === 204 ? null : await response.json() }; };
  try {
    assert.deepEqual((await call('/repositories')).data, []); assert.equal((await call('/workspaces')).data.available, false);
    assert.equal((await call('/repositories', { path: first, remote: 'https://github.com/someone/first.git' })).status, 200);
    assert.deepEqual((await call('/repositories', { path: second })).data, { path: second, name: 'second', remote: '', envFile: '', scriptEnvFile: '' });
    const refusal = await call('/repositories', { path: path.join(root, 'missing') }); assert.equal(refusal.status, 400); assert.match(refusal.data.error, /is not a Git repository/);
    assert.deepEqual((await call('/repositories')).data.map(r => r.name), ['first', 'second']);
    const page = (await call('/workspaces')).data; assert.equal(page.available, true); assert.deepEqual(page.repositories, [first, second]);
    assert.equal((await call('/repositories/remove', { path: first })).status, 204); assert.equal((await call('/repositories/remove', { path: first })).status, 404);
    assert.deepEqual((await call('/workspaces')).data.repositories, [second]);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('selection offers the workflows of every repository and says which is which; a known repository limits it to its own', async () => {
  getDb(); const first = folder('first'), second = folder('second'), ignored = folder('ignored');
  for (const repository of [first, second, ignored]) saveRepository({ path: repository });
  const inFirst = await prepared(saveWrittenWorkflow(small('Tidy the first'), {}, first).id), inSecond = await prepared(saveWrittenWorkflow(small('Tidy the second'), {}, second).id);
  await prepared(saveWrittenWorkflow(small('Tidy the ignored'), {}, ignored).id); workspace.removeRepository(ignored);
  childProcess.execFileSync('git', ['-C', second, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-q', '--allow-empty', '-m', 'first']); childProcess.execFileSync('git', ['-C', second, 'branch', 'feature']);
  let payload;
  const select = (answer, extra = {}) => selectWorkflow({ request: 'Tidy it.', discussion: [], signal: new AbortController().signal, check() {}, ask: async sent => { payload = sent; return JSON.stringify(answer); }, ...extra });
  const start = workflowId => ({ kind: 'start', workflowId, ref: 'main', inputs: {}, allow: [] });
  const chosen = await select(start(inSecond)); assert.equal(chosen.kind, 'start'); assert.equal(chosen.proposal.location.path, second);
  assert.deepEqual(payload.workflows.map(w => [w.id, w.repository]).sort(), [[inFirst, first], [inSecond, second]].sort(), 'a repository Factory no longer runs in is not offered');
  assert.deepEqual(payload.repositories.find(r => r.repository === second), { repository: second, branches: ['feature', 'main'], default_branch: 'main' });
  assert.equal(payload.repositories.length, 2); assert.equal('branches' in payload, false);
  // The source of the request knows the repository: only its workflows, described as when there is one repository.
  await select(start(inSecond), { repository: second });
  assert.deepEqual(payload.workflows.map(w => w.id), [inSecond]); assert.equal('repository' in payload.workflows[0], false);
  assert.deepEqual([payload.branches, payload.default_branch, payload.repositories], [['feature', 'main'], 'main', undefined]);
  await assert.rejects(select(start(inFirst), { repository: second }), /must name a supplied saved identity/, 'a workflow of another repository cannot be chosen for it');
  assert.deepEqual(await select(start(inFirst), { repository: ignored }), { kind: 'no_workflow', message: `There are no saved workflows for ${ignored} yet.`, closest: [] });
  workspace.removeRepository(first); await select(start(inSecond));
  assert.deepEqual(payload.workflows.map(w => w.id), [inSecond]); assert.equal(payload.repositories, undefined); assert.equal(payload.default_branch, 'main');
});

test('a run starts in its workflow’s repository with that repository’s address and credentials files; a repository Factory does not run in is refused', async () => {
  getDb(); const first = folder('first'), second = folder('second'), agent = path.join(root, 'agent.env'), scripts = path.join(root, 'scripts.env');
  fs.writeFileSync(agent, 'A=1\n'); fs.writeFileSync(scripts, 'B=2\n');
  Object.assign(process.env, { DRAKEN_WORKSPACE_REMOTE: 'https://example.invalid/from-environment.git', DRAKEN_WORKSPACE_ENV_FILE: '/from/environment.env' });
  saveRepository({ path: first, remote: 'https://github.com/someone/first.git', envFile: agent, scriptEnvFile: scripts }); saveRepository({ path: second });
  const inFirst = await prepared(saveWrittenWorkflow(small('Tidy the first'), {}, first).id), inSecond = await prepared(saveWrittenWorkflow(small('Tidy the second'), {}, second).id);
  const spawned = [], spawn = childProcess.spawn;
  childProcess.spawn = (command, args, options) => { const child = new EventEmitter(); child.kill = () => child.emit('close', null); spawned.push({ args, env: options.env, child }); return child; };
  try {
    const one = await workspace.startWorkspace({ requestId: '11111111-1111-4111-8111-111111111111', ref: 'main', workflowId: inFirst, inputs: {} }, 'token');
    const two = await workspace.startWorkspace({ requestId: '22222222-2222-4222-8222-222222222222', ref: 'main', workflowId: inSecond, inputs: {} }, 'token');
    assert.deepEqual([one.repository, two.repository], [first, second]);
    assert.deepEqual(spawned.map(s => [s.args[1], s.env.DRAKEN_WORKSPACE_REMOTE, s.env.DRAKEN_WORKSPACE_ENV_FILE, s.env.DRAKEN_WORKSPACE_SCRIPT_ENV_FILE]),
      [[first, 'https://github.com/someone/first.git', agent, scripts], [second, '', '', '']], 'the server’s own environment is not what a run gets');
    assert.deepEqual((await workspace.readWorkspaces()).runs.map(r => r.repository).sort(), [first, second]);
    assert.throws(() => workspace.removeRepository(first), error => error.status === 409 && /A run is going in this repository/.test(error.message));
    for (const { child } of spawned) child.emit('close', 0);
    await new Promise(resolve => setImmediate(resolve));
    workspace.removeRepository(first);
    await assert.rejects(workspace.startWorkspace({ requestId: '44444444-4444-4444-8444-444444444444', ref: 'main', workflowId: inFirst, inputs: {} }, 'token'),
      error => error.status === 409 && error.message === `Factory does not run in this workflow’s repository (${first}). Add it in Settings → Repositories.`);
    assert.equal(spawned.length, 2); assert.deepEqual((await workspace.readRuns()).runs.map(r => r.repository), [second]);
  } finally { childProcess.spawn = spawn; for (const { child } of spawned) child.emit('close', 0); }
});

test('the answer to a going run’s question is written where the run waits for it, once, and only while the run is going', async () => {
  getDb(); const first = folder('first'); saveRepository({ path: first });
  const workflow = await prepared(saveWrittenWorkflow(small('Tidy the first'), {}, first).id), spawned = [], spawn = childProcess.spawn;
  childProcess.spawn = () => { const child = new EventEmitter(); child.kill = () => child.emit('close', null); spawned.push(child); return child; };
  try {
    const run = await workspace.startWorkspace({ requestId: '55555555-5555-4555-8555-555555555555', ref: 'main', workflowId: workflow, inputs: {} }, 'token');
    const agent = path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces', run.id, 'work/agent'); fs.mkdirSync(agent, { recursive: true });
    const refused = (given, status, text) => assert.throws(() => workspace.answerRunQuestion(...given), error => error.status === status && text.test(error.message), String(text));
    refused(['../escape', 1, true, ''], 400, /Invalid run question/); refused([run.id, 0, true, ''], 400, /Invalid run question/); refused([run.id, 101, true, ''], 400, /Invalid run question/);
    refused(['66666666-6666-4666-8666-666666666666', 1, true, ''], 409, /no longer waiting/);
    workspace.answerRunQuestion(run.id, 2, true, 'Squash it.'); workspace.answerRunQuestion(run.id, 3, false, '');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(agent, 'script-2.json'), 'utf8')), { code: 0, output: 'Squash it.' });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(agent, 'script-3.json'), 'utf8')), { code: 1, output: '' });
    assert.deepEqual(fs.readdirSync(agent).sort(), ['script-2.json', 'script-3.json']);
    refused([run.id, 2, false, 'No.'], 409, /already answered/); assert.equal(JSON.parse(fs.readFileSync(path.join(agent, 'script-2.json'), 'utf8')).code, 0);
    spawned[0].emit('close', 0); await new Promise(resolve => setImmediate(resolve));
    refused([run.id, 4, true, ''], 409, /no longer waiting/);
  } finally { childProcess.spawn = spawn; for (const child of spawned) child.emit('close', 0); }
});
