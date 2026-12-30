import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Locator, type Page } from '@playwright/test';
import { bindBuildProfile, type CompareOptions, compareOrRecord, getBoundProfile } from '@test/e2e/baseline-store';
import { expect, test } from '@test/e2e/coverage';
import { fixedSceneMasks } from '@test/e2e/fixed-scene';
import { closeMenu, listMenus, loadSkipList, openMenu, proOnlyPluginIds, waitForTransitionsSettled } from '@test/e2e/menu-catalog';
import { MENU_LIMIT_MS, reloadScene, withLimit } from '@test/e2e/menu-loop';
import { bootMenuScene } from '@test/e2e/menu-scene';

/*
 * Screenshot baselines for every side menu and the core chrome (#613). Baselines are per machine, per build profile (oss or pro, see baseline-store.ts) and per project
 * (chromium = desktop 1920x1080, laptop, phone) and are NOT committed: see test/e2e/baseline-store.ts. The committed
 * manifest test/e2e/menu-baselines.json (Pro-only names: src/plugins-pro/e2e/menu-baselines.json) lists the shot
 * names expected per project; the test fails when the shots taken differ from it.
 *
 * Record or update baselines, one project at a time (the manifest is rewritten read-modify-write):
 *   KT_BASELINE_UPDATE=1 npx playwright test src/__tests__/menu-baselines.spec.ts --project=<chromium|laptop|phone>
 * Compare:
 *   npx playwright test src/__tests__/menu-baselines.spec.ts --project=<project>
 * Env: KT_BASELINE_DIR (baseline folder, default ~/.keeptrack-e2e-baselines), KT_BASELINE_STRICT=1 (a missing
 * baseline fails), KT_MENU_FILTER=PluginA,PluginB (only those menus; skips the manifest check and rewrite).
 * Failures are written to test-results/baseline-diffs/<project>/; `npm run pro e2e:baseline-sheet` builds an HTML sheet.
 */

/** Live content inside a menu that would differ between identical runs. One reason per entry. */
export const MENU_MASKS: { selector: string; reason: string }[] = [
  { selector: 'canvas', reason: 'WebGL canvases inside a menu (plots, previews) depend on the GPU frame' },
  { selector: '.sat-infobox-live, [data-live-value]', reason: 'live values updated every frame' },
  { selector: '.debug-readouts', reason: 'Debug menu camera and satellite positions, refreshed every second' },
  { selector: '#share-url-input', reason: 'Share menu link prints the dev server host and port' },
  {
    selector: '#op-lat, #op-lon, #op-alt, #tf-lat, #tf-lon, #tf-alt',
    reason:
      'Observability Planner and Transit Finder fill their site fields once, from the sensor, when their UI initialises; whether the sensor is already selected then (0 or the sensor value) varies between page loads',
  },
  { selector: '#hc-date, #hc-range', reason: 'Historic Catalog archive date and range line come from the wall-clock date (yesterday, UTC)' },
];

/** The full-screen WebGL scene is hidden during the shot (screenshot `style` option; hiding it for good stalls menu closing), not masked (a mask covers the whole page box): scene baselines are #617. */
export const HIDDEN_SCENE_CSS = '#keeptrack-canvas { visibility: hidden !important; }';

/** Live content in the full-page and chrome shots. */
export const CHROME_MASKS: { selector: string; reason: string }[] = [
  { selector: '#datetime-text', reason: 'sim clock text' },
  { selector: '#sat-infobox', reason: 'live satellite values (the box itself has its own shot)' },
];

const STATUS_BAR_FPS = '#status-bar [data-item-id="StatusBar.fps"]';

interface FlakyEntry {
  name: string;
  reason: string;
}
/**
 * `replaced` (Pro manifest only): shots the OSS manifest expects that a Pro build does not take because a Pro plugin
 * replaces the menu (SatelliteTimeline and SensorTimeline give way to AccessTimeline). A Pro build drops them from the
 * expected set; an OSS build ignores the key.
 */
type Manifest = Record<string, { shots: string[]; flaky: FlakyEntry[]; replaced?: string[] }>;

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OSS_MANIFEST = join(ROOT, 'test/e2e/menu-baselines.json');
const PRO_MANIFEST = join(ROOT, 'src/plugins-pro/e2e/menu-baselines.json');
/** The Pro manifest applies only to a Pro build: an OSS build never takes the Pro-only menus. */
const proBuild = (): boolean => getBoundProfile() === 'pro' && existsSync(join(ROOT, 'src/plugins-pro/pro-commands.json'));
const UPDATE = process.env.KT_BASELINE_UPDATE === '1';
const FILTER = (process.env.KT_MENU_FILTER ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const readManifest = (path: string): Manifest => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Manifest) : {});

function writeManifest(path: string, data: Manifest): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(Object.fromEntries(Object.entries(data).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`);
}

/** Shot name for a menu plugin. Chrome shots are `chrome-*`. */
const menuShot = (plugin: string): string => `menu-${plugin}`;

const flakyFor = (project: string): Map<string, string> => {
  const list = [...(readManifest(OSS_MANIFEST)[project]?.flaky ?? []), ...(proBuild() ? (readManifest(PRO_MANIFEST)[project]?.flaky ?? []) : [])];

  return new Map(list.map((f) => [f.name, f.reason]));
};

const expectedShots = (project: string): Set<string> => {
  const pro = proBuild() ? readManifest(PRO_MANIFEST)[project] : undefined;
  const replaced = new Set(pro?.replaced ?? []);

  return new Set([...(readManifest(OSS_MANIFEST)[project]?.shots ?? []), ...(pro?.shots ?? [])].filter((s) => !replaced.has(s)));
};

/** Replaces this project's shots with the given prefix in the manifest files, keeping the flaky list. */
function updateManifest(project: string, prefix: string, taken: string[]): void {
  const proIds = proOnlyPluginIds();
  // A name the Pro manifest already lists stays a Pro shot even when an OSS stub declares the same plugin id (NaturalEventsPlugin).
  const listedPro = new Set(readManifest(PRO_MANIFEST)[project]?.shots ?? []);
  const isProShot = (name: string): boolean => listedPro.has(name) || (name.startsWith('menu-') && proIds.has(name.slice('menu-'.length)));
  // A Pro build never takes the shots its own menus replace, so recording one must not drop them from the OSS list.
  const replaced = new Set(proBuild() ? (readManifest(PRO_MANIFEST)[project]?.replaced ?? []) : []);
  const files: [string, boolean][] = [[OSS_MANIFEST, false]];

  if (proBuild()) {
    files.push([PRO_MANIFEST, true]);
  }
  for (const [path, isPro] of files) {
    const all = readManifest(path);
    const entry = all[project] ?? { shots: [], flaky: [] };
    const kept = entry.shots.filter((s) => !s.startsWith(prefix) || (!isPro && replaced.has(s)));
    const mine = taken.filter((s) => (proBuild() ? isProShot(s) === isPro : !isPro));

    all[project] = { shots: [...new Set([...kept, ...mine])].sort(), flaky: entry.flaky, ...(entry.replaced ? { replaced: entry.replaced } : {}) };
    writeManifest(path, all);
  }
}

const maskLocators = (page: Page, masks: { selector: string }[], scope?: string): Locator[] =>
  masks.map((m) => (scope ? page.locator(scope).locator(m.selector) : page.locator(m.selector)));

/** Page screenshot clipped to an element's box: fixed chrome that sits over the live canvas never reports as stable to locator.screenshot. */
async function clipShot(page: Page, locator: Locator, mask: Locator[]): Promise<Buffer> {
  const box = await locator.boundingBox({ timeout: 10_000 });

  if (!box) {
    throw new Error('element has no box');
  }

  return page.screenshot({ ...shotOptions, clip: box, mask, timeout: 20_000 });
}

// Element screenshots can extend beyond the viewport. Paint only the external status bar
// with a distinct mask so old per-machine PNGs can still be compared at their original size.
const statusBarMask = [1, 254, 3] as const;
const menuShotStyle = `${HIDDEN_SCENE_CSS} #status-bar { background: rgb(${statusBarMask.join(',')}) !important; } #status-bar > * { visibility: hidden !important; }`;
const shotOptions = { animations: 'disabled', caret: 'hide', style: HIDDEN_SCENE_CSS } as const;

/**
 * Captures until two consecutive shots are byte-identical (up to 6 tries), so a late repaint (plot relayout, font swap, a
 * slide that finished after the settle check) does not end up in the baseline or in the compare. Logs when it needed more than two
 * captures, which is the probe for what is still moving.
 */
async function stableShot(name: string, capture: () => Promise<Buffer>): Promise<Buffer> {
  let prev = await capture();

  for (let i = 2; i <= 6; i++) {
    // biome-ignore lint/performance/noAwaitInLoops: each capture depends on the previous one
    const next = await capture();

    if (next.equals(prev)) {
      if (i > 2) {
        console.log(`[stable] ${name}: settled after ${i} captures`);
      }

      return next;
    }
    prev = next;
  }
  console.log(`[stable] ${name}: still changing after 6 captures`);

  return prev;
}

/** Takes one shot, compares or records it, and notes flaky ones as taken but not compared. */
async function shoot(
  testInfo: Parameters<typeof compareOrRecord>[0],
  name: string,
  take: () => Promise<Buffer>,
  flaky: Map<string, string>,
  taken: string[],
  failures: string[],
  options?: CompareOptions
): Promise<void> {
  const png = await stableShot(name, take);

  taken.push(name);
  if (flaky.has(name) && !UPDATE) {
    return;
  }
  const failure = await compareOrRecord(testInfo, name, png, options);

  if (failure) {
    failures.push(failure);
  }
}

function checkShotSet(project: string, prefix: string, taken: string[], failures: string[]): void {
  if (UPDATE) {
    if (!FILTER.length) {
      updateManifest(project, prefix, taken);
    }

    return;
  }
  if (FILTER.length) {
    return;
  }
  const want = new Set([...expectedShots(project)].filter((s) => s.startsWith(prefix)));
  const flaky = flakyFor(project);
  const have = new Set(taken);

  for (const n of want) {
    if (!have.has(n) && !flaky.has(n)) {
      failures.push(`${n}: in the manifest but no shot was taken`);
    }
  }
  for (const n of have) {
    if (!want.has(n) && !flaky.has(n)) {
      failures.push(`${n}: shot taken but not in the manifest (KT_BASELINE_UPDATE=1 rewrites it)`);
    }
  }
}

test.describe('Menu screenshot baselines @viewports @baseline @local', () => {
  test('side menus', async ({ page }, testInfo) => {
    test.setTimeout(1_800_000);
    const project = testInfo.project.name;

    // EPIC is a live daily feed; pin its rows just as the scene pins the satellite catalog.
    await page.route('https://epic.gsfc.nasa.gov/api/natural', (route) =>
      route.fulfill({
        json: Array.from({ length: 10 }, (_, i) => ({
          identifier: `20080920${String(i).padStart(2, '0')}0000`,
          image: `fixed-epic-${i + 1}`,
          centroid_coordinates: { lat: 0, lon: 0 },
        })),
      })
    );
    await bootMenuScene(page, testInfo, 'santa=1');
    await bindBuildProfile(page);
    const menus = (await listMenus(page)).filter((m) => !FILTER.length || FILTER.includes(m.plugin));
    const skips = new Set(loadSkipList().map((s) => s.plugin));
    const flaky = flakyFor(project);
    const taken: string[] = [];
    const failures: string[] = [];
    const problems: { plugin: string; problem: string }[] = [];

    expect(menus.length, 'side menus in the plugin list').toBeGreaterThan(0);
    for (const menu of menus) {
      if (skips.has(menu.plugin)) {
        continue;
      }
      let note = 'ok';
      const before = failures.length;
      // [probe] per-step timing inside the limited block
      const t0 = Date.now();
      const steps: string[] = [];
      let step = 'start';
      let stepStart = t0;
      const mark = (label: string) => {
        const now = Date.now();

        steps.push(`${step}=${now - stepStart}ms`);
        step = label;
        stepStart = now;
      };

      try {
        // biome-ignore lint/performance/noAwaitInLoops: one menu open at a time
        await withLimit(MENU_LIMIT_MS, `${menu.plugin} open, shot and close`, async () => {
          mark('openMenu');
          await openMenu(page, menu);
          mark('shoot');
          const el = page.locator(`#${menu.sideMenuId}`);

          await shoot(
            testInfo,
            menuShot(menu.plugin),
            async () => {
              mark('el.screenshot');
              const png = await el.screenshot({ ...shotOptions, style: menuShotStyle, mask: maskLocators(page, MENU_MASKS, `#${menu.sideMenuId}`), timeout: 15_000 });

              mark('compare');

              return png;
            },
            flaky,
            taken,
            failures,
            { actualMask: statusBarMask }
          );
          mark('closeMenu');
          await closeMenu(page, menu);
          mark('done');
        });
      } catch (e) {
        if ((e as Error).message.includes('time limit')) {
          console.log(`[probe] ${menu.plugin} ${project} step=${step} (in progress ${Date.now() - stepStart}ms) elapsed per step: ${steps.join(' ')}`);
        }
        const problem = (e as Error).message.split('\n')[0];

        if ((e as Error).message.includes('Timeout')) {
          // [probe] why a screenshot never settled: frame cadence, element box movement and running animations right after the timeout
          const state = await page
            .evaluate(
              (id) =>
                new Promise<string>((resolve) => {
                  const el = document.getElementById(id);
                  const boxes: string[] = [];
                  let frames = 0;
                  const t0 = performance.now();
                  const tick = (): void => {
                    frames++;
                    const r = el?.getBoundingClientRect();

                    boxes.push(r ? `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}x${Math.round(r.height)}` : 'none');
                    if (performance.now() - t0 < 2000) {
                      requestAnimationFrame(tick);
                    } else {
                      const running = document
                        .getAnimations()
                        .filter((a) => a.playState === 'running')
                        .map((a) => (a.effect as KeyframeEffect | null)?.target?.id ?? '?');

                      resolve(`frames in 2s=${frames} distinctBoxes=${new Set(boxes).size} first=${boxes[0]} last=${boxes.at(-1)} running=${JSON.stringify(running)}`);
                    }
                  };

                  requestAnimationFrame(tick);
                }),
              menu.sideMenuId
            )
            .catch((err: Error) => `evaluate failed: ${err.message.split('\n')[0]}`);

          console.log(`[probe-timeout] ${menu.plugin} ${project} ${state}`);
        }

        note = `error ${problem}`;
        problems.push({ plugin: menu.plugin, problem });
        failures.push(`${menuShot(menu.plugin)}: ${problem}`);
        // The page may be stuck (hung menu, menu still open): reload and rebuild the fixed scene so later menus start clean.
        const rebuildError = await reloadScene(page, testInfo, 'santa=1');

        if (rebuildError) {
          failures.push(`${menuShot(menu.plugin)}: scene rebuild failed (${rebuildError}); the remaining menus were not run`);
          console.log(`[baseline ${project}] ${menu.plugin}: ${note}; rebuild failed, stopping`);
          break;
        }
      }
      console.log(`[probe-total] ${menu.plugin} ${project} total=${Date.now() - t0}ms steps: ${steps.join(' ')}`);
      // Progress line: a full loop takes minutes and a silent run looks hung to a bounded runner.
      console.log(`[baseline ${project}] ${menu.plugin}: ${note}${note === 'ok' && failures.length > before ? ' DIFF' : ''}`);
    }
    if (problems.length) {
      console.log(`[baseline ${project}] menus with problems: ${JSON.stringify(problems)}`);
    }
    checkShotSet(project, 'menu-', taken, failures);
    expect(failures, 'baseline failures').toEqual([]);
  });

  // One form shows the shared hover, focus and error styles; its menu is not loaded on phones.
  test('button and field states', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'the Create Satellite menu is not loaded on phones');
    test.setTimeout(180_000);
    const project = testInfo.project.name;

    await bootMenuScene(page, testInfo);
    await bindBuildProfile(page);
    const flaky = flakyFor(project);
    const taken: string[] = [];
    const failures: string[] = [];
    const menu = (await listMenus(page)).find((m) => m.plugin === 'CreateSat');

    if (!menu) {
      throw new Error('CreateSat is not loaded');
    }
    await openMenu(page, menu);
    const form = page.locator('#createSat-basic-form .kt-section', { has: page.locator('#createSat-basic-submit') });
    const button = page.locator('#createSat-basic-submit');
    const inclination = form.locator('#createSat-basic-inc');
    const take = (name: string) => shoot(testInfo, name, () => clipShot(page, form, []), flaky, taken, failures);

    await button.hover();
    await take('state-button-hover');
    await page.mouse.move(0, 0);

    // Reached with the Tab key: a click or a script does not show the keyboard focus ring.
    await form.locator('#createSat-basic-perigee').focus();
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await take('state-button-focus');

    await inclination.focus();
    await take('state-field-focus');

    await inclination.fill('999');
    await button.click();
    await expect(inclination).toHaveAttribute('aria-invalid', 'true');
    await page.mouse.move(0, 0);
    await button.blur();
    await take('state-field-error');

    checkShotSet(project, 'state-', taken, failures);
    expect(failures, 'baseline failures').toEqual([]);
  });

  test('core chrome', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const project = testInfo.project.name;
    const isPhone = project === 'phone';

    await bootMenuScene(page, testInfo);
    await bindBuildProfile(page);
    const flaky = flakyFor(project);
    const taken: string[] = [];
    const failures: string[] = [];
    const chromeMasks = [...fixedSceneMasks(page), ...maskLocators(page, CHROME_MASKS)];
    const take = (name: string, locator: Locator) =>
      shoot(testInfo, name, () => clipShot(page, locator, chromeMasks), flaky, taken, failures).catch((e: Error) => {
        failures.push(`${name}: error ${e.message.split('\n')[0]}`);
      });

    await waitForTransitionsSettled(page);
    await take('chrome-topbar', page.locator('#nav-wrapper'));
    if (isPhone) {
      await page.locator('#drawer-hamburger').tap();
      await page.locator('#plugin-drawer.open').waitFor({ state: 'visible', timeout: 5_000 });
      await waitForTransitionsSettled(page);
      await take('chrome-drawer', page.locator('#plugin-drawer'));
      // The open drawer covers the hamburger, so a real tap is intercepted: dispatch the click to close it.
      await page.locator('#drawer-hamburger').dispatchEvent('click');
      await page
        .locator('#plugin-drawer.open')
        .waitFor({ state: 'hidden', timeout: 5_000 })
        .catch(() => undefined);
    } else {
      // On desktop and laptop the plugin drawer is the always-visible left rail (the bottom menu lives inside it).
      await take('chrome-drawer', page.locator('#plugin-drawer'));
    }
    await waitForTransitionsSettled(page);
    // The info box with the ISS selected: its own shot, so the live values are only masked in the other shots.
    const takeInfobox = (name: string, rowMasks: Locator[]) =>
      shoot(
        testInfo,
        name,
        () =>
          page.locator('#sat-infobox').screenshot({
            ...shotOptions,
            style: menuShotStyle,
            mask: [...maskLocators(page, MENU_MASKS, '#sat-infobox'), ...rowMasks],
          }),
        flaky,
        taken,
        failures,
        { actualMask: statusBarMask }
      ).catch((e: Error) => {
        failures.push(`${name}: error ${e.message.split('\n')[0]}`);
      });

    // The Source row prints the dev server's host and port, so it is masked to keep the shot the same on any port.
    await takeInfobox('chrome-infobox', [page.locator('#sat-infobox .sat-info-row:has(#sat-source)')]);
    // Close the open sections (some start closed) through the app's own listener on the section header, then open the same ones again.
    const openSections = page.locator('#sat-infobox .section-collapse:not(.collapse-closed)');
    const opened = await openSections.evaluateAll((els) => els.map((el) => el.id));

    expect(opened.length, 'open info box sections').toBeGreaterThan(0);
    const toggleSections = () =>
      page.evaluate((ids) => {
        for (const id of ids) {
          document.getElementById(id)?.parentElement?.click();
        }
      }, opened);

    await toggleSections();
    await expect(openSections).toHaveCount(0);
    await waitForTransitionsSettled(page);
    await takeInfobox('chrome-infobox-collapsed', []);
    await toggleSections();

    // Phones have no status bar.
    if (!isPhone) {
      // The frame rate changes all the time and its width moves the items next to it.
      const fpsHidden = await page.addStyleTag({ content: `${STATUS_BAR_FPS} { display: none !important; }` });

      expect(await page.locator(STATUS_BAR_FPS).count(), 'frame rate item').toBe(1);
      await take('chrome-status-bar', page.locator('#status-bar'));
      await fpsHidden.evaluate((el) => (el as HTMLElement).remove());
    }

    const menus = await listMenus(page);
    const settings = menus.find((m) => m.plugin === 'SettingsMenuPlugin');

    if (settings) {
      await openMenu(page, settings);
      await shoot(testInfo, 'chrome-settings-open', () => page.screenshot({ ...shotOptions, mask: chromeMasks }), flaky, taken, failures).catch((e: Error) => {
        failures.push(`chrome-settings-open: error ${e.message.split('\n')[0]}`);
      });
      await closeMenu(page, settings);
    } else {
      failures.push('chrome-settings-open: SettingsMenuPlugin is not loaded');
    }
    // A long critical message stays up longest, so it is still there for the second capture. Last, because it would show in the other shots.
    await page.evaluate(() => {
      const { api } = (window as unknown as { keepTrack: { api: { getUiManager(): { toast(text: string, type: string, isLong: boolean): void } } } }).keepTrack;

      api.getUiManager().toast('Test message', 'critical', true);
    });
    await expect(page.locator('.toast')).toHaveCount(1);
    // No settle wait: the countdown bar moves until the message closes. The screenshot freezes it.
    // No masks: on phones the message sits over the info box, and its mask would cover the whole message.
    await shoot(testInfo, 'chrome-toast', () => clipShot(page, page.locator('.toast'), []), flaky, taken, failures);
    console.log(`[baseline ${project}] core chrome: ${taken.length} shot(s), ${failures.length} failure(s)`);
    checkShotSet(project, 'chrome-', taken, failures);
    expect(failures, 'baseline failures').toEqual([]);
  });
});
