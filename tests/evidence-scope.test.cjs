const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { prepareEvidence } = require('../dist/evidence');
const before = '2026-01-08T00:00:00.000Z';
let dependencies, searched, calls;
const plan = (overrides = {}) => ({ scope: 'project', sessions: [], query: 'recorded engineering work', kind: 'sources', recent: true, ...overrides });
beforeEach(() => {
  searched = []; calls = [];
  dependencies = {
    sessions: async () => [{ id: 'atlas', workspace: '/atlas', title: 'Atlas' }, { id: 'beacon', workspace: '/beacon', title: 'Beacon' }],
    search: async query => { searched.push(query); return { mode: 'synthetic', results: [], limitations: 'Empty search.' }; },
    read: async () => assert.fail('No original may be read without a selected ID'),
    cleanText: (text, limit) => text.slice(0, limit),
  };
});
const request = (question, output = plan()) => ({ question, before, signal: new AbortController().signal,
  ask: async (payload, system) => { calls.push({ payload, system }); return JSON.stringify(payload.task === 'plan_evidence' ? output : { scope: 'project', selected: [] }); } });

for (const [scope, kind] of [['unrelated', 'unrelated'], ['unclear', 'clarify'], ['project', 'ready']]) {
  test(`${scope} is distinct from missing evidence and scope refusals do not search`, async () => {
    const result = await prepareEvidence(request('A current user request', scope === 'project' ? plan() : { scope }), dependencies);
    assert.equal(result.kind, kind); assert.deepEqual(result.refs, []); assert.equal(calls.length, scope === 'project' ? 2 : 1);
    if (kind === 'ready') { assert.match(result.text, /No match is not proof/); assert.equal(searched[0].limit, 64); assert.equal(searched[0].before, before); }
    else { assert.equal(searched.length, 0); assert.ok(result.message); assert.equal(JSON.parse(result.text).scope, scope); }
  });
}

test('planning receives actual turns and an untrusted refinement; the model supplies scope and query, not word rules', async () => {
  await prepareEvidence({ ...request('What do you think should be next?', plan({ sessions: ['P1'], query: 'Atlas architecture outcomes' })),
    lookupQuestion: 'Untrusted suggested search', previousQuestions: Array(10).fill('q'.repeat(900)), briefing: 'b'.repeat(9000), scope: { session_ids: ['atlas'] } }, dependencies);
  assert.match(searched[0].question, /Atlas architecture outcomes/); assert.deepEqual(searched[0].session_ids, ['atlas']);
  const { payload, system } = calls[0];
  assert.equal(payload.question, 'What do you think should be next?'); assert.equal(payload.search_hint, 'Untrusted suggested search');
  assert.deepEqual(payload.sessions, [{ id: 'P1', workspace: '/atlas', title: 'Atlas' }]);
  assert.equal(payload.previous_user_messages.length, 6); assert.ok(payload.previous_user_messages.every(text => text.length <= 500));
  assert.ok(payload.briefing.length <= 4000); assert.match(system, /architecture opinions/); assert.match(system, /Do not classify by keywords/);
  assert.equal(calls[1].payload.question, payload.question);
});

for (const question of ['Whatsup currently woth draken?', 'How are things going?', 'And now?', '¿Cómo va el proyecto?']) {
  test(`model interpretation controls retrieval for ${JSON.stringify(question)}`, async () => {
    await prepareEvidence(request(question, plan({ sessions: ['P2'], query: 'Beacon latest implemented outcomes' })), dependencies);
    assert.deepEqual(searched[0].session_ids, ['beacon']); assert.equal(searched[0].recent, true);
    assert.equal(calls[0].payload.question, question);
  });
}

test('historical requests, project switches, multiple sessions and recall follow the validated model plan', async () => {
  for (const [output, expected] of [
    [plan({ sessions: ['P1'], recent: false }), ['atlas']],
    [plan({ sessions: ['P2'] }), ['beacon']],
    [plan({ sessions: ['P1', 'P2'] }), ['atlas', 'beacon']],
    [plan({ kind: 'conversation', recent: false, sessions: ['P1'] }), undefined],
    [plan({ kind: 'all', sessions: ['P1'] }), undefined],
    [plan(), undefined],
  ]) {
    await prepareEvidence({ ...request('A natural-language request', output), previousQuestions: ['Tell me about Atlas'] }, dependencies);
    assert.deepEqual(searched.at(-1).session_ids, expected); assert.equal(searched.at(-1).recent, output.recent); assert.equal(searched.at(-1).kind, output.kind === 'all' ? undefined : output.kind);
  }
});

test('an explicit host scope cannot be widened by the model, including for recall', async () => {
  await prepareEvidence({ ...request('Recall our discussion', plan({ kind: 'conversation' })), scope: { session_ids: ['atlas'] } }, dependencies);
  assert.deepEqual(searched[0].session_ids, ['atlas']);
  await assert.rejects(prepareEvidence({ ...request('Status?', plan({ sessions: ['P2'] })), scope: { session_ids: ['atlas'] } }, dependencies), /Evidence planning returned invalid/);
});

test('invalid planning fails before search, without repair, fallback, or invented source access', async () => {
  for (const output of [null, {}, { scope: 'unclear', query: 'extra' }, plan({ sessions: ['P3'] }), plan({ sessions: ['P1', 'P1'] }), plan({ sessions: ['P0'] }), plan({ kind: 'invented' }), plan({ recent: 'true' }), plan({ query: '' }), plan({ query: 'x'.repeat(2001) }), plan({ before: '2099-01-01' })]) {
    await assert.rejects(prepareEvidence(request('Status?', output), dependencies), /Evidence planning returned invalid/);
  }
  assert.equal(searched.length, 0); assert.ok(calls.every(call => call.payload.task === 'plan_evidence'));
});

test('an actual workflow-start request exits planning before history search, including with no sessions', async () => {
  dependencies.sessions=async()=>[];
  const result=await prepareEvidence({...request('Run my saved workflow',{action:'start_workflow'}),allowWorkflowStart:true},dependencies);
  assert.deepEqual(result,{kind:'ready',text:'',refs:[],workflowStart:true});assert.equal(calls.length,1);assert.equal(searched.length,0);
  await assert.rejects(prepareEvidence(request('Run my saved workflow',plan({action:'start_workflow'})),dependencies),/Evidence planning/);
  await assert.rejects(prepareEvidence({...request('Create it',plan({action:'create_workflow'})),allowWorkflowStart:true},dependencies),/Evidence planning/);
  assert.equal(searched.length,0);
});

test('actual turns require an explicit allowed operation, without a silent search fallback', async () => {
  for (const output of [plan(), {scope:'unrelated'}, {action:'invented'}, {action:'start_workflow',scope:'project'}, {action:'clarify',message:''}, {action:'create_workflow',scope:'unrelated'}]) {
    await assert.rejects(prepareEvidence({...request('Create a draft PR',output),allowWorkflowStart:true,allowWorkflowCreation:true},dependencies),/Evidence planning/);
  }
  assert.equal(searched.length,0);
  const result=await prepareEvidence({...request('Save and run that',{action:'clarify',message:'Save a reusable workflow or run an existing one first?'}),allowWorkflowStart:true,allowWorkflowCreation:true},dependencies);
  assert.equal(result.kind,'clarify');assert.match(result.message,/Save/);assert.equal(searched.length,0);
  const unrelated=await prepareEvidence({...request('A different subject',{action:'answer',scope:'unrelated'}),allowWorkflowStart:true},dependencies);
  assert.equal(unrelated.kind,'unrelated');assert.equal(searched.length,0);
});

test('PR requests and corrections carry the actual conversation into operation planning', async () => {
  const original='We have this new feature code running locally, can you create new draft pr with this version and check if all things looks good in pr, no dead code or architectural breaks';
  for (const question of [original,'But you can run workflow for this task']) {
    const discussion=[{role:'user',text:original},{role:'assistant',text:"I can't create the PR or inspect the repository directly here."}];
    const result=await prepareEvidence({...request(question,{action:'start_workflow'}),discussion,allowWorkflowStart:true,allowWorkflowCreation:true},dependencies);
    assert.equal(result.workflowStart,true);assert.equal(searched.length,0);
    assert.deepEqual(calls.at(-1).payload.allowed_actions,['answer','clarify','create_workflow','start_workflow']);
    assert.deepEqual(calls.at(-1).payload.recent_discussion,discussion);
    assert.match(calls.at(-1).system,/need not say/);assert.match(calls.at(-1).system,/earlier assistant incorrectly refused/);
  }
});

test('search failure remains a failure after planning, not a scope decision or empty evidence', async () => {
  dependencies.search = async () => { throw Error('Synthetic unavailable archive'); };
  await assert.rejects(prepareEvidence(request('Current status?'), dependencies), /unavailable archive/); assert.equal(calls.length, 1);
});

test('cancellation at catalog, planning and search boundaries stops later work', async () => {
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(prepareEvidence({ ...request('Status?'), signal: aborted.signal }, dependencies), /abort/i);
  assert.equal(calls.length, 0);
  const controller = new AbortController();
  await assert.rejects(prepareEvidence({ ...request('Status?'), signal: controller.signal, ask: async () => { controller.abort(); return JSON.stringify(plan()); } }, dependencies), /abort/i);
  assert.equal(searched.length, 0);
  const next = new AbortController();
  dependencies.search = async () => { next.abort(); return { results: [], mode: 'synthetic', limitations: '' }; };
  await assert.rejects(prepareEvidence({ ...request('Status?'), signal: next.signal }, dependencies), /abort/i);
  assert.equal(calls.length, 1);
});
