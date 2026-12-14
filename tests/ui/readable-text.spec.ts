import { test, expect } from '@playwright/test';

// The text rules of client/src/styles/index.css, checked on the pages as they are served.
const pages = ['/', '/history', '/factory', '/factory/runs', '/inbox', '/settings', '/settings/connectors', '/settings/repositories'];

for (const width of [1440, 390]) test(`no text is smaller than 11px and paragraphs keep a readable width at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  for (const path of pages) {
    await page.goto(path); await expect(page.getByRole('main')).toBeVisible(); await page.waitForLoadState('networkidle');
    const found = await page.evaluate(() => {
      const shown = (element: Element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
      const texts = [...document.querySelectorAll('body *')].filter(element => shown(element) && !element.closest('svg')
        && [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()));
      const small = texts.map(element => ({ size: parseFloat(getComputedStyle(element).fontSize), text: element.textContent!.trim().slice(0, 40), tag: element.className || element.tagName }))
        .filter(item => item.size < 11);
      // A paragraph is never wider than 72 of its own characters ("0" is the width of 1ch).
      const wide = [...document.querySelectorAll('main p')].filter(shown).filter(paragraph => {
        const probe = document.createElement('span'); probe.textContent = '0'.repeat(72); probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
        paragraph.appendChild(probe); const limit = probe.getBoundingClientRect().width; probe.remove();
        return paragraph.getBoundingClientRect().width > limit + 1;
      }).map(paragraph => paragraph.textContent!.trim().slice(0, 40));
      return { small, wide, fits: document.documentElement.scrollWidth <= innerWidth };
    });
    expect(found.small, `text below 11px on ${path}`).toEqual([]);
    expect(found.wide, `paragraphs wider than 72 characters on ${path}`).toEqual([]);
    expect(found.fits, `${path} fits the screen`).toBe(true);
  }
});
