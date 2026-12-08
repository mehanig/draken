import { test, expect } from '@playwright/test';

test('Settings connector navigation preserves URLs and displays actual manual settings without starting work', async ({ page }) => {
  const mutations: string[] = [], generalReads: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/') && !['GET', 'HEAD'].includes(request.method())) mutations.push(request.url());
    if (request.url().includes('/api/settings/auto-index')) generalReads.push(request.url());
  });
  await page.goto('/settings/connectors');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(nav.getByRole('link', { name: 'Connectors' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true })).toHaveAttribute('aria-current', 'page');
  const manual = page.getByRole('region', { name: 'Manual', exact: true });
  await expect(manual).toContainText('No configuration required.');
  await expect(manual).toContainText('Inbox');
  await expect(manual).toContainText('Signed-in user (local when authentication is off)');
  await expect(page.locator('.connector-card')).toHaveCount(1);
  await expect(page.getByRole('switch', { name: /Automatically prepare history/ })).toHaveCount(0);
  expect(generalReads).toEqual([]);
  await page.screenshot({ path: '.test-artifacts/connectors-desktop.png', fullPage: true });
  await page.reload(); await expect(manual).toBeVisible();
  await nav.getByRole('link', { name: 'General', exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('switch', { name: /Automatically prepare history/ })).toBeVisible();
  await page.screenshot({ path: '.test-artifacts/settings-general-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.screenshot({ path: '.test-artifacts/settings-general-mobile.png', fullPage: true });
  await page.goBack(); await expect(page).toHaveURL(/\/settings\/connectors$/);
  await expect(manual).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(nav.getByRole('link', { name: 'Connectors' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.test-artifacts/connectors-mobile.png', fullPage: true });
  expect(mutations).toEqual([]);
});

test('connector rendering is registry-driven and handles failed and empty reads', async ({ page }) => {
  let failed = true;
  let items = [{ id: 'fixture', name: 'Fixture connector', description: 'Synthetic future connector', settings: [{ label: 'Channel', value: 'Synthetic inbox' }], configurationNote: 'Fixture configuration' }];
  await page.route('**/api/connectors', route => failed
    ? route.fulfill({ status: 503, json: { error: 'Synthetic connector failure' } })
    : route.fulfill({ json: items }));
  await page.goto('/settings/connectors');
  await expect(page.getByRole('alert')).toHaveText('Synthetic connector failure');
  failed = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  const fixture = page.getByRole('region', { name: 'Fixture connector' });
  await expect(fixture).toContainText('Channel');
  await expect(fixture).toContainText('Synthetic inbox');
  await expect(page.getByRole('region', { name: 'Manual', exact: true })).toHaveCount(0);
  items = [];
  await page.reload();
  await expect(page.getByText('No connectors available.', { exact: true })).toBeVisible();
});
