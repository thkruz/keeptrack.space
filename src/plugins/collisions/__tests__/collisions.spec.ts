import { expect, test } from '@test/e2e/coverage';
import { openDrawerItem } from '@test/e2e/drawer';
import { waitForAppReady } from '@test/e2e/keeptrack-fixtures';

test.describe('Collisions Plugin', () => {
  test('open side menu, verify daily results and toolbar, then close', async ({ page }) => {
    await waitForAppReady(page, {
      plugins: { Collisions: { enabled: true } },
      settings: { isMobileModeEnabled: true },
    });

    const bottomIcon = page.locator('#conjunction-feed-icon');
    const sideMenu = page.locator('#Collisions-menu');

    // Bottom icon should exist in the DOM
    await expect(bottomIcon).toBeAttached();

    // Open drawer and find the Collisions item in its drawer group
    const drawerItem = await openDrawerItem(page, 'conjunction-feed-icon');

    await expect(drawerItem).toBeVisible();

    // Click the drawer item - should open side menu and select the icon
    await drawerItem.click();
    await expect(sideMenu).toBeVisible({ timeout: 5_000 });
    await expect(bottomIcon).toHaveClass(/bmenu-item-selected/u);

    // The daily results replace the older controls, not the menu's own title bar.
    await expect(sideMenu.locator('.side-menu-title-bar')).toBeVisible();
    await expect(page.locator('#Collisions-menu-close-btn')).toBeVisible();
    await expect(page.locator('#kt-near-refresh')).toBeVisible();
    await expect(page.locator('#kt-near-open')).toBeVisible();
    await expect(page.locator('#kt-near-results')).toBeAttached();
    // The mocked daily screen parsed: its two fast passes list on the default tab.
    await expect(page.locator('#kt-near-results .kt-near-pass')).toHaveCount(2);
    await expect(page.locator('#Collisions-fetch-btn')).not.toBeVisible();

    // Close via DOM click (toast notifications may intercept Playwright clicks)
    await page.evaluate(() => {
      document.getElementById('Collisions-menu-close-btn')?.click();
    });
    await expect(bottomIcon).not.toHaveClass(/bmenu-item-selected/u, { timeout: 5_000 });
  });
});
