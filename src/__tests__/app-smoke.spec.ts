import { readFileSync } from 'node:fs';
import { expect, test } from '@test/e2e/coverage';
import { expectCleanBoot, waitForAppReady } from '@test/e2e/keeptrack-fixtures';

test.describe('App smoke tests', () => {
  test('default app boots cleanly and renders the main view', async ({ page }) => {
    await waitForAppReady(page);

    await test.step('loading screen closes and the app reports ready', async () => {
      await expect(page.locator('#loading-screen')).toBeHidden();
      const isReady = await page.evaluate(() => (window as unknown as { keepTrack?: { isReady: boolean } }).keepTrack?.isReady);

      expect(isReady).toBe(true);
    });

    await test.step('canvas has non-zero dimensions', async () => {
      const canvas = page.locator('#keeptrack-canvas');

      await expect(canvas).toBeAttached();
      const box = await canvas.boundingBox();

      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(0);
      expect(box!.height).toBeGreaterThan(0);
    });

    await test.step('bottom menu renders its icons', async () => {
      const bottomMenu = page.locator('#bottom-icons');

      await expect(bottomMenu).toBeAttached();
      expect(await bottomMenu.locator('.bmenu-item').count()).toBeGreaterThanOrEqual(3);
    });

    await test.step('clock displays a date-like string', async () => {
      const timeDisplay = page.locator('#datetime-text');

      await expect(timeDisplay).toBeAttached();
      const text = await timeDisplay.textContent();

      expect(text).toBeTruthy();
      expect(text!.length).toBeGreaterThan(5);
    });

    expectCleanBoot(page);
  });

  test('boots without eval under the shipped Content-Security-Policy', async ({ page }) => {
    const policy = /Content-Security-Policy-Report-Only: (?<value>.+)/u.exec(readFileSync('public/_headers', 'utf8'))?.groups?.value;

    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toContain("'unsafe-eval'");
    // Cloudflare Pages ignores a longer line.
    expect(`  Content-Security-Policy-Report-Only: ${policy}`.length).toBeLessThan(2000);

    // The local server sends no security headers. Leave out the report address: a test must not report to the live collector.
    await page.route('**/*', async (route) => {
      if (route.request().resourceType() !== 'document') {
        await route.fallback();

        return;
      }
      const response = await route.fetch();

      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy-report-only': policy!.replace(/; report-uri.*/u, '') },
      });
    });
    await page.addInitScript(() => {
      const state = window as unknown as { cspEvals: string[]; cspPolicies: number };

      state.cspEvals = [];
      state.cspPolicies = 0;
      document.addEventListener('securitypolicyviolation', (event) => {
        if (event.blockedURI === 'eval') {
          state.cspEvals.push(`${event.sourceFile}:${event.lineNumber}:${event.columnNumber}`);
        } else if (event.blockedURI.startsWith('http://csp-probe.invalid')) {
          state.cspPolicies++;
        }
      });
    });

    await waitForAppReady(page);

    // A forbidden address has to be reported, or the policy was not active and the check below proves nothing.
    await page.evaluate(() => fetch('http://csp-probe.invalid/').catch(() => null));
    await expect.poll(() => page.evaluate(() => (window as unknown as { cspPolicies: number }).cspPolicies)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as unknown as { cspEvals: string[] }).cspEvals)).toEqual([]);
  });

  test('drawer opens and shows plugin groups', async ({ page }) => {
    // Hamburger only renders in mobile mode; on desktop the rail drawer is
    // always visible and the hamburger is hidden via !important CSS.
    await waitForAppReady(page, { settings: { isMobileModeEnabled: true } });

    const hamburger = page.locator('#drawer-hamburger');

    await expect(hamburger).toBeVisible();

    await hamburger.click();

    // Drawer should now be visible with at least one group
    const drawerGroups = page.locator('.drawer-group');

    await expect(drawerGroups.first()).toBeVisible({ timeout: 3_000 });

    const groupCount = await drawerGroups.count();

    expect(groupCount).toBeGreaterThanOrEqual(1);
  });

  test('drawer item opens and closes side menu', async ({ page }) => {
    await waitForAppReady(page, {
      plugins: { FilterMenuPlugin: { enabled: true } },
    });

    // Use .first() — clicking the item adds a duplicate to the "Recents" group,
    // so a bare locator becomes ambiguous on the second click.
    const drawerItem = page.locator('.drawer-item[data-plugin-id="filter-menu-icon"]').first();

    await expect(drawerItem).toBeVisible({ timeout: 5_000 });

    // Open
    await drawerItem.click();

    const sideMenu = page.locator('#filter-menu');

    await expect(sideMenu).toBeVisible({ timeout: 5_000 });

    // Close — clicking the same drawer item again slides the side menu off-screen.
    // The close animation uses translateX(-120%) and, once it finishes, slideOutLeft sets display: none (#439),
    // so the menu leaves the accessibility tree. Until then it is only off-screen, so the viewport check
    // stays as the first assertion after inert and display: none is asserted last.
    //
    // The close is asserted in two steps because the CI runner (SwiftShader) renders one frame
    // every few seconds: first the state slideOutLeft writes synchronously (inert + off-screen
    // transform), then the viewport check, which needs two rendered frames (start and end of the
    // 300 ms transition) and overran the old 5 s limit in run 43643396334, twice.
    await drawerItem.click();
    await expect(sideMenu).toHaveAttribute('inert', '', { timeout: 30_000 });
    await expect(sideMenu).not.toBeInViewport({ timeout: 30_000 });
    await expect(sideMenu).toHaveCSS('display', 'none', { timeout: 30_000 });
  });
});
