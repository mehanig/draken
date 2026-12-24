import { test, expect } from '@playwright/test';

const empty = { proposals: [], nextCursor: null, unavailable: 0, learning: 'enabled', preparationErrors: 0 };
const proposal = {
  location: { kind: 'repository', key: 'repo-a', path: '/projects/backup', name: 'backup' },
  id: 'proposal-1', model: 'test/model', createdAt: '2026-01-01T00:00:00.000Z',
  decision: { sameWorkflow: true, relation: 'same_workflow_candidate', coverage: [], assessment: {
    relation: 'same_workflow_candidate', workflow: { purpose: 'Verify a database backup', method: ['Restore into an isolated target', 'Compare restored rows with the manifest'], appliesWhen: 'A backup needs a recovery rehearsal; do not change production.' },
    stagePairs: [{ left: 'S1', right: 'S1' }], reason: 'Same purpose and method.', limitations: ['One result is reported, not independently observed.'],
  } },
  evidence: [{ goal: 'Rehearse recovery', context: 'Isolated target', complete: false, gaps: ['Initiating request missing'], stages: [], secondary: [], facts: [{ id: 'S1.C1', description: '<script>window.factoryInjected=true</script>', basis: 'reported', role: 'main', stage: 'S1', refs: ['R1'] }] }],
};

test('Factory is read-only, direct-linkable and available in shared navigation', async ({ page }) => {
  const mutations: string[] = [];
  page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) mutations.push(r.url()); });
  await page.route('**/api/factory', route => route.fulfill({ json: empty }));
  await page.goto('/factory');
  await expect(page.getByRole('heading', { name: 'Factory', exact: true })).toBeVisible();
  await expect(page.getByText('No workflows yet')).toBeVisible();
  await expect(page.locator('.factory-page .info-disclosure')).toHaveCount(0);
  await expect(page.getByText('Background learning enabled', { exact: true })).toHaveCount(0);
  await expect(page.getByText('New summaries retain process records.', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Factory', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText('No workflows yet')).toBeVisible();
  await page.reload(); await expect(page.getByRole('main', { name: 'Factory' })).toBeVisible();
  expect(mutations).toEqual([]);
});

test('old workflow links open the consolidated row and show the corrected task count', async ({ page }) => {
  const old = 'a'.repeat(64), id = 'b'.repeat(64), mutations: string[] = [];
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) mutations.push(request.url()); });
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [{ ...proposal, id, aliases: [old], decision: null,
    task: { workflow: proposal.decision.assessment.workflow, reason: 'One task across three chunks.', request: 'Consolidate current workflows.', limitations: [], exampleCount: 1 } }] } }));
  await page.goto(`/factory#workflow-${old}`);
  await expect(page.locator('.factory-workflow[open]')).toHaveCount(1);
  await expect(page.getByText('Derived from one task', { exact: true })).toBeVisible();
  await expect(page.locator('.factory-workflow')).toHaveCount(1);
  await page.locator('.factory-workflow-summary').click();await expect(page.locator('.factory-workflow[open]')).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = ''; });await page.evaluate(id => { window.location.hash = `workflow-${id}`; }, old);
  await expect(page.locator('.factory-workflow[open]')).toHaveCount(1);expect(mutations).toEqual([]);
});

test('workflows start as compact numbered rows; keyboard expansion and pagination never start work', async ({ page }) => {
  const mutations: string[] = [];
  page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) mutations.push(r.url()); });
  await page.route('**/api/factory*', route => route.fulfill({ json: new URL(route.request().url()).searchParams.has('before')
    ? { ...empty, proposals: [{ ...proposal, id: 'older' }] }
    : { ...empty, proposals: [proposal, { ...proposal, id: 'second' }], nextCursor: 7 } }));
  await page.goto('/factory');
  const rows = page.locator('.factory-workflow');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.factory-workflow-number')).toHaveText(['1.', '2.']);
  await expect(page.locator('.factory-workflow[open]')).toHaveCount(0);
  await expect(page.locator('.factory-workflow-body')).toHaveCount(0);
  await expect(page.getByText('Needs preparation', { exact: true })).toHaveCount(2);
  const summary = rows.first().locator(':scope > summary');
  await summary.focus(); await page.keyboard.press('Enter');
  await expect(rows.first()).toHaveAttribute('open', '');
  await expect(rows.nth(1)).not.toHaveAttribute('open');
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.locator('.factory-workflow-number')).toHaveText(['1.', '2.', '3.']);
  await expect(rows.first()).toHaveAttribute('open', '');
  await expect(rows.nth(2)).not.toHaveAttribute('open');
  await summary.focus(); await page.keyboard.press('Space');
  await expect(page.locator('.factory-workflow[open]')).toHaveCount(0);
  expect(mutations).toEqual([]);
});

test('retired release executor is not polled and cannot hide workflows', async ({ page }) => {
  let oldReads = 0;
  await page.route('**/api/factory/execution', route => { oldReads++; return route.fulfill({ status: 409, json: { error: 'Old source revoked' } }); });
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [proposal] } }));
  await page.goto('/factory'); await expect(page.getByRole('heading', { name: 'Verify a database backup' })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Verify a database backup' })).toBeVisible(); expect(oldReads).toBe(0);
});

test('Factory groups repositories and non-Git folders, including older pages', async ({ page }) => {
  const folder = { ...proposal, id: 'folder-proposal', location: { kind: 'folder', key: 'folder', path: '/notes/backup', name: 'backup' } };
  const older = { ...proposal, id: 'older-proposal' };
  await page.route('**/api/factory*', route => route.fulfill({ json: new URL(route.request().url()).searchParams.has('before')
    ? { ...empty, proposals: [older] } : { ...empty, proposals: [proposal, folder], nextCursor: 7 } }));
  await page.goto('/factory');
  await expect(page.getByRole('region', { name: '/projects/backup', exact: true })).toContainText('Git repository');
  await expect(page.getByRole('region', { name: '/notes/backup', exact: true })).toContainText('Not a Git repository');
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.locator('.factory-group')).toHaveCount(2);
  await expect(page.getByRole('region', { name: '/projects/backup', exact: true }).locator('article')).toHaveCount(2);
  await expect(page.getByRole('region', { name: '/notes/backup', exact: true }).locator('article')).toHaveCount(1);
  await expect(page.getByText('Location comes from the session', { exact: false })).toHaveCount(0);
});

test('Factory shows qualifications and source labels without executing model text; mobile layout fits', async ({ page }) => {
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [proposal] } }));
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto('/factory');
    await expect(page.getByRole('heading', { name: 'Verify a database backup' })).toBeVisible();
    await expect(page.getByText('One result is reported, not independently observed.')).toBeHidden();
    await page.locator('.factory-workflow-summary').click();
    await expect(page.getByText('One result is reported, not independently observed.')).toBeVisible();
    await page.getByText('Evidence', { exact: true }).click();
    await expect(page.getByText('Initiating request missing')).toBeVisible();
    await expect(page.getByText('<script>window.factoryInjected=true</script>', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => 'factoryInjected' in window)).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.locator('.factory-page .info-disclosure')).toHaveCount(0);
  }
});

test('a task workflow link loads its older page without fabricating recurrence or starting preparation', async ({ page }) => {
  const id = 'a'.repeat(64), mutations: string[] = [];
  page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) mutations.push(r.url()); });
  const task = { ...proposal, id, decision: null, task: { workflow: proposal.decision.assessment.workflow,
    reason: 'Derived from the selected recovery task', request: 'Make a workflow from that recovery task', limitations: [] } };
  await page.route('**/api/factory*', route => route.fulfill({ json: new URL(route.request().url()).searchParams.has('before')
    ? { ...empty, proposals: [task] } : { ...empty, nextCursor: 7 } }));
  await page.goto(`/factory#workflow-${id}`);
  await expect(page.locator(`#workflow-${id}`)).toBeVisible();
  await expect(page.getByText('Derived from one task', { exact: true })).toBeVisible();
  await page.getByText('Evidence', { exact: true }).click();
  await expect(page.getByText('Requested scope: Make a workflow from that recovery task')).toBeVisible();
  expect(mutations).toEqual([]);
});

test('Factory explains paused learning and preparation errors without starting work', async ({ page }) => {
  let learning = 'paused'; const mutations: string[] = [];
  let preparationErrors = 0;
  page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) mutations.push(r.url()); });
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, learning, preparationErrors, proposals: [proposal] } }));
  await page.goto('/factory');
  await expect(page.getByText('Automatic workflow preparation is off. Saved workflows remain visible.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Verify a database backup' })).toBeVisible();
  learning = 'enabled';preparationErrors = 3; await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '3 preparation operations failed.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Preparation settings' })).toHaveAttribute('href', '/settings');
  await expect(page.getByText(/preparation stopped|paused after a fail/)).toHaveCount(0);
  await expect(page.getByText('1 failed attempt', { exact: true })).toHaveCount(0);
  expect(mutations).toEqual([]);
});

test('refresh reports saved-data loading failures without leaving stale rows on screen', async ({ page }) => {
  let phase = 0;
  await page.route('**/api/factory', route => phase === 2
    ? route.fulfill({ status: 503, json: { error: 'Saved workflow data could not be loaded' } })
    : route.fulfill({ json: phase === 0 ? { ...empty, proposals: [proposal] } : { ...empty, unavailable: 1 } }));
  await page.goto('/factory'); await expect(page.getByText('Verify a database backup', { exact: true })).toBeVisible();
  phase = 1; await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText('Verify a database backup', { exact: true })).toHaveCount(0);
  await expect(page.getByText('1 saved result unavailable', { exact: true })).toBeVisible();
  phase = 2; await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Saved workflow data could not be loaded');
  await expect(page.getByText('Verify a database backup', { exact: true })).toHaveCount(0);
});

test('a learned block graph shows the main path in order, optional arrows with evidence, and blocks off the main path', async ({ page }) => {
  const block = (id: string, label: string, external = false) => ({ id, label, instruction: `${label} <b>as text</b>.`, external });
  const graph = { start: 'restore', tasks: 3, mainPath: ['restore', 'compare'],
    blocks: [block('restore', 'Restore backup'), { ...block('compare', 'Compare rows'), call: 'c'.repeat(64) }, block('notify', 'Notify owners', true)],
    edges: [{ from: 'restore', to: 'compare', kind: 'main', when: '', support: 3 }, { from: 'compare', to: 'done', kind: 'main', when: '', support: 2 },
      { from: 'compare', to: 'restore', kind: 'optional', when: 'Rows differ', support: 1 }, { from: 'compare', to: 'notify', kind: 'optional', when: 'Owners asked to be told', support: 0 },
      { from: 'notify', to: 'done', kind: 'main', when: '', support: 0 }] };
  let rebuilds = 0;
  await page.route(`**/api/factory/${proposal.id}/graph/rebuild`, route => { rebuilds++; return route.fulfill({ status: 204 }); });
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [{ ...proposal, graph: { status: 'ready', value: graph, path: '/home/u/.draken/workflows/backup-repo/verify-a-database-backup.dot',
    revision: 'r1', outside: [{ id: 'notify', label: 'Notify owners' }], calls: { ['c'.repeat(64)]: 'Compare a restore with its manifest' }, change: 'Learned from saved tasks', updating: false } }] } }));
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto('/factory');
    await page.locator('.factory-workflow-summary').click();
    // The drawing is the main view: Graphviz draws every block, the evidence on arrows, and the instruction as a tooltip.
    const drawing = page.getByRole('img', { name: 'Workflow graph: Restore backup, then Compare rows' });
    await expect(drawing).toBeVisible();
    for (const text of ['Start', 'Restore backup', 'Compare rows', 'Notify owners', 'Done', '3/3']) await expect(drawing.locator('text', { hasText: text }).first()).toBeAttached();
    // A wide page draws the graph left to right to use the width; a narrow one top to bottom.
    const at = async (label: string) => (await drawing.locator('g.node', { hasText: label }).first().boundingBox())!;
    const [first, last] = [await at('Start'), await at('Done')];
    if (width === 1280) { expect(last.x).toBeGreaterThan(first.x + first.width); expect(Math.abs(last.y - first.y)).toBeLessThan(80); }
    else { expect(last.y).toBeGreaterThan(first.y + first.height); }
    // Optional arrows taken by at most one task are hidden until asked for.
    await expect(drawing.locator('text', { hasText: '1/3' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show all arrows (2 taken by at most one task)' }).click();
    const full = page.getByRole('img', { name: 'Workflow graph: Restore backup, then Compare rows' });
    await expect(full.locator('text', { hasText: '1/3' }).first()).toBeAttached(); await expect(full.locator('text', { hasText: 'not seen' }).first()).toBeAttached();
    await page.getByRole('button', { name: 'Hide rare arrows' }).click();
    expect(await drawing.evaluate(svg => [...svg.querySelectorAll('a')].map(a => a.getAttributeNS('http://www.w3.org/1999/xlink', 'title')))).toContain('Restore backup <b>as text</b>.');
    expect(await drawing.locator('b').count()).toBe(0);
    expect(await drawing.evaluate(svg => [...svg.querySelectorAll('a')].map(a => a.getAttributeNS('http://www.w3.org/1999/xlink', 'title')))).toContain('Runs “Compare a restore with its manifest”. Click to open it. Compare rows <b>as text</b>.');
    await expect(drawing.locator('text', { hasText: '→ Compare a restore with its manifest' })).toBeAttached();
    await expect(page.getByText('Learned from saved tasks · /home/u/.draken/workflows/backup-repo/verify-a-database-backup.dot')).toBeVisible();
    // Text is folded away until asked for.
    const blocks = page.getByRole('region', { name: 'Workflow blocks' });
    await expect(blocks).toBeHidden(); await page.getByText('Steps and guidance', { exact: true }).click();
    await expect(blocks.locator(':scope > ol > li > strong')).toHaveText(['Restore backup', 'Compare rows']);
    await expect(blocks.getByText('Or Restore backup: Rows differ · seen in 1 of 3 tasks')).toBeVisible();
    await expect(blocks.getByText('Or Notify owners: Owners asked to be told · not seen in past tasks')).toBeVisible();
    await expect(blocks.getByText('Reached only through optional arrows:')).toBeVisible();
    await expect(blocks.getByText('Notify owners · outside effect')).toBeVisible();
    await expect(blocks.getByText('Then Done · not seen in past tasks')).toBeVisible();
    await expect(blocks.getByText('Runs the saved workflow “Compare a restore with its manifest”.', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  expect(rebuilds).toBe(0);
  await page.getByRole('button', { name: 'Relearn blocks' }).click();
  await expect(page.getByText('Relearning at the next preparation.')).toBeVisible(); expect(rebuilds).toBe(1);
});

test('a script block is drawn as a different shape that names its script, with a legend entry only when the workflow has one', async ({ page }) => {
  const block = (id: string, label: string, extra: object = {}) => ({ id, label, instruction: `${label}.`, external: false, ...extra });
  const blocks = [block('merge', 'Decide and merge', { script: 'dependabot-merge.mjs', external: true }), block('explain', 'Explain failures'), block('comment', 'Post comments', { script: 'dependabot-comment.mjs', external: true }), block('release', 'Start the release', { start: 'Release the new version.', external: true }), block('report', 'Report')];
  const graph = { start: 'merge', tasks: 0, mainPath: blocks.map(b => b.id), blocks, edges: blocks.map((b, i) => ({ from: b.id, to: blocks[i + 1]?.id || 'done', kind: 'main', when: '', support: 0 })) };
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [{ ...proposal, graph: { status: 'ready', value: graph, path: '/w.dot', revision: 'r', outside: [], calls: {}, change: 'Written by hand', updating: false } }] } }));
  await page.goto('/factory'); await page.locator('.factory-workflow-summary').click();
  const drawing = page.getByRole('img', { name: /^Workflow graph: Decide and merge/ });
  await expect(drawing.locator('text', { hasText: 'script: dependabot-merge.mjs' })).toBeAttached(); await expect(drawing.locator('text', { hasText: 'script: dependabot-comment.mjs' })).toBeAttached();
  expect(await drawing.evaluate(svg => [...svg.querySelectorAll('a')].map(a => a.getAttributeNS('http://www.w3.org/1999/xlink', 'title')))).toContain('Run by the script dependabot-merge.mjs, not by the model. Decide and merge.');
  // Graphviz draws the "component" shape with two tabs on its left side, so a script block has more outlines than a plain box.
  const outlines = (label: string) => drawing.locator('g.node', { hasText: label }).locator('polygon, polyline, path').count();
  expect(await outlines('Decide and merge')).toBeGreaterThan(await outlines('Explain failures')); expect(await outlines('Post comments')).toBe(await outlines('Decide and merge'));
  await expect(page.locator('.workflow-graph-legend').getByText('run by a script, not the model')).toBeAttached();
  // Clicking a block shows its details under the graph; a script block's script is loaded only then.
  const asked: string[] = [];
  await page.route(`**/api/factory/${proposal.id}/scripts/*`, route => { asked.push(route.request().url().split('/').pop()!); return route.fulfill({ json: { text: 'const REPO = "mehanig/draken";\n// <b>not markup</b>\n' } }); });
  const open = (label: string) => drawing.locator('g.node', { hasText: label }).locator('a').click();
  await open('Explain failures');
  const model = page.getByRole('region', { name: 'Block Explain failures' });
  await expect(model.getByText('Done by the model', { exact: true })).toBeVisible(); await expect(model.getByText('Explain failures.', { exact: true })).toBeVisible();
  await expect(model.locator('pre')).toHaveCount(0); expect(asked).toEqual([]);
  // Written by hand: no past tasks, so no counts and nothing marked as not seen.
  await expect(drawing.locator('text', { hasText: 'not seen' })).toHaveCount(0); await expect(page.locator('.workflow-graph-legend').getByText('not seen in past tasks')).toHaveCount(0);
  // A block that sends an Inbox message has its own shape and shows the message it sends.
  await expect(drawing.locator('text', { hasText: 'sends an Inbox message' })).toBeAttached(); await expect(page.locator('.workflow-graph-legend').getByText('sends an Inbox message')).toBeAttached();
  await open('Start the release');
  const start = page.getByRole('region', { name: 'Block Start the release' });
  await expect(start.getByText('Sends an Inbox message that Factory picks up as its own piece of work; no model is asked', { exact: false })).toBeVisible(); await expect(start.locator('pre')).toHaveText('Release the new version.');
  await open('Post comments');
  const script = page.getByRole('region', { name: 'Block Post comments' }); await expect(model).toHaveCount(0);
  // The open block, and only it, is marked in the drawing.
  await expect(drawing.locator('g.node.is-selected')).toHaveText(/Post comments/);
  expect(await drawing.locator('g.node.is-selected polygon').first().evaluate(shape => getComputedStyle(shape).fill)).toBe('rgb(243, 211, 28)');
  await expect(script.getByText('Run by the script dependabot-comment.mjs, not by the model · outside action: runs only when a request allows it')).toBeVisible();
  await expect(script.getByLabel('Script dependabot-comment.mjs')).toHaveText('const REPO = "mehanig/draken";\n// <b>not markup</b>\n'); expect(asked).toEqual(['dependabot-comment.mjs']);
  await expect(page).toHaveURL(/\/factory$/);
  // Narrowing the page draws the graph top to bottom again and keeps the open block marked.
  const place = async (label: string | RegExp) => (await drawing.locator('g.node', { hasText: label }).first().boundingBox())!;
  expect((await place('Done')).x).toBeGreaterThan((await place(/^\s*start\s*Start\s*$/)).x + 100);
  await page.setViewportSize({ width: 390, height: 800 });
  const down = async () => { const [from, to] = [await page.locator('.workflow-graph-canvas g.node', { hasText: /^\s*start\s*Start\s*$/ }).boundingBox().catch(() => null), await page.locator('.workflow-graph-canvas g.node', { hasText: 'Done' }).boundingBox().catch(() => null)]; return from && to ? to.y - from.y : 0; };
  await expect.poll(down).toBeGreaterThan(100);
  await expect(drawing.locator('g.node.is-selected')).toHaveText(/Post comments/); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await script.getByRole('button', { name: 'Close' }).click(); await expect(script).toHaveCount(0); await expect(drawing.locator('g.node.is-selected')).toHaveCount(0);
});

test('a block that runs another workflow names it and opens it; calls that go in a circle are shown and stop runs', async ({ page }) => {
  const block = (id: string, label: string, call?: string) => ({ id, label, instruction: `${label}.`, external: false, ...(call ? { call } : {}) });
  const ready = (blocks: any[], calls: Record<string, string>, loop?: string[]) => ({ status: 'ready', path: '/w.dot', revision: 'r', outside: [], calls, change: '', updating: false, ...(loop ? { loop } : {}),
    value: { start: blocks[0].id, tasks: 2, mainPath: blocks.map(b => b.id), blocks, edges: blocks.map((b, i) => ({ from: b.id, to: blocks[i + 1]?.id || 'done', kind: 'main', when: '', support: 2 })) } });
  const named = (id: string, purpose: string, graph: any) => ({ ...proposal, id, graph, decision: { ...proposal.decision, assessment: { ...proposal.decision.assessment, workflow: { ...proposal.decision.assessment.workflow, purpose } } } });
  const implement = 'd'.repeat(64), pr = 'e'.repeat(64);
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [
    named(implement, 'Implement and validate a requested change', ready([block('change', 'Make the change'), block('submit', 'Submit as a pull request', pr)], { [pr]: 'Create a pull request for prepared changes' },
      ['Implement and validate a requested change', 'Create a pull request for prepared changes', 'Implement and validate a requested change'])),
    named(pr, 'Create a pull request for prepared changes', ready([block('push', 'Push the branch'), block('open', 'Open the PR')], {})) ] } }));
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('/factory');
  const first = page.locator(`#workflow-${implement}`);
  await first.locator('.factory-workflow-summary').click();
  await expect(first.locator('.factory-workflow-status')).toHaveText('Can’t run');
  await expect(first.getByRole('alert')).toHaveText('Calls go in a circle: Implement and validate a requested change → Create a pull request for prepared changes → Implement and validate a requested change. Runs cannot start until one of these workflows is relearned without calling the other.');
  await expect(first.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
  const drawing = first.getByRole('img', { name: /Workflow graph/ });
  await expect(drawing.locator('text', { hasText: '→ Create a pull request for prepared…' })).toBeAttached();
  await drawing.locator('a[href="#workflow-' + pr + '"], a').filter({ hasText: 'Submit as a pull request' }).first().click();
  await expect(page).toHaveURL(new RegExp(`#workflow-${pr}$`));
  // The workflow graph opens full screen too.
  await page.locator(`#workflow-${pr}`).getByRole('button', { name: 'Full screen' }).click();
  await expect(page.locator(`#workflow-${pr} .graph-canvas-wrap`)).toHaveClass(/is-full/);
  await page.getByRole('button', { name: 'Exit full screen' }).click(); await expect(page.locator(`#workflow-${pr} .graph-canvas-wrap`)).not.toHaveClass(/is-full/);
  await expect(page.locator(`#workflow-${pr} details.factory-workflow`)).toHaveAttribute('open', '');
});

test('a workflow shows repository changes waiting to be applied, and an out-of-date workflow cannot run', async ({ page }) => {
  const block = (id: string, label: string) => ({ id, label, instruction: `${label}.`, external: false });
  const ready = (extra: object) => ({ status: 'ready', path: '/w.dot', revision: 'r', outside: [], calls: {}, change: '', updating: false,
    value: { start: 'build', tasks: 2, mainPath: ['build'], blocks: [block('build', 'Build binaries')], edges: [{ from: 'build', to: 'done', kind: 'main', when: '', support: 2 }] }, ...extra });
  const named = (id: string, purpose: string, graph: any) => ({ ...proposal, id, graph, decision: { ...proposal.decision, assessment: { ...proposal.decision.assessment, workflow: { ...proposal.decision.assessment.workflow, purpose } } } });
  const release = 'd'.repeat(64), legacy = 'e'.repeat(64);
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [
    named(release, 'Release the package', ready({ pendingChanges: [{ fact: 'Releases no longer build Rust binaries; the library comes from npm.', reason: 'This step builds the removed binaries.' }] })),
    named(legacy, 'Deploy the old service', ready({ outOfDate: 'The service was retired; the repository no longer deploys it.' })) ] } }));
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('/factory');
  const first = page.locator(`#workflow-${release}`); await first.locator('.factory-workflow-summary').click();
  await expect(first.getByRole('status').filter({ hasText: 'Needs update.' })).toContainText('Releases no longer build Rust binaries; the library comes from npm. This step builds the removed binaries.');
  await expect(first.locator('.factory-workflow-status')).toHaveText('Needs update');
  const second = page.locator(`#workflow-${legacy}`); await second.locator('.factory-workflow-summary').click();
  await expect(second.locator('.factory-workflow-status')).toHaveText('Can’t run');
  await expect(second.getByRole('alert')).toHaveText('Out of date: The service was retired; the repository no longer deploys it. It is not offered for runs.');
  await expect(second.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
});

test('a workflow corrected after a repository change says so at the top of its card', async ({ page }) => {
  const graph = { status: 'ready', path: '/w.dot', revision: 'r2', outside: [], calls: {}, updating: false, change: 'After repository changes: Release notes are generated by GitHub now, so the release step no longer writes them.',
    value: { start: 'release', tasks: 2, mainPath: ['release'], blocks: [{ id: 'release', label: 'Prepare the release', instruction: 'Prepare it.', external: false }], edges: [{ from: 'release', to: 'done', kind: 'main', when: '', support: 2 }] } };
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [{ ...proposal, graph }] } }));
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('/factory'); await page.locator('.factory-workflow-summary').click();
  await expect(page.getByRole('status').filter({ hasText: 'Updated after a repository change.' })).toHaveText('Updated after a repository change. Release notes are generated by GitHub now, so the release step no longer writes them.');
  await expect(page.locator('.factory-workflow-status')).not.toHaveText('Needs update');
});

test('blocks changed since the last run are marked new or updated in the graph, with what was removed, until a run uses them', async ({ page }) => {
  const block = (id: string, label: string) => ({ id, label, instruction: `${label}.`, external: false });
  const graph = { status: 'ready', path: '/w.dot', revision: 'r3', outside: [], calls: {}, updating: false, change: 'After repository changes: The Rust binary became an npm library.',
    notRun: { added: ['package'], updated: [{ id: 'prepare', before: 'Prepare the Rust release.' }], removed: ['Install Rust toolchain', 'Attach binaries'] },
    value: { start: 'prepare', tasks: 2, mainPath: ['prepare', 'package', 'publish'], blocks: [block('prepare', 'Prepare release'), block('package', 'Build the npm package'), block('publish', 'Publish')],
      edges: [{ from: 'prepare', to: 'package', kind: 'main', when: '', support: 0 }, { from: 'package', to: 'publish', kind: 'main', when: '', support: 0 }, { from: 'publish', to: 'done', kind: 'main', when: '', support: 2 }] } };
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [{ ...proposal, graph }] } }));
  await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('/factory'); await page.locator('.factory-workflow-summary').click();
  await expect(page.getByRole('status').filter({ hasText: 'Changed since its last run' })).toHaveText('Changed since its last run: 1 new · 1 updated · removed: Install Rust toolchain, Attach binaries.');
  const drawing = page.getByRole('img', { name: /Workflow graph/ });
  const node = (label: string) => drawing.evaluate((svg, l) => { const g = [...svg.querySelectorAll('g.node')].find(n => n.textContent?.includes(l))!; return { text: [...g.querySelectorAll('text')].map(t => t.textContent).join(' '), fill: g.querySelector('polygon')?.getAttribute('fill') }; }, label);
  expect(await node('Build the npm package')).toEqual({ text: 'Build the npm package new', fill: '#faf0ac' });
  expect(await node('Prepare release')).toEqual({ text: 'Prepare release updated', fill: '#faf0ac' });
  expect((await node('Publish')).fill).not.toBe('#faf0ac');
  expect(await drawing.evaluate(svg => [...svg.querySelectorAll('a')].map(a => a.getAttributeNS('http://www.w3.org/1999/xlink', 'title')))).toContain('Prepare release. (Before: Prepare the Rust release.)');
  await expect(page.getByText('new or updated, not run yet')).toBeVisible();
  await page.screenshot({ path: '.test-artifacts/graph-not-run.png' });
});

test('a workflow can be added from a file: the form posts it, reports a refusal, and the saved workflow is shown as written by hand', async ({ page }) => {
  const id = 'c'.repeat(64), posted: string[] = [], scripts: unknown[] = [];
  const written = { ...proposal, id, model: 'written-by-hand', decision: null, evidence: [],
    task: { workflow: { purpose: 'Review Dependabot pull requests', appliesWhen: 'When asked to review dependency updates.', method: ['List them', 'Merge the safe ones'] }, limitations: [], reason: 'Written by hand; not learned from past tasks.', request: '' } };
  let saved = false;
  await page.route('**/api/factory', route => route.fulfill({ json: saved ? { ...empty, proposals: [written] } : empty }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { available: false, agentAvailable: false, repositories: [], maxCalls: null, parallelRuns: 12, runs: [] } }));
  await page.route('**/api/factory/workflows', route => {
    const dot = route.request().postDataJSON().dot; posted.push(dot); scripts.push(route.request().postDataJSON().scripts);
    if (!dot.includes('digraph')) return route.fulfill({ status: 400, json: { error: 'Invalid workflow graph: expected digraph near token 1' } });
    saved = true; return route.fulfill({ status: 201, json: { id, created: true, file: '/data/workflows/backup/review.dot' } });
  });
  await page.goto('/factory');
  const form = page.locator('.factory-written');
  await expect(form.getByRole('textbox')).toHaveCount(0);
  await form.getByText('Add a workflow from a file').click();
  const save = form.getByRole('button', { name: 'Save workflow' });
  await expect(save).toBeDisabled();
  await form.getByLabel('Workflow file (DOT)').fill('not a graph'); await save.click();
  await expect(form.getByRole('alert')).toHaveText('Invalid workflow graph: expected digraph near token 1');
  await expect(page.getByText('No workflows yet')).toBeVisible();
  await form.getByLabel('Workflow file (DOT)').fill('digraph workflow { }');
  await form.getByLabel('Scripts its blocks run').setInputFiles([{ name: 'merge.mjs', mimeType: 'text/javascript', buffer: Buffer.from('console.log(1)\n') }]);
  await save.click();
  const card = page.locator(`#workflow-${id}`);
  await expect(card.getByRole('heading', { name: 'Review Dependabot pull requests' })).toBeVisible();
  await expect(form.getByLabel('Workflow file (DOT)')).toHaveValue('');
  // Saving opens the new workflow.
  await expect(card.getByText('Written by hand', { exact: true })).toBeVisible();
  await expect(card.getByText('Derived from one task')).toHaveCount(0); await expect(card.getByText('Requested scope:')).toHaveCount(0);
  expect(posted).toEqual(['not a graph', 'digraph workflow { }']);
  expect(scripts).toEqual([{}, { 'merge.mjs': 'console.log(1)\n' }]);
});

test('a workflow can be disabled, enabled and deleted: Disable moves it under Disabled, Delete asks first, and a refusal is shown', async ({ page }) => {
  const named = (id: string, purpose: string) => ({ ...proposal, id, decision: { ...proposal.decision, assessment: { ...proposal.decision.assessment, workflow: { ...proposal.decision.assessment.workflow, purpose } } } });
  const first = named('d'.repeat(64), 'Verify a database backup'), second = named('e'.repeat(64), 'Publish the weekly notes'), third = named('f'.repeat(64), 'Rotate the keys');
  const state = new Map<string, 'disabled' | 'deleted'>(), asked: string[] = [], posts: string[] = [];
  await page.route('**/api/factory', route => route.fulfill({ json: { ...empty, proposals: [first, second, third].filter(item => state.get(item.id) !== 'deleted').map(item => state.get(item.id) === 'disabled' ? { ...item, disabled: true } : item) } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: { available: false, agentAvailable: false, repositories: [], maxCalls: null, parallelRuns: 12, runs: [] } }));
  await page.route(/\/api\/factory\/[a-f0-9]{64}\/(disable|enable|delete)$/, route => {
    const [, , , id, action] = new URL(route.request().url()).pathname.split('/'); posts.push(`${action} ${id[0]}`);
    if (id === third.id && action === 'disable') return route.fulfill({ status: 409, json: { error: '“Outer work” runs this workflow as a block. Disable that workflow first.' } });
    if (action === 'enable') state.delete(id); else state.set(id, action === 'disable' ? 'disabled' : 'deleted');
    return route.fulfill({ status: 204, body: '' });
  });
  let answer = false;
  page.on('dialog', dialog => { asked.push(dialog.message()); void (answer ? dialog.accept() : dialog.dismiss()); });
  await page.goto('/factory');
  const card = (id: string) => page.locator(`article#workflow-${id}`), group = page.locator('.factory-disabled'), row = (id: string) => group.locator(`li#workflow-${id}`);
  const tab = page.getByRole('link', { name: /^Workflows/ });
  await expect(tab).toContainText('3'); await expect(group).toHaveCount(0);
  // The buttons are inside the opened workflow, not on the closed row.
  await expect(card(first.id).getByRole('button', { name: 'Disable' })).toHaveCount(0);
  await card(first.id).locator('summary').first().click();
  // Disable asks nothing: it can be undone.
  await card(first.id).getByRole('button', { name: 'Disable' }).click();
  await expect(card(first.id)).toHaveCount(0); expect(asked).toEqual([]); expect(posts).toEqual(['disable d']);
  await expect(tab).toContainText('2'); await expect(page.getByText('2 proposals')).toBeVisible();
  // The disabled workflow is one line under a closed "Disabled" heading, with its name and two actions.
  await expect(group.locator('summary')).toHaveText('Disabled (1)'); await expect(row(first.id)).toBeHidden();
  await group.locator('summary').click();
  await expect(row(first.id)).toContainText('Verify a database backup');
  await expect(row(first.id).getByRole('button')).toHaveText(['Enable', 'Delete']);
  // Enable puts it back among the workflows.
  await row(first.id).getByRole('button', { name: 'Enable' }).click();
  await expect(card(first.id)).toBeVisible(); await expect(group).toHaveCount(0); await expect(tab).toContainText('3');
  // Delete asks first. "Cancel" sends nothing.
  await card(second.id).locator('summary').first().click();
  await card(second.id).getByRole('button', { name: 'Delete' }).click();
  expect(asked).toEqual(['Delete “Publish the weekly notes”? It leaves Factory for good. The same kind of work can be learned again as a new workflow.']);
  expect(posts).toEqual(['disable d', 'enable d']); await expect(card(second.id)).toBeVisible();
  answer = true;
  await card(second.id).getByRole('button', { name: 'Delete' }).click();
  await expect(card(second.id)).toHaveCount(0); await expect(tab).toContainText('2'); expect(posts.at(-1)).toBe('delete e');
  // A refusal is shown in that workflow, and the workflow stays.
  await card(third.id).locator('summary').first().click();
  await card(third.id).getByRole('button', { name: 'Disable' }).click();
  await expect(card(third.id).getByRole('alert')).toHaveText('“Outer work” runs this workflow as a block. Disable that workflow first.');
  await expect(card(third.id).getByRole('button', { name: 'Disable' })).toBeEnabled();
  // A disabled workflow can be deleted from its line.
  // The first workflow is still open from before.
  await card(first.id).getByRole('button', { name: 'Disable' }).click();
  await group.locator('summary').click(); await row(first.id).getByRole('button', { name: 'Delete' }).click();
  await expect(group).toHaveCount(0); expect(posts.at(-1)).toBe('delete d');
});
