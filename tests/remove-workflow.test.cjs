const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { getDb, closeDb } = require('../dist/db/schema');
const { saveWrittenWorkflow } = require('../dist/factory/written-workflow');
const { saveRepository } = require('../dist/factory/repositories');
const { readFactory } = require('../dist/factory/service');
const { removeWorkflow, workflowRemoved } = require('../dist/factory/remove-workflow');
const { prepareDiscoveredEnrichments } = require('../dist/factory/enrichment');
const { requestGraphRebuild } = require('../dist/factory/graph-store');
const { savedWorkflowCandidates } = require('../dist/factory/learning-store');
const { prepareWorkflowEnrichment } = require('../dist/sync/summary-preparation');
const { startWorkspace } = require('../dist/factory/workspace');
const { createApp } = require('../dist/server');

const small = (label, extra = '') => `digraph workflow {
  graph [label="${label}"]
  start [shape=Mdiamond]
  done [shape=Msquare]
  look [label="Look", prompt="Look at the thing."]
  act [label="Act", prompt="Change the thing."]
  ${extra}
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
const listed = async () => (await readFactory(undefined, signal())).proposals.map(proposal => proposal.task.workflow.purpose).sort();
const refused = (action, status, message) => assert.throws(action, error => error.status === status && message.test(error.message), String(message));
beforeEach(() => {
  closeDb(); prior = { ...process.env }; root = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-remove-')); repo = path.join(root, 'repo');
  fs.mkdirSync(repo); execFileSync('git', ['init', '-q', repo]);
  Object.assign(process.env, { DRAKEN_DATA_DIR: path.join(root, 'data'), DRAKEN_PI_SESSIONS_DIR: path.join(root, 'sessions'), DRAKEN_NO_AUTH: 'true', DRAKEN_HOST: '127.0.0.1' });
  db = getDb(); saveRepository({ path: repo });
});
afterEach(async () => {
  if (server) { await new Promise(resolve => server.close(resolve)); server = undefined; }
  closeDb(); for (const key of Object.keys(process.env)) if (!(key in prior)) delete process.env[key]; Object.assign(process.env, prior);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a removed workflow leaves Factory and gets no preparation; its records stay', async () => {
  const kept = saveWrittenWorkflow(small('Keep this')), gone = saveWrittenWorkflow(small('Remove this'));
  assert.deepEqual(await listed(), ['Keep this', 'Remove this']); assert.equal(workflowRemoved(gone.id), false);
  removeWorkflow(gone.id);
  assert.equal(workflowRemoved(gone.id), true); assert.equal(workflowRemoved(kept.id), false);
  assert.deepEqual(await listed(), ['Keep this']);
  // Nothing of it is deleted.
  assert.ok(db.prepare('SELECT 1 FROM workflow_discoveries WHERE id=?').get(gone.id)); assert.ok(fs.existsSync(gone.file));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM workflow_graphs WHERE workflow_id=? AND status='completed'").get(gone.id).n, 1);
  assert.match(db.prepare('SELECT removed_at FROM removed_workflows WHERE workflow_id=?').get(gone.id).removed_at, /^\d{4}-\d\d-\d\dT/);
  // Preparation asks the model only for the workflow that is still listed.
  const asked = [], run = Number(db.prepare("INSERT INTO background_runs(summary_model,final_model,max_invocations,total_entries,started_at,input_key,stage) VALUES ('s','f',9,0,?,?,'test')").run(new Date().toISOString(), 'remove-test').lastInsertRowid);
  await prepareDiscoveredEnrichments(run, 'fixture/final', async payload => { asked.push(JSON.stringify(payload)); return JSON.stringify({ inputs: [], steps: [1, 2].map(step => ({ step, approach: `Do step ${step}.`, checks: [`Step ${step} is reported.`] })), review: ['Compare.'], completion: ['Done.'], risks: [] }); }, signal());
  assert.equal(asked.length, 1); assert.match(asked[0], /Keep this/); assert.doesNotMatch(asked[0], /Remove this/);
  // The actions on a workflow do not find it.
  refused(() => requestGraphRebuild(gone.id), 404, /Workflow not found/);
  await assert.rejects(prepareWorkflowEnrichment(gone.id, { requestId: crypto.randomUUID(), retry: false }, signal()), error => error.status === 404);
  await assert.rejects(startWorkspace({ requestId: crypto.randomUUID(), ref: 'main', workflowId: gone.id }, 'token'), error => error.status === 409 && /This workflow was removed from Factory/.test(error.message));
  // Removing it again, or something that is not a listed workflow, is not found.
  refused(() => removeWorkflow(gone.id), 404, /Workflow not found/);
  for (const bad of ['', 'x', 'a'.repeat(64), undefined, 7, null]) refused(() => removeWorkflow(bad), 404, /Workflow not found/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM removed_workflows').get().n, 1);
});

test('learning still knows a removed workflow, so the same work does not make it again', () => {
  const gone = saveWrittenWorkflow(small('Remove this')); saveWrittenWorkflow(small('Keep this'));
  const known = () => savedWorkflowCandidates(fs.realpathSync(repo)).map(candidate => candidate.workflow.purpose).sort();
  assert.deepEqual(known(), ['Keep this', 'Remove this']);
  removeWorkflow(gone.id);
  assert.deepEqual(known(), ['Keep this', 'Remove this']);
});

test('a workflow that another one runs as a block cannot be removed while that block is there', async () => {
  const inner = saveWrittenWorkflow(small('Inner work')), outer = saveWrittenWorkflow(calling('Outer work', inner.id)), second = saveWrittenWorkflow(calling('Second outer work', inner.id));
  refused(() => removeWorkflow(inner.id), 409, /^“Outer work”, “Second outer work” run this workflow as a block\. Remove those workflows first, or relearn them without this block\.$/);
  assert.deepEqual(await listed(), ['Inner work', 'Outer work', 'Second outer work']);
  removeWorkflow(second.id);
  refused(() => removeWorkflow(inner.id), 409, /^“Outer work” runs this workflow as a block\. Remove that workflow first, or relearn it without this block\.$/);
  removeWorkflow(outer.id); removeWorkflow(inner.id);
  assert.deepEqual(await listed(), []);
  // A new workflow cannot run a removed one as a block.
  refused(() => saveWrittenWorkflow(calling('Late caller', inner.id)), 400, /calls a workflow that does not exist/);
});

test('adding the file of a removed workflow again brings it back as the same workflow', async () => {
  const first = saveWrittenWorkflow(small('Come back')); removeWorkflow(first.id); assert.deepEqual(await listed(), []);
  const again = saveWrittenWorkflow(small('Come back'));
  assert.equal(again.id, first.id); assert.equal(again.created, false); assert.equal(workflowRemoved(first.id), false);
  assert.deepEqual(await listed(), ['Come back']); assert.equal(db.prepare('SELECT COUNT(*) n FROM removed_workflows').get().n, 0);
});

test('the Factory API removes a workflow: 204, then 404 for the same or an unknown workflow', async () => {
  server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/factory`, remove = id => fetch(`${base}/${id}/remove`, { method: 'POST' });
  const kept = saveWrittenWorkflow(small('Keep this')), gone = saveWrittenWorkflow(small('Remove this'));
  const first = await remove(gone.id); assert.equal(first.status, 204); assert.equal(await first.text(), '');
  const page = await (await fetch(base)).json(); assert.deepEqual(page.proposals.map(proposal => proposal.id), [kept.id]);
  const repeated = await remove(gone.id); assert.equal(repeated.status, 404); assert.deepEqual(await repeated.json(), { error: 'Workflow not found.' });
  assert.equal((await remove('f'.repeat(64))).status, 404); assert.equal((await remove('not-an-id')).status, 404);
  const inner = saveWrittenWorkflow(small('Inner work')); saveWrittenWorkflow(calling('Outer work', inner.id));
  const blocked = await remove(inner.id); assert.equal(blocked.status, 409); assert.match((await blocked.json()).error, /“Outer work” runs this workflow as a block/);
});

test('an existing database gets the table and the list on upgrade, with every workflow still listed', () => {
  const saved = saveWrittenWorkflow(small('Old workflow'));
  db.exec('DROP VIEW listed_workflow_discoveries; DROP TABLE removed_workflows'); db.pragma('user_version=5'); closeDb(); db = getDb();
  assert.equal(db.pragma('user_version', { simple: true }), 6);
  assert.deepEqual(db.prepare('SELECT id FROM listed_workflow_discoveries').all().map(row => row.id), [saved.id]);
});
