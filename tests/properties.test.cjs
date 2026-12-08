// Property tests: fast-check generates many inputs and checks rules that must hold for all of them.
// A failure prints the smallest input that breaks the rule and a seed to replay it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const fc = require('fast-check');
const { validateSummary, validateGroups } = require('../dist/sync/summary-validation');
const { cleanText, normalizeEntry, digest } = require('../dist/sync/normalize');
const { fileRecords } = require('../dist/sync/jsonl');
const { renderGraphDot, parseGraphDot } = require('../dist/workflow-learning/graph');
const { prepareEvidence } = require('../dist/evidence');

const runs = { numRuns: 300 };
const states = ['requested', 'in_progress', 'reported_done', 'validated', 'blocked', 'superseded', 'unclear'];
const allowed = new Set(['E1', 'E2', 'E3', 'C1']);
/** A value of the right shape most of the time, and any JSON value otherwise. */
const loose = shape => fc.oneof({ weight: 4, arbitrary: shape }, { weight: 1, arbitrary: fc.jsonValue() });
const ref = fc.oneof({ weight: 6, arbitrary: fc.constantFrom(...allowed) }, { weight: 1, arbitrary: fc.string() });
const observation = fc.record({ topic: fc.string({ minLength: 1, maxLength: 100 }).filter(text => text.trim().length > 0), state: fc.constantFrom(...states),
  summary: fc.string({ minLength: 1, maxLength: 200 }).filter(text => text.trim().length > 0), evidence: fc.array(fc.constantFrom(...allowed), { minLength: 1, maxLength: 6 }) });
const summaryLike = fc.oneof(fc.record({ observations: fc.array(observation, { minLength: 1, maxLength: 8 }), limitations: fc.array(fc.string({ minLength: 1, maxLength: 80 }).filter(text => text.trim().length > 0), { maxLength: 3 }) }), fc.record({
  observations: loose(fc.array(loose(fc.record({
    topic: loose(fc.string({ maxLength: 120 })), state: loose(fc.constantFrom(...states)),
    summary: loose(fc.string({ maxLength: 1100 })), evidence: loose(fc.array(ref, { maxLength: 6 })),
  })), { maxLength: 30 })),
  limitations: loose(fc.array(loose(fc.string({ maxLength: 600 })), { maxLength: 14 })),
}));

test('a summary accepted from a model cites only supplied references and stays within its limits', () => {
  let accepted = 0;
  fc.assert(fc.property(summaryLike, value => {
    let result;
    try { result = validateSummary(value, allowed); } catch (error) { assert.ok(error instanceof Error); return; }
    accepted++;
    assert.ok(result.observations.length <= 24 && result.limitations.length <= 12);
    assert.ok(result.observations.length + result.limitations.length > 0);
    for (const item of result.observations) {
      assert.ok(states.includes(item.state));
      assert.ok(item.evidence.length > 0 && item.evidence.every(id => allowed.has(id)));
      assert.equal(new Set(item.evidence).size, item.evidence.length);
      assert.ok(item.topic.length <= 100 && item.summary.length <= 1000);
    }
    assert.deepEqual(validateSummary(result, allowed), result, 'checking an accepted summary again changes nothing');
  }), runs);
  assert.ok(accepted > 0, 'the generator must produce some acceptable summaries');
});

test('accepted topic groups place every observation exactly once', () => {
  const members = new Set(['o1', 'o2', 'o3', 'o4']);
  const member = fc.oneof({ weight: 8, arbitrary: fc.constantFrom(...members) }, { weight: 1, arbitrary: fc.string() });
  let accepted = 0;
  const valid = fc.tuple(fc.shuffledSubarray([...members], { minLength: members.size }), fc.array(fc.boolean(), { minLength: 3, maxLength: 3 })).map(([order, cuts]) => {
    const groups = [{ topic: 'Topic', members: [order[0]] }];
    order.slice(1).forEach((id, index) => cuts[index] ? groups.push({ topic: 'Topic', members: [id] }) : groups.at(-1).members.push(id));
    return { groups };
  });
  fc.assert(fc.property(fc.oneof(valid, fc.record({ groups: loose(fc.array(loose(fc.record({ topic: loose(fc.string({ minLength: 1, maxLength: 20 })), members: loose(fc.array(member, { maxLength: 4 })) })), { maxLength: 5 })) })), value => {
    let result;
    try { result = validateGroups(value, members); } catch (error) { assert.ok(error instanceof Error); return; }
    accepted++;
    assert.deepEqual(result.groups.flatMap(group => group.members).sort(), [...members].sort());
  }), { numRuns: 2000 });
  assert.ok(accepted > 0, 'the generator must produce some acceptable groupings');
});

test('cleaned text respects its length limit, has no control characters and no recognisable access tokens', () => {
  const token = fc.tuple(fc.constantFrom('ghp_', 'gho_', 'github_pat_', 'sk-', 'sk-proj-'), fc.stringMatching(/^[A-Za-z0-9]{20,40}$/)).map(parts => parts.join(''));
  fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 400 }), token, fc.string({ unit: 'binary', maxLength: 400 }), fc.integer({ min: 1, max: 900 }), fc.constantFrom(1, 2),
    (before, secret, after, limit, version) => {
      const clean = cleanText(`${before} ${secret} ${after}`, limit, version);
      assert.ok(clean.length <= limit + '\n[excerpt truncated]'.length);
      assert.doesNotMatch(clean, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
      assert.ok(!clean.includes(secret));
    }), runs);
});

const block = loose(fc.oneof(
  fc.record({ type: fc.constant('text'), text: loose(fc.string()) }),
  fc.record({ type: fc.constant('toolCall'), name: loose(fc.string()), arguments: loose(fc.dictionary(fc.constantFrom('path', 'command', 'query', 'other'), loose(fc.string()))) })));
const content = fc.oneof(fc.string(), fc.array(block, { maxLength: 5 }), fc.jsonValue());
const entryLike = loose(fc.record({
  id: loose(fc.string({ minLength: 1 })), type: loose(fc.constantFrom('message', 'custom_message', 'compaction', 'branch_summary', 'context_edit', 'session')),
  parentId: loose(fc.string()), timestamp: loose(fc.string()), summary: loose(fc.string()), content, targetId: loose(fc.string()), replacement: content,
  message: loose(fc.record({ role: loose(fc.constantFrom('user', 'assistant', 'toolResult', 'custom', 'bashExecution')), content,
    toolName: loose(fc.string()), isError: loose(fc.boolean()), stopReason: loose(fc.constantFrom('stop', 'error', 'aborted', 'length')),
    command: loose(fc.string()), exitCode: loose(fc.integer()), output: loose(fc.string()), excludeFromContext: loose(fc.boolean()) }, { requiredKeys: ['role'] })),
}, { requiredKeys: [] }));

test('any parsed session record normalizes to nothing or to a stable entry, never an exception', () => {
  let entries = 0;
  fc.assert(fc.property(entryLike, fc.constantFrom(1, 2), (record, version) => {
    const entry = normalizeEntry(record, version);
    if (entry === null) return;
    entries++;
    assert.equal(entry.entry_id, record.id);
    assert.ok(entry.text.length <= 6000 + '\n[excerpt truncated]'.length);
    assert.match(entry.event_key, /^[a-f0-9]{64}$/);
    assert.deepEqual(normalizeEntry(JSON.parse(JSON.stringify(record)), version), entry, 'the same record always gives the same entry');
  }), { ...runs, examples: [
    // Found by this test in CI: an object where text was expected, whose own "toString" is not a function.
    [{ id: ' ', type: 'message', message: { role: { toString: [] } } }, 1],
    [{ id: 'a', type: 'message', message: { role: 'toolResult', content: 'x', toolName: { toString: 1 } } }, 2],
    [{ id: 'b', type: 'message', message: { role: 'bashExecution', command: { valueOf: 1, toString: 1 }, exitCode: { toString: [] }, output: [] } }, 2],
    [{ id: 'c', type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name: { toString: null } }] } }, 2],
  ] });
  assert.ok(entries > 0, 'the generator must produce some entries');
});

test('session file records tile the file, hash their own bytes, and are unchanged by later appends', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'draken-properties-')), file = path.join(directory, 'session.jsonl');
  const line = fc.oneof(fc.jsonValue().map(value => JSON.stringify(value)), fc.string().map(text => text.replace(/\n/g, ' ')));
  const read = () => { const fd = fs.openSync(file, 'r'); try { return [...fileRecords(fd, fs.fstatSync(fd).size)]; } finally { fs.closeSync(fd); } };
  try {
    fc.assert(fc.property(fc.array(line, { maxLength: 12 }), fc.array(line, { minLength: 1, maxLength: 4 }), fc.string().map(text => text.replace(/\n/g, ' ')), (lines, appended, unfinished) => {
      const complete = lines.map(text => text + '\n').join('');
      fs.writeFileSync(file, complete + unfinished);
      const bytes = fs.readFileSync(file), records = read();
      assert.equal(records.length, lines.length, 'a final line without a newline is not yet a record');
      let offset = 0;
      records.forEach((record, index) => {
        assert.equal(record.record_offset, offset);
        const own = bytes.subarray(offset, offset + record.record_bytes);
        assert.equal(own.toString('utf8'), lines[index] + '\n');
        assert.equal(record.record_hash, digest(own));
        offset += record.record_bytes;
      });
      assert.equal(offset, Buffer.byteLength(complete));
      fs.writeFileSync(file, complete + appended.map(text => text + '\n').join(''));
      assert.deepEqual(read().slice(0, records.length), records);
    }), runs);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

const words = fc.string({ unit: 'grapheme', minLength: 1, maxLength: 60 }).filter(text => text.trim().length > 0 && !text.includes('\r'));
const graphs = fc.integer({ min: 1, max: 6 }).chain(count => {
  const ids = Array.from({ length: count }, (_, index) => `block_${index}`);
  const pairs = ids.flatMap((from, index) => [...ids, 'done'].filter((to, target) => to !== from && target !== index + 1).map(to => ({ from, to })));
  return fc.record({
    blocks: fc.tuple(...ids.map(id => fc.record({ id: fc.constant(id), label: words, instruction: words, external: fc.boolean(),
      skills: fc.option(fc.uniqueArray(fc.constantFrom('review', 'open-pr', 'e2e-test'), { minLength: 1 }), { nil: undefined }) })
      .map(({ skills, ...rest }) => skills ? { ...rest, skills } : rest))),
    optional: fc.subarray(pairs).chain(chosen => fc.tuple(...chosen.map(pair => words.map(when => ({ ...pair, kind: 'optional', when }))))),
  }).map(({ blocks, optional }) => ({ start: ids[0], blocks,
    edges: [...ids.map((from, index) => ({ from, to: ids[index + 1] || 'done', kind: 'main', when: '' })), ...optional] }));
});

test('a saved workflow file reads back as the graph that was written', () => {
  fc.assert(fc.property(graphs, words, (graph, label) => {
    const read = parseGraphDot(renderGraphDot(graph, { label, workflowId: 'workflow-1' }));
    assert.equal(read.workflowId, 'workflow-1'); assert.equal(read.start, graph.start);
    assert.deepEqual(read.blocks, graph.blocks); assert.deepEqual(read.edges, graph.edges);
    assert.deepEqual(read.mainPath, graph.blocks.map(item => item.id));
  }), runs);
});

test('a damaged or hand-edited workflow file is read or refused with a workflow-graph error', () => {
  fc.assert(fc.property(graphs, fc.nat(), fc.string({ maxLength: 8 }), fc.nat({ max: 6 }), (graph, at, insert, remove) => {
    const source = renderGraphDot(graph, { label: 'Example', workflowId: 'workflow-1' }), position = at % source.length;
    const damaged = source.slice(0, position) + insert + source.slice(position + remove);
    try { parseGraphDot(damaged); } catch (error) { assert.match(String(error.message), /^Invalid workflow graph: /); }
  }), { numRuns: 1500 });
  fc.assert(fc.property(fc.string(), source => {
    try { parseGraphDot(source); } catch (error) { assert.match(String(error.message), /^Invalid workflow graph: /); }
  }), runs);
});

test('an evidence plan from a model searches only permitted sessions, or is refused before any search', async () => {
  const sessions = [{ id: 'session-a', workspace: '/work/a', title: 'A' }, { id: 'session-b', workspace: '/work/b', title: 'B' }];
  const valid = fc.record({ scope: fc.constant('project'), sessions: fc.uniqueArray(fc.constantFrom('P1', 'P2')), query: words, kind: fc.constantFrom('sources', 'conversation', 'all'), recent: fc.boolean(),
    action: fc.constantFrom('answer', 'create_workflow') }, { requiredKeys: ['scope', 'sessions', 'query', 'kind', 'recent'] });
  const exact = fc.oneof(fc.constant({ action: 'start_workflow' }), fc.record({ action: fc.constant('clarify'), message: loose(fc.string()) }),
    fc.record({ scope: fc.constantFrom('unrelated', 'unclear'), action: fc.constantFrom('answer', 'create_workflow') }, { requiredKeys: ['scope'] }),
    fc.tuple(valid, fc.constantFrom('sessions', 'query', 'kind', 'recent'), fc.jsonValue()).map(([value, key, wrong]) => ({ ...value, [key]: wrong })));
  const plan = fc.oneof(valid, exact, fc.record({
    scope: loose(fc.constantFrom('project', 'unrelated', 'unclear')), sessions: loose(fc.array(fc.constantFrom('P1', 'P2', 'P3', 'P0', 'p1', 'session-a'), { maxLength: 3 })),
    query: loose(fc.string({ maxLength: 2100 })), kind: loose(fc.constantFrom('sources', 'conversation', 'all')), recent: loose(fc.boolean()),
    action: loose(fc.constantFrom('answer', 'clarify', 'create_workflow', 'start_workflow')), message: loose(fc.string()),
  }, { requiredKeys: [] }), fc.jsonValue()).map(value => JSON.stringify(value));
  let searched = 0;
  await fc.assert(fc.asyncProperty(plan, fc.boolean(), fc.boolean(), async (output, allowWorkflowCreation, allowWorkflowStart) => {
    const queries = [];
    const dependencies = { sessions: async () => sessions, cleanText: (value, limit) => value.slice(0, limit),
      search: async query => { queries.push(query); return { mode: 'prepared', results: [], limitations: '' }; },
      read: async () => { throw Error('Nothing was found, so nothing may be read'); } };
    const ask = async payload => payload.task === 'plan_evidence' ? output : JSON.stringify({ scope: 'project', selected: [] });
    let result;
    try { result = await prepareEvidence({ question: 'What changed?', before: '2026-01-01T00:00:00.000Z', signal: new AbortController().signal, ask, allowWorkflowCreation, allowWorkflowStart }, dependencies); }
    catch (error) { assert.equal(queries.length, 0, 'a refused plan must not search'); assert.match(error.message, /^Evidence planning returned invalid source IDs or JSON/); return; }
    assert.ok(['ready', 'clarify', 'unrelated'].includes(result.kind), `unexpected outcome ${result.kind}`);
    assert.ok(queries.length <= 1);
    // Whatever was accepted must have been a complete, exact decision; anything looser is refused above.
    const decision = JSON.parse(output), actions = allowWorkflowCreation || allowWorkflowStart, keys = Object.keys(decision).sort().join();
    assert.equal('action' in decision, actions, 'an action is given exactly when actions are allowed');
    if (decision.action === 'start_workflow') { assert.ok(allowWorkflowStart); assert.equal(keys, 'action'); }
    else if (decision.action === 'clarify') { assert.equal(keys, 'action,message'); assert.ok(typeof decision.message === 'string' && decision.message.trim()); }
    else {
      if (decision.action === 'create_workflow') assert.ok(allowWorkflowCreation && decision.scope === 'project');
      assert.equal(keys, decision.scope === 'project' ? `${actions ? 'action,' : ''}kind,query,recent,scope,sessions` : `${actions ? 'action,' : ''}scope`);
      assert.equal(queries.length, decision.scope === 'project' ? 1 : 0, 'only a project request searches');
    }
    if (queries.length) {
      assert.ok(Array.isArray(decision.sessions) && new Set(decision.sessions).size === decision.sessions.length && decision.sessions.every(id => id === 'P1' || id === 'P2'));
      assert.equal(typeof decision.recent, 'boolean'); assert.equal(queries[0].recent, decision.recent);
      assert.equal(queries[0].kind, decision.kind === 'all' ? undefined : decision.kind);
      assert.deepEqual(queries[0].session_ids, decision.kind === 'sources' && decision.sessions.length ? decision.sessions.map(id => sessions[Number(id.slice(1)) - 1].id) : undefined);
    }
    for (const query of queries) {
      searched++;
      assert.ok(query.question.trim().length > 0 && query.question.length <= 2000);
      assert.ok([undefined, 'sources', 'conversation'].includes(query.kind));
      assert.ok((query.session_ids || []).every(id => sessions.some(item => item.id === id)));
    }
  }), { numRuns: 1500 });
  assert.ok(searched > 0, 'the generator must produce some acceptable plans');
});
