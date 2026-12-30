import { type Locator, type Page, expect } from '@playwright/test';
import {
  type AllowlistEntry,
  type ListenerHandle,
  assertNoConsoleViolations,
  attachConsoleListener,
} from './console-listener';

export interface AppReadyOptions {
  plugins?: Record<string, { enabled: boolean }>;
  settings?: Record<string, unknown>;
  /**
   * Extra allowlist entries appended to DEFAULT_ALLOWLIST for this test.
   * Use sparingly — prefer fixing the warning at the source.
   */
  consoleAllowlist?: AllowlistEntry[];
  /** URL query string (without the leading `?`) to boot with, e.g. `date=...&rate=0`. */
  query?: string;
  /**
   * Pro tiled Earth. Off by default in E2E (see waitForAppReady); a spec that tests it passes `tiledEarth: true`.
   */
  tiledEarth?: boolean;
  /**
   * Pro scattering atmosphere with the HDR scenery target. Off by default in E2E (see waitForAppReady); a spec that
   * tests them passes `scatteringAtmosphere: true`.
   */
  scatteringAtmosphere?: boolean;
}

const listenerByPage = new WeakMap<Page, ListenerHandle>();

/**
 * Intercepts settingsOverride.js and injects E2E-friendly settings,
 * then navigates to the app and waits for it to fully initialize.
 *
 * Also attaches a console listener that records every non-allowlisted
 * console.warn / console.error / pageerror. Tests that want to assert
 * a clean boot call `expectCleanBoot(page)` afterwards.
 */
export async function waitForAppReady(page: Page, options: AppReadyOptions = {}): Promise<void> {
  if (!listenerByPage.has(page)) {
    const { DEFAULT_ALLOWLIST } = await import('./console-listener');
    const allowlist = options.consoleAllowlist
      ? [...DEFAULT_ALLOWLIST, ...options.consoleAllowlist]
      : DEFAULT_ALLOWLIST;

    listenerByPage.set(page, attachConsoleListener(page, allowlist));
  }

  const overrideObj = {
    isAutoStart: true,
    noCatalogOnLoad: true,
    // Suppress info/log boot toasts. On localhost the error-manager defaults to
    // LogLevel.LOG, so status messages render as toasts in a full-width band that
    // overlaps side-menu close buttons and intercepts clicks. WARN keeps real
    // warnings/errors (still asserted by expectCleanBoot) while killing the band.
    minLogLevel: 'WARN',
    // The headless/SwiftShader GPU runs below the FPS limit, so
    // Scene.updateVisualsBasedOnPerformance_ walks the auto-downgrade ladder and fires a
    // "Your computer is struggling!" caution toast (direct uiManager.toast(), NOT gated by
    // minLogLevel) for each disabled feature. Those toasts stack in the same top band and
    // intercept side-menu close-button clicks. Disabling the downgrade loop entirely keeps
    // every plugin/feature enabled (so icons stay clickable) while killing the toast band.
    isDisablePerformanceDowngrade: true,
    // The onboarding tour auto-starts for a fresh profile (every e2e run) and its
    // welcome dialog would block every spec. Onboarding specs opt back in with
    // settings: { isDisableOnboarding: false }.
    isDisableOnboarding: true,
    // The Pro 2D cloud layer and the Pro tiled Earth are off by default in E2E: headless Chrome renders with
    // software GL (SwiftShader), where both are heavy enough to starve Playwright's click and screenshot waits.
    // Specs that test them opt back in with settings: { cloudLayer2d: true } and tiledEarth: true.
    cloudLayer2d: false,
    // Software GL draws the Pro scattering atmosphere too slowly for Playwright's waits, so E2E uses the 'shell' tier with HDR on.
    // Specs that test the scattering atmosphere pass scatteringAtmosphere: true.
    plugins: { ...(options.scatteringAtmosphere === true ? {} : { EarthAtmosphere: { quality: 'shell', hq: { hdr: true } } }), ...(options.plugins ?? {}) },
    ...(options.settings ?? {}),
  };

  const tiledEarthEnabled = options.tiledEarth === true;

  await page.addInitScript((enabled: boolean) => {
    // Only seed the key: a spec that toggles the setting and reloads keeps its own value.
    if (enabled || localStorage.getItem('keeptrack-pro-tiled-earth-enabled') === null) {
      localStorage.setItem('keeptrack-pro-tiled-earth-enabled', String(enabled));
    }
  }, tiledEarthEnabled);

  if (!tiledEarthEnabled) {
    // The Pro tiled Earth probes its local tile server (localhost:5590) at boot whatever the toggle says. Answer the
    // probe with an empty body so no tile server is needed and the refused connection does not reach the console.
    await page.route('http://localhost:5590/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
  }

  await page.route('**/settings/settingsOverride.js', async (route) => {
    await route.fulfill({
      contentType: 'application/javascript',
      body: `window.settingsOverride = ${JSON.stringify(overrideObj)};`,
    });
  });

  await page.goto(options.query ? `/?${options.query}` : '/');
  await page.waitForSelector('#loading-screen', { state: 'hidden', timeout: 45_000 });

  // Wait for the app to signal it is fully ready (all plugins, drawer, etc.)
  await page.waitForFunction(
    () => (window as unknown as { keepTrack?: { isReady?: boolean } }).keepTrack?.isReady === true,
    { timeout: 15_000 },
  );
}

/**
 * Asserts that no console.warn / console.error / pageerror events have been
 * captured on this page since waitForAppReady was first called. Failures
 * include the captured text and source location so the cause is obvious
 * from CI logs alone.
 */
/** Why an OSS-baseline screenshot spec skips on a Pro build. */
export const OSS_BASELINE_SKIP = 'baseline captured on the OSS build (TimeSlider top bar); run against an OSS dist/ (npm run build)';

/**
 * True on a Pro build. Pro replaces the OSS TimeSlider with the access-timeline strip
 * (manifest `enabled: !__IS_PRO__`), so the top bar, canvas height and rail differ and an
 * OSS screenshot baseline can never match. Mirrors the OSS-build skip in the Pro specs.
 */
export async function isProBuild(page: Page): Promise<boolean> {
  return (await page.locator('#time-slider-container').count()) === 0;
}

/** True on a build with PRODUCT_SCOPE=earth-moon (Pro and offline), where the Planets menu lists only Earth and the Moon. */
export async function isEarthMoonBuild(page: Page): Promise<boolean> {
  return (await page.locator('#planets-menu').count()) > 0 && (await page.locator('#planets-filter-input').count()) === 0;
}

/** Why a spec about other planets skips on such a build. */
export const EARTH_MOON_SKIP = 'this build is about Earth and the Moon only; build with PRODUCT_SCOPE=solar-system to run it';

/** Attribute that identifies a drawer row: plugin rows use data-plugin-id, top-bar links use data-top-menu-id. */
export type DrawerItemKey = 'plugin-id' | 'top-menu-id';

/**
 * The drawer group that holds a plugin's row. Drawer groups are collapsed by default and their
 * `mode-N` keys follow the menu mode order, which has changed, so a spec must not hard-code the
 * key of the group to expand. Use the result like the old `.drawer-group[data-group-key=...]`
 * locator (`.drawer-group-header`, `.drawer-group-items`).
 */
export function drawerGroupOf(page: Page, pluginId: string, by: DrawerItemKey = 'plugin-id'): Locator {
  // The "recent" group repeats rows opened earlier in the page, so it is not the plugin's own group.
  return page.locator('.drawer-group:not([data-group-key="recent"])').filter({ has: page.locator(`.drawer-item[data-${by}="${pluginId}"]`) });
}

/**
 * Starts recording whether the element gets the app's `shake` class. The class lasts only 500 ms, which
 * a slow click on a busy page can outlast, so a plain `toHaveClass(/shake/u)` after the click can miss it.
 * Call before the click, then `expectShook` after it.
 */
export async function watchForShake(target: Locator): Promise<void> {
  await target.evaluate((el) => {
    delete el.dataset.testShook;
    const mark = () => {
      if (el.classList.contains('shake')) {
        el.dataset.testShook = 'true';
      }
    };

    new MutationObserver(mark).observe(el, { attributes: true, attributeFilter: ['class'] });
    mark();
  });
}

/** Asserts the element shook since `watchForShake`, which is how the app answers a click on a disabled control. */
export async function expectShook(target: Locator): Promise<void> {
  await expect(target).toHaveAttribute('data-test-shook', 'true', { timeout: 5_000 });
}

export function expectCleanBoot(page: Page): void {
  const handle = listenerByPage.get(page);

  if (!handle) {
    throw new Error('expectCleanBoot called before waitForAppReady — no listener attached');
  }
  assertNoConsoleViolations(handle);
}
