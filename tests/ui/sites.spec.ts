import { test, expect } from '@playwright/test';

test('The Sites page sets the shared address and shows each site with its domains; a site is looked at, published, gets a domain, is taken down and deleted', async ({ page }) => {
  const state = { port: 40380, address: '', model: '', defaultModel: 'openai/gpt-default', sites: [{ name: 'bakery', url: '', domains: ['bakery.com'], online: true, waitingSince: new Date().toISOString() as string | null, publishedAt: null as string | null }] }, calls: unknown[] = [];
  const url = (name: string) => state.address ? `https://${state.address.replace('*', name)}` : '';
  await page.route('**/api/sites', route => route.fulfill({ json: { ...state, sites: state.sites.map(site => ({ ...site, url: url(site.name) })) } }));
  await page.context().route('**/site-preview/key/', route => route.fulfill({ contentType: 'text/html', body: '<h1>Bread</h1>' }));
  await page.route('**/api/sites/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/sites/', ''), body = request.postDataJSON(), site = state.sites[0];
    calls.push([request.method(), path, body]);
    if (path === 'model') { if (body.model && !body.model.includes('/')) return route.fulfill({ status: 400, json: { error: 'Give the model as provider/model, such as anthropic/claude-sonnet-5, or leave it empty.' } }); state.model = body.model; }
    else if (path === 'address') { if (!String(body.address).startsWith('*')) return route.fulfill({ status: 400, json: { error: 'Give the address with * for the site’s name, such as *-draken.example.com, or leave it empty.' } }); state.address = body.address; }
    else if (path === 'bakery/domains') { if (body.domain === 'cafe.com') return route.fulfill({ status: 409, json: { error: 'cafe.com already shows the site cafe.' } }); site.domains.push(body.domain); }
    else if (path === 'bakery/preview') return route.fulfill({ json: { path: '/site-preview/key/' } });
    else if (path === 'bakery/publish') { site.waitingSince = null; site.publishedAt = new Date().toISOString(); }
    else if (path === 'bakery/discard') site.waitingSince = null;
    else if (path.startsWith('bakery/domains/')) site.domains = site.domains.filter(domain => domain !== path.split('/')[2]);
    else if (request.method() === 'PUT') site.online = body.online;
    else state.sites = [];
    return route.fulfill({ status: 204 });
  });
  // Sites is a page of its own in the main menu, not a part of Settings.
  await page.goto('/settings'); await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link')).toHaveText(['General', 'Connectors', 'Repositories']);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(page).toHaveURL(/\/sites$/); await expect(nav.getByRole('link', { name: 'Sites', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Settings', exact: true })).not.toHaveAttribute('aria-current', 'page'); await expect(page.getByRole('heading', { level: 1, name: 'Sites' })).toBeVisible();
  await expect(page.getByText('Set DRAKEN_SITES_PORT')).toHaveCount(0);
  const address = page.getByLabel('Shared address'), save = page.getByRole('button', { name: 'Save address' });
  await expect(save).toBeDisabled(); await address.fill('draken.example.com'); await save.click();
  await expect(page.getByRole('alert')).toContainText('Give the address with *'); await expect(address).toHaveValue('draken.example.com');
  await address.fill('*-draken.example.com'); await save.click();
  // The model that builds sites: empty means the configured one, which the field names.
  const model = page.getByLabel('Model that builds sites'), saveModel = page.getByRole('button', { name: 'Save model' });
  await expect(model).toHaveValue(''); await expect(model).toHaveAttribute('placeholder', 'openai/gpt-default'); await expect(saveModel).toBeDisabled();
  await model.fill('fable'); await saveModel.click(); await expect(page.getByRole('alert')).toContainText('Give the model as provider/model');
  await model.fill(' anthropic/claude-fable-5-2 '); await saveModel.click(); await expect(model).toHaveValue('anthropic/claude-fable-5-2'); await expect(saveModel).toBeDisabled(); await expect(page.getByRole('alert')).toHaveCount(0);
  const card = page.getByRole('region', { name: 'bakery', exact: true });
  await expect(card).toContainText('Waits for you · bakery-draken.example.com · bakery.com'); await expect(page.getByRole('alert')).toHaveCount(0);
  // One line for each site; its settings are shown when opened.
  await expect(card.getByLabel('Own domain')).toBeHidden(); await card.getByText('bakery', { exact: true }).click();
  // A site that was never published can be looked at and published; there is nothing to take down or to go back to.
  await expect(card.getByRole('button', { name: 'Take down' })).toHaveCount(0); await expect(card.getByRole('button', { name: 'Discard new version' })).toHaveCount(0);
  const [tab] = await Promise.all([page.waitForEvent('popup'), card.getByRole('button', { name: 'Look at it' }).click()]);
  await expect(tab.getByRole('heading', { name: 'Bread' })).toBeVisible(); expect(await tab.evaluate(() => window.opener)).toBeNull(); await tab.close();
  await card.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(card.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0); await expect(card).not.toContainText('Waits for you'); await expect(card.getByRole('button', { name: 'Take down' })).toBeVisible();
  // A published site is looked at where the public sees it: at its own domain when it has one.
  await expect(card.getByRole('button', { name: 'Look at it' })).toHaveCount(0); await expect(card.getByRole('link', { name: 'Look at it' })).toHaveAttribute('href', 'https://bakery.com');
  // A newer version of a published site waits too: it is published or discarded.
  state.sites[0].waitingSince = new Date().toISOString(); await page.reload(); await expect(card).toContainText('New version waits for you'); await card.getByText('bakery', { exact: true }).click();
  await expect(card.getByRole('button', { name: 'Look at new version' })).toBeVisible(); await expect(card.getByRole('button', { name: 'Publish new version' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Look at it' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Discard new version' }).click(); await expect(card).not.toContainText('waits for you');
  await card.getByLabel('Own domain').fill('cafe.com'); await card.getByRole('button', { name: 'Add domain' }).click();
  await expect(card.getByRole('alert')).toHaveText('cafe.com already shows the site cafe.'); await expect(card.getByLabel('Own domain')).toHaveValue('cafe.com');
  await card.getByLabel('Own domain').fill('www.bakery.com'); await card.getByRole('button', { name: 'Add domain' }).click();
  await expect(card.getByRole('link', { name: 'www.bakery.com' })).toHaveAttribute('href', 'https://www.bakery.com'); await expect(card.getByLabel('Own domain')).toHaveValue('');
  await card.getByRole('button', { name: 'Remove bakery.com' }).click(); await expect(card.getByRole('link', { name: 'bakery.com', exact: true })).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'Look at it' })).toHaveAttribute('href', 'https://www.bakery.com');
  await card.getByRole('button', { name: 'Remove www.bakery.com' }).click(); await expect(card.getByRole('link', { name: 'Look at it' })).toHaveAttribute('href', 'https://bakery-draken.example.com');
  // A site that is taken down is shown privately again.
  await card.getByRole('button', { name: 'Take down' }).click(); await expect(card).toContainText('Taken down · bakery-draken.example.com'); await expect(card.getByRole('button', { name: 'Look at it' })).toBeVisible();
  await card.getByRole('button', { name: 'Put online' }).click(); await expect(card.getByRole('button', { name: 'Take down' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.test-artifacts/sites-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 }); await page.screenshot({ path: '.test-artifacts/sites-desktop.png', fullPage: true });
  // Deleting asks first.
  page.once('dialog', dialog => void dialog.dismiss()); await card.getByRole('button', { name: 'Delete' }).click(); await expect(card).toBeVisible();
  page.once('dialog', dialog => { expect(dialog.message()).toBe('Delete the site bakery and its files?'); void dialog.accept(); }); await card.getByRole('button', { name: 'Delete' }).click();
  await expect(card).toHaveCount(0); await expect(page.getByText('No sites yet.')).toBeVisible();
  expect(calls).toEqual([['PUT', 'address', { address: 'draken.example.com' }], ['PUT', 'address', { address: '*-draken.example.com' }], ['PUT', 'model', { model: 'fable' }], ['PUT', 'model', { model: 'anthropic/claude-fable-5-2' }], ['POST', 'bakery/preview', null], ['POST', 'bakery/publish', null], ['POST', 'bakery/discard', null], ['POST', 'bakery/domains', { domain: 'cafe.com' }], ['POST', 'bakery/domains', { domain: 'www.bakery.com' }],
    ['DELETE', 'bakery/domains/bakery.com', null], ['DELETE', 'bakery/domains/www.bakery.com', null], ['PUT', 'bakery', { online: false }], ['PUT', 'bakery', { online: true }], ['DELETE', 'bakery', null]]);
});

test('Sites says when the public listener is off, and a failed read can be retried', async ({ page }) => {
  let failed = true;
  await page.route('**/api/sites', route => failed ? route.fulfill({ status: 503, json: { error: 'Synthetic sites failure' } }) : route.fulfill({ json: { port: 0, address: '', model: '', defaultModel: 'openai/gpt-default', sites: [] } }));
  await page.goto('/sites');
  await expect(page.getByRole('alert')).toHaveText('Synthetic sites failure');
  failed = false; await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Off. Set DRAKEN_SITES_PORT and restart Draken to serve sites.'); await expect(page.getByRole('alert')).toHaveCount(0);
});
