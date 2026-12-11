import { test, expect } from '@playwright/test';

const project = { path: '/code/project', name: 'project', remote: 'https://github.com/someone/project.git', envFile: '/secrets/agent.env', scriptEnvFile: '' };

test('Settings → Repositories lists the repositories Factory runs in and adds, changes and removes them', async ({ page }) => {
  let items = [project]; const saved: unknown[] = [], removed: unknown[] = [];
  await page.route('**/api/factory/repositories', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: items });
    const body = route.request().postDataJSON(); saved.push(body);
    if (body.path === '/not/a/repository') return route.fulfill({ status: 400, json: { error: '/not/a/repository is not a Git repository on this machine. Give the absolute path of the repository’s folder.' } });
    const value = { ...body, name: body.path.split('/').pop() }; items = [...items.filter(item => item.path !== body.path), value];
    return route.fulfill({ json: value });
  });
  await page.route('**/api/factory/repositories/remove', route => { const body = route.request().postDataJSON(); removed.push(body); items = items.filter(item => item.path !== body.path); return route.fulfill({ status: 204 }); });
  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await nav.getByRole('link', { name: 'Repositories' }).click();
  await expect(page).toHaveURL(/\/settings\/repositories$/);
  await expect(nav.getByRole('link', { name: 'Repositories' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true })).toHaveAttribute('aria-current', 'page');
  const card = page.getByRole('region', { name: 'project', exact: true });
  await expect(card).toContainText('/code/project');
  // One line for each repository; its settings and the form for a new one are shown only when opened.
  await expect(card.getByLabel('GitHub address')).toBeHidden(); await expect(page.getByLabel('Folder')).toHaveCount(0);
  await card.getByText('project', { exact: true }).click();
  // The folder names a saved repository, so it is not a field there.
  await expect(card.getByLabel('Folder')).toHaveCount(0);
  await expect(card.getByLabel('GitHub address')).toHaveValue(project.remote);
  await expect(card.getByLabel('Credentials file for the agent')).toHaveValue('/secrets/agent.env');
  await card.getByLabel('Credentials file for script blocks').fill('/secrets/scripts.env');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved).toEqual([{ ...project, scriptEnvFile: '/secrets/scripts.env' }]);
  const add = page.getByRole('region', { name: 'Add a repository', exact: true });
  await page.getByRole('button', { name: '+ Add repository' }).click();
  await add.getByLabel('Folder').fill('/not/a/repository'); await add.getByRole('button', { name: 'Add repository' }).click();
  await expect(add.getByRole('alert')).toContainText('is not a Git repository on this machine');
  await expect(add.getByLabel('Folder')).toHaveValue('/not/a/repository');
  await add.getByLabel('Folder').fill('/code/second'); await add.getByLabel('GitHub address').fill('git@github.com:someone/second.git');
  await add.getByRole('button', { name: 'Add repository' }).click();
  const second = page.getByRole('region', { name: 'second', exact: true });
  await expect(add).toHaveCount(0); await expect(page.getByRole('button', { name: '+ Add repository' })).toBeVisible();
  await second.getByText('second', { exact: true }).click();
  await expect(second.getByLabel('GitHub address')).toHaveValue('git@github.com:someone/second.git');
  await page.getByRole('button', { name: '+ Add repository' }).click(); await expect(add.getByLabel('Folder')).toHaveValue('');
  await page.getByRole('button', { name: 'Cancel' }).click(); await expect(add).toHaveCount(0);
  await card.getByRole('button', { name: 'Remove' }).click();
  await expect(card).toHaveCount(0); await expect(second).toBeVisible(); expect(removed).toEqual([{ path: '/code/project' }]);
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.test-artifacts/repositories-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 }); await page.screenshot({ path: '.test-artifacts/repositories-desktop.png', fullPage: true });
  await page.reload(); await expect(second).toBeVisible();
});

test('a failed read of the repositories can be retried', async ({ page }) => {
  let failed = true;
  await page.route('**/api/factory/repositories', route => failed ? route.fulfill({ status: 503, json: { error: 'Synthetic repositories failure' } }) : route.fulfill({ json: [] }));
  await page.goto('/settings/repositories');
  await expect(page.getByRole('alert')).toHaveText('Synthetic repositories failure');
  failed = false; await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('button', { name: '+ Add repository' })).toBeVisible(); await expect(page.getByRole('alert')).toHaveCount(0);
});

test('with several repositories a written workflow says which one it is for, each can run its workflows, and runs name their repository', async ({ page }) => {
  const workflow = (id: string, folder: string) => ({ id, model: 'written-by-hand', createdAt: new Date().toISOString(), decision: null, evidence: [], location: { kind: 'repository', key: folder, name: folder.split('/').pop(), path: folder },
    task: { workflow: { purpose: `Tidy ${folder}`, appliesWhen: 'When asked.', method: ['Tidy'] }, limitations: [], reason: 'Written by hand; not learned from past tasks.', request: '' },
    enrichment: { status: 'ready', value: { guidance: { inputs: [], steps: [], review: [], completion: [], risks: [] }, requirements: [] } },
    graph: { status: 'ready', path: '/w.dot', revision: 'r1', outside: [], calls: {}, updating: false, change: 'Written by hand',
      value: { start: 'tidy', tasks: 0, mainPath: ['tidy'], blocks: [{ id: 'tidy', label: 'Tidy', instruction: 'Tidy.', external: false }], edges: [{ from: 'tidy', to: 'done', kind: 'main', when: '', support: 0 }] } } });
  const run = (id: string, repository: string) => ({ id, repository, ref: 'main', commit: 'c'.repeat(40), status: 'completed', detail: '', createdAt: new Date().toISOString(), workflowId: 'a'.repeat(64), workflowName: 'Tidy', modelCalls: 1, stages: [], patchBytes: 0 });
  const state = { maxCalls: null, parallelRuns: 12, available: true, agentAvailable: true, repositories: ['/code/project', '/code/second'], runs: [] as unknown[] }, posted: unknown[] = [];
  await page.route('**/api/factory', route => route.fulfill({ json: { proposals: [workflow('a'.repeat(64), '/code/project'), workflow('b'.repeat(64), '/code/second'), workflow('c'.repeat(64), '/code/unused')], nextCursor: null, unavailable: 0, learning: 'enabled', preparationErrors: 0 } }));
  await page.route('**/api/factory/workspaces', route => route.fulfill({ json: state }));
  await page.route('**/api/factory/workspaces/runs*', route => route.fulfill({ json: { runs: [run('1'.repeat(8), '/code/project'), run('2'.repeat(8), '/code/second')], next: null } }));
  await page.route('**/api/factory/workflows', route => { posted.push(route.request().postDataJSON().repository); return route.fulfill({ status: 201, json: { id: 'a'.repeat(64), created: true, file: '/w.dot' } }); });
  await page.goto('/factory');
  await expect(page.locator('.factory-workflow-summary')).toHaveCount(3);
  for (const summary of await page.locator('.factory-workflow-summary').all()) await summary.click();
  // Factory runs in two of the three repositories that have workflows.
  await expect(page.getByRole('region', { name: 'Agent workflow execution', exact: true })).toHaveCount(2);
  await expect(page.getByRole('region', { name: '/code/unused', exact: true }).getByRole('button', { name: 'Run' })).toHaveCount(0);
  const form = page.locator('.factory-written'); await form.getByText('Add a workflow from a file').click();
  await form.getByLabel('Workflow file (DOT)').fill('digraph workflow { }');
  await expect(form.getByLabel('Repository')).toHaveValue('');
  await form.getByLabel('Repository').selectOption('/code/second'); await form.getByRole('button', { name: 'Save workflow' }).click();
  await expect.poll(() => posted).toEqual(['/code/second']);
  await page.goto('/factory/runs');
  await expect(page.locator('.factory-run-name')).toHaveText(['Tidy · project', 'Tidy · second']);
  state.repositories = ['/code/project']; await page.reload();
  await expect(page.locator('.factory-run-name')).toHaveText(['Tidy', 'Tidy']);
});
