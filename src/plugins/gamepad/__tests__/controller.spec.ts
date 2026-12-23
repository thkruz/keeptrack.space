import { expect, test } from '@test/e2e/coverage';
import { isProBuild } from '@test/e2e/keeptrack-fixtures';

type PadWindow = Window & {
  settingsManager: { theme: string; centerBody: string; isDrawCloudsMap: boolean; isDrawBumpMap: boolean };
  padButton: (button: number, hold: number) => Promise<void>;
  padSet: (button: number, isDown: boolean, axes: number[]) => Promise<void>;
  keepTrack: {
    api: {
      getGroupsManager(): { selectedGroup?: { ids: number[] } };
      getColorSchemeManager(): { currentColorScheme: { id: string } };
      getTimeManager(): { propRate: number; simulationTimeObj: Date; staticOffset: number };
      getMainCamera(): { cameraType: number; state: { camDistBuffer: number; camZoomSnappedOnSat: boolean } };
      getPluginByName(name: string): { selectedSat: number; watchlistList: { id: number }[] };
      getCatalogManager(): { sccNum2Id(scc: string): number };
    };
  };
};

async function launch(page: import('@playwright/test').Page) {
  test.setTimeout(120000);
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => (['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
  // A rate-limit body is valid JSON, but it must never replace the primary catalog.
  await page.route('**/v4/sats/brief*', (route) => route.fulfill({ status: 429, json: { error: 'Rate limited' }, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#start-app-btn')).toBeVisible({ timeout: 60000 });
  await page.evaluate(() => {
    const pad = {
      index: 2,
      mapping: 'standard',
      connected: true,
      axes: [0, 0, 0, 0],
      id: 'Test pad',
      buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false, touched: false })),
    };
    let polls = 0;

    Object.defineProperty(navigator, 'getGamepads', {
      value: () => {
        polls++;

        return [null, null, pad];
      },
    });
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad }));
    (window as unknown as PadWindow).padSet = async (button, isDown, axes) => {
      const before = polls;

      Object.assign(pad.buttons[button], { pressed: isDown, value: Number(isDown) });
      pad.axes = axes;
      while (polls < before + 2) {
        // biome-ignore lint/performance/noAwaitInLoops: The app samples the pad once per frame.
        await new Promise(requestAnimationFrame);
      }
    };
    (window as unknown as PadWindow).padButton = async (button, hold) => {
      // Wait for the app to sample both edges, including on software GL.
      for (const pressed of [true, false]) {
        const start = performance.now();
        const before = polls;

        Object.assign(pad.buttons[button], { pressed, value: Number(pressed) });
        while (polls === before || (pressed && performance.now() - start < hold)) {
          // biome-ignore lint/performance/noAwaitInLoops: Each edge must be sampled by the next frame.
          await new Promise(requestAnimationFrame);
        }
      }
    };
  });
  const press = (key: number, hold = 0) => page.evaluate(([button, ms]) => (window as unknown as PadWindow).padButton(button, ms), [key, hold]);
  const setPad = (button: number, isDown: boolean, axes = [0, 0, 0, 0]) =>
    page.evaluate(([b, down, sticks]) => (window as unknown as PadWindow).padSet(b, down, sticks), [button, isDown, axes] as [number, boolean, number[]]);
  const selected = page.locator('#kt-gamepad .gp-selected');
  const state = () =>
    page.evaluate(() => {
      const api = (window as unknown as PadWindow).keepTrack.api;
      const tm = api.getTimeManager();
      const iss = api.getCatalogManager().sccNum2Id('25544');

      return {
        tracking: api.getPluginByName('SelectSatManager').selectedSat === iss,
        camera: api.getMainCamera().cameraType,
        distance: api.getMainCamera().state.camDistBuffer,
        snapped: api.getMainCamera().state.camZoomSnappedOnSat,
        watched: api.getPluginByName('WatchlistPlugin').watchlistList.some(({ id }) => id === iss),
        rate: tm.propRate,
        time: tm.simulationTimeObj.getTime(),
        offset: tm.staticOffset,
      };
    });

  await press(0);
  await expect(page.locator('#loading-screen')).toBeHidden();
  const explore = page.locator('[data-tour-button="explore"]');

  await expect(explore).toBeVisible();
  await press(1);
  await expect(explore).toBeHidden();
  const catalogCheck = await page.evaluate(() => {
    const catalog = (window as unknown as PadWindow).keepTrack.api.getCatalogManager();

    return ['25544', '20580', '48274'].map((number) => catalog.sccNum2Id(number));
  });

  for (const id of catalogCheck) {
    expect(id).toBeGreaterThanOrEqual(0);
  }

  const title = page.locator('#kt-gamepad strong');
  const items = page.locator('#kt-gamepad .gp-list > div');

  const choose = async (pattern: RegExp) => {
    const labels = await items.allTextContents();
    const target = labels.findIndex((label) => pattern.test(label));

    expect(target, `Missing ${pattern.source} in ${labels.join(', ')}`).toBeGreaterThanOrEqual(0);
    const current = labels.indexOf((await selected.textContent())!);
    const down = (target - current + labels.length) % labels.length;
    const up = labels.length - down;

    for (let i = 0; i < Math.min(up, down); i++) {
      // biome-ignore lint/performance/noAwaitInLoops: One directional input per frame.
      await press(up < down ? 12 : 13);
    }
    await expect(selected).toHaveText(pattern);
    await press(0);
  };

  return { press, setPad, state, title, items, choose, selected, errors };
}

const menu = [
  'Find satellites',
  /Watchlist/u,
  'Satellite groups',
  'Simulation time',
  'Camera & views',
  'Map layers',
  'Colors & appearance',
  'Catalog filters',
  'Observer & passes',
  'Explore',
  'Tool wheel',
  'Virtual cursor',
  /^LB opens tools/u,
];

test('Xbox only from a fresh launch through tracking and time controls', async ({ page }) => {
  const { press, state, title, items, choose, selected, errors } = await launch(page);
  const earth = (await state()).camera;

  await press(2);
  await expect(title).toHaveText('Globe actions');
  await expect(items).toHaveText([/Earth rotation/u, 'Reset camera orientation', 'Center aiming ring']);
  await press(13);
  await press(0);
  await expect(page.locator('#kt-gamepad')).toHaveAttribute('data-screen', 'globe');
  await press(9);
  await expect(title).toHaveText('Side menu');
  await expect(items).toHaveText(menu);
  const drawer = page.locator('#plugin-drawer');

  await expect(drawer).toBeHidden();
  await choose(/^Map layers$/u);
  await expect(title).toHaveText('Map layers');
  await expect(items).toHaveCount((await isProBuild(page)) ? 6 : 5);
  const checkToggle = async (key: string) => {
    const read = () =>
      page.evaluate((field) => {
        const settings = (window as unknown as { settingsManager: Record<string, boolean> & { filter: Record<string, boolean> } }).settingsManager;

        return field.startsWith('isDraw') ? settings[field] : settings.filter[field];
      }, key);
    const before = await read();

    expect(typeof before, key).toBe('boolean');
    await press(0);
    expect(await read(), key).toBe(!before);
    await expect(selected).toContainText(before ? 'Off' : 'On');
    await press(0);
    expect(await read(), key).toBe(before);
    await press(13);
  };

  await checkToggle('isDrawGraticule');
  await checkToggle('isDrawNightAsDay');
  await checkToggle('isDrawCloudsMap');
  await checkToggle('isDrawPoliticalMap');
  await checkToggle('isDrawPoliticalLabels');
  if (await isProBuild(page)) {
    await expect(selected).toContainText('Star constellations');
    const original = await selected.innerText();

    await press(0);
    await expect(selected).not.toHaveText(original);
    await press(0);
    await expect(selected).toHaveText(original);
  }
  await press(1);
  await expect(selected).toHaveText('Map layers');
  await choose(/^Catalog filters$/u);
  await expect(title).toHaveText('Catalog filters');
  await checkToggle('debris');
  await checkToggle('rocketBodies');
  await checkToggle('starlinkSatellites');
  await checkToggle('lEOSatellites');
  await checkToggle('mEOSatellites');
  await checkToggle('gEOSatellites');
  await checkToggle('hEOSatellites');
  await press(1);
  await press(1);

  await press(3);
  await expect(selected).toHaveText('1');
  // Enter 25544 entirely with D-pad and A.
  for (const button of [15, 0, 15, 15, 15, 0, 0, 14, 0, 0, 3]) {
    // biome-ignore lint/performance/noAwaitInLoops: A controller types one key at a time.
    await press(button);
  }
  await expect(selected).toContainText('25544');
  await press(0);
  await expect(page.locator('#sat-infobox')).toContainText('ISS');
  expect((await state()).tracking).toBe(true);
  expect((await state()).camera).not.toBe(earth);
  await press(11);
  const details = page.locator('#sat-infobox');
  const scroll = () => details.evaluate((box) => box.scrollTop);
  const initial = await scroll();

  await press(5);
  await expect.poll(scroll).toBeGreaterThan(initial);
  await press(4);
  await press(1);
  if (await page.locator('#access-timeline-main').isVisible()) {
    await press(10);
    await expect(page.locator('#access-timeline')).toHaveClass(/access-timeline--expanded/u);
    const active = page.locator('.access-timeline__mode-btn--active');
    const mode = await active.innerText();

    await press(2);
    await expect(active).not.toHaveText(mode);
    await press(2);
    await press(8);
    const before = await state();

    await press(7);
    expect((await state()).time).toBe(before.time + 60000);
    await press(8, 700);
    await press(1);
    await expect(page.locator('.gp-timeline-focus')).toHaveCount(0);
    await expect(page.locator('#access-timeline')).not.toHaveClass(/access-timeline--expanded/u);
  }
  const distance = (await state()).distance;

  await press(6, 200);
  expect((await state()).distance).toBeGreaterThan(distance);
  expect((await state()).snapped).toBe(true);
  await press(8);
  const paused = await state();

  expect(paused.rate).toBe(0);
  await press(15);
  expect((await state()).time).toBe(paused.time + 60000);
  await press(14);
  expect((await state()).time).toBe(paused.time);
  await press(8, 700);
  expect(await state()).toMatchObject({ rate: 1, offset: 0 });
  await press(2);
  await expect(title).toContainText('ISS');
  await expect(items).toHaveText([/watchlist/u, 'Isolate satellite', 'Follow satellite', 'Scroll details', 'Deselect']);
  if (!(await isProBuild(page))) {
    await expect(selected).toHaveText('Add to watchlist');
    await press(0);
    await expect(selected).toHaveText('Remove from watchlist');
    expect((await state()).watched).toBe(true);
    await press(1);
    await press(1);
    await press(9);
    await press(13);
    await press(0);
    await expect(selected).toContainText('25544');
    await press(0);
    expect((await state()).tracking).toBe(true);
    await press(2);
    await press(0);
    expect((await state()).watched).toBe(false);
  } else {
    await expect(page.locator('.gp-list')).toContainText('Sign in');
    expect((await state()).watched).toBe(false);
  }
  await press(9);
  await press(9);
  await expect(title).toHaveText('Side menu');
  await expect(items).toHaveText(menu);
  await choose(/^Camera & views$/u);
  await expect(title).toHaveText('Camera & views');
  await expect(items).toHaveCount(5);
  const originalCamera = (await state()).camera;

  if ((await selected.textContent())?.includes('Active')) {
    await press(13);
  }
  await press(0);
  expect((await state()).camera).not.toBe(originalCamera);
  expect((await state()).tracking).toBe(true);
  await press(9);
  await choose(/^Simulation time$/u);
  await press(13);
  await press(13);
  await press(0);
  await press(0);
  expect((await state()).rate).toBe(-1);
  await press(12);
  await press(0);
  expect((await state()).rate).toBe(1);
  await press(9);
  await press(9, 700);
  await expect(page.locator('#kt-gamepad')).toHaveAttribute('data-screen', 'cursor');
  // Move the pointer using the simulated stick and activate a real DOM control.
  await page.evaluate(async () => {
    const axes = navigator.getGamepads()[2]!.axes as number[];
    const pointer = document.querySelector<HTMLElement>('.gp-pointer')!;
    const before = pointer.getBoundingClientRect().x;

    axes[2] = 0.7;
    for (let frame = 0; frame < 6; frame++) {
      // biome-ignore lint/performance/noAwaitInLoops: Sample consecutive animation frames.
      await new Promise(requestAnimationFrame);
    }
    axes[2] = 0;
    const rect = pointer.getBoundingClientRect();

    if (rect.x <= before) {
      throw new Error('The right stick did not move the cursor');
    }
    const button = document.createElement('button');

    button.id = 'test-cursor-button';
    Object.assign(button.style, { position: 'fixed', zIndex: '2147483645', top: `${rect.top}px`, left: `${rect.left}px`, width: '40px', height: '40px' });
    button.onclick = () => button.remove();
    document.body.append(button);
  });
  await expect(page.locator('#test-cursor-button')).toBeVisible();
  await press(0);
  await expect(page.locator('#test-cursor-button')).toHaveCount(0);
  await press(1);
  await expect(page.locator('#kt-gamepad')).toHaveAttribute('data-screen', 'globe');
  await press(3);
  await press(12);
  await expect(selected).toHaveText('ISS');
  await press(0);
  await expect(selected).toContainText('25544');
  await page.evaluate(() => {
    const pad = navigator.getGamepads()[2];

    window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: pad }));
  });
  await expect(page.locator('#kt-gamepad')).toBeHidden();
  await expect(drawer).toBeVisible();
  await press(9);
  await expect(selected).toHaveText('Find satellites');
  expect(errors).toEqual([]);
});

test('Controller satellite groups, isolation and first person', async ({ page }) => {
  const { press, state, title, choose, selected, errors } = await launch(page);

  await press(9);
  await choose(/^Satellite groups$/u);
  await choose(/GPS/iu);
  await expect(title).toContainText('GPS');
  await expect(selected).not.toContainText('No matches');
  await press(0);
  const selection = () =>
    page.evaluate(() => {
      const api = (window as unknown as PadWindow).keepTrack.api;

      return api.getPluginByName('SelectSatManager').selectedSat;
    });
  const first = await selection();

  expect(first).toBeGreaterThanOrEqual(0);
  await press(5);
  expect(await selection()).not.toBe(first);
  await press(4);
  expect(await selection()).toBe(first);
  const group = () => page.evaluate(() => (window as unknown as PadWindow).keepTrack.api.getGroupsManager().selectedGroup?.ids ?? []);

  await press(2);
  await choose(/^Isolate satellite$/u);
  expect(await group()).toEqual([first]);
  await press(1);
  expect(await group()).toEqual([]);
  expect(await selection()).toBe(first);
  const before = (await state()).camera;

  await press(9);
  await choose(/^Camera & views$/u);
  await choose(/^First person/u);
  expect((await state()).camera).toBe(6);
  await press(1);
  expect((await state()).camera).toBe(before);
  expect(await selection()).toBe(first);
  expect(errors).toEqual([]);
});

test('Controller appearance, themes and Earth presets', async ({ page }) => {
  const { press, choose, errors } = await launch(page);
  const look = () =>
    page.evaluate(() => {
      const w = window as unknown as PadWindow;

      return {
        scheme: w.keepTrack.api.getColorSchemeManager().currentColorScheme.id,
        theme: w.settingsManager.theme,
        clouds: w.settingsManager.isDrawCloudsMap,
        bump: w.settingsManager.isDrawBumpMap,
      };
    });
  const before = await look();

  await press(9);
  await choose(/^Colors & appearance$/u);
  await choose(/^Satellite colors$/u);
  await choose(/Country/iu);
  expect((await look()).scheme).toBe('CountryColorScheme');
  await choose(/Restore original colors/u);
  await press(1);
  await choose(/^Interface theme$/u);
  await choose(/contrast/iu);
  expect((await look()).theme).toBe('high-contrast');
  await choose(/night vision/iu);
  expect((await look()).theme).toBe('night-vision');
  await choose(/Restore original theme/u);
  await press(1);
  await choose(/^Earth presets$/u);
  await choose(/Engineering/iu);
  expect(await look()).toMatchObject({ clouds: false, bump: false });
  await press(9);
  await press(9);
  await choose(/^Map layers$/u);
  await choose(/^Clouds.*Off/u);
  expect((await look()).clouds).toBe(true);
  await press(1);
  await choose(/^Colors & appearance$/u);
  await choose(/^Earth presets$/u);
  await choose(/Restore original Earth/u);
  expect(await look()).toEqual(before);
  expect(errors).toEqual([]);
});

test('Controller Explore and observer workflow', async ({ page }) => {
  const { press, choose, title, selected, errors } = await launch(page);
  const body = () => page.evaluate(() => (window as unknown as PadWindow).settingsManager.centerBody);
  const earth = await body();

  await press(9);
  await choose(/^Explore$/u);
  await choose(/Mars/iu);
  expect(await body()).not.toBe(earth);
  await press(1);
  expect(await body()).toBe(earth);
  await press(3);
  await press(12);
  await press(0);
  await press(0);
  await press(9);
  await choose(/^Observer & passes$/u);
  await choose(/^Choose observer$/u);
  await press(0);
  await expect(title).toContainText('Observer');
  await choose(/Next passes/u);
  await expect(title).toContainText('UTC');
  await expect(selected).toHaveText(/No passes|\d{4}-\d{2}-\d{2}/u);
  expect(errors).toEqual([]);
});

test('the LB wheel opens Sensors tools and their panels work from the pad', async ({ page }) => {
  const { press, setPad, errors } = await launch(page);
  const root = page.locator('#kt-gamepad');
  const hint = root.locator('.gp-hint');
  const wheels = root.locator('.gp-wheels');
  const tool = root.locator('.gp-hub').nth(1);
  const SENSORS = [1, 0];
  const aim = async (x: number, y: number) => {
    await setPad(4, true);
    await expect(wheels).toBeVisible();
    await setPad(4, true, [...SENSORS, x, y]);
    await setPad(4, true);
  };

  // Look Angles needs a sensor: it stays in place and says so.
  await aim(1, 0);
  await expect(tool).toContainText('Look Angles');
  await expect(tool).toContainText(/sensor/iu);
  await press(1);
  await expect(wheels).toBeHidden();
  await setPad(4, false);
  await expect(root).toHaveAttribute('data-screen', 'globe');

  await aim(0, -1);
  await setPad(4, false);
  await expect(root).toHaveAttribute('data-screen', 'tool');
  await expect(page.locator('#sensor-list-menu')).toBeVisible();
  await expect(hint).toContainText('Eglin AFB');
  await press(13);
  await expect(hint).not.toContainText('Eglin AFB');
  await press(12);
  await press(0);
  await expect(page.locator('#sensor-selected')).toContainText('Eglin');
  await press(1);
  await expect(root).toHaveAttribute('data-screen', 'globe');

  // With a sensor chosen, Sensor Info opens.
  await aim(0.7, -0.7);
  await setPad(4, false);
  await expect(page.locator('#sensor-info-menu')).toBeVisible();
  await press(1);
  await expect(root).toHaveAttribute('data-screen', 'globe');
  expect(errors).toEqual([]);
});
