import { test, expect } from '@playwright/test';
const enrichment = { status: 'ready', value: { guidance: { inputs: [{ name: 'version', label: 'Release version', description: 'Published version to verify', required: true }], steps: [{ step: 1, approach: 'Inspect published contents', checks: ['Verify package version'] }], review: ['Review release checks'], completion: ['Confirm published version'], risks: [] }, requirements: ['Do not publish'] } };
const graphValue = { start: 'check', tasks: 2, mainPath: ['check', 'publish'], blocks: [{ id: 'check', label: 'Check the version', instruction: 'Compare the registry version.', external: false }, { id: 'publish', label: 'Publish notes', instruction: 'Publish release notes.', external: true }],
  edges: [{ from: 'check', to: 'publish', kind: 'main', when: '', support: 2 }, { from: 'publish', to: 'done', kind: 'main', when: '', support: 1 }] };
const graph = { status: 'ready', value: graphValue, path: '/home/u/.draken/workflows/parser/verify.dot', revision: 'r1', outside: [{ id: 'publish', label: 'Publish notes' }], calls: {}, change: 'Learned from saved tasks', updating: false };
const proposal = { id: 'a'.repeat(64), enrichment, graph, location: { kind: 'repository', key: 'repo', name: 'parser', path: '/parser' }, evidence: [], decision: { assessment: { workflow: { purpose: 'Verify a release', appliesWhen: 'After publication', method: ['Check version'] }, limitations: [] } } };
const state = () => ({ maxCalls: null as number | null, parallelRuns: 12, thinking: 'medium', available: true, agentAvailable: true, repositories: ['/parser'], runs: [] as any[] });

test('workflow inputs replace the prompt box; refresh only reads saved results', async ({ page }) => {
  const data = state(); let posts = 0;
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal, { ...proposal, id: 'b'.repeat(64), location: { ...proposal.location, key: 'other', path: '/other/parser' } }], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: data });
    posts++; const body = route.request().postDataJSON(); expect(body.workflowId).toBe(proposal.id); expect(body.inputs).toEqual({ version: '0.10.1' }); expect(body.allow).toEqual(['publish']); expect(body.task).toBeUndefined();
    data.runs = [{ id: body.requestId, ref: body.ref, workflowId: proposal.id, inputs: body.inputs, commit: 'c'.repeat(40), status: 'completed', detail: 'Checks passed', createdAt: new Date().toISOString(), modelCalls: 6, sessionId: 'one-session', stages: [{ name: 'Checks', status: 'passed' }], patchBytes: 100 }];
    return route.fulfill({ status: 202, json: data.runs[0] });
  });
  await page.setViewportSize({ width: 390, height: 900 }); await page.goto('/factory');
  await page.locator('.factory-workflow-summary').first().click();
  const panel = page.getByRole('region', { name: 'Agent workflow execution', exact: true }); await expect(panel).toHaveCount(1);
  await expect(page.locator('textarea')).toHaveCount(0); await expect(page.getByRole('heading', { name: 'Run workflow', exact: true })).toHaveCount(0); await expect(page.getByText(/Up to 16 execution calls/)).toHaveCount(0); expect(posts).toBe(0);
  await panel.getByLabel('Release version', { exact: true }).fill('0.10.1');
  await page.locator('.factory-workflow-summary').first().click();await page.locator('.factory-workflow-summary').first().click();
  await expect(panel.getByLabel('Release version', { exact: true })).toHaveValue('0.10.1');
  await expect(panel.getByRole('group', { name: 'Allow outside actions' }).getByLabel('Publish notes')).not.toBeChecked(); await panel.getByLabel('Publish notes').check();
  await panel.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(panel.getByText('Release version: 0.10.1', { exact: true })).toBeVisible(); await panel.locator('summary').click(); await expect(panel.getByText('6 model calls · Session one-session')).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await page.reload(); await page.locator('.factory-workflow-summary').first().click(); await expect(panel.getByText('Release version: 0.10.1', { exact: true })).toBeVisible(); expect(posts).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a consolidated workflow retains execution history from its original IDs without replaying it', async ({ page }) => {
  const data = state(), old = 'b'.repeat(64), writes: string[] = [];
  data.runs = [{ id: 'old-run', workflowId: old, ref: 'old-branch', status: 'failed', detail: 'Original failed attempt retained', createdAt: new Date().toISOString(), stages: [], modelCalls: 3, patchBytes: 0 }];
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url()); });
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [{ ...proposal, aliases: [old] }], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: data }));
  await page.route('**/api/factory/workspaces/old-run/log', route => route.fulfill({ json: { text: 'Original execution log' } }));
  await page.goto(`/factory#workflow-${old}`);
  await expect(page.getByText('Original failed attempt retained')).toBeVisible();await page.getByRole('button', { name: 'View log' }).click();await expect(page.getByText('Original execution log')).toBeVisible();
  expect(writes).toEqual([]);
});

test('legacy keys share one repository group and history stays visible without an execution environment or ready enrichment', async ({ page }) => {
  const data=state(),writes:string[]=[];data.available=false;data.agentAvailable=false;
  data.runs=[{id:'retained',workflowId:proposal.id,ref:'feature',status:'blocked',detail:'GitHub credentials were not configured',createdAt:new Date().toISOString(),stages:[],modelCalls:2,patchBytes:0}];
  const items=[{...proposal,enrichment:{status:'failed'},location:{...proposal.location,key:'old-inode'}},{...proposal,id:'b'.repeat(64),location:{...proposal.location,key:'new-inode'}}];
  page.on('request',request=>{if(!['GET','HEAD'].includes(request.method()))writes.push(request.url());});
  await page.route('**/api/factory',route=>route.fulfill({json:{proposals:items,nextCursor:null,learning:'enabled'}}));
  await page.route('**/api/factory/workspaces',route=>route.fulfill({json:data}));
  await page.route('**/api/factory/workspaces/retained/log',route=>route.fulfill({json:{text:'Retained execution output'}}));
  await page.setViewportSize({width:390,height:900});await page.goto(`/factory#workflow-${proposal.id}`);
  await expect(page.locator('.factory-group')).toHaveCount(1);await expect(page.getByText('GitHub credentials were not configured')).toBeVisible();
  await expect(page.getByRole('button',{name:'Run',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'View log'}).click();await expect(page.getByText('Retained execution output')).toBeVisible();expect(writes).toEqual([]);
});

test('prepare once, then reuse defined inputs for multiple runs without enrichment calls', async ({ page }) => {
  const item: any = { ...proposal, enrichment: { status: 'pending' } }, data = state(); let preparations = 0, runs = 0;
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [item], nextCursor: null, learning: 'enabled' } }));
  await page.route(`**/api/factory/${proposal.id}/enrichment`, route => { preparations++; expect(route.request().postDataJSON().retry).toBe(false); item.enrichment = enrichment; return route.fulfill({ json: enrichment.value }); });
  await page.route('**/api/factory/workspaces', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: data });
    runs++; const body = route.request().postDataJSON(); data.runs = [{ id: body.requestId, workflowId: proposal.id, inputs: body.inputs, status: 'completed', stages: [], modelCalls: 2, createdAt: new Date().toISOString() }]; return route.fulfill({ status: 202, json: data.runs[0] });
  });
  await page.goto('/factory'); await page.locator('.factory-workflow-summary').click(); await expect(page.getByText('Awaiting enrichment — not ready to run.')).toBeVisible(); await expect(page.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click(); expect(preparations).toBe(0);
  await page.getByRole('button', { name: 'Enrich workflow', exact: true }).click(); await page.getByText('Steps and guidance', { exact: true }).click(); await expect(page.getByText('Review release checks')).toBeVisible();
  for (const version of ['0.10.1', '0.10.2']) {
    await page.reload(); await page.locator('.factory-workflow-summary').click(); await page.getByLabel('Release version', { exact: true }).fill(version); await page.getByRole('button', { name: 'Run', exact: true }).click(); await expect(page.getByText(`Release version: ${version}`, { exact: true })).toBeVisible();
  }
  expect(runs).toBe(2); expect(preparations).toBe(1);
});

test('a workflow with no additional inputs runs directly and preserves cancellation', async ({ page }) => {
  const data = state(), item = { ...proposal, enrichment: { ...enrichment, value: { ...enrichment.value, guidance: { ...enrichment.value.guidance, inputs: [] } } } }; let posts = 0;
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [item], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: data });
    posts++; const body = route.request().postDataJSON(); expect(body.inputs).toEqual({}); expect(body.allow).toEqual([]); expect(body.task).toBeUndefined();
    data.runs = [{ id: body.requestId, workflowId: proposal.id, ref: 'HEAD', status: 'running', detail: '', createdAt: new Date().toISOString(), modelCalls: 0, stages: [], patchBytes: 0 }]; return route.fulfill({ status: 202, json: data.runs[0] });
  });
  await page.route('**/api/factory/workspaces/*/cancel', route => { data.runs[0].status = 'cancelled'; data.runs[0].detail = 'Run cancelled'; return route.fulfill({ status: 204 }); });
  await page.goto('/factory'); await page.locator('.factory-workflow-summary').click(); const panel = page.getByRole('region', { name: 'Agent workflow execution', exact: true });
  await expect(panel.getByRole('textbox')).toHaveCount(1); await expect(panel.getByLabel('Commit or branch')).toHaveValue('HEAD');
  await panel.getByRole('button', { name: 'Run', exact: true }).click(); await panel.getByRole('button', { name: 'Cancel run' }).click();
  await expect(panel.getByText('Run cancelled', { exact: true })).toBeVisible(); await page.reload(); await page.locator('.factory-workflow-summary').click(); await expect(panel.getByText('Run cancelled', { exact: true })).toBeVisible(); expect(posts).toBe(1);
});

test('call limit is saved once in execution settings, not repeated under workflows', async ({ page }) => {
  const data = state(); let saves = 0;
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: data }));
  await page.route('**/api/factory/workspaces/settings', route => { saves++; const body = route.request().postDataJSON(); data.maxCalls = body.maxCalls; data.thinking = body.thinking; expect(body.parallelRuns).toBe(12); return route.fulfill({ status: 204 }); });
  await page.route('**/api/factory/workspaces/runs', route => route.fulfill({ json: { runs: [], next: null } }));
  await page.goto('/factory'); await expect(page.getByText('Execution settings', { exact: true })).toHaveCount(0);
  await page.goto('/factory/runs'); await page.getByText('Execution settings', { exact: true }).click(); await page.getByLabel('Model call limit per run').fill('32'); await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled(); await page.reload(); await page.getByText('Execution settings', { exact: true }).click(); await expect(page.getByLabel('Model call limit per run')).toHaveValue('32'); expect(saves).toBe(1);
  await page.getByLabel('Model call limit per run').fill(''); await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => saves).toBe(2); expect(data.maxCalls).toBeNull();
  await page.reload(); await page.getByText('Execution settings', { exact: true }).click(); await expect(page.getByLabel('Model call limit per run')).toHaveValue('');
  // How much a run's model thinks is saved with them.
  await expect(page.getByLabel('Thinking before acting')).toHaveValue('medium'); await expect(page.getByLabel('Thinking before acting').locator('option')).toHaveText(['Off', 'Low', 'Medium', 'High']);
  await page.getByLabel('Thinking before acting').selectOption('high'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect.poll(() => saves).toBe(3); expect(data.thinking).toBe('high');
  await page.reload(); await page.getByText('Execution settings', { exact: true }).click(); await expect(page.getByLabel('Thinking before acting')).toHaveValue('high');
});

test('Runs tab lists every run newest first by workflow name and inspects one without crowding the workflows', async ({ page }) => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 1, h)).toISOString();
  const run = (id: string, h: number, status: string, workflowName: string, workflowId?: string) => ({ id, ref: 'main', commit: 'c'.repeat(40), status, detail: status === 'completed' ? 'Release checks passed.' : '', createdAt: at(h), workflowId, workflowName, modelCalls: 6, stages: [], patchBytes: 0 });
  const runs = [run('3'.repeat(8) + '-0000-4000-8000-000000000003', 12, 'running', 'Verify a release', proposal.id), run('2'.repeat(8) + '-0000-4000-8000-000000000002', 10, 'completed', 'Verify a release', proposal.id), run('1'.repeat(8) + '-0000-4000-8000-000000000001', 8, 'failed', 'Repository checks')];
  let cancels = 0, older = 0;
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { ...state(), runs } }));
  await page.route('**/api/factory/workspaces/runs*', route => { const before = new URL(route.request().url()).searchParams.get('before'); if (before) older++;
    return route.fulfill({ json: before ? { runs: [runs[2]], next: null } : { runs: runs.slice(0, 2), next: runs[1].createdAt } }); });
  await page.route(`**/api/factory/workspaces/${runs[1].id}`, route => route.fulfill({ json: { ...runs[1], allow: ['publish'], costUsd: 0.42, children: [], inputs: { version: '0.10.1' },
    blocks: [{ label: 'Check the version', status: 'success', next: 'Publish notes', why: '', summary: 'Registry shows 0.10.1.' }, { label: 'Publish notes', status: 'fail', next: 'Stop and report', why: 'No token configured', summary: 'Could not publish.' }] } }));
  await page.route(`**/api/factory/workspaces/${runs[0].id}`, route => route.fulfill({ json: { ...runs[0], allow: [], costUsd: null, children: [], blocks: [] } }));
  await page.route(`**/api/factory/workspaces/${runs[0].id}/cancel`, route => { cancels++; return route.fulfill({ status: 204 }); });
  await page.route(`**/api/factory/workspaces/${runs[1].id}/log`, route => route.fulfill({ json: { text: 'npm test passed' } }));
  await page.goto('/factory');
  await expect(page.getByRole('link', { name: 'Runs 1 running' })).toBeVisible();
  // A workflow shows only its latest run and links to the rest.
  await page.locator('.factory-workflow-summary').click();
  const panel = page.getByRole('region', { name: 'Agent workflow execution', exact: true });
  await expect(panel.locator('.factory-run')).toHaveCount(1); await panel.getByRole('link', { name: 'All runs' }).click();
  await expect(page).toHaveURL(/\/factory\/runs$/);
  const list = page.getByRole('region', { name: 'Runs' });
  await expect(list.locator('.factory-run-name')).toHaveText(['Verify a release', 'Verify a release']);
  await list.getByRole('button', { name: 'Load older runs' }).click(); await expect(list.locator('.factory-run-name')).toHaveText(['Verify a release', 'Verify a release', 'Repository checks']); expect(older).toBe(1);
  await list.locator('.factory-run-row').nth(1).click();
  await expect(list.getByText('Release checks passed.')).toBeVisible();
  await expect(list.getByText('6 model calls · $0.42 · Allowed: publish')).toBeVisible();
  await expect(list.locator('.factory-run-blocks > li strong')).toHaveText(['Check the version', 'Publish notes']);
  await expect(list.getByText('No token configured')).toBeVisible(); await expect(list.getByText('→ Stop and report')).toBeVisible();
  await list.getByRole('button', { name: 'View log' }).click(); await expect(list.getByText('npm test passed')).toBeVisible();
  await list.locator('.factory-run-row').first().click(); await list.getByRole('button', { name: 'Cancel run' }).click(); await expect.poll(() => cancels).toBe(1);
  await list.locator('.factory-run-row').nth(1).click(); await list.getByRole('button', { name: 'Open workflow' }).click();
  await expect(page).toHaveURL(new RegExp(`/factory#workflow-${proposal.id}$`)); await expect(page.locator(`#workflow-${proposal.id} > details`)).toHaveAttribute('open', '');
  for (const width of [390, 1600]) { await page.setViewportSize({ width, height: 900 }); await page.goto('/factory/runs'); await expect(list.locator('.factory-run-row').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
});

test('an inspected run draws the graph it used with its route: blocks by result, arrows in order, unused parts greyed', async ({ page }) => {
  const runId = '4'.repeat(8) + '-0000-4000-8000-000000000004';
  const block = (id: string, label: string, external = false) => ({ id, label, instruction: `${label}.`, external });
  const edge = (from: string, to: string, kind = 'main', when = '') => ({ from, to, kind, when, support: 1 });
  const graph = { start: 'change', tasks: 3, mainPath: ['change', 'publish'], blocks: [block('change', 'Change and check'), block('publish', 'Publish notes', true), block('notify', 'Notify owners')],
    edges: [edge('change', 'publish'), edge('publish', 'done'), edge('change', 'change', 'optional', 'Checks failed'), edge('publish', 'notify', 'optional', 'Owners asked'), edge('notify', 'done')] };
  const listed = { id: runId, ref: 'main', commit: 'c'.repeat(40), status: 'blocked', detail: 'Stopped at "Publish notes": No token', createdAt: new Date().toISOString(), workflowId: proposal.id, workflowName: 'Verify a release', modelCalls: 9, stages: [], patchBytes: 0 };
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { ...state(), runs: [listed] } }));
  await page.route('**/api/factory/workspaces/runs*', route => route.fulfill({ json: { runs: [listed], next: null } }));
  await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: { ...listed, allow: ['publish'], costUsd: 0.5, graph, children: [], calls: [], blocks: [
    { id: 'change', label: 'Change and check', status: 'fail', nextId: 'change', next: 'Change and check', why: 'Tests failed', summary: 'Two tests failed.' },
    { id: 'change', label: 'Change and check', status: 'success', nextId: 'publish', next: 'Publish notes', why: '', summary: 'Fixed; tests pass.' },
    { id: 'publish', label: 'Publish notes', status: 'fail', nextId: 'stop', next: 'Stop and report', why: 'No token', summary: 'Could not publish.' }] } }));
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 1000 }); await page.goto('/factory/runs'); await page.locator('.factory-run-row').first().click();
    const drawing = page.getByRole('img', { name: 'Run route: Change and check, then Change and check, then Publish notes' });
    await expect(drawing).toBeVisible();
    for (const text of ['Start', 'Change and check', '×2', 'Publish notes', 'Notify owners', 'Stopped', '1', '2', '3', '4']) await expect(drawing.locator('text', { hasText: text }).first()).toBeAttached();
    const fill = (name: string) => drawing.evaluate((svg, n) => [...svg.querySelectorAll('g.node')].find(g => g.textContent?.includes(n))?.querySelector('polygon')?.getAttribute('fill'), name);
    expect(await drawing.locator('g.node').count()).toBe(6, 'Start, three blocks, Stopped and Done: no stray nodes');
    expect(await fill('Publish notes')).toBe('#fbded5'); expect(await fill('Notify owners')).toBe('#ece5cb'); expect(await fill('Stopped')).toBe('#fbded5');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Clicking a block shows what it was asked and each result it had in this run; an unused block says so.
    await drawing.locator('g.node', { hasText: 'Change and check' }).locator('a').click();
    const panel = page.getByRole('region', { name: 'Block Change and check' });
    await expect(panel.getByText('Failed (time 1 of 2), then Change and check: Tests failed')).toBeVisible(); await expect(panel.getByText('Succeeded (time 2 of 2), then Publish notes')).toBeVisible();
    await expect(panel.locator('pre')).toHaveText(['Two tests failed.', 'Fixed; tests pass.']);
    await drawing.locator('g.node', { hasText: 'Notify owners' }).locator('a').click();
    await expect(page.getByRole('region', { name: 'Block Notify owners' }).getByText('Not used in this run.')).toBeVisible(); await expect(panel).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('blocks a run took from a called workflow sit in a frame named after it', async ({ page }) => {
  const runId = '6'.repeat(8) + '-0000-4000-8000-000000000006';
  const block = (id: string, label: string) => ({ id, label, instruction: `${label}.`, external: false });
  const edge = (from: string, to: string) => ({ from, to, kind: 'main', when: '', support: 1 });
  const graph = { start: 'change', tasks: 1, mainPath: ['change', 'submit__push', 'submit__open'], blocks: [block('change', 'Make the change'), block('submit__push', 'Push the branch'), block('submit__open', 'Open the PR')],
    edges: [edge('change', 'submit__push'), edge('submit__push', 'submit__open'), edge('submit__open', 'done')] };
  const listed = { id: runId, ref: 'main', commit: 'c'.repeat(40), status: 'completed', detail: 'PR opened', createdAt: new Date().toISOString(), workflowId: proposal.id, workflowName: 'Implement', modelCalls: 6, stages: [], patchBytes: 0 };
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { ...state(), runs: [listed] } }));
  await page.route('**/api/factory/workspaces/runs*', route => route.fulfill({ json: { runs: [listed], next: null } }));
  await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: { ...listed, allow: [], costUsd: 0.6, graph, children: [], calls: [{ prefix: 'submit__', name: 'Create a pull request for prepared Draken branch changes' }], blocks: [
    { id: 'change', label: 'Make the change', status: 'success', nextId: 'submit__push', next: 'Push the branch', why: '', summary: 'Changed.' },
    { id: 'submit__push', label: 'Push the branch', status: 'success', nextId: 'submit__open', next: 'Open the PR', why: '', summary: 'Pushed.' },
    { id: 'submit__open', label: 'Open the PR', status: 'success', nextId: 'done', next: 'Done', why: '', summary: 'Opened.' }] } }));
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('/factory/runs'); await page.locator('.factory-run-row').first().click();
  const drawing = page.getByRole('img', { name: /Run route/ });
  const frame = drawing.locator('g.cluster');
  await expect(frame).toHaveCount(1); await expect(frame.locator('text')).toHaveText(['→ Create a pull', 'request for', 'prepared…']);
  // Graphviz draws the frame around its nodes: the called workflow's blocks are inside it, the caller's own block is not.
  const inFrame = await drawing.evaluate(svg => {
    const box = svg.querySelector('g.cluster')!.getBoundingClientRect();
    return [...svg.querySelectorAll('g.node')].filter(n => { const r = n.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom; })
      .map(n => [...n.querySelectorAll('text')].map(t => t.textContent).join(' '));
  });
  expect(inFrame).toEqual(['Push the branch', 'Open the PR']);
  await expect(page.getByText('another workflow', { exact: true })).toBeVisible();
  await page.locator('.run-graph').screenshot({ path: '.test-artifacts/run-graph-call.png' });
});

test('a run that another run started in another repository: listed under it, its blocks in a frame on the first run’s graph, each with its cost and the total', async ({ page }) => {
  const runId = '7'.repeat(8) + '-0000-4000-8000-000000000007', childId = '8'.repeat(8) + '-0000-4000-8000-000000000008';
  const block = (id: string, label: string) => ({ id, label, instruction: `${label}.`, external: false });
  const edge = (from: string, to: string) => ({ from, to, kind: 'main', when: '', support: 0 });
  const graph = { start: 'change', tasks: 0, mainPath: ['change', 'agent__build', 'agent__ship', 'pin'], blocks: [block('change', 'Change the app'), block('agent__build', 'Agent: Build'), block('agent__ship', 'Agent: Ship'), block('pin', 'Pin the release')],
    edges: [edge('change', 'agent__build'), edge('agent__build', 'agent__ship'), edge('agent__ship', 'pin'), edge('pin', 'done')] };
  const listed = { id: runId, ref: 'main', commit: 'c'.repeat(40), status: 'completed', detail: 'Pinned.', createdAt: new Date(Date.now() - 60000).toISOString(), repository: '/parser', workflowId: proposal.id, workflowName: 'Change the app', modelCalls: 6, stages: [], patchBytes: 0 };
  const child = { ...listed, id: childId, commit: 'd'.repeat(40), createdAt: new Date().toISOString(), repository: '/code/agent', workflowName: 'Release the agent', modelCalls: 4, parent: { run: runId, block: 'agent' } };
  const other = { ...listed, id: '9'.repeat(8) + '-0000-4000-8000-000000000009', createdAt: new Date(Date.now() - 30000).toISOString(), workflowName: 'Verify a release' };
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { ...state(), runs: [] } }));
  // Newest first, as the server lists them: the run that was started, an unrelated run, then the run that started it.
  await page.route('**/api/factory/workspaces/runs*', route => route.fulfill({ json: { runs: [child, other, listed], next: null } }));
  await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: { ...listed, allow: [], costUsd: 0.25, graph, children: [{ id: childId, block: 'agent', workflowName: 'Release the agent', repository: '/code/agent', status: 'completed', modelCalls: 4, costUsd: 0.5 }],
    calls: [{ prefix: 'agent__', name: 'Release the agent (in agent)' }], blocks: [
      { id: 'change', label: 'Change the app', status: 'success', nextId: 'agent__build', next: 'Agent: Build', why: '', summary: 'Changed.' },
      { id: 'agent__build', label: 'Agent: Build', status: 'success', nextId: 'agent__ship', next: 'Agent: Ship', why: '', summary: 'Built.' },
      { id: 'agent__ship', label: 'Agent: Ship', status: 'success', nextId: 'pin', next: 'Pin the release', why: '', summary: 'Shipped 1.37.0.' },
      { id: 'pin', label: 'Pin the release', status: 'success', nextId: 'done', next: 'Done', why: '', summary: 'Pinned.' }] } }));
  await page.setViewportSize({ width: 1280, height: 1000 }); await page.goto('/factory/runs');
  await expect(page.locator('.factory-run-name')).toHaveText(['Verify a release', 'Change the app', '↳ Release the agent · agent'], { useInnerText: true });
  await expect(page.locator('.factory-run-list > li.is-child')).toHaveCount(1);
  await page.locator('.factory-run-row').nth(1).click();
  const children = page.getByRole('list', { name: 'Runs in other repositories' }).getByRole('listitem');
  await expect(children).toHaveText([/completed\s*Release the agent · agent · run 88888888 · 4 model calls · \$0\.50/, 'All together: 10 model calls · $0.75']);
  const drawing = page.getByRole('img', { name: /Run route/ });
  await expect(drawing.locator('g.cluster text')).toHaveText(['→ Release the', 'agent (in agent)']);
  const inFrame = await drawing.evaluate(svg => {
    const box = svg.querySelector('g.cluster')!.getBoundingClientRect();
    return [...svg.querySelectorAll('g.node')].filter(n => { const r = n.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom; })
      .map(n => [...n.querySelectorAll('text')].map(t => t.textContent).join(' '));
  });
  expect(inFrame).toEqual(['Agent: Build', 'Agent: Ship']);
  await page.locator('.factory-run-inspector').screenshot({ path: '.test-artifacts/run-with-child.png' });
});
test('a called workflow the run never entered is one box; full screen shows the whole graph and closes', async ({ page }) => {
  const runId = '7'.repeat(8) + '-0000-4000-8000-000000000007';
  const block = (id: string, label: string) => ({ id, label, instruction: `${label}.`, external: false });
  const edge = (from: string, to: string, kind = 'main') => ({ from, to, kind, when: '', support: 1 });
  // Implement → tests → done; optional delivery through a called Release workflow (3 blocks, one of them calling Deploy) that this run never entered.
  const graph = { start: 'change', tasks: 1, mainPath: ['change', 'test'], blocks: [block('change', 'Make the change'), block('test', 'Run tests'),
    block('release__tag', 'Tag'), block('release__publish', 'Publish'), block('release__deploy__up', 'Start the server')],
    edges: [edge('change', 'test'), edge('test', 'done'), edge('test', 'release__tag', 'optional'), edge('release__tag', 'release__publish'), edge('release__publish', 'release__deploy__up'), edge('release__deploy__up', 'done')] };
  const listed = { id: runId, ref: 'main', commit: 'c'.repeat(40), status: 'completed', detail: 'Done', createdAt: new Date().toISOString(), workflowId: proposal.id, workflowName: 'Implement', modelCalls: 4, stages: [], patchBytes: 0 };
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { ...state(), runs: [listed] } }));
  await page.route('**/api/factory/workspaces/runs*', route => route.fulfill({ json: { runs: [listed], next: null } }));
  await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: { ...listed, allow: [], costUsd: 0.3, graph,
    children: [], calls: [{ prefix: 'release__', name: 'Prepare and qualify a release' }, { prefix: 'release__deploy__', name: 'Deploy locally' }], blocks: [
    { id: 'change', label: 'Make the change', status: 'success', nextId: 'test', next: 'Run tests', why: '', summary: 'Changed.' },
    { id: 'test', label: 'Run tests', status: 'success', nextId: 'done', next: 'Done', why: '', summary: 'Passed.' }] } }));
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('/factory/runs'); await page.locator('.factory-run-row').first().click();
  const drawing = page.getByRole('img', { name: /Run route/ });
  const nodes = await drawing.evaluate(svg => [...svg.querySelectorAll('g.node')].map(n => [...n.querySelectorAll('text')].map(t => t.textContent).join(' ')));
  expect(nodes.sort()).toEqual(['Done', 'Make the change', 'Run tests', 'Start', '→ Prepare and qualify a release'], 'the release and the deploy inside it are one box');
  await expect(drawing.locator('g.cluster')).toHaveCount(0);
  const wrap = page.locator('.run-graph .graph-canvas-wrap');
  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(wrap).toHaveClass(/is-full/); await expect(wrap.getByText('taken, in order')).toBeVisible();
  const size = await wrap.getByRole('img', { name: /Run route/ }).boundingBox(); expect(size!.width).toBeGreaterThan(1000);
  await page.getByRole('button', { name: 'Exit full screen' }).click(); await expect(wrap).not.toHaveClass(/is-full/);
  await page.getByRole('button', { name: 'Full screen' }).click(); await expect(wrap).toHaveClass(/is-full/);
  await page.keyboard.press('Escape'); await expect(wrap).not.toHaveClass(/is-full/);
});

test('a running run shows its current block right away, with how long it has run and the latest action', async ({ page }) => {
  const runId = '8'.repeat(8) + '-0000-4000-8000-000000000008', minutes = (n: number) => new Date(Date.now() - n * 60000).toISOString();
  const graph = { start: 'inspect', tasks: 1, mainPath: ['inspect', 'test'], blocks: [{ id: 'inspect', label: 'Inspect', instruction: 'Look.', external: false }, { id: 'test', label: 'Run tests and inspect acceptance evidence', instruction: 'Test.', external: false }],
    edges: [{ from: 'inspect', to: 'test', kind: 'main', when: '', support: 1 }, { from: 'test', to: 'done', kind: 'main', when: '', support: 1 }] };
  const listed = { id: runId, ref: 'master', commit: 'c'.repeat(40), status: 'running', detail: '', createdAt: minutes(20), workflowId: proposal.id, workflowName: 'Implement', modelCalls: 9, stages: [], patchBytes: 0 };
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [proposal], nextCursor: null, learning: 'enabled' } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { ...state(), runs: [listed] } }));
  await page.route('**/api/factory/workspaces/runs*', route => route.fulfill({ json: { runs: [listed], next: null } }));
  await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: { ...listed, allow: [], costUsd: 0.9, graph, children: [], calls: [],
    blocks: [{ id: 'inspect', label: 'Inspect', status: 'success', nextId: 'test', next: 'Run tests and inspect acceptance evidence', why: '', summary: 'Looked.' }],
    current: { id: 'test', label: 'Run tests and inspect acceptance evidence', startedAt: minutes(14), tool: 'bash', action: 'npx playwright test', actionAt: minutes(2) } } }));
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('/factory/runs'); await page.locator('.factory-run-row').first().click();
  const blocks = page.locator('.factory-run-blocks > li');
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(blocks.nth(1)).toContainText('Run tests and inspect acceptance evidence');
  await expect(blocks.nth(1)).toContainText('running'); await expect(blocks.nth(1)).toContainText('14 min');
  await expect(blocks.nth(1)).toContainText('Last: npx playwright test (2 min ago)');
});
