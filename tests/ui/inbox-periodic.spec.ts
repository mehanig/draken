import { test, expect, type Page } from '@playwright/test';

const at = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();
const message = (id: number, title: string, periodic: object | null) => ({ id, title, status: 'completed', connector: periodic ? { id: 'inboxPeriodic', name: 'Periodic' } : { id: 'inboxManual', name: 'Manual' },
  sender: 'admin', preview: 'Run the full test suite on main.', workflowName: null, createdAt: at(-5), updatedAt: at(-id), place: null, periodic });

/** A stateful fake: sending a periodic message creates the repeating message and its first Inbox message. */
async function fakePeriodic(page: Page) {
  const state = { schedule: null as any, items: [message(9, 'One-off fix', null)] as any[], posted: null as any, filters: [] as (string | null)[], stops: 0, resumes: 0 };
  const view = () => { const { title: _title, preview: _preview, lastMessageId: _last, ...periodic } = state.schedule; return periodic; };
  const items = () => state.items.map(item => item.periodic ? { ...item, periodic: view() } : item);
  await page.route('**/api/inbox/summary', route => route.fulfill({ json: { attention: 0, active: false } }));
  await page.route(/\/api\/inbox(\?.*)?$/, route => {
    const filter = new URL(route.request().url()).searchParams.get('filter'); state.filters.push(filter);
    return route.fulfill({ json: { items: items().filter(item => filter !== 'periodic' || item.periodic), next: null } });
  });
  await page.route(/\/api\/inbox\/\d+$/, route => {
    const found = items().find(item => item.id === Number(route.request().url().split('/').pop()));
    return route.fulfill({ json: { ...found, request: 'Run the full test suite on main.', runId: null, waitingFor: null, events: [] } });
  });
  await page.route('**/api/connectors/inbox-periodic/schedules', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: state.schedule ? [state.schedule] : [] });
    state.posted = route.request().postDataJSON();
    state.schedule = { id: 4, everyMinutes: state.posted.everyMinutes, active: true, nextAt: at(state.posted.everyMinutes), waiting: false, title: state.posted.title, preview: state.posted.request, lastMessageId: 1 };
    state.items.unshift(message(1, state.posted.title, {}));
    return route.fulfill({ status: 201, json: { id: 4, messageId: 1 } });
  });
  await page.route('**/api/connectors/inbox-periodic/schedules/4/stop', route => { state.stops++; state.schedule.active = false; return route.fulfill({ status: 204 }); });
  await page.route('**/api/connectors/inbox-periodic/schedules/4/resume', route => { state.resumes++; state.schedule.active = true; return route.fulfill({ status: 204 }); });
  return state;
}

test('New message has a gear with Periodic; the heading says how often it repeats; the sent message, the list and the Periodic filter show it and can stop it', async ({ page }) => {
  const state = await fakePeriodic(page);
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.goto('/inbox/new');
  const form = page.getByRole('region', { name: 'New message' }), heading = form.getByRole('heading', { level: 2 }), gear = form.getByRole('button', { name: 'Message options' });
  await expect(heading).toHaveText('New message'); await expect(form.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  // The gear sits on the heading's line, at the right edge of the block.
  const [title, cog, block] = [await heading.boundingBox(), await gear.boundingBox(), await form.locator('form').boundingBox()];
  expect(cog!.y < title!.y + title!.height && cog!.y + cog!.height > title!.y).toBe(true);
  expect(Math.abs(cog!.x + cog!.width - (block!.x + block!.width))).toBeLessThan(2);
  await expect(form.getByRole('button', { name: 'Periodic' })).toHaveCount(0);
  await gear.click();
  const toggle = form.getByRole('button', { name: 'Periodic' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false'); await expect(form.getByLabel('Repeat')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true'); await expect(heading).toHaveText('New message · repeats every hour');
  await expect(form.getByLabel('Repeat').locator('option')).toHaveText(['every 10 minutes', 'every 30 minutes', 'every hour', 'every 6 hours', 'every 12 hours', 'every day', 'every week']);
  await form.getByLabel('Repeat').selectOption({ label: 'every 10 minutes' });
  await expect(heading).toHaveText('New message · repeats every 10 minutes');
  expect((await heading.boundingBox())!.height).toBeLessThan(title!.height * 1.5);
  await page.screenshot({ path: '.test-artifacts/inbox-periodic-new.png' });
  // Turning Periodic off sends an ordinary message again.
  await toggle.click(); await expect(heading).toHaveText('New message'); await expect(form.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  await toggle.click(); await form.getByLabel('Repeat').selectOption({ label: 'every day' });
  await form.getByLabel('Title').fill('Nightly checks'); await form.getByLabel('Request').fill('Run the full test suite on main.');
  await form.getByRole('button', { name: 'Send and repeat' }).click();
  await expect(page).toHaveURL(/\/inbox\/1$/);
  expect(state.posted).toMatchObject({ title: 'Nightly checks', request: 'Run the full test suite on main.', everyMinutes: 1440 }); expect(state.posted.requestId).toMatch(/^[0-9a-f-]{36}$/);

  const thread = page.getByRole('region', { name: 'Message', exact: true }), list = page.getByRole('region', { name: 'Messages' });
  await expect(thread.locator('.inbox-thread-meta')).toHaveText(/^Periodic admin /);
  await expect(thread.getByText(/Repeats every day · next /)).toBeVisible();
  const row = list.getByRole('link', { name: /Nightly checks/ });
  await expect(row).toContainText('Periodic'); await expect(row.locator('svg.lucide-repeat')).toBeVisible();
  await expect(list.getByRole('link', { name: /One-off fix/ }).locator('svg.lucide-repeat')).toHaveCount(0);

  await list.getByLabel('Show').selectOption({ label: 'Periodic' });
  await expect(list.getByRole('link', { name: /One-off fix/ })).toHaveCount(0); expect(state.filters.at(-1)).toBe('periodic');
  const repeating = list.getByRole('list', { name: 'Repeating messages' });
  await expect(repeating.getByRole('link', { name: 'Nightly checks' })).toHaveAttribute('href', '/inbox/1');
  await expect(repeating.getByText(/Repeats every day · next /)).toBeVisible();
  await page.screenshot({ path: '.test-artifacts/inbox-periodic-list.png' });
  await repeating.getByRole('button', { name: 'Stop repeating' }).click();
  await expect(repeating).toHaveCount(0); expect(state.stops).toBe(1);
  await expect(list.getByRole('button', { name: 'Repeat again' })).toHaveCount(0);
  await page.goto('/inbox/1');
  await expect(thread.getByText('Repeated every day · stopped')).toBeVisible();
  await thread.getByRole('button', { name: 'Repeat again' }).click();
  await expect(thread.getByRole('button', { name: 'Stop repeating' })).toBeVisible(); expect(state.resumes).toBe(1);
});

test('on a phone the options menu, the repeating line and its button fit the screen', async ({ page }) => {
  await fakePeriodic(page);
  await page.setViewportSize({ width: 390, height: 800 }); await page.goto('/inbox/new');
  const form = page.getByRole('region', { name: 'New message' });
  await form.getByRole('button', { name: 'Message options' }).click(); await form.getByRole('button', { name: 'Periodic' }).click();
  await expect(form.getByRole('heading', { level: 2 })).toHaveText('New message · repeats every hour');
  const menu = await form.locator('.inbox-options-menu').boundingBox();
  expect(menu!.x).toBeGreaterThanOrEqual(0); expect(menu!.x + menu!.width).toBeLessThanOrEqual(390);
  await form.getByLabel('Request').fill('Check the build.'); await form.getByRole('button', { name: 'Send and repeat' }).click();
  await expect(page.getByRole('button', { name: 'Stop repeating' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.test-artifacts/inbox-periodic-phone.png' });
});

for (const width of [1600, 390]) {
  test(`Periodic list hides stopped schedules and keeps active schedules at ${width}px`, async ({ page }) => {
    await fakePeriodic(page);
    const schedules = [
      { id: 10, everyMinutes: 1440, active: true, nextAt: '2030-01-02T12:00:00.000Z', waiting: false, title: 'Dependabot pull requests', preview: 'Check daily', lastMessageId: null },
      { id: 11, everyMinutes: 60, active: false, nextAt: '2030-01-02T12:00:00.000Z', waiting: false, title: 'Stopped hourly check', preview: 'Check hourly', lastMessageId: null },
    ];
    await page.route('**/api/connectors/inbox-periodic/schedules', route => route.fulfill({ json: schedules }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/inbox');
    const list = page.getByRole('region', { name: 'Messages' });
    await list.getByLabel('Show').selectOption('periodic');
    const repeating = list.getByRole('list', { name: 'Repeating messages' });
    await expect(repeating.getByText('Dependabot pull requests')).toBeVisible();
    await expect(repeating.getByText(/Repeats every day/)).toBeVisible();
    await expect(repeating.getByRole('button', { name: 'Stop repeating' })).toBeVisible();
    await expect(list.getByText('Stopped hourly check')).toHaveCount(0);
    await expect(list.getByRole('button', { name: 'Repeat again' })).toHaveCount(0);
    await expect(repeating.locator('li')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `.test-artifacts/inbox-periodic-active-${width}.png`, fullPage: true });

    // A refreshed list with only stopped schedules should not leave an empty list behind.
    schedules[0].active = false;
    await list.getByLabel('Show').selectOption('');
    await list.getByLabel('Show').selectOption('periodic');
    await expect(repeating).toHaveCount(0);
    await expect(list.getByText('Dependabot pull requests')).toHaveCount(0);
    await expect(list.getByText('Stopped hourly check')).toHaveCount(0);
  });
}
