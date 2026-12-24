import { test, expect } from '@playwright/test';

for (const width of [1440, 390, 320]) {
  test(`header branding displays Software factory at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const brand = page.locator('.header .brand');
    await expect(brand.locator('strong')).toHaveText('Draken');
    await expect(brand.locator('strong')).toHaveCSS('text-transform', 'uppercase');
    await expect(brand.locator('strong')).toBeVisible();
    await expect(brand.locator('span')).toHaveText('Software factory');
    await expect(brand.locator('span')).toBeVisible();
    await expect(brand.locator('img')).toHaveAttribute('src', '/favicon.png');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('Draken carton: shared inks and letters, square surfaces, readable text and keyboard focus', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== 'http://127.0.0.1:41889') externalRequests.push(request.url());
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Pick up where you left off.' })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(248, 243, 228)');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(22, 40, 26)');
  const card = page.locator('.card').first();
  await expect(card).toHaveCSS('border-radius', '0px');
  await expect(card).toHaveCSS('border-top-width', '2px');
  await expect(card).toHaveCSS('box-shadow', 'none');
  await expect(page.locator('.header')).toHaveCSS('background-color', 'rgb(23, 81, 44)');
  await expect(page.locator('.home-face')).toHaveCSS('background-color', 'rgb(197, 40, 28)');
  // The letters come with the app, Cyrillic included, and are really loaded.
  expect(await page.evaluate(async () => (await Promise.all([document.fonts.load('16px "Rokkitt Text"', 'a'), document.fonts.load('16px "Rokkitt Text"', 'ж'), document.fonts.load('16px Anton', 'A')])).map(faces => faces.length))).toEqual([1, 1, 1]);
  const primary = page.locator('.btn-primary').first();
  await expect(primary).toHaveCSS('background-color', 'rgb(243, 211, 28)');
  await expect(primary).toHaveCSS('border-radius', '0px');
  await expect(page.locator('.brand img')).toHaveAttribute('src', '/favicon.png');

  await page.keyboard.press('Tab');
  const homeLink = page.getByRole('link', { name: 'Draken sync history' });
  await expect(homeLink).toBeFocused();
  await expect(homeLink).toHaveCSS('outline-width', '3px');
  await expect(homeLink).toHaveCSS('outline-style', 'solid');
  await expect(homeLink).toHaveCSS('outline-color', 'rgb(243, 211, 28)');

  const contrastRatios = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const luminance = (hex: string) => {
      const channels = hex.trim().replace('#', '').match(/.{2}/g)!.map(value => parseInt(value, 16) / 255)
        .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    };
    const color = (value: string) => luminance(value.startsWith('--') ? style.getPropertyValue(value) : value);
    return [['--muted', '--cream'], ['--muted', '--panel'], ['--muted', '--recipe'], ['--red', '--cream'], ['--cream', '--red'], ['--cream', '--green'], ['--green', '--panel'], ['--ink', '--crest']]
      .map(([foreground, background]) => {
        const a = color(foreground), b = color(background);
        return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      });
  });
  for (const ratio of contrastRatios) expect(ratio).toBeGreaterThanOrEqual(4.5);
  await page.getByRole('heading', { name: 'Pick up where you left off.' }).click();
  await page.screenshot({ path: '.test-artifacts/carton-desktop.png', fullPage: true });
  for (const width of [1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.screenshot({ path: '.test-artifacts/carton-mobile.png', fullPage: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(primary).toHaveCSS('transition-duration', '0s');
  expect(externalRequests).toEqual([]);
});

test('authenticated login uses the same theme, visible focus and readable errors', async ({ page }) => {
  await page.route('**/api/auth/status', route => route.fulfill({ json: { enabled: true } }));
  await page.route('**/api/auth/login', route => route.fulfill({ status: 401, json: { error: 'Invalid credentials' } }));
  await page.goto('/');
  const username = page.getByLabel('Username', { exact: true });
  await expect(username).toBeFocused();
  await expect(username).toHaveCSS('outline-width', '3px');
  await expect(page.locator('.login-card')).toHaveCSS('border-radius', '0px');
  await expect(page.locator('.login-card')).toHaveCSS('background-color', 'rgb(248, 243, 228)');
  await username.fill('demo');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-example');
  await page.screenshot({ path: '.test-artifacts/carton-login.png' });
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Invalid credentials');
  await expect(page.getByRole('alert')).toHaveCSS('background-color', 'rgb(251, 222, 213)');
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(page.locator('.login-page')).toHaveCSS('background-image', 'none');
});

for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
  test(`page background covers short and scrolling content at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/background-regression-missing-page');
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    // This actual application page is deliberately shorter than the viewport.
    expect(await page.locator('.app-container').evaluate(element => element.getBoundingClientRect().height))
      .toBeLessThan(viewport.height);
    const expectBackgroundCoverage = async () => {
      const geometry = await page.evaluate(() => ({
        bodyBottom: document.body.getBoundingClientRect().bottom + window.scrollY,
        viewportHeight: window.innerHeight,
        documentHeight: document.documentElement.scrollHeight,
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      }));
      expect(geometry.bodyBottom).toBeGreaterThanOrEqual(geometry.viewportHeight);
      // scrollHeight is integer-rounded; bounding rectangles retain subpixel precision.
      expect(Math.ceil(geometry.bodyBottom)).toBeGreaterThanOrEqual(geometry.documentHeight);
      expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
    };
    await expectBackgroundCoverage();
    await page.screenshot({ path: `.test-artifacts/background-short-${viewport.width}.png`, fullPage: true });
    // Also cover viewport changes without a navigation or reload.
    await page.setViewportSize({ ...viewport, height: viewport.height + 200 });
    await expectBackgroundCoverage();
    // A fixed body height would fix short pages but clip the painted area on long pages.
    await page.locator('.app-container').evaluate(element => {
      const content = document.createElement('div');
      content.style.height = '2000px';
      content.textContent = 'Synthetic long-page content';
      element.append(content);
    });
    await expectBackgroundCoverage();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await expectBackgroundCoverage();
  });
}
