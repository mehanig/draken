import { test, expect, type Page } from '@playwright/test';

const runId = '5'.repeat(8) + '-0000-4000-8000-000000000005', workflowId = 'a'.repeat(64);
const graph = { start: 'change', tasks: 3, mainPath: ['change', 'check'], blocks: [{ id: 'change', label: 'Make the change', instruction: 'Change.', external: false }, { id: 'check', label: 'Run checks', instruction: 'Check.', external: false }],
  edges: [{ from: 'change', to: 'check', kind: 'main', when: '', support: 3 }, { from: 'check', to: 'done', kind: 'main', when: '', support: 3 }] };
const at = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
const item = (id: number, title: string, status: string, extra = {}) => ({ id, title, status, connector: { id: 'inboxManual', name: 'Manual' }, sender: 'admin',
  workflowName: null, createdAt: at(30), updatedAt: at(id), place: null, ...extra });
const event = (id: number, author: string, kind: string, text: string, data = {}, costUsd: number | null = null) => ({ id, author, kind, text, data, costUsd, createdAt: at(10 - id) });

/** A stateful fake Inbox: New message creates a message that Factory has picked up and started. */
async function fakeInbox(page: Page) {
  const state = { items: [] as any[], threads: new Map<number, any>(), replies: [] as string[], retries: 0, summary: { attention: 0, active: false } };
  await page.route('**/api/inbox/summary', route => route.fulfill({ json: state.summary }));
  await page.route(/\/api\/inbox(\?.*)?$/, route => {
    const filter = new URL(route.request().url()).searchParams.get('filter');
    return route.fulfill({ json: { items: state.items.filter(item => !filter || GROUPS[filter].includes(item.status)), next: null } });
  });
  await page.route(/\/api\/inbox\/\d+$/, route => route.fulfill({ json: state.threads.get(Number(route.request().url().split('/').pop())) }));
  await page.route(/\/api\/inbox\/\d+\/reply$/, route => { state.replies.push(route.request().postDataJSON().text); return route.fulfill({ status: 204 }); });
  await page.route(/\/api\/inbox\/\d+\/retry$/, route => { state.retries++; return route.fulfill({ status: 204 }); });
  await page.route('**/api/connectors/inbox-manual/messages', route => {
    const body = route.request().postDataJSON(); expect(body.title).toBe('Add CSV export'); expect(body.request).toBe('Implement CSV export of History on master.'); expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    const message = item(1, body.title, 'running', { workflowName: 'Implement a change' });
    state.items = [message]; state.summary = { attention: 0, active: true };
    state.threads.set(1, { ...message, request: body.request, runId, waitingFor: null, events: [
      event(1, 'factory', 'selected', 'Chose "Implement a change" on master. Tests for the export are part of the change.', { workflowId, workflowName: 'Implement a change', ref: 'master', inputs: { change_request: 'CSV export of History' }, allow: [] }, 0.03),
      event(2, 'factory', 'started', `Started run ${runId.slice(0, 8)}.`, { runId })] });
    return route.fulfill({ status: 201, json: { id: 1 } });
  });
  await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: { id: runId, ref: 'master', commit: 'c'.repeat(40), status: 'running', detail: '', createdAt: at(5), workflowId,
    workflowName: 'Implement a change', modelCalls: 4, stages: [], patchBytes: 0, allow: [], costUsd: 0.4, graph, children: [], calls: [],
    blocks: [{ id: 'change', label: 'Make the change', status: 'success', nextId: 'check', next: 'Run checks', why: '', summary: 'Export added.' }] } }));
  return state;
}

test('a new Manual message shows Factory picking it up: the chosen workflow, the running run with its route, and the topbar indicator', async ({ page }) => {
  await fakeInbox(page);
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/inbox');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link').first()).toHaveText('Inbox'); await expect(page.getByText('No messages yet.')).toBeVisible();
  await page.getByRole('link', { name: 'New message' }).click(); await expect(page).toHaveURL(/\/inbox\/new$/);
  await page.getByLabel('Title').fill('Add CSV export'); await page.getByLabel('Request').fill('Implement CSV export of History on master.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/\/inbox\/1$/);
  const thread = page.getByRole('region', { name: 'Message', exact: true });
  await expect(thread.getByRole('heading', { name: 'Add CSV export' })).toBeVisible();
  await expect(thread.locator('.inbox-thread-meta')).toHaveText(/^Manual admin /);
  // The title is set as written, and the request is a column of text of readable width (about 70 characters), however wide the panel is.
  const title = thread.getByRole('heading', { name: 'Add CSV export' });
  expect(await title.evaluate(node => getComputedStyle(node).textTransform)).toBe('none');
  const request = await thread.locator('.inbox-request').evaluate(node => { const style = getComputedStyle(node); return { size: parseFloat(style.fontSize), max: parseFloat(style.maxWidth) }; });
  expect(request.size).toBe(16); expect(request.max).toBeLessThanOrEqual(request.size * 40);
  await expect(thread.getByText(/Chose "Implement a change" on master/)).toBeVisible(); await expect(thread.locator('.inbox-event.is-selected').getByText('No outside actions allowed')).toHaveCount(0);
  await expect(thread.getByText(/No outside actions allowed/)).toHaveCount(1);
  await expect(thread.locator('.factory-run-inspector').getByText(/No outside actions allowed/)).toBeVisible();
  await expect(thread.getByText('CSV export of History', { exact: true })).toBeVisible(); await expect(thread.getByText(/\$0\.03/)).toBeVisible();
  await expect(thread.getByRole('img', { name: 'Run route: Make the change' })).toBeVisible();
  await expect(thread.getByRole('textbox', { name: 'Reply' })).toHaveCount(0, { timeout: 1000 });
  const row = page.getByRole('region', { name: 'Messages' }).getByRole('link', { name: /Add CSV export/ });
  await expect(row).toContainText('Manual Implement a change'); await expect(row).toContainText('Running'); await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(nav.getByRole('link', { name: 'Inbox, Factory is working' })).toBeVisible(); await expect(nav.locator('.header-inbox-spinner')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.test-artifacts/inbox-running.png' });
});

test('queued, needs-reply and needs-workflow messages say what they wait for; reply and Retry work; phones show list or thread', async ({ page }) => {
  const state = await fakeInbox(page);
  state.summary = { attention: 2, active: true };
  state.items = [item(3, 'Publish docs', 'needs_workflow'), item(2, 'Fix login redirect', 'needs_reply'), item(1, 'Release 0.17', 'queued', { place: 2, workflowName: 'Release', repository: 'project' })];
  state.threads.set(3, { ...state.items[0], request: 'Publish the docs site.', runId: null, waitingFor: null,
    events: [event(1, 'factory', 'no_workflow', 'No workflow publishes documentation.', { closest: [{ id: workflowId, name: 'Release' }] }, 0.02)] });
  state.threads.set(2, { ...state.items[1], request: 'Fix the login redirect.', runId: null, waitingFor: null, events: [event(1, 'factory', 'question', 'Which branch should I use?', {}, 0.02)] });
  state.threads.set(1, { ...state.items[2], request: 'Release 0.17.', runId: null, waitingFor: { places: 2, runs: [{ id: runId, workflowName: 'Implement a change' }, { id: 'r2', workflowName: 'Release' }] },
    events: [event(1, 'factory', 'selected', 'Chose "Release" on master.', { allow: ['publish'] }), event(2, 'factory', 'queued', 'Waiting for a free run place. Starts automatically.')] });
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto('/inbox');
    const nav = page.getByRole('navigation', { name: 'Main' });
    if (width === 390) { await page.getByRole('button', { name: 'Menu' }).click(); }
    await expect(nav.getByRole('link', { name: 'Inbox, 2 need you, Factory is working' })).toBeVisible();
    if (width === 390) await page.getByRole('button', { name: 'Menu' }).click();
    const list = page.getByRole('region', { name: 'Messages' });
    await expect(list.getByRole('link', { name: /Release 0\.17/ })).toContainText('Queued · 2nd');
    // The row names the repository of the work, when the message has one, set apart as a label.
    await expect(list.getByRole('link', { name: /Release 0\.17/ }).locator('.inbox-row-meta')).toHaveText('project Manual Release');
    await expect(list.getByRole('link', { name: /Publish docs/ }).locator('.inbox-row-meta')).toHaveText('Manual');
    // With no message open there is only the list, as wide as the page.
    await expect(page.getByRole('region', { name: 'Message', exact: true })).toHaveCount(0);
    const page_ = await page.getByRole('main', { name: 'Inbox' }).boundingBox(), list_ = await list.boundingBox();
    expect(list_!.width).toBeGreaterThan(page_!.width - 60);
    if (width === 1600) await page.screenshot({ path: '.test-artifacts/inbox-list-desktop.png' });
    await expect(list.getByRole('link', { name: /Release 0\.17/ }).locator('.inbox-repository')).toHaveText('project');
    const sizes = (root: string) => page.locator(root).evaluate(node => [...node.querySelectorAll('*')].filter(el => [...el.childNodes].some(child => child.nodeType === 3 && child.textContent!.trim()))
      .map(el => parseFloat(getComputedStyle(el).fontSize)));
    // Nothing in the list is set smaller than 11px (status labels), and its text is at least 13px.
    expect(Math.min(...await sizes('.inbox-list ol'))).toBeGreaterThanOrEqual(11);
    expect(await list.getByRole('link', { name: /Release 0\.17/ }).locator('.inbox-row-meta').evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(13);
    await expect(list.getByRole('link', { name: /Publish docs/ })).toContainText('Needs workflow');
    await list.getByRole('link', { name: /Release 0\.17/ }).click();
    const thread = page.getByRole('region', { name: 'Message', exact: true });
    await expect(thread.getByText('Waiting for a free run place (2 of 2 in use: Implement a change, Release). Starts automatically when one is free.')).toBeVisible();
    await expect(thread.getByText('Allowed: publish')).toBeVisible(); await expect(thread.getByRole('button', { name: 'Cancel' })).toBeVisible();
    if (width === 390) { await expect(list).toBeHidden(); await thread.getByRole('link', { name: 'All messages' }).click(); await expect(list).toBeVisible(); }
    else await expect(list).toBeVisible();
    await list.getByRole('link', { name: /Publish docs/ }).click();
    await expect(thread.getByText('No workflow publishes documentation.')).toBeVisible(); await expect(thread.getByRole('button', { name: 'Release' })).toBeVisible();
    await thread.getByRole('button', { name: 'Retry' }).click(); await expect.poll(() => state.retries).toBeGreaterThan(0);
    if (width === 390) await thread.getByRole('link', { name: 'All messages' }).click();
    await list.getByRole('link', { name: /Fix login redirect/ }).click();
    await expect(thread.getByText('Which branch should I use?')).toBeVisible(); await expect(thread.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await thread.getByRole('textbox', { name: 'Reply' }).fill('Use master.'); await thread.getByRole('button', { name: 'Send' }).click();
    await expect.poll(() => state.replies.at(-1)).toBe('Use master.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 1600) await page.screenshot({ path: '.test-artifacts/inbox-states.png' });
  }
});


for (const width of [1600, 390]) test(`a title-free message can be sent and read at ${width}px`, async ({ page }) => {
  const state = await fakeInbox(page);
  const request = 'Implement CSV export without a subject.';
  await page.route('**/api/connectors/inbox-manual/messages', route => {
    const body = route.request().postDataJSON();
    expect(body).not.toHaveProperty('title');
    expect(body.request).toBe(request);
    const message = { ...item(1, '', 'needs_reply'), title: null, preview: request };
    state.items = [message];
    state.threads.set(1, { ...message, request, events: [], runId: null, waitingFor: null });
    return route.fulfill({ status: 201, json: { id: 1 } });
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/inbox/new');
  await expect(page.getByLabel('Title (optional)')).not.toHaveAttribute('required');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await page.getByLabel('Request', { exact: true }).fill(request);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page).toHaveURL(/\/inbox\/1$/);
  const thread = page.getByRole('region', { name: 'Message', exact: true });
  await expect(thread.getByRole('heading', { name: 'Message', exact: true })).toBeVisible();
  await expect(thread.getByText(request, { exact: true })).toBeVisible();
  if (width === 390) await thread.getByRole('link', { name: 'All messages' }).click();
  await expect(page.getByRole('region', { name: 'Messages', exact: true }).getByRole('link', { name: new RegExp(request) })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});


for (const width of [1600, 390]) for (const allow of [[], ['push', 'create PR']]) {
  test(`outside actions move from selection to run at ${width}px (${allow.length ? 'allowed' : 'none'})`, async ({ page }) => {
    const state = await fakeInbox(page);
    const message = item(1, 'Update export', 'queued');
    const selected = event(1, 'factory', 'selected', 'Chose "Implement a change" on master.', { allow });
    const threadData = { ...message, request: 'Update export.', runId: null as string | null, waitingFor: null,
      events: [selected] };
    state.items = [message]; state.threads.set(1, threadData);
    await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: {
      id: runId, status: 'running', detail: '', workflowId, modelCalls: 0, costUsd: 0, allow,
      stages: [], blocks: [], patchBytes: 0, graph, children: [], calls: [],
    } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/inbox/1');
    const thread = page.locator('.inbox-thread');
    const text = allow.length ? `Allowed: ${allow.join(', ')}` : 'No outside actions allowed';
    await expect(thread.locator('.is-selected').getByText(text, { exact: true })).toBeVisible();
    await expect(thread.getByText(text, { exact: true })).toHaveCount(1);
    await expect(thread.locator('.factory-run-inspector')).toHaveCount(0);

    // The existing thread polls the saved events; no workflow is actually executed.
    threadData.status = 'running'; threadData.runId = runId;
    threadData.events.push(event(2, 'factory', 'started', 'Started run.', { runId }));
    await expect(thread.locator('.factory-run-inspector').getByText(text, { exact: false })).toBeVisible({ timeout: 10000 });
    await expect(thread.locator('.is-selected').getByText(text, { exact: false })).toHaveCount(0);
    await expect(thread.getByText(text, { exact: false })).toHaveCount(1);

    // A queued follow-up must retain its permissions even with an older run in the thread.
    threadData.status = 'queued';
    threadData.events.push(event(3, 'factory', 'selected', 'Chose the follow-up workflow.', { allow }));
    await expect(thread.locator('.is-selected').last().getByText(text, { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(thread.locator('.is-selected').first().getByText(text, { exact: false })).toHaveCount(0);
    await expect(thread.getByText(text, { exact: false })).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}


const GROUPS: Record<string, string[]> = { needs_you: ['needs_reply', 'needs_workflow', 'cannot_start', 'interrupted'], working: ['new', 'selecting', 'queued', 'running'], stopped: ['blocked', 'failed', 'cancelled'], done: ['completed', 'declined'] };
for (const width of [1600, 390]) test(`Inbox filter groups statuses and refreshes at ${width}px`, async ({ page }) => {
  const state = await fakeInbox(page);
  state.items = [item(1, 'Work in progress', 'running'), item(2, 'Finished work', 'completed'), item(3, 'Broken work', 'failed')];
  const mutations: string[] = [];
  page.on('request', request => { if (request.method() !== 'GET') mutations.push(request.url()); });
  await page.setViewportSize({ width, height: 900 }); await page.goto('/inbox');
  const show = page.getByRole('combobox', { name: 'Show' });
  const rows = page.locator('.inbox-row');
  await expect(show.locator('option')).toHaveText(['All', 'Needs you', 'Working', 'Stopped', 'Done', 'Periodic']);
  await expect(rows).toHaveCount(3);
  await show.selectOption({ label: 'Working' });
  await expect(rows).toHaveCount(1); await expect(rows).toContainText('Work in progress');
  state.items[0].status = 'completed';
  await expect(rows).toHaveCount(0, { timeout: 6000 });
  await expect(page.getByText('No messages here.')).toBeVisible();
  await show.selectOption({ label: 'Done' }); await expect(rows).toHaveCount(2);
  await show.selectOption({ label: 'Needs you' }); await expect(rows).toHaveCount(0);
  await show.selectOption({ label: 'All' }); await expect(rows).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `.test-artifacts/inbox-filter-${width}.png`, fullPage: true });
  expect(mutations).toEqual([]);
});

test('Inbox pagination keeps the selected filter and switching filters resets the cursor', async ({ page }) => {
  await fakeInbox(page);
  const queries: URLSearchParams[] = [];
  await page.route(/\/api\/inbox(\?.*)?$/, route => {
    const query = new URL(route.request().url()).searchParams; queries.push(query);
    const status = query.get('filter') === 'stopped' ? 'failed' : 'completed';
    return route.fulfill({ json: { items: [item(query.has('before') ? 2 : 1, query.has('before') ? 'Older match' : 'Latest match', status)], next: query.has('before') ? null : 'cursor' } });
  });
  await page.goto('/inbox');
  const show = page.getByRole('combobox', { name: 'Show' });
  await show.selectOption({ label: 'Stopped' });
  await expect(page.locator('.inbox-row')).toContainText('Failed');
  await page.getByRole('button', { name: 'Load older messages' }).click();
  await expect(page.locator('.inbox-row')).toHaveCount(2);
  expect(queries.at(-1)?.get('filter')).toBe('stopped'); expect(queries.at(-1)?.get('before')).toBe('cursor');
  await show.selectOption({ label: 'Done' });
  await expect(page.locator('.inbox-row')).toHaveCount(1);
  await expect(page.locator('.inbox-row')).toContainText('Completed');
  expect(queries.at(-1)?.has('before')).toBe(false);
});

test('a run that waits at a question block shows the question under its graph; Approve and Reject answer it with an optional note', async ({ page }) => {
  const state = await fakeInbox(page), answers: unknown[] = [];
  const asking = { ...graph, mainPath: ['change', 'confirm', 'check'], blocks: [graph.blocks[0], { id: 'confirm', label: 'Confirm the merge', instruction: 'Asks whether it may be merged.', external: false, ask: 'May it be merged?' }, graph.blocks[1]],
    edges: [{ from: 'change', to: 'confirm', kind: 'main', when: '', support: 0 }, { from: 'confirm', to: 'check', kind: 'main', when: '', support: 0 }, graph.edges[1]] };
  const run = { id: runId, ref: 'master', commit: 'c'.repeat(40), status: 'running', detail: '', createdAt: at(5), workflowId, workflowName: 'Implement a change', modelCalls: 2, stages: [], patchBytes: 0, allow: [], costUsd: 0.2, graph: asking, children: [], calls: [],
    blocks: [{ id: 'change', label: 'Make the change', status: 'success', nextId: 'confirm', next: 'Confirm the merge', why: '', summary: 'Export added.' }],
    current: { id: 'confirm', label: 'Confirm the merge', startedAt: at(2), tool: null, action: null, actionAt: null, asking: true } as any };
  await page.route(`**/api/factory/workspaces/${runId}`, route => route.fulfill({ json: run }));
  const message = item(1, 'Add CSV export', 'needs_reply', { workflowName: 'Implement a change' });
  const thread = { ...message, request: 'Implement CSV export.', runId, waitingFor: null, ask: { label: 'Confirm the merge' } as { label: string } | null, events: [
    event(1, 'factory', 'started', `Started run ${runId.slice(0, 8)}.`, { runId }),
    event(2, 'factory', 'question', 'May it be merged?\n\nThe report of the step before, as information:\nExport added.', { runId, ask: { block: 'confirm', label: 'Confirm the merge', visit: 2 } })] };
  state.items = [message]; state.threads.set(1, thread); state.summary = { attention: 1, active: false };
  await page.route(/\/api\/inbox\/1\/answer$/, route => {
    answers.push(route.request().postDataJSON());
    thread.status = 'running'; thread.ask = null; run.current = null; thread.events.push(event(3, 'user', 'reply', 'Approved: Squash it.', { runId, approved: true }));
    return route.fulfill({ status: 204 });
  });
  await page.goto('/inbox/1');
  const view = page.locator('.inbox-thread');
  await expect(view.locator('.inbox-event').last()).toContainText('May it be merged?');
  // The waiting block is marked in the run above the question.
  await expect(view.locator('.factory-run-blocks [aria-current="step"]')).toContainText('Confirm the merge'); await expect(view.locator('.factory-run-blocks [aria-current="step"]')).toContainText('waiting for you');
  await expect(view.locator('.factory-run-blocks [aria-current="step"]')).toContainText('Waiting for your answer.');
  await expect(view.getByRole('link', { name: 'Answer in the Inbox' })).toHaveCount(0);
  const form = view.getByRole('form', { name: 'Answer “Confirm the merge”' });
  await expect(form.getByRole('button', { name: 'Approve' })).toBeVisible(); await expect(form.getByRole('button', { name: 'Reject' })).toBeVisible();
  await expect(view.getByRole('textbox', { name: 'Reply' })).toHaveCount(0); await expect(view.getByRole('button', { name: 'Send' })).toHaveCount(0);
  await page.screenshot({ path: '.test-artifacts/inbox-question-desktop.png', fullPage: true });
  await form.getByRole('textbox', { name: 'Note to the run' }).fill('Squash it.'); await form.getByRole('button', { name: 'Approve' }).click();
  await expect(view.locator('.inbox-event').last()).toContainText('Approved: Squash it.');
  expect(answers).toEqual([{ approved: true, note: 'Squash it.' }]);
  await expect(form).toHaveCount(0); await expect(view.getByRole('textbox', { name: 'Reply' })).toHaveCount(0);
  // Rejecting sends the other answer; a note is not required.
  thread.status = 'needs_reply'; thread.ask = { label: 'Confirm the merge' }; await page.reload();
  await view.getByRole('button', { name: 'Reject' }).click();
  await expect.poll(() => answers).toEqual([{ approved: true, note: 'Squash it.' }, { approved: false, note: '' }]);
  await page.setViewportSize({ width: 320, height: 700 }); thread.status = 'needs_reply'; thread.ask = { label: 'Confirm the merge' }; await page.reload();
  await expect(view.getByRole('button', { name: 'Approve' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a long thread opens at its latest entry; scrolled up, it stays there and a button leads back down', async ({ page }) => {
  const state = await fakeInbox(page), long = (n: number) => event(n, 'factory', 'question', `Entry ${n}. ${'A long report. '.repeat(120)}`);
  const message = item(7, 'Long work', 'needs_reply'), thread = { ...message, request: 'Do it.', runId: null, waitingFor: null, events: Array.from({ length: 12 }, (_, n) => long(n + 1)) };
  state.items = [message]; state.threads.set(7, thread);
  await page.setViewportSize({ width: 1280, height: 800 }); await page.goto('/inbox/7');
  const gap = () => page.evaluate(() => Math.round(document.querySelector('.inbox-thread')!.getBoundingClientRect().bottom - innerHeight)), down = page.getByRole('button', { name: 'Scroll to the latest entry' });
  await expect(page.getByRole('textbox', { name: 'Reply' })).toBeInViewport(); await expect(page.getByText('Entry 12.')).toBeVisible(); expect(await gap()).toBeLessThanOrEqual(0); await expect(down).toHaveCount(0);
  // The reader scrolls up: the button appears, and the thread stays where it is.
  await page.mouse.wheel(0, -2500); await expect(down).toBeVisible(); const away = await gap(); expect(away).toBeGreaterThan(1500);
  await page.waitForTimeout(400); expect(await gap()).toBe(away);
  await down.click(); await expect(page.getByRole('textbox', { name: 'Reply' })).toBeInViewport(); await expect(down).toHaveCount(0);
  // Short threads have nothing to scroll to.
  const short = item(8, 'Short', 'needs_reply'); state.items.push(short); state.threads.set(8, { ...short, request: 'Do it.', runId: null, waitingFor: null, events: [event(1, 'factory', 'question', 'Which one?')] });
  await page.goto('/inbox/8'); await expect(page.getByText('Which one?')).toBeVisible(); await expect(down).toHaveCount(0); expect(await page.evaluate(() => scrollY)).toBe(0);
});
