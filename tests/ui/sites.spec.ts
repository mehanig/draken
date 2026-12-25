import { test, expect } from '@playwright/test';

test('Settings → Sites sets the shared address and shows each site with its domains; a site gets a domain, is taken down and deleted', async ({ page }) => {
  const state = { port: 40380, address: '', sites: [{ name: 'bakery', url: '', domains: ['bakery.com'], online: true, updatedAt: new Date().toISOString() }] }, calls: unknown[] = [];
  const url = (name: string) => state.address ? `https://${state.address.replace('*', name)}` : '';
  await page.route('**/api/sites', route => route.fulfill({ json: { ...state, sites: state.sites.map(site => ({ ...site, url: url(site.name) })) } }));
  await page.route('**/api/sites/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/sites/', ''), body = request.postDataJSON(), site = state.sites[0];
    calls.push([request.method(), path, body]);
    if (path === 'address') { if (!String(body.address).startsWith('*')) return route.fulfill({ status: 400, json: { error: 'Give the address with * for the site’s name, such as *-draken.example.com, or leave it empty.' } }); state.address = body.address; }
    else if (path === 'bakery/domains') { if (body.domain === 'cafe.com') return route.fulfill({ status: 409, json: { error: 'cafe.com already shows the site cafe.' } }); site.domains.push(body.domain); }
    else if (path.startsWith('bakery/domains/')) site.domains = site.domains.filter(domain => domain !== path.split('/')[2]);
    else if (request.method() === 'PUT') site.online = body.online;
    else state.sites = [];
    return route.fulfill({ status: 204 });
  });
  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await nav.getByRole('link', { name: 'Sites' }).click();
  await expect(page).toHaveURL(/\/settings\/sites$/); await expect(nav.getByRole('link', { name: 'Sites' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Set DRAKEN_SITES_PORT')).toHaveCount(0);
  const address = page.getByLabel('Shared address'), save = page.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled(); await address.fill('draken.example.com'); await save.click();
  await expect(page.getByRole('alert')).toContainText('Give the address with *'); await expect(address).toHaveValue('draken.example.com');
  await address.fill('*-draken.example.com'); await save.click();
  const card = page.getByRole('region', { name: 'bakery', exact: true });
  await expect(card).toContainText('bakery-draken.example.com · bakery.com'); await expect(page.getByRole('alert')).toHaveCount(0);
  // One line for each site; its settings are shown when opened.
  await expect(card.getByLabel('Own domain')).toBeHidden(); await card.getByText('bakery', { exact: true }).click();
  await card.getByLabel('Own domain').fill('cafe.com'); await card.getByRole('button', { name: 'Add domain' }).click();
  await expect(card.getByRole('alert')).toHaveText('cafe.com already shows the site cafe.'); await expect(card.getByLabel('Own domain')).toHaveValue('cafe.com');
  await card.getByLabel('Own domain').fill('www.bakery.com'); await card.getByRole('button', { name: 'Add domain' }).click();
  await expect(card.getByRole('link', { name: 'www.bakery.com' })).toHaveAttribute('href', 'https://www.bakery.com'); await expect(card.getByLabel('Own domain')).toHaveValue('');
  await card.getByRole('button', { name: 'Remove bakery.com' }).click(); await expect(card.getByRole('link', { name: 'bakery.com', exact: true })).toHaveCount(0);
  await card.getByRole('button', { name: 'Take down' }).click(); await expect(card).toContainText('Taken down · bakery-draken.example.com');
  await card.getByRole('button', { name: 'Put online' }).click(); await expect(card.getByRole('button', { name: 'Take down' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.test-artifacts/sites-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 }); await page.screenshot({ path: '.test-artifacts/sites-desktop.png', fullPage: true });
  // Deleting asks first.
  page.once('dialog', dialog => void dialog.dismiss()); await card.getByRole('button', { name: 'Delete' }).click(); await expect(card).toBeVisible();
  page.once('dialog', dialog => { expect(dialog.message()).toBe('Delete the site bakery and its files?'); void dialog.accept(); }); await card.getByRole('button', { name: 'Delete' }).click();
  await expect(card).toHaveCount(0); await expect(page.getByText('No sites yet.')).toBeVisible();
  expect(calls).toEqual([['PUT', 'address', { address: 'draken.example.com' }], ['PUT', 'address', { address: '*-draken.example.com' }], ['POST', 'bakery/domains', { domain: 'cafe.com' }], ['POST', 'bakery/domains', { domain: 'www.bakery.com' }],
    ['DELETE', 'bakery/domains/bakery.com', null], ['PUT', 'bakery', { online: false }], ['PUT', 'bakery', { online: true }], ['DELETE', 'bakery', null]]);
});

test('Sites says when the public listener is off, and a failed read can be retried', async ({ page }) => {
  let failed = true;
  await page.route('**/api/sites', route => failed ? route.fulfill({ status: 503, json: { error: 'Synthetic sites failure' } }) : route.fulfill({ json: { port: 0, address: '', sites: [] } }));
  await page.goto('/settings/sites');
  await expect(page.getByRole('alert')).toHaveText('Synthetic sites failure');
  failed = false; await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Off. Set DRAKEN_SITES_PORT and restart Draken to serve sites.'); await expect(page.getByRole('alert')).toHaveCount(0);
});
