const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { getDb, closeDb } = require('../dist/db/schema');
const { saveWrittenWorkflow } = require('../dist/factory/written-workflow');
const { saveRepository } = require('../dist/factory/repositories');
const { readFactory } = require('../dist/factory/service');
const { disableWorkflow, enableWorkflow, deleteWorkflow, workflowState } = require('../dist/factory/workflow-state');
const { prepareDiscoveredEnrichments } = require('../dist/factory/enrichment');
const { savedWorkflowCandidates } = require('../dist/factory/learning-store');
const { prepareWorkflowEnrichment } = require('../dist/sync/summary-preparation');
const { startWorkspace } = require('../dist/factory/workspace');
const { createApp } = require('../dist/server');

const small = label => `digraph workflow {
  graph [label="${label}"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  look [label="Look", prompt="Look at the thing."]
  act [label="Act", prompt="Change the thing."]
  start -> look
  look -> act
  act -> done
}`;
// A workflow with one block that runs another workflow.
const calling = (label, called) => `digraph workflow {
  graph [label="${label}"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  look [label="Look", prompt="Look at the thing."]
  other [label="Run the other", prompt="Run the other workflow.", type="draken.workflow", draken_call="${called}"]
  start -> look
  look -> other
  other -> done
}`;
let root, repo, db, prior, server;
const signal = () => new AbortController().signal;
// What Factory shows: each workflow's purpose, and whether it is shown as disabled.
const shown = async () => (await readFactory(undefined, signal())).proposals.map(proposal => `${proposal.task.workflow.purpose}${proposal.disabled ? ' (disabled)' : ''}`).sort();
// The saved workflows that learning gives to the model with a comparison.
const known = () => savedWorkflowCandidates(fs.realpathSync(repo)).map(candidate => candidate.workflow.purpose).sort();
const refused = (action, status, message) => assert.throws(action, error => error.status === status && message.test(error.message), String(message));
// The purposes that preparation asks the model about.
async function prepared() {
  const asked = [], run = Number(db.prepare("INSERT INTO background_runs(summary_model,final_model,max_invocations,total_entries,started_at,input_key,stage) VALUES ('s','f',9,0,?,?,'test')").run(new Date().toISOString(), `state-${Math.random()}`).lastInsertRowid);
  await prepareDiscoveredEnrichments(run, 'fixture/final', async payload => { asked.push(JSON.stringify(payload).match(/(Keep this|Disable this|Delete this)/)?.[1]);
    return JSON.stringify({ inputs: [], steps: [1, 2].map(step => ({ step, approach: `Do step ${step}.`, checks: [`Step ${step} is reported.`] })), review: ['Compare.'], completion: ['Done.'], risks: [] }); }, signal());
  return asked.sort();
}
const start = id => startWorkspace({ requestId: crypto.randomUUID(), ref: 'main', workflowId: id }, 'token');
beforeEach(() => {
  closeDb(); prior = { ...process.env }; root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-state-')); repo = path.join(root, 'repo');
  fs.mkdirSync(repo); execFileSync('git', ['init', '-q', repo]);
  Object.assign(process.env, { DRAKEN_DATA_DIR: path.join(root, 'data'), DRAKEN_PI_SESSIONS_DIR: path.join(root, 'sessions'), DRAKEN_NO_AUTH: 'true', DRAKEN_HOST: '127.0.0.1' });
  db = getDb(); saveRepository({ path: repo });
});
afterEach(async () => {
  if (server) { await new Promise(resolve => server.close(resolve)); server = undefined; }
  closeDb(); for (const key of Object.keys(process.env)) if (!(key in prior)) delete process.env[key]; Object.assign(process.env, prior);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a disabled workflow is shown as disabled, is not prepared or run, and learning still knows it; Enable puts it back', async () => {
  const kept = saveWrittenWorkflow(small('Keep this')), off = saveWrittenWorkflow(small('Disable this'));
  assert.equal(workflowState(off.id), 'enabled'); assert.equal(workflowState('f'.repeat(64)), undefined);
  disableWorkflow(off.id);
  assert.equal(workflowState(off.id), 'disabled'); assert.equal(workflowState(kept.id), 'enabled');
  assert.deepEqual(await shown(), ['Disable this (disabled)', 'Keep this']);
  // Shown by its name only: its guidance and blocks are not read for the page.
  const page = (await readFactory(undefined, signal())).proposals.find(proposal => proposal.id === off.id);
  assert.equal(page.enrichment, undefined); assert.equal(page.graph, undefined);
  assert.deepEqual(known(), ['Disable this', 'Keep this'], 'learning still compares new work with it');
  assert.deepEqual(await prepared(), ['Keep this'], 'no preparation call for it');
  await assert.rejects(prepareWorkflowEnrichment(off.id, { requestId: crypto.randomUUID(), retry: false }, signal()), error => error.status === 404);
  await assert.rejects(start(off.id), error => error.status === 409 && error.message === 'This workflow is disabled. Enable it in Factory first.');
  refused(() => disableWorkflow(off.id), 404, /Workflow not found/);
  refused(() => enableWorkflow(kept.id), 404, /Workflow not found/);
  enableWorkflow(off.id);
  assert.equal(workflowState(off.id), 'enabled'); assert.deepEqual(await shown(), ['Disable this', 'Keep this']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_states').get().n, 0);
  assert.deepEqual(await prepared(), ['Disable this'], 'preparation continues where it stopped');
});

test('a deleted workflow is in no list and no model input; its records stay', async () => {
  const kept = saveWrittenWorkflow(small('Keep this')), gone = saveWrittenWorkflow(small('Delete this')), off = saveWrittenWorkflow(small('Disable this'));
  deleteWorkflow(gone.id); disableWorkflow(off.id); deleteWorkflow(off.id);
  assert.equal(workflowState(gone.id), 'deleted'); assert.equal(workflowState(off.id), 'deleted', 'a disabled workflow can be deleted');
  assert.deepEqual(await shown(), ['Keep this']);
  assert.deepEqual(known(), ['Keep this'], 'learning does not send it to the model');
  assert.deepEqual(await prepared(), ['Keep this']);
  await assert.rejects(start(gone.id), error => error.status === 409 && error.message === 'This workflow was deleted.');
  await assert.rejects(prepareWorkflowEnrichment(gone.id, { requestId: crypto.randomUUID(), retry: false }, signal()), error => error.status === 404);
  // Nothing is erased.
  assert.ok(db.prepare('SELECT 1 FROM workflow_discoveries WHERE id=?').get(gone.id)); assert.ok(fs.existsSync(gone.file));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM workflow_graphs WHERE workflow_id=? AND status='completed'").get(gone.id).n, 1);
  assert.deepEqual(db.prepare('SELECT state FROM workflow_states WHERE workflow_id=?').get(gone.id), { state: 'deleted' });
  assert.match(db.prepare('SELECT changed_at FROM workflow_states WHERE workflow_id=?').get(gone.id).changed_at, /^\d{4}-\d\d-\d\dT/);
  // A deleted workflow has no further action.
  for (const action of [disableWorkflow, enableWorkflow, deleteWorkflow]) refused(() => action(gone.id), 404, /Workflow not found/);
  for (const bad of ['', 'x', 'a'.repeat(64), undefined, 7, null]) for (const action of [disableWorkflow, enableWorkflow, deleteWorkflow]) refused(() => action(bad), 404, /Workflow not found/);
  assert.equal(workflowState(kept.id), 'enabled');
});

test('a workflow that another one runs as a block cannot leave before that one', async () => {
  const inner = saveWrittenWorkflow(small('Inner work')), outer = saveWrittenWorkflow(calling('Outer work', inner.id)), second = saveWrittenWorkflow(calling('Second outer work', inner.id));
  refused(() => disableWorkflow(inner.id), 409, /^“Outer work”, “Second outer work” run this workflow as a block\. Disable those workflows first\.$/);
  refused(() => deleteWorkflow(inner.id), 409, /^“Outer work”, “Second outer work” run this workflow as a block\. Delete those workflows first\.$/);
  disableWorkflow(second.id);
  refused(() => disableWorkflow(inner.id), 409, /^“Outer work” runs this workflow as a block\. Disable that workflow first\.$/);
  disableWorkflow(outer.id); disableWorkflow(inner.id);
  assert.deepEqual(await shown(), ['Inner work (disabled)', 'Outer work (disabled)', 'Second outer work (disabled)']);
  // Disabled workflows that run it still keep it from being deleted: they can be enabled again.
  refused(() => deleteWorkflow(inner.id), 409, /^“Outer work”, “Second outer work” run this workflow as a block\. Delete those workflows first\.$/);
  // A workflow cannot be enabled while a workflow it runs is not enabled.
  refused(() => enableWorkflow(outer.id), 409, /^This workflow runs “Inner work” as a block\. Enable that workflow first\.$/);
  enableWorkflow(inner.id); enableWorkflow(outer.id);
  deleteWorkflow(second.id);
  refused(() => deleteWorkflow(inner.id), 409, /^“Outer work” runs this workflow as a block\. Delete that workflow first\.$/);
  deleteWorkflow(outer.id); deleteWorkflow(inner.id);
  assert.deepEqual(await shown(), []);
  // A new workflow cannot run a deleted or disabled one as a block.
  refused(() => saveWrittenWorkflow(calling('Late caller', inner.id)), 400, /calls a workflow that does not exist/);
});

test('adding the file of a disabled or deleted workflow again brings it back as the same workflow, enabled', async () => {
  const first = saveWrittenWorkflow(small('Come back')); deleteWorkflow(first.id); assert.deepEqual(await shown(), []);
  const again = saveWrittenWorkflow(small('Come back'));
  assert.equal(again.id, first.id); assert.equal(again.created, false); assert.equal(workflowState(first.id), 'enabled');
  disableWorkflow(first.id); saveWrittenWorkflow(small('Come back'));
  assert.deepEqual(await shown(), ['Come back']); assert.equal(db.prepare('SELECT COUNT(*) n FROM workflow_states').get().n, 0);
});

test('the Factory API disables, enables and deletes: 204, 404 when the workflow is not in the state for it, 409 with the reason', async () => {
  server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/factory`, post = (id, action) => fetch(`${base}/${id}/${action}`, { method: 'POST' });
  const ids = async () => (await (await fetch(base)).json()).proposals.map(proposal => [proposal.task.workflow.purpose, proposal.disabled === true]).sort();
  const kept = saveWrittenWorkflow(small('Keep this')), other = saveWrittenWorkflow(small('Disable this'));
  const disabled = await post(other.id, 'disable'); assert.equal(disabled.status, 204); assert.equal(await disabled.text(), '');
  assert.deepEqual(await ids(), [['Disable this', true], ['Keep this', false]]);
  assert.equal((await post(other.id, 'disable')).status, 404); assert.equal((await post(kept.id, 'enable')).status, 404);
  assert.equal((await post(other.id, 'enable')).status, 204); assert.deepEqual(await ids(), [['Disable this', false], ['Keep this', false]]);
  assert.equal((await post(other.id, 'delete')).status, 204); assert.deepEqual(await ids(), [['Keep this', false]]);
  const repeated = await post(other.id, 'delete'); assert.equal(repeated.status, 404); assert.deepEqual(await repeated.json(), { error: 'Workflow not found.' });
  for (const action of ['disable', 'enable', 'delete']) { assert.equal((await post('f'.repeat(64), action)).status, 404); assert.equal((await post('not-an-id', action)).status, 404); }
  const inner = saveWrittenWorkflow(small('Inner work')); saveWrittenWorkflow(calling('Outer work', inner.id));
  const blocked = await post(inner.id, 'delete'); assert.equal(blocked.status, 409); assert.match((await blocked.json()).error, /“Outer work” runs this workflow as a block/);
});

test('an existing database gets the table and the two lists on upgrade, with every workflow still enabled', () => {
  const saved = saveWrittenWorkflow(small('Old workflow'));
  // As it was before change 6: the changes after it (the plans of change 7, the sites of changes 8 and 9) are not made yet either.
  db.exec('DROP VIEW listed_workflow_discoveries; DROP VIEW known_workflow_discoveries; DROP TABLE workflow_states; DROP TABLE plan_work; DROP TABLE plan_items; DROP TABLE plans; DROP TABLE site_domains; DROP TABLE sites'); db.pragma('user_version=5'); closeDb(); db = getDb();
  assert.equal(db.pragma('user_version', { simple: true }), 9);
  for (const view of ['listed_workflow_discoveries', 'known_workflow_discoveries']) assert.deepEqual(db.prepare(`SELECT id FROM ${view}`).all().map(row => row.id), [saved.id]);
  assert.throws(() => db.prepare("INSERT INTO workflow_states VALUES (?,'removed','now')").run(saved.id), /CHECK constraint failed/);
});
