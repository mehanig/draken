import { test, expect, type Page } from '@playwright/test';

const at = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
const item = (key: string, title: string, state: string, extra = {}) => ({ key, title, state, what: `${title} because the feature needs it.`,
  decisions: [{ choice: 'Store the rendered file', instead: 'Render again when the project opens', reason: 'Two renders are not the same bytes.' }],
  workflow: 'a'.repeat(64), missing: '', workflowName: 'Implement a change', repositoryName: 'app', inputs: { behaviour: `Build: ${title}.` }, inputFields: [{ name: 'behaviour', label: 'Behaviour', required: true }],
  allow: ['open_pr'], outside: [{ id: 'open_pr', label: 'Open a pull request', allowed: true }, { id: 'merge', label: 'Merge', allowed: false }],
  dependsOn: [], startsFrom: '', doneWhen: `${title} works.`, evidence: [{ ref: 'H' + '1'.repeat(24), note: 'The earlier decision.' }, { ref: 'src/scene.ts:40', note: 'Where layers are made.' }],
  images: [], change: null, messageId: null, costUsd: null, ...extra });
const summary = (state: string, items: any[]) => ({ id: 3, request: 'Add music layers.\nFrom Strudel code.', repository: '/code/app', repositoryName: 'app', state, itemCount: items.filter(i => i.state !== 'removed').length,
  doneCount: items.filter(i => i.state === 'done').length, createdAt: at(60), updatedAt: at(5) });

/** A stateful stand-in for the Plans API: actions are recorded and change what the next read returns. */
async function fakePlans(page: Page, items: any[], state = 'review', extra = {}) {
  const sent: [string, any][] = [];
  const view = () => ({ ...summary(state, items), understood: 'Add a Music layer that is made from Strudel code.', notInPlan: ['Voiceover changes: not asked for.'], unknown: ['Whether Safari plays wavetables.'], agentsFile: true, problem: null, items,
    work: [{ kind: 'search', itemKey: null, runId: null, note: '4 history references', costUsd: 0.01, createdAt: at(50) }, { kind: 'research', itemKey: null, runId: 'r1', note: null, costUsd: 0.8, createdAt: at(49) }], totalUsd: 0.81, ...extra });
  await page.route('**/api/inbox/summary', route => route.fulfill({ json: { attention: 0, active: false } }));
  await page.route('**/api/factory/repositories', route => route.fulfill({ json: [{ path: '/code/app', name: 'app', remote: '', envFile: '', scriptEnvFile: '' }, { path: '/code/agent', name: 'agent', remote: '', envFile: '', scriptEnvFile: '' }] }));
  await page.route(/\/api\/plans$/, route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: [summary(state, items)] });
    sent.push(['new', route.request().postDataJSON()]); return route.fulfill({ status: 201, json: { id: 3 } });
  });
  await page.route(/\/api\/plans\/3$/, route => route.fulfill({ json: view() }));
  await page.route(/\/api\/plans\/3\/.+/, route => {
    const [, key, action] = route.request().url().match(/plans\/3\/(?:items\/([^/]+)\/)?([a-z]+)$/)!, body = route.request().postDataJSON();
    sent.push([key ? `${action} ${key}` : action, body]);
    const found = items.find(i => i.key === key);
    if (action === 'approve' && found) found.state = 'approved';
    if (action === 'approve' && !key) for (const each of items) if (each.state === 'proposed') each.state = 'approved';
    if (action === 'remove') found.state = 'removed';
    if (action === 'edit') { if (body.title === '') return route.fulfill({ status: 400, json: { error: 'Item layer: title must be 1 to 120 characters.' } }); Object.assign(found, body); }
    return route.fulfill({ status: 204 });
  });
  return sent;
}

test('Plans lists each plan with where it is; a new plan asks for the request and, with several repositories, which one', async ({ page }) => {
  const sent = await fakePlans(page, [item('layer', 'Add the layer', 'done'), item('button', 'Add the button', 'proposed')]);
  await page.goto('/'); await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Plans' }).click();
  await expect(page).toHaveURL(/\/plans$/); await expect(page.getByRole('link', { name: 'Plans' })).toHaveAttribute('aria-current', 'page');
  const row = page.locator('.plans-row'); await expect(row).toHaveCount(1);
  await expect(row.locator('.plans-row-title')).toHaveText('Add music layers.'); await expect(row).toContainText('app · 1 of 2 done'); await expect(row.locator('.factory-run-status')).toHaveText('Needs you');
  await page.getByRole('link', { name: 'New plan' }).click();
  const send = page.getByRole('button', { name: 'Research and propose' }); await expect(send).toBeDisabled();
  await page.getByLabel('What should be planned?').fill('Add captions export.'); await expect(send).toBeDisabled();
  await page.getByLabel('Repository').selectOption('/code/agent'); await send.click();
  await expect(page).toHaveURL(/\/plans\/3$/); expect(sent).toEqual([['new', { request: 'Add captions export.', repository: '/code/agent' }]]);
});

test('a plan shows each item with its reasons, what it may do and where it starts; approving is per item or for all', async ({ page }) => {
  const sent = await fakePlans(page, [item('layer', 'Add the layer', 'proposed'), item('button', 'Add the button', 'proposed', { dependsOn: ['layer'], startsFrom: 'layer', change: 'The layer was built without a panel, so the button needs one.' }),
    item('docs', 'Publish the documentation', 'no_workflow', { workflow: '', workflowName: '', missing: 'A workflow that publishes the documentation site.', inputs: {}, inputFields: [], allow: [], outside: [], decisions: [], evidence: [] })]);
  await page.setViewportSize({ width: 1280, height: 1100 }); await page.goto('/plans/3');
  await expect(page.getByRole('heading', { name: 'Plan 3' })).toBeVisible(); await expect(page.locator('.plan-head .factory-run-status')).toHaveText('Needs you');
  await expect(page.locator('.plan-request')).toHaveText('Add music layers.\nFrom Strudel code.'); await expect(page.getByText('app · 0 of 3 done · $0.81 so far')).toBeVisible();
  const understood = page.getByRole('region', { name: 'As understood' });
  await expect(understood).toContainText('Add a Music layer that is made from Strudel code.'); await expect(understood).toContainText('Voiceover changes: not asked for.'); await expect(understood).toContainText('Whether Safari plays wavetables.');
  const items = page.locator('.plan-items > li'); await expect(items).toHaveCount(3);
  const first = items.nth(0);
  await expect(first.getByRole('heading', { level: 3 })).toHaveText('1 Add the layer'); await expect(first.locator('.factory-run-status')).toHaveText('Waits for approval'); await expect(first).toContainText('Implement a change · app');
  await expect(first.locator('.plan-decisions li')).toHaveText(['Store the rendered fileNot: Render again when the project opensWhy: Two renders are not the same bytes.']);
  await expect(first.locator('.plan-facts').last()).toContainText('Open a pull request · not allowed: Merge'); await expect(first.locator('.plan-facts').last()).toContainText('The default branch');
  // What the run will be told is there, and closed until asked for.
  await expect(first.getByText('Build: Add the layer.')).toBeHidden(); await first.getByText('What the run will be told').click(); await expect(first.getByText('Build: Add the layer.')).toBeVisible();
  await expect(first.getByRole('link', { name: 'earlier work' })).toHaveAttribute('href', `/history/H${'1'.repeat(24)}`); await expect(first.locator('.plan-evidence code')).toHaveText('src/scene.ts:40');
  const second = items.nth(1);
  await expect(second.locator('.plan-change')).toHaveText('Changed since you saw it: The layer was built without a panel, so the button needs one.');
  await expect(second.locator('.plan-facts').last()).toContainText('The branch of “Add the layer” · after Add the layer');
  // No saved workflow can do the third: it says what is missing and cannot be approved or changed, only revised or removed.
  const third = items.nth(2);
  await expect(third.locator('.factory-run-status')).toHaveText('No workflow for this'); await expect(third.locator('.plan-change')).toHaveText('Missing: A workflow that publishes the documentation site.');
  await expect(third.getByRole('button')).toHaveText(['Ask Draken to revise', 'Remove', '']);
  await first.getByRole('button', { name: 'Approve' }).click(); await expect(first.locator('.factory-run-status')).toHaveText('Approved'); await expect(first.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Approve all/ })).toHaveCount(0);
  expect(sent).toEqual([['approve layer', null]]);
  await page.locator('.plan').screenshot({ path: '.test-artifacts/plan-page.png' });
});

test('an item that changes what users see shows the drafts research made, marked as drafts; an item without pictures shows none', async ({ page }) => {
  // A real one-pixel PNG.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), asked: string[] = [];
  await fakePlans(page, [item('button', 'Add the button', 'proposed', { images: [{ file: 'a'.repeat(32) + '.png', caption: 'The Pi panel with the sign-in button.' }, { file: 'b'.repeat(32) + '.png', caption: 'The panel today.' }] }), item('channel', 'Add the channel', 'proposed')]);
  await page.route(/\/api\/plans\/3\/images\/.+/, route => { asked.push(route.request().headers().authorization ? route.request().url().split('/').pop()! : 'no sign-in'); return route.request().url().includes('b'.repeat(32)) ? route.fulfill({ status: 404, json: { error: 'x' } }) : route.fulfill({ body: png, contentType: 'image/png' }); });
  // Signed in: the picture is asked for with the sign-in, which a plain image address would not carry.
  await page.addInitScript(() => localStorage.setItem('draken_token', 'signed-in'));
  await page.goto('/plans/3'); const items = page.locator('.plan-items > li'), first = items.nth(0);
  await expect(first.locator('.plan-images-note')).toHaveText('Draft made during research, not the result');
  await expect(first.getByRole('img', { name: 'The Pi panel with the sign-in button.' })).toBeVisible(); await expect(first.locator('figcaption')).toHaveText(['The Pi panel with the sign-in button.', 'The panel today.']);
  await expect(first.getByRole('alert')).toHaveText('The picture could not be loaded.');
  expect(await first.getByRole('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  expect(asked.sort()).toEqual(['a'.repeat(32) + '.png', 'b'.repeat(32) + '.png']);
  await expect(items.nth(1).locator('.plan-images')).toHaveCount(0);
});

test('an item is changed by the person, revised by a note, moved and removed; a refused change says why', async ({ page }) => {
  const sent = await fakePlans(page, [item('layer', 'Add the layer', 'proposed'), item('button', 'Add the button', 'proposed', { dependsOn: ['layer'] }), item('pi', 'Let Pi make it', 'proposed')]);
  await page.goto('/plans/3'); const items = page.locator('.plan-items > li'), second = items.nth(1);
  await second.getByRole('button', { name: 'Change' }).click();
  const form = second.getByRole('form', { name: 'Change “Add the button”' });
  await form.getByLabel('Title').fill(''); await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText('Item layer: title must be 1 to 120 characters.'); await expect(form).toBeVisible();
  await form.getByLabel('Title').fill('Add the round button'); await form.getByLabel('Behaviour').fill('A round button.'); await form.getByRole('checkbox', { name: 'Merge' }).check(); await form.getByLabel('Open a pull request').uncheck();
  await expect(form.getByLabel('Starts from').locator('option')).toHaveText(['The default branch (earlier work is merged first)', 'The branch of “Add the layer”']);
  await form.getByLabel('Starts from').selectOption('layer'); await form.getByRole('button', { name: 'Save' }).click();
  await expect(second.getByRole('heading', { level: 3 })).toHaveText('2 Add the round button'); await expect(form).toHaveCount(0);
  expect(sent.at(-1)).toEqual(['edit button', { title: 'Add the round button', what: 'Add the button because the feature needs it.', doneWhen: 'Add the button works.', inputs: { behaviour: 'A round button.' }, allow: ['merge'], startsFrom: 'layer' }]);
  await second.getByRole('button', { name: 'Ask Draken to revise' }).click();
  await second.getByLabel('What should change').fill('Make it match the other buttons.'); await second.getByRole('button', { name: 'Revise' }).click();
  expect(sent.at(-1)).toEqual(['note button', { text: 'Make it match the other buttons.' }]);
  // Up moves before the item above; down moves before the item after the next, or to the end.
  await items.nth(2).getByRole('button', { name: 'Move up' }).click(); expect(sent.at(-1)).toEqual(['move pi', { before: 'button' }]);
  await items.nth(0).getByRole('button', { name: 'Move down' }).click(); expect(sent.at(-1)).toEqual(['move layer', { before: 'pi' }]);
  await items.nth(1).getByRole('button', { name: 'Move down' }).click(); expect(sent.at(-1)).toEqual(['move button', {}]);
  await expect(items.nth(0).getByRole('button', { name: 'Move up' })).toHaveCount(0); await expect(items.nth(2).getByRole('button', { name: 'Move down' })).toHaveCount(0);
  await items.nth(2).getByRole('button', { name: 'Remove' }).click(); await expect(items).toHaveCount(2); await expect(page.getByText('Removed: Let Pi make it')).toBeVisible();
  await page.getByRole('button', { name: 'Approve all 2 items' }).click(); await expect(items.locator('.factory-run-status')).toHaveText(['Approved', 'Approved']); expect(sent.at(-1)).toEqual(['approve', null]);
});

test('an item at work links to its thread and cannot be changed; research in progress and a failed research are said; a stopped plan can go on', async ({ page }) => {
  const working = [item('layer', 'Add the layer', 'done', { messageId: 11, costUsd: 0.42 }), item('button', 'Add the button', 'running', { messageId: 12, costUsd: 0.1 }), item('pi', 'Let Pi make it', 'approved')];
  const sent = await fakePlans(page, working, 'running');
  await page.goto('/plans/3'); const items = page.locator('.plan-items > li');
  await expect(items.locator('.factory-run-status')).toHaveText(['Done', 'Running', 'Approved']); await expect(items.nth(0)).toContainText('Implement a change · app · $0.42');
  await expect(items.nth(1).getByRole('link', { name: 'Open its thread' })).toHaveAttribute('href', '/inbox/12'); await expect(items.nth(1).getByRole('button')).toHaveCount(0);
  // An item whose work ended without success can be started again as approved, or revised, or removed.
  working[2] = item('pi', 'Let Pi make it', 'blocked', { messageId: 13 }); await page.reload();
  await expect(items.nth(2).getByRole('button')).toHaveText(['Start again', 'Ask Draken to revise', 'Remove']); await items.nth(2).getByRole('button', { name: 'Start again' }).click(); expect(sent.at(-1)).toEqual(['restart pi', null]);
  working[2] = item('pi', 'Let Pi make it', 'approved'); await page.reload();
  await expect(items.nth(2).getByRole('button', { name: 'Approve' })).toHaveCount(0); await expect(items.nth(2).getByRole('button', { name: 'Change' })).toBeVisible();
  await page.getByText('What the planning cost').click(); await expect(page.locator('.plan-work li')).toHaveText([/^History search · \$0\.01 · .* · 4 history references$/, /^Research · \$0\.80 · /]);
  await page.getByRole('button', { name: 'Stop the plan' }).click(); expect(sent.at(-1)).toEqual(['stop', null]);
  await page.unrouteAll(); await fakePlans(page, [], 'researching', { understood: '', notInPlan: [], unknown: [], work: [], totalUsd: null });
  await page.goto('/plans/3'); await expect(page.getByRole('status')).toContainText('Draken is reading the code and writing the plan.'); await expect(page.locator('.plan-items > li')).toHaveCount(0);
  await page.unrouteAll(); const again = await fakePlans(page, [], 'failed', { understood: '', notInPlan: [], unknown: [], work: [], totalUsd: null, problem: 'The research run ended as blocked. Could not read the code.' });
  await page.goto('/plans/3'); await expect(page.getByRole('alert')).toHaveText('The research run ended as blocked. Could not read the code.');
  await page.getByRole('button', { name: 'Research again' }).click(); expect(again.at(-1)).toEqual(['resume', null]);
  await page.unrouteAll(); const stopped = await fakePlans(page, working, 'stopped');
  await page.goto('/plans/3'); await expect(page.getByRole('button', { name: 'Stop the plan' })).toHaveCount(0); await page.getByRole('button', { name: 'Let the plan go on' }).click(); expect(stopped.at(-1)).toEqual(['resume', null]);
});
