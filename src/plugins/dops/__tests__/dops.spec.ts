import { expect, test } from '@test/e2e/coverage';
import { openDrawerItem } from '@test/e2e/drawer';
import { waitForAppReady } from '@test/e2e/keeptrack-fixtures';

test.describe('DopsPlugin', () => {
  test('open side menu via drawer, verify form and content, then close', async ({ page }) => {
    await waitForAppReady(page, {
      plugins: { DopsPlugin: { enabled: true } },
      settings: { isDisableLoginGate: true, isMobileModeEnabled: true },
    });

    const bottomIcon = page.locator('#menu-dops');

    // Bottom icon should exist in the DOM
    await expect(bottomIcon).toBeAttached();

    // Open drawer and find the DOPS item in its drawer group
    const drawerItem = await openDrawerItem(page, 'menu-dops');

    await expect(drawerItem).toBeVisible();

    // Click to open - should show side menu and select icon
    await drawerItem.click();

    const sideMenu = page.locator('#dops-menu');

    await expect(sideMenu).toBeVisible({ timeout: 5_000 });
    await expect(bottomIcon).toHaveClass(/bmenu-item-selected/u);

    // Verify form exists with correct default values
    const form = page.locator('#dops-form');

    await expect(form).toBeAttached();

    await expect(page.locator('#dops-lat')).toHaveValue('41');
    await expect(page.locator('#dops-lon')).toHaveValue('-71');
    await expect(page.locator('#dops-alt')).toHaveValue('0');
    await expect(page.locator('#dops-el')).toHaveValue('15');

    // Verify submit button exists
    await expect(page.locator('#dops-submit')).toBeAttached();

    // Close via the side menu close button
    await page.locator('#dops-menu-close-btn').click();
    await expect(bottomIcon).not.toHaveClass(/bmenu-item-selected/u, { timeout: 5_000 });
  });
});
