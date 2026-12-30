import type { Page } from '@playwright/test';
import { expect, test } from '@test/e2e/coverage';
import { FIXED_ISS_EPOCH_MS, loadFixedIssScene, selectFixedIss } from '@test/e2e/fixed-scene';

/** A phone-width window with a desktop user agent: the app keeps its desktop layout, with the icon rail on the left. */
const NARROW = { width: 390, height: 844 };

const box = async (page: Page, selector: string) => {
  const rect = await page.locator(selector).first().boundingBox();

  expect(rect, `${selector} should be on screen`).not.toBeNull();

  return rect!;
};

test.describe('Narrow window with a desktop user agent', () => {
  test.use({ viewport: NARROW });

  test('the icon rail does not cover the satellite info box or the search results', async ({ page }) => {
    test.setTimeout(120_000);
    await loadFixedIssScene(page, { date: new Date(FIXED_ISS_EPOCH_MS) });
    await page.evaluate(() => (window as unknown as { keepTrack: { api: { getUiManager(): { doSearch(s: string): void } } } }).keepTrack.api.getUiManager().doSearch('ISS'));
    await expect(page.locator('#search-results')).toBeVisible();
    await selectFixedIss(page);
    await expect(page.locator('#sat-infobox')).toBeVisible();

    const rail = await box(page, '#plugin-drawer');
    const railRight = rail.x + rail.width;

    for (const selector of ['#sat-infobox', '#search-results']) {
      // biome-ignore lint/performance/noAwaitInLoops: two quick reads
      const panel = await box(page, selector);

      expect(panel.x, `${selector} starts right of the rail`).toBeGreaterThanOrEqual(railRight);
      expect(panel.x + panel.width, `${selector} ends inside the window`).toBeLessThanOrEqual(NARROW.width);
    }
  });
});

test.describe('Loading screen on a phone-width window', () => {
  test.use({ viewport: NARROW });

  for (const language of ['en', 'de']) {
    test(`the reserved band stays between the start button and the legal text (${language})`, async ({ page }) => {
      await page.addInitScript((lng) => localStorage.setItem('i18nextLng', lng), language);
      await page.route('**/settings/settingsOverride.js', (route) =>
        route.fulfill({ contentType: 'application/javascript', body: 'window.settingsOverride = { isAutoStart: false, noCatalogOnLoad: true, isDisableOnboarding: true };' })
      );
      await page.goto('/');
      await expect(page.locator('#start-app-btn')).toBeVisible({ timeout: 45_000 });
      // The band is hidden by default.
      await page.locator('#adsense-placeholder').evaluate((el) => {
        el.style.display = 'block';
      });

      const band = await box(page, '#adsense-placeholder');
      const legal = await box(page, '#copyright-notice');
      const button = await box(page, '#start-app-btn');

      expect(band.y + band.height, 'band ends above the legal text').toBeLessThanOrEqual(legal.y);
      expect(band.y, 'band starts below the start button').toBeGreaterThan(button.y + button.height);
      expect(band.height).toBeGreaterThanOrEqual(90);
    });
  }
});
