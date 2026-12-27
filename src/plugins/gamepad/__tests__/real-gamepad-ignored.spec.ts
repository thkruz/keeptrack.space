import { expect, test } from '@test/e2e/coverage';
import { expectCleanBoot, waitForAppReady } from '@test/e2e/keeptrack-fixtures';

test.describe('Controllers plugged into the test machine', () => {
  for (const [name, buttonCount] of [
    ['supported', 17],
    ['unsupported', 4],
  ] as const) {
    test(`an attached ${name} controller does not reach the app`, async ({ page }) => {
      // Hardware pads come from the Navigator prototype, one level below the property the fixture and specs define.
      await page.addInitScript((count) => {
        const buttons = Array.from({ length: count }, (_, i) => ({ value: Number(i === 0), pressed: i === 0, touched: i === 0 }));
        const pad = { index: 0, id: 'Hardware pad', mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons };

        Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, value: () => [pad] });
      }, buttonCount);
      await waitForAppReady(page, { plugins: { CloudsToggle: { enabled: true }, GamepadPlugin: { enabled: true } } });

      await expect(page.locator('#CloudsToggle-utility-icon')).toBeVisible();
      await expect(page.locator('.kt-controller-active')).toHaveCount(0);
      expectCleanBoot(page);
    });
  }
});
