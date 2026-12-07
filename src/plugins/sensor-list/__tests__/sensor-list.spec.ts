import { expect, test } from '@test/e2e/coverage';
import { openDrawerItem } from '@test/e2e/drawer';
import { waitForAppReady } from '@test/e2e/keeptrack-fixtures';

test.describe('SensorListPlugin', () => {
  test('open side menu with sensor list, then close', async ({ page }) => {
    await waitForAppReady(page, {
      plugins: { SensorListPlugin: { enabled: true } },
      settings: { isMobileModeEnabled: true },
    });

    const bottomIcon = page.locator('#sensors-bottom-icon');

    await expect(bottomIcon).toBeAttached();
    await expect(bottomIcon).not.toHaveClass(/bmenu-item-disabled/u);

    // Open drawer and find item in Sensors group
    const drawerItem = await openDrawerItem(page, 'sensors-bottom-icon');

    await expect(drawerItem).toBeVisible();
    await drawerItem.click();

    await expect(bottomIcon).toHaveClass(/bmenu-item-selected/u, { timeout: 5_000 });
    await expect(page.locator('#sensor-list-menu')).toBeVisible({ timeout: 5_000 });

    // ── Behavior: select a sensor (exercises the sensor-list click delegation + setSensor) ──
    // The first group's (SSN) "select all" top-link is intentionally hidden via CSS, so
    // target the first individual sensor row, which is the first visible selectable sensor.
    const firstSensor = page.locator('#sensor-list-content .sensor-row[data-sensor]').first();

    await expect(firstSensor).toBeVisible();
    await firstSensor.click();

    // Selecting a sensor enables the otherwise-disabled Reset Sensor button.
    await expect(page.locator('#reset-sensor-button')).toBeEnabled({ timeout: 5_000 });

    // Close
    await page.evaluate(() => {
      document.getElementById('sensor-list-menu-close-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await expect(bottomIcon).not.toHaveClass(/bmenu-item-selected/u, { timeout: 5_000 });
  });
});
