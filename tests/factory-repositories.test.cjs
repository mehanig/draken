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
    assert.deepEqual(spawned.map(s => s.env.DRAKEN_FACTORY_THINKING), ['medium', 'medium'], 'a run is told how much its model thinks: the saved setting');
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

test('a run can be given files to read and a text for its first prompt: the files are copied beside its brief for the container to read', async () => {
  getDb(); const first = folder('first'); saveRepository({ path: first });
  const workflow = await prepared(saveWrittenWorkflow(small('Tidy the first'), {}, first).id), spawned = [], spawn = childProcess.spawn;
  const picture = path.join(root, 'kept.png'); fs.writeFileSync(picture, 'picture bytes', { mode: 0o600 });
  childProcess.spawn = () => { const child = new EventEmitter(); child.kill = () => child.emit('close', null); spawned.push(child); return child; };
  try {
    const run = await workspace.startWorkspace({ requestId: '11111111-1111-4111-8111-111111111111', ref: 'main', workflowId: workflow, inputs: {} }, 'token', { given: { files: { 'abc.png': picture }, preface: 'The drafts are in /factory/given.' } });
    const dir = path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces', run.id), brief = JSON.parse(fs.readFileSync(path.join(dir, 'brief.json'), 'utf8'));
    assert.equal(brief.preface, 'The drafts are in /factory/given.'); assert.deepEqual(fs.readdirSync(path.join(dir, 'given')), ['abc.png']); assert.equal(fs.readFileSync(path.join(dir, 'given/abc.png'), 'utf8'), 'picture bytes');
    assert.equal(fs.statSync(path.join(dir, 'given')).mode & 0o055, 0o055); assert.equal(fs.statSync(path.join(dir, 'given/abc.png')).mode & 0o044, 0o044, 'the container’s user can read them');
    // The run's host process, which has the run's sign-in, reads the text from the brief.
    process.env.DRAKEN_FACTORY_TOKEN = 'token';
    const { loadBrief } = require('../scripts/factory-workspace/authorization.cjs'); assert.equal(loadBrief(path.join(dir, 'brief.json'), first, 'c'.repeat(40)).brief.preface, 'The drafts are in /factory/given.');
    const told = await workspace.startWorkspace({ requestId: '33333333-3333-4333-8333-333333333333', ref: 'main', workflowId: workflow, inputs: {} }, 'token', { given: { files: {}, preface: 'Approved.' } });
    const toldDir = path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces', told.id); assert.equal(JSON.parse(fs.readFileSync(path.join(toldDir, 'brief.json'), 'utf8')).preface, 'Approved.'); assert.equal(fs.existsSync(path.join(toldDir, 'given')), false, 'no folder when there is no file to give');
    const plain = await workspace.startWorkspace({ requestId: '22222222-2222-4222-8222-222222222222', ref: 'main', workflowId: workflow, inputs: {} }, 'token');
    const other = path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces', plain.id); assert.equal(fs.existsSync(path.join(other, 'given')), false); assert.equal('preface' in JSON.parse(fs.readFileSync(path.join(other, 'brief.json'), 'utf8')), false);
  } finally { childProcess.spawn = spawn; for (const child of spawned) child.emit('close', 0); }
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

test('a going run hands over the website copied from it, only at its publish block, as a version of its work’s site that waits for the user', async () => {
  process.env.DRAKEN_SITES_PORT = '1'; getDb(); require('../dist/sites/store').setSitesAddress('*-draken.example.com');
  const first = folder('first'), git = (...args) => childProcess.execFileSync('git', ['-C', first, '-c', 'user.name=F', '-c', 'user.email=f@localhost', ...args], { encoding: 'utf8' }).trim();
  git('commit', '-q', '--allow-empty', '-m', 'Start'); saveRepository({ path: first });
  const dot = small('Build a site').replace('act -> done', 'put [label="Publish", prompt="Publish it.", draken_publish="works"]\n  act -> put\n  put -> done');
  const workflow = await prepared(saveWrittenWorkflow(dot, {}, first).id), spawned = [], spawn = childProcess.spawn, runs = path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces'), sites = path.join(process.env.DRAKEN_DATA_DIR, 'sites'), waiting = path.join(sites, '.waiting');
  childProcess.spawn = () => { const child = new EventEmitter(); child.kill = () => child.emit('close', null); spawned.push(child); return child; };
  const start = (digit, extra) => workspace.startWorkspace({ requestId: `${digit.repeat(8)}-1111-4111-8111-111111111111`, ref: 'main', workflowId: workflow, inputs: {}, allow: [], ...extra }, 'token');
  const copied = (run, visit, name, text) => { const to = path.join(runs, run.id, `work/publish-${visit}`, name); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'index.html'), text); };
  const refuses = (given, status) => assert.throws(() => workspace.publishFromRun(...given, 'message:1'), error => error.status === status);
  try {
    // Handing a site over is not an outside action: nothing is public until the user publishes it, so the run needs no allowance.
    const run = await start('1');
    refuses([run.id, 'put', 2], 409); copied(run, 2, 'bakery', 'one');
    refuses([run.id, 'act', 2], 404); refuses(['../x', 'put', 2], 400); refuses([run.id, 'put', 0], 400);
    assert.deepEqual(workspace.publishFromRun(run.id, 'put', 2, 'message:1'), { url: 'https://bakery-draken.example.com' });
    // The same visit publishes once: asked again, it answers what it did and copies nothing.
    copied(run, 2, 'bakery', 'changed'); assert.deepEqual(workspace.publishFromRun(run.id, 'put', 2, 'message:1'), { url: 'https://bakery-draken.example.com' });
    assert.equal(fs.readFileSync(path.join(waiting, 'bakery/index.html'), 'utf8'), 'one');
    // Other work that chose the same name gets a site of its own; a later run of the first work hands its site a newer version.
    const other = await start('3'); copied(other, 2, 'bakery', 'other'); assert.equal(workspace.publishFromRun(other.id, 'put', 2, 'message:2').url, 'https://bakery-2-draken.example.com');
    const next = await start('4'); copied(next, 2, 'renamed', 'two'); assert.equal(workspace.publishFromRun(next.id, 'put', 2, 'message:1').url, 'https://bakery-draken.example.com');
    assert.deepEqual(fs.readdirSync(waiting).sort().map(name => [name, fs.readFileSync(path.join(waiting, name, 'index.html'), 'utf8')]), [['bakery', 'two'], ['bakery-2', 'other']]);
    assert.deepEqual(fs.readdirSync(sites), ['.waiting'], 'nothing is public until the user publishes it');
    spawned[0].emit('close', 0); await new Promise(resolve => setImmediate(resolve)); refuses([run.id, 'put', 3], 409);
  } finally { childProcess.spawn = spawn; for (const child of spawned) child.emit('close', 0); }
});

test('with sites turned on Draken has its own folder and workflow for building websites, ready to run with no setup and no model call', async () => {
  const { ensureSiteBuilds, siteBuildsFolder } = require('../dist/factory/site-builds'), { readFactory } = require('../dist/factory/service'), { disableWorkflow } = require('../dist/factory/workflow-state');
  process.env.DRAKEN_SITES_PORT = '1'; getDb(); require('../dist/sites/store').setSitesAddress('*-draken.example.com');
  const own = folder('own'); saveRepository({ path: own });
  await ensureSiteBuilds();
  const builds = siteBuildsFolder(), git = (...args) => childProcess.execFileSync('git', ['-C', builds, ...args], { encoding: 'utf8' }).trim();
  // An empty repository of Draken's own, on main, with the environment a run needs and no credentials file.
  assert.equal(builds, path.join(fs.realpathSync(process.env.DRAKEN_DATA_DIR), 'site-builds')); assert.equal(git('rev-list', '--count', 'main'), '1'); assert.deepEqual(git('ls-files').split('\n'), ['.draken/environment.json', 'README.md', 'RULES.md', 'tools/look.mjs']);
  // The environment is one a run accepts: an image with a browser, and the browser's driver beside the checkout for tools/look.mjs.
  const environment = require('../scripts/factory-workspace/environment.cjs').validate(JSON.parse(fs.readFileSync(path.join(builds, '.draken/environment.json'), 'utf8')));
  assert.match(environment.image, /^mcr\.microsoft\.com\/playwright:v1\.64\.1-noble@sha256:[a-f0-9]{64}$/); assert.deepEqual(environment.setup.map(step => step.argv.at(-1)), ['playwright@1.64.1']);
  // The rules the agent reads and the script it looks at its page with come with the folder; the workflow sends the agent to both.
  const rules = fs.readFileSync(path.join(builds, 'RULES.md'), 'utf8'); for (const part of ['## Decide the design before writing code', '### Looks that are defaults, not choices', '## What the site may say', 'While you build, you have the internet.', 'Libraries are welcome where they serve the design', 'Use a library made for it instead of writing a weaker one by hand.', '## Look at it', 'node tools/look.mjs works/<name>']) assert.ok(rules.includes(part), part);
  childProcess.execFileSync(process.execPath, ['--check', path.join(builds, 'tools/look.mjs')]);
  assert.deepEqual(listRepositories().find(r => r.path === builds), { path: builds, name: 'site-builds', remote: '', envFile: '', scriptEnvFile: '' });
  // Its workflow is ready: guidance and its one input came with it, and handing the site over is not an outside action.
  const [workflow] = (await readFactory(undefined, new AbortController().signal)).proposals;
  assert.equal(workflow.task.workflow.purpose, 'Build a website and hand it over for publishing'); assert.equal(workflow.location.path, builds);
  assert.equal(workflow.enrichment.status, 'ready'); assert.deepEqual(workflow.enrichment.value.guidance.inputs.map(input => [input.name, input.required]), [['brief', true]]);
  assert.equal(workflow.graph.status, 'ready'); assert.deepEqual(workflow.graph.outside, []); assert.deepEqual(workflow.graph.value.blocks.map(b => [b.id, b.publish, b.external]), [['design', undefined, false], ['build', undefined, false], ['look', undefined, false], ['publish', 'works', false], ['report', undefined, false]]);
  assert.match(workflow.graph.value.blocks[0].instruction, /^Read RULES\.md\./); assert.match(workflow.graph.value.blocks[2].instruction, /node tools\/look\.mjs works\/<name>/);
  assert.equal(workflow.enrichment.value.guidance.steps.length, 5);
  assert.equal(getDb().prepare('SELECT COUNT(*) n FROM background_runs').get().n, 0, 'no model was asked');
  // A run of it starts and hands a site over.
  const spawned = [], spawn = childProcess.spawn; childProcess.spawn = () => { const child = new EventEmitter(); child.kill = () => child.emit('close', null); spawned.push(child); return child; };
  try {
    const run = await workspace.startWorkspace({ requestId: '55555555-1111-4111-8111-111111111111', ref: 'main', workflowId: workflow.id, inputs: { brief: 'A site for a bakery.' }, allow: [] }, 'token');
    const to = path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces', run.id, 'work/publish-2/bakery'); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'index.html'), 'Bread');
    assert.deepEqual(workspace.publishFromRun(run.id, 'publish', 2, 'message:1'), { url: 'https://bakery-draken.example.com' });
  } finally { childProcess.spawn = spawn; for (const child of spawned) child.emit('close', 0); }
  // A later run of a site's thread starts on the folder as it is now, with the site the earlier run left: Draken's update of
  // its rules reaches a site that exists. In a repository of the user, a thread's next run stays on the earlier run's commit.
  {
    const { continuedRef } = require('../dist/factory/site-builds'), runs = path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces'), first = git('rev-parse', 'main');
    assert.equal(continuedRef({ repository: own, commit: 'a'.repeat(40) }), 'a'.repeat(40)); assert.equal(continuedRef({ repository: builds, commit: first }), first);
    fs.writeFileSync(path.join(builds, 'RULES.md'), 'Newer rules.'); git('-c', 'user.name=D', '-c', 'user.email=d@localhost', 'commit', '-q', '-am', 'Newer rules'); const now = git('rev-parse', 'main');
    assert.notEqual(now, first); assert.equal(continuedRef({ repository: builds, commit: first }), now);
    const spawnedLater = [], real = childProcess.spawn; childProcess.spawn = () => { const child = new EventEmitter(); child.kill = () => child.emit('close', null); spawnedLater.push(child); return child; };
    try {
      const begin = (digit, extra) => workspace.startWorkspace({ requestId: `${digit.repeat(8)}-1111-4111-8111-111111111111`, workflowId: workflow.id, inputs: { brief: 'A site for a bakery.' }, allow: [], ...extra }, 'token');
      const earlier = await begin('6', { ref: first }), work = path.join(runs, earlier.id, 'work'); fs.mkdirSync(work, { recursive: true }); fs.writeFileSync(path.join(work, 'source.json'), JSON.stringify({ commit: first })); fs.writeFileSync(path.join(work, 'changes.patch'), 'x');
      const later = await begin('7', { ref: now, continueFrom: earlier.id }); assert.equal(later.continueFrom, earlier.id);
      // Not on a commit that does not contain the earlier run's.
      const apart = git('-c', 'user.name=D', '-c', 'user.email=d@localhost', 'commit-tree', git('rev-parse', 'main^{tree}'), '-m', 'Apart');
      await assert.rejects(() => begin('8', { ref: apart, continueFrom: earlier.id }), error => error.status === 400 && /or on a later commit that contains it/.test(error.message));
    } finally { childProcess.spawn = real; for (const child of spawnedLater) child.emit('close', 0); }
    git('reset', '-q', '--hard', first);
  }
  // The model that builds sites is set on the Sites page; a run of the website workflow is started with it, and a new version of
  // Draken's files keeps it. A workflow written by hand names its model in its file. Without either, the configured model runs.
  {
    const { setSitesModel, sitesModel } = require('../dist/factory/site-builds'), { workflowModel } = require('../dist/factory/workflow-model');
    const given = [], real = childProcess.spawn, later = []; childProcess.spawn = (_command, _args, options) => { given.push(options.env.DRAKEN_FACTORY_MODEL); const child = new EventEmitter(); child.kill = () => child.emit('close', null); later.push(child); return child; };
    try {
      const begin = (digit, id) => workspace.startWorkspace({ requestId: `${digit.repeat(8)}-2222-4222-8222-222222222222`, ref: 'main', workflowId: id, inputs: id === workflow.id ? { brief: 'A site.' } : {}, allow: [] }, 'token');
      assert.equal(sitesModel(), ''); assert.equal(workflowModel(workflow.id), ''); await begin('a', workflow.id);
      assert.equal(require('../dist/factory/written-workflow').writtenWorkflowId(builds, workflow.task.workflow.purpose), workflow.id);
      for (const wrong of ['fable', 'anthropic/', 7, null]) assert.throws(() => setSitesModel(wrong), error => error.status === 400 && /provider\/model/.test(error.message));
      setSitesModel(' anthropic/claude-fable-5-2 '); assert.equal(sitesModel(), 'anthropic/claude-fable-5-2'); assert.equal(workflowModel(workflow.id), 'anthropic/claude-fable-5-2'); await begin('b', workflow.id);
      getDb().prepare("UPDATE sync_settings SET value='an older version' WHERE key='site_builds'").run(); await ensureSiteBuilds(); assert.equal(workflowModel(workflow.id), 'anthropic/claude-fable-5-2');
      const written = id => `digraph workflow { graph [label="Tidy"${id}] start [shape=Mdiamond] done [shape=Msquare] act [label="Act", prompt="Tidy."] start -> act act -> done }`;
      const tidy = await prepared(saveWrittenWorkflow(written(', draken_model="openai/gpt-other"'), {}, own).id); assert.equal(workflowModel(tidy), 'openai/gpt-other');
      childProcess.execFileSync('git', ['-C', own, '-c', 'user.name=F', '-c', 'user.email=f@localhost', 'commit', '-q', '--allow-empty', '-m', 'Start']); await begin('c', tidy);
      saveWrittenWorkflow(written(''), {}, own); assert.equal(workflowModel(tidy), '', 'a file that names no model goes back to the configured one');
      setSitesModel(''); assert.equal(workflowModel(workflow.id), ''); await begin('d', workflow.id);
      assert.deepEqual(given, ['', 'anthropic/claude-fable-5-2', 'openai/gpt-other', '']);
    } finally { childProcess.spawn = real; for (const child of later) child.emit('close', 0); }
  }
  // The user's list of repositories does not show it.
  const server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  try { assert.deepEqual((await (await fetch(`http://127.0.0.1:${server.address().port}/api/factory/repositories`)).json()).map(r => r.path), [own]); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  // A later start changes nothing: a workflow the user disabled stays disabled, and nothing is committed again.
  disableWorkflow(workflow.id); const enrichments = () => getDb().prepare('SELECT COUNT(*) n FROM workflow_enrichments').get().n, before = enrichments();
  await ensureSiteBuilds(); await ensureSiteBuilds();
  assert.equal(require('../dist/factory/workflow-state').workflowState(workflow.id), 'disabled'); assert.equal(enrichments(), before); assert.equal(git('rev-list', '--count', 'main'), '1');
});

// One piece of work in two repositories: "Change the app" in the first calls "Release the agent" in the second.
const release = `digraph workflow {
  graph [label="Release the agent"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  build [label="Build", prompt="Build the agent."]
  ship [label="Ship", prompt="Publish the release.", draken_external=true]
  start -> build
  build -> ship
  ship -> done
}`;
const change = (callee, ref = '') => `digraph workflow {
  graph [label="Change the app"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  act [label="Act", prompt="Change the thing and push it."]
  agent [label="Agent", prompt="Release the agent with the new contract.", type="draken.workflow", draken_call="${callee}"${ref}]
  pin [label="Pin", prompt="Pin the new release."]
  start -> act
  act -> agent
  agent -> pin
  pin -> done
}`;
const runFolder = id => path.join(process.env.DRAKEN_DATA_DIR, 'factory-workspaces', id);
const saved = (id, file) => JSON.parse(fs.readFileSync(path.join(runFolder(id), file), 'utf8'));
const report = (id, number, block, next, status = 'success') => { fs.mkdirSync(path.join(runFolder(id), 'work/agent'), { recursive: true });
  fs.writeFileSync(path.join(runFolder(id), 'work/agent', `block-${number}-${block}.json`), JSON.stringify({ block, label: block, status, next, why: '', summary: `${block} done` })); };
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const noFiles = { on: false };
async function twoRepositories() {
  getDb(); const first = folder('first'), second = folder('second'), credentials = path.join(root, 'agent.env'); fs.writeFileSync(credentials, 'GH_TOKEN=second\n');
  saveRepository({ path: first }); saveRepository({ path: second, envFile: credentials });
  const callee = await prepared(saveWrittenWorkflow(release, {}, second).id, [{ name: 'version', label: 'Version', description: 'The version to release.', required: true }]);
  const caller = await prepared(saveWrittenWorkflow(change(callee), {}, first).id);
  const spawned = [], spawn = childProcess.spawn, told = [];
  // Like the real run process: it names the Docker volume of its files as soon as it starts, and removes that record when it has cleaned up.
  const volumeOf = number => `draken-workspace-${String(number).repeat(8)}-0000-4000-8000-000000000000-files`;
  childProcess.spawn = (command, args, options) => { const child = new EventEmitter(); child.killed = false; child.kill = () => { child.killed = true; child.emit('close', null); }; spawned.push({ args, env: options.env, child });
    if (!noFiles.on) { fs.mkdirSync(args[3], { recursive: true }); fs.writeFileSync(path.join(args[3], 'resources.json'), JSON.stringify({ volume: volumeOf(spawned.length) })); }
    child.prependListener('close', () => fs.rmSync(path.join(args[3], 'resources.json'), { force: true })); return child; };
  const restore = () => { childProcess.spawn = spawn; for (const { child } of spawned) child.emit('close', 0); };
  return { first, second, credentials, callee, caller, spawned, told, restore, volumeOf };
}

test('a workflow that calls a workflow of another repository: the call block stays, its outside actions are allowed by the one request, and the drawing has every block', async () => {
  const { first, second, callee, caller, spawned, restore } = await twoRepositories();
  try {
    const { savedGraph, loadRunGraph } = require('../dist/factory/graph-store'), { readDiscovery } = require('../dist/factory/discovery');
    // Preparation reads the steps: the call step says Draken does it, so no guidance or input is made up for it.
    const method = (await readDiscovery(caller, new AbortController().signal)).method;
    assert.equal(method[1], 'Draken does this step, not the agent: it runs the saved workflow "Release the agent" in its own repository as a separate run, waits for it and gives this run its report. That run can read this run\'s files. The agent only writes that workflow\'s input values when asked. This step needs no input from the request, no tool and no credential. What the step is for: Release the agent with the new contract.');
    assert.equal(method[0], 'Change the thing and push it.');
    assert.deepEqual(savedGraph(caller).outside, [{ id: 'agent__ship', label: 'Agent: Ship' }]); assert.deepEqual(savedGraph(caller).calls, { [callee]: 'Release the agent (in second)' });
    const loaded = loadRunGraph(caller);
    assert.deepEqual(loaded.graph.blocks.map(b => [b.id, b.call]), [['act', undefined], ['agent', callee], ['pin', undefined]]);
    assert.deepEqual(loaded.whole.blocks.map(b => b.id), ['act', 'agent__build', 'agent__ship', 'pin']); assert.deepEqual(loaded.outside, ['agent__ship']);
    assert.equal(loadRunGraph(callee).whole, undefined, 'a workflow without such a call has one graph');
    const start = (requestId, allow) => workspace.startWorkspace({ requestId, ref: 'main', workflowId: caller, inputs: {}, allow }, 'token');
    await assert.rejects(start('11111111-1111-4111-8111-111111111111', ['ship']), /Allowed outside actions must be outside-effect blocks of this workflow/);
    const run = await start('11111111-1111-4111-8111-111111111111', ['agent__ship']);
    const brief = saved(run.id, 'brief.json');
    assert.deepEqual(brief.graph.blocks.map(b => b.id), ['act', 'agent', 'pin']); assert.deepEqual(brief.allow, ['agent__ship']);
    assert.deepEqual(brief.calls, { agent: { workflowId: callee, name: 'Release the agent', repository: second, inputs: [{ name: 'version', label: 'Version', description: 'The version to release.', required: true }] } });
    assert.deepEqual(saved(run.id, 'whole-graph.json').blocks.map(b => b.id), ['act', 'agent__build', 'agent__ship', 'pin']);
    assert.equal(spawned[0].args[1], first);
    // What the called workflow needs is checked before the first run starts.
    spawned[0].child.emit('close', 0); await settle();
    workspace.removeRepository(second);
    await assert.rejects(start('22222222-2222-4222-8222-222222222222', []), error => error.status === 409 && error.message === `Block "Agent" runs "Release the agent" in ${second}. Add that repository in Settings → Repositories.`);
    saveRepository({ path: second });
    const raw = saveWrittenWorkflow(release.replace('Release the agent', 'Release the other'), {}, second).id, calling = await prepared(saveWrittenWorkflow(change(raw).replace('Change the app', 'Change it'), {}, first).id);
    await assert.rejects(workspace.startWorkspace({ requestId: '33333333-3333-4333-8333-333333333333', ref: 'main', workflowId: calling, inputs: {} }, 'token'),
      error => error.status === 409 && error.message === 'Block "Agent" runs "Release the other", which is not prepared yet. Prepare it in Factory first.');
    assert.equal(spawned.length, 1);
  } finally { restore(); }
});

test('a call block starts a run in the other repository with that repository’s credentials; its report is written where the first run waits, and both are shown as one', async () => {
  const { first, second, credentials, callee, caller, spawned, told, restore, volumeOf } = await twoRepositories();
  try {
    const parent = await workspace.startWorkspace({ requestId: '11111111-1111-4111-8111-111111111111', ref: 'main', workflowId: caller, inputs: {}, allow: ['agent__ship'] }, 'token');
    const agent = path.join(runFolder(parent.id), 'work/agent'); report(parent.id, 1, 'act', 'agent');
    const refused = (given, status, text) => assert.throws(() => workspace.startChildRun(...given, 'token', event => told.push(event)), error => error.status === status && text.test(error.message), String(text));
    refused(['../escape', 'agent', 2, {}, ''], 400, /Invalid run call/); refused([parent.id, 'agent', 0, {}, ''], 400, /Invalid run call/); refused([parent.id, 'agent', 101, {}, ''], 400, /Invalid run call/);
    refused(['66666666-6666-4666-8666-666666666666', 'agent', 2, {}, ''], 409, /Only a going run can start another run/);
    refused([parent.id, 'act', 2, {}, ''], 404, /no such call block/); refused([parent.id, 'agent__ship', 2, {}, ''], 404, /no such call block/);
    workspace.startChildRun(parent.id, 'agent', 2, { version: '1.37.0' }, 'Pushed branch music.', 'token', event => told.push(event)); await settle();
    assert.equal(spawned.length, 2); assert.deepEqual([spawned[1].args[1], spawned[1].args[2], spawned[1].env.DRAKEN_WORKSPACE_ENV_FILE], [second, 'main', credentials], 'the other repository, its default branch and its credentials file');
    assert.deepEqual([spawned[0].env.DRAKEN_WORKSPACE_CALLER_VOLUME, spawned[1].env.DRAKEN_WORKSPACE_CALLER_VOLUME], ['', volumeOf(1)], 'the other run is given the volume with the first run’s files; a run nobody called is given none');
    assert.deepEqual(told.map(event => event.kind), ['started']); const child = told[0].run;
    assert.deepEqual([child.repository, child.workflowId, child.inputs, child.parent], [second, callee, { version: '1.37.0' }, { run: parent.id, block: 'agent' }]); assert.deepEqual(told[0].inputs, { version: '1.37.0' });
    const brief = saved(child.id, 'brief.json');
    assert.deepEqual(brief.allow, ['ship'], 'what the one request allowed under this call block'); assert.deepEqual(brief.parent, { run: parent.id, workflow: 'Change the app', report: 'Pushed branch music.' });
    assert.deepEqual(saved(child.id, 'request.json').parent, { run: parent.id, block: 'agent', visit: 2 }); assert.equal(workspace.firstRun(child.id), parent.id); assert.equal(workspace.firstRun(parent.id), parent.id);
    // The same visit starts one run, whoever asks again.
    workspace.startChildRun(parent.id, 'agent', 2, { version: '9' }, '', 'token', event => told.push(event)); await settle(); assert.equal(spawned.length, 2);
    const listed = (await workspace.readRuns()).runs; assert.deepEqual(listed.map(r => [r.id, r.parent?.run]).sort(), [[parent.id, undefined], [child.id, parent.id]].sort());
    // While the other run is going, the first run's drawing shows where that run is.
    report(child.id, 1, 'build', 'ship'); const going = await workspace.readRun(parent.id);
    assert.deepEqual(going.graph.blocks.map(b => b.id), ['act', 'agent__build', 'agent__ship', 'pin']);
    assert.deepEqual(going.blocks.map(b => [b.id, b.nextId]), [['act', 'agent__build']], 'the first run has no report for the call block yet');
    assert.deepEqual(going.children.map(c => [c.id, c.block, c.workflowName, c.repository, c.status]), [[child.id, 'agent', 'Release the agent', second, 'running']]);
    assert.deepEqual(going.calls, [{ prefix: 'agent__', name: 'Release the agent (in second)' }]);
    // The other run ends: its report is the call block's result.
    report(child.id, 2, 'ship', 'done'); fs.mkdirSync(path.join(runFolder(child.id), 'work'), { recursive: true });
    fs.writeFileSync(path.join(runFolder(child.id), 'work/result.json'), JSON.stringify({ status: 'completed', detail: 'Released agent 1.37.0.', modelCalls: 4 }));
    fs.writeFileSync(path.join(runFolder(child.id), 'work/agent/status.json'), JSON.stringify({ modelCalls: 4, costUsd: 0.5 }));
    spawned[1].child.emit('close', 0); await settle();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(agent, 'script-2.json'), 'utf8')), { code: 0, output: 'Released agent 1.37.0.' });
    assert.deepEqual(told.map(event => event.kind), ['started', 'finished']); assert.equal(told[1].run.status, 'completed');
    report(parent.id, 2, 'agent', 'pin'); report(parent.id, 3, 'pin', 'done'); fs.writeFileSync(path.join(agent, 'status.json'), JSON.stringify({ modelCalls: 6, costUsd: 0.25 }));
    const shown = await workspace.readRun(parent.id);
    assert.deepEqual(shown.blocks.map(b => [b.id, b.label, b.nextId, b.next]), [['act', 'act', 'agent__build', 'Agent: Build'], ['agent__build', 'Agent: Build', 'agent__ship', 'Agent: Ship'], ['agent__ship', 'Agent: Ship', 'pin', 'Pin'], ['pin', 'pin', 'done', 'Done']]);
    assert.deepEqual(shown.children.map(c => [c.status, c.modelCalls, c.costUsd]), [['completed', 4, 0.5]]); assert.equal(shown.costUsd, 0.25, 'each run keeps its own cost');
    const alone = await workspace.readRun(child.id); assert.deepEqual(alone.blocks.map(b => b.id), ['build', 'ship']); assert.deepEqual(alone.children, []); assert.deepEqual(alone.parent, { run: parent.id, block: 'agent' });
  } finally { restore(); }
});

test('a run in the other repository that fails, cannot start or is cancelled fails the call block; cancelling the first run cancels it; it waits for a free run place', async () => {
  const { second, caller, spawned, told, restore } = await twoRepositories();
  try {
    const parent = await workspace.startWorkspace({ requestId: '11111111-1111-4111-8111-111111111111', ref: 'main', workflowId: caller, inputs: {}, allow: [] }, 'token');
    const agent = path.join(runFolder(parent.id), 'work/agent'); fs.mkdirSync(agent, { recursive: true });
    const call = (visit, inputs) => { workspace.startChildRun(parent.id, 'agent', visit, inputs, '', 'token', event => told.push(event)); return settle(); };
    const result = visit => JSON.parse(fs.readFileSync(path.join(agent, `script-${visit}.json`), 'utf8'));
    // A required input without a value: nothing starts.
    await call(2, {}); assert.equal(spawned.length, 1); assert.deepEqual(result(2), { code: 1, output: 'Provide a valid Version' }); assert.deepEqual(told, [{ kind: 'failed', reason: 'Provide a valid Version' }]);
    // The other run ends without a result: the call block fails with how it ended.
    await call(3, { version: '1' }); assert.equal(spawned.length, 2); assert.deepEqual(saved(told[1].run.id, 'brief.json').allow, [], 'nothing was allowed under the call block');
    spawned[1].child.emit('close', 1); await settle(); assert.equal(result(3).code, 1); assert.equal(result(3).output, 'Repository checks failed. See the private run log.');
    // Cancelled by a person: the same.
    await call(4, { version: '1' }); workspace.cancelWorkspace(told.at(-1).run.id); await settle(); assert.equal(result(4).code, 1); assert.equal(told.at(-1).kind, 'finished');
    // The first run ends while the other is going: the other is cancelled, and no result is written for a run that is gone.
    await call(5, { version: '1' }); assert.equal(spawned.length, 4); spawned[0].child.emit('close', 0); await settle();
    assert.equal(spawned[3].child.killed, true); assert.equal(fs.existsSync(path.join(agent, 'script-5.json')), false);
    // A run that has not made its files yet cannot hand them over.
    noFiles.on = true; const early = await workspace.startWorkspace({ requestId: '33333333-3333-4333-8333-333333333333', ref: 'main', workflowId: caller, inputs: {}, allow: [] }, 'token'); noFiles.on = false;
    assert.throws(() => workspace.startChildRun(early.id, 'agent', 2, { version: '1' }, '', 'token', () => {}), error => error.status === 409 && error.message === 'The run has no files yet.');
    spawned.at(-1).child.emit('close', 0); await settle();
    // One run place: the first run holds it, so the other waits, says so once, and starts nothing.
    workspace.saveExecutionSettings({ parallelRuns: 1 }); told.length = 0;
    const single = await workspace.startWorkspace({ requestId: '22222222-2222-4222-8222-222222222222', ref: 'main', workflowId: caller, inputs: {}, allow: [] }, 'token');
    workspace.startChildRun(single.id, 'agent', 2, { version: '1' }, '', 'token', event => told.push(event)); await new Promise(resolve => setTimeout(resolve, 1200));
    assert.deepEqual(told, [{ kind: 'waiting' }]); assert.equal(spawned.length, 6); assert.equal(spawned.at(-1).args[1] === second, false);
    // A place is free again: it starts.
    workspace.saveExecutionSettings({ parallelRuns: 2 }); await new Promise(resolve => setTimeout(resolve, 1200));
    assert.deepEqual(told.map(event => event.kind), ['waiting', 'started']); assert.equal(spawned.at(-1).args[1], second);
  } finally { restore(); }
});

test('a call block can name the ref the other run starts from; a continued run continues the other repository’s earlier run from its changes', async () => {
  const { first, second, callee, spawned, told, restore } = await twoRepositories();
  try {
    const git = (...args) => childProcess.execFileSync('git', ['-C', second, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', ...args], { encoding: 'utf8' }).trim();
    git('commit', '-q', '--allow-empty', '-m', 'first'); git('branch', 'next'); const commit = git('rev-parse', 'HEAD');
    const named = await prepared(saveWrittenWorkflow(change(callee, ', draken_ref="next"').replace('Change the app', 'Change the app on next'), {}, first).id);
    const one = await workspace.startWorkspace({ requestId: '11111111-1111-4111-8111-111111111111', ref: 'main', workflowId: named, inputs: {}, allow: [] }, 'token');
    fs.mkdirSync(path.join(runFolder(one.id), 'work/agent'), { recursive: true });
    workspace.startChildRun(one.id, 'agent', 2, { version: '1' }, '', 'token', event => told.push(event)); await settle();
    assert.equal(spawned[1].args[2], 'next'); const earlier = told[0].run;
    // The other run ends blocked and leaves changes; so does the first run.
    for (const [id, folderCommit] of [[earlier.id, commit], [one.id, 'f'.repeat(40)]]) { fs.mkdirSync(path.join(runFolder(id), 'work'), { recursive: true });
      fs.writeFileSync(path.join(runFolder(id), 'work/changes.patch'), 'diff\n'); fs.writeFileSync(path.join(runFolder(id), 'work/source.json'), JSON.stringify({ commit: folderCommit }));
      fs.writeFileSync(path.join(runFolder(id), 'work/result.json'), JSON.stringify({ status: 'blocked', detail: 'Needs a person.', modelCalls: 1 })); }
    spawned[1].child.emit('close', 0); spawned[0].child.emit('close', 0); await settle();
    // The person replies; the first run continues, reaches the call block again, and the other repository's run goes on from its own changes.
    const two = await workspace.startWorkspace({ requestId: '22222222-2222-4222-8222-222222222222', ref: 'f'.repeat(40), workflowId: named, inputs: {}, allow: [], continueFrom: one.id }, 'token');
    fs.mkdirSync(path.join(runFolder(two.id), 'work/agent'), { recursive: true });
    workspace.startChildRun(two.id, 'agent', 2, { version: '1' }, '', 'token', event => told.push(event)); await settle();
    const later = told.at(-1).run; assert.equal(told.at(-1).kind, 'started'); assert.deepEqual([later.ref, later.continueFrom], [commit, earlier.id]);
    assert.equal(fs.readFileSync(path.join(runFolder(later.id), 'continue.patch'), 'utf8'), 'diff\n');
  } finally { restore(); }
});

test('the run’s host process asks for the other run over the API; what happens to it is told in the thread of the first run', async () => {
  const { second, caller, spawned, restore } = await twoRepositories();
  const server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const post = async (url, body) => { const response = await fetch(`http://127.0.0.1:${server.address().port}/api/factory${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' }, body: JSON.stringify(body) }); return { status: response.status, data: await response.json().catch(() => null) }; };
  try {
    const parent = await workspace.startWorkspace({ requestId: '11111111-1111-4111-8111-111111111111', ref: 'main', workflowId: caller, inputs: {}, allow: [] }, 'token');
    fs.mkdirSync(path.join(runFolder(parent.id), 'work/agent'), { recursive: true });
    const db = getDb(), at = new Date().toISOString();
    const thread = Number(db.prepare("INSERT INTO inbox_messages(connector,source_ref,sender,request,status,run_id,created_at,updated_at) VALUES ('manual','m1','admin','Add music.','running',?,?,?)").run(parent.id, at, at).lastInsertRowid);
    for (const body of [{ visit: 2 }, { block: 'agent' }, { block: 'agent', visit: 'two' }]) assert.equal((await post(`/workspaces/${parent.id}/calls`, body)).status, 400);
    assert.equal((await post(`/workspaces/${parent.id}/calls`, { block: 'missing', visit: 2, inputs: {} })).status, 404);
    assert.equal((await post(`/workspaces/${parent.id}/calls`, { block: 'agent', visit: 2, inputs: { version: '1.37.0' }, report: 'Pushed.' })).status, 202); await settle();
    assert.equal(spawned.length, 2); assert.equal(spawned[1].args[1], second); assert.equal(spawned[1].env.DRAKEN_FACTORY_TOKEN, 'token');
    const events = () => db.prepare('SELECT kind,text,data_json FROM inbox_events WHERE message_id=? ORDER BY id').all(thread).map(e => [e.kind, e.text, JSON.parse(e.data_json)]);
    const child = events()[0][2].runId;
    assert.deepEqual(events(), [['started', `Started run ${child.slice(0, 8)} in second on main.`, { runId: child, firstRun: parent.id, inputs: { version: '1.37.0' } }]]);
    assert.equal(saved(child, 'brief.json').parent.report, 'Pushed.');
    spawned[1].child.emit('close', 1); await settle();
    assert.equal(events()[1][0], 'finished'); assert.match(events()[1][1], new RegExp(`^Ended run ${child.slice(0, 8)} in second: failed\\.`)); assert.equal(db.prepare('SELECT status FROM inbox_messages WHERE id=?').get(thread).status, 'running');
  } finally { restore(); await new Promise(resolve => server.close(resolve)); }
});

test('the research run of a plan: one block, no outside action, no credentials file, the files it was given, and a name of its own in the list', async () => {
  getDb(); const first = folder('first'), credentials = path.join(root, 'agent.env'); fs.writeFileSync(credentials, 'GH_TOKEN=secret\n');
  saveRepository({ path: first, remote: 'https://github.com/someone/first.git', envFile: credentials, scriptEnvFile: credentials });
  const spawned = [], spawn = childProcess.spawn, ended = [];
  childProcess.spawn = (command, args, options) => { const child = new EventEmitter(); child.kill = () => child.emit('close', null); spawned.push({ args, env: options.env, child }); return child; };
  try {
    const input = { id: '11111111-1111-4111-8111-111111111111', plan: 7, repository: first, ref: 'main', instruction: 'Research and write the plan.', preface: 'You are asked for a PLAN.', given: { 'workflows.json': '[]', 'check-plan.cjs': '// check' } };
    await assert.rejects(workspace.startResearchRun({ ...input, id: 'nope' }, () => {}), /Invalid run request ID/);
    await assert.rejects(workspace.startResearchRun({ ...input, repository: path.join(root, 'elsewhere') }, () => {}), error => error.status === 409 && /Factory does not run in/.test(error.message));
    workspace.saveExecutionSettings({ thinking: 'high' });
    const run = await workspace.startResearchRun(input, finished => ended.push(finished)); assert.equal(spawned[0].env.DRAKEN_FACTORY_THINKING, 'high');
    assert.deepEqual([run.id, run.repository, run.ref, run.status, run.plan, run.workflowId], [input.id, first, 'main', 'running', 7, undefined]);
    assert.deepEqual([spawned[0].args[1], spawned[0].args[2]], [first, 'main']);
    assert.deepEqual([spawned[0].env.DRAKEN_WORKSPACE_REMOTE, spawned[0].env.DRAKEN_WORKSPACE_ENV_FILE, spawned[0].env.DRAKEN_WORKSPACE_SCRIPT_ENV_FILE, spawned[0].env.DRAKEN_FACTORY_TOKEN], ['https://github.com/someone/first.git', '', '', ''], 'it reads the repository and gets nothing to push or publish with');
    const brief = saved(run.id, 'brief.json');
    assert.deepEqual(brief.graph.blocks, [{ id: 'research', label: 'Research and write the plan', instruction: 'Research and write the plan.', external: false }]); assert.deepEqual(brief.graph.edges.map(e => [e.from, e.to, e.kind]), [['research', 'done', 'main']]);
    assert.deepEqual([brief.allow, brief.calls, brief.preface, brief.authorization], [[], {}, 'You are asked for a PLAN.', { kind: 'operator' }]);
    // The brief is one the run's host process accepts.
    const { loadBrief } = require('../scripts/factory-workspace/authorization.cjs'), loaded = loadBrief(path.join(runFolder(run.id), 'brief.json'), first, 'c'.repeat(40));
    assert.equal(loaded.brief.preface, 'You are asked for a PLAN.'); assert.equal(loaded.origin, undefined);
    const given = path.join(runFolder(run.id), 'given');
    assert.deepEqual(fs.readdirSync(given).sort(), ['check-plan.cjs', 'workflows.json']); assert.equal(fs.readFileSync(path.join(given, 'workflows.json'), 'utf8'), '[]');
    assert.equal(fs.statSync(given).mode & 0o055, 0o055, 'the container’s user can read the given files'); assert.equal(fs.statSync(path.join(given, 'workflows.json')).mode & 0o044, 0o044);
    assert.equal(workspace.researchFolder(run.id), path.join(runFolder(run.id), 'work/agent/plan'));
    assert.deepEqual((await workspace.readRuns()).runs.map(r => [r.workflowName, r.plan]), [['Research for plan 7', 7]]); assert.equal((await workspace.readRun(run.id)).workflowName, 'Research for plan 7');
    await assert.rejects(workspace.startResearchRun(input, () => {}), /EEXIST|already/, 'a run ID is used once');
    spawned[0].child.emit('close', 0); await settle(); assert.deepEqual(ended.map(r => r.id), [run.id]);
  } finally { childProcess.spawn = spawn; for (const { child } of spawned) child.emit('close', 0); }
});

test('work starts from what is published: a branch is fetched from the repository’s address with its credentials file; without an address the folder’s branch is used', async () => {
  const { publishedBranch } = require('../dist/factory/git');
  const local = folder('local'), remote = path.join(root, 'remote.git'), other = path.join(root, 'other');
  const git = (where, ...args) => childProcess.execFileSync('git', ['-C', where, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', ...args], { encoding: 'utf8' }).trim();
  git(local, 'commit', '-q', '--allow-empty', '-m', 'first'); childProcess.execFileSync('git', ['clone', '-q', '--bare', local, remote]);
  // Someone else publishes a commit on main and a new branch; this machine's folder has not seen them.
  childProcess.execFileSync('git', ['clone', '-q', remote, other]); git(other, 'commit', '-q', '--allow-empty', '-m', 'second'); git(other, 'push', '-q', 'origin', 'main'); git(other, 'checkout', '-q', '-b', 'feat/layer'); git(other, 'commit', '-q', '--allow-empty', '-m', 'third'); git(other, 'push', '-q', 'origin', 'feat/layer');
  const repository = { path: local, remote, envFile: path.join(root, 'none.env') };
  assert.equal(publishedBranch({ ...repository, remote: '' }, 'main'), 'main');
  assert.equal(publishedBranch(repository, 'main'), 'origin/main'); assert.equal(git(local, 'rev-parse', 'origin/main'), git(other, 'rev-parse', 'origin/main')); assert.notEqual(git(local, 'rev-parse', 'main'), git(local, 'rev-parse', 'origin/main'));
  assert.equal(publishedBranch(repository, 'feat/layer'), 'origin/feat/layer'); assert.equal(git(local, 'rev-parse', 'origin/feat/layer'), git(other, 'rev-parse', 'HEAD'));
  // The credentials file's values are given to this one command.
  // Git writes a trace file when GIT_TRACE names one: the file shows that the value reached the command, whole, with the = in it.
  const seen = path.join(root, 'trace=file'), env = path.join(root, 'repo.env'); fs.writeFileSync(env, `# a comment\nnot a setting\nGIT_TRACE=${seen}\n`);
  publishedBranch({ ...repository, envFile: env }, 'main'); assert.equal(fs.existsSync(seen), true);
  // The address cannot be reached: the folder's own branch when it has one, else what was last seen of the published one.
  const gone = { ...repository, remote: path.join(root, 'gone.git') };
  assert.equal(publishedBranch(gone, 'main'), 'main'); assert.equal(publishedBranch(gone, 'feat/layer'), 'origin/feat/layer');
});
