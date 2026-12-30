/**
 * Playwright test object used by every spec. It re-exports `expect` unchanged and an
 * extended `test` whose `page` fixture collects Chromium V8 coverage when E2E_COVERAGE=1.
 *
 * Specs import { test, expect } from here instead of '@playwright/test' so coverage can be
 * gathered without per-spec changes. Every context also blocks unmocked production
 * API calls, independently of E2E_COVERAGE.
 */
import { test as base, type BrowserContext, expect } from '@playwright/test';
import { CoverageReport } from 'monocart-coverage-reports';
import { coverageOptions } from './coverage-options';
import { blockAds } from './block-ads';
import { installDefaultApiMocks } from './default-api-mocks';
import { ignoreRealGamepads } from './ignore-real-gamepads';
import { installProductionApiGuard } from './production-api-guard';

const isCoverageEnabled = process.env.E2E_COVERAGE === '1';

// Additional contexts (e.g. a desktop/phone comparison) need the same local routes as the page fixture.
export async function prepareBrowserContext(context: BrowserContext): Promise<() => void> {
  const assertNoLiveApi = await installProductionApiGuard(context);

  // After the guard: later context routes run first, so boot-time endpoints are answered locally.
  await blockAds(context);
  await installDefaultApiMocks(context);

  await ignoreRealGamepads(context);

  return assertNoLiveApi;
}

export const test = base.extend({
  context: async ({ context }, use) => {
    const assertNoLiveApi = await prepareBrowserContext(context);

    try {
      await use(context);
    } finally {
      assertNoLiveApi();
    }
  },
  page: async ({ page, browserName }, use) => {
    // V8 coverage is Chromium-only; skip silently elsewhere.
    const collect = isCoverageEnabled && browserName === 'chromium';

    if (collect) {
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
    }

    await use(page);

    if (collect) {
      const jsCoverage = await page.coverage.stopJSCoverage();
      // Each add() appends a uniquely-named entry to the shared cache dir, so parallel
      // workers are safe; the global teardown calls generate() once over the whole cache.
      await new CoverageReport(coverageOptions).add(jsCoverage);
    }
  },
});

export { expect };
