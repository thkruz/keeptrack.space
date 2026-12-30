import { expect, test } from '@test/e2e/coverage';
import { isProBuild } from '@test/e2e/keeptrack-fixtures';

type PadWindow = Window & {
  settingsManager: { centerBody: string; isDrawCloudsMap: boolean; isDrawBumpMap: boolean };
  padButton: (button: number, hold: number) => Promise<void>;
  padSet: (button: number, isDown: boolean, axes: number[]) => Promise<void>;
  keepTrack: {
    api: {
      getGroupsManager(): { selectedGroup?: { ids: number[] } };
      getColorSchemeManager(): { currentColorScheme: { id: string } };
      getTimeManager(): { propRate: number; staticOffset: number };
      getMainCamera(): { cameraType: number };
      getPluginByName(name: string): { selectedSat: number };
      getCatalogManager(): { sccNum2Id(scc: string): number };
    };
  };
};

async function launch(page: import('@playwright/test').Page, padId = 'Test pad') {
  test.setTimeout(120000);
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => (['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
  // A rate-limit body is valid JSON, but it must never replace the primary catalog.
  await page.route('**/v4/sats/brief*', (route) => route.fulfill({ status: 429, json: { error: 'Rate limited' }, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#start-app-btn')).toBeVisible({ timeout: 60000 });
  await page.evaluate((id) => {
    const pad = {
      index: 2,
      mapping: 'standard',
      connected: true,
      axes: [0, 0, 0, 0],
      id,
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
  }, padId);
  const press = (key: number, hold = 0) => page.evaluate(([button, ms]) => (window as unknown as PadWindow).padButton(button, ms), [key, hold]);
  const setPad = (button: number, isDown: boolean, axes = [0, 0, 0, 0]) =>
    page.evaluate(([b, down, sticks]) => (window as unknown as PadWindow).padSet(b, down, sticks), [button, isDown, axes] as [number, boolean, number[]]);
  const selected = page.locator('#kt-gamepad .gp-selected');
  const state = () =>
    page.evaluate(() => {
      const w = window as unknown as PadWindow;
      const { api } = w.keepTrack;
      const clock = api.getTimeManager();

      return {
        selected: api.getPluginByName('SelectSatManager').selectedSat,
        iss: api.getCatalogManager().sccNum2Id('25544'),
        camera: api.getMainCamera().cameraType,
        body: w.settingsManager.centerBody,
        group: api.getGroupsManager().selectedGroup?.ids ?? [],
        scheme: api.getColorSchemeManager().currentColorScheme.id,
        clouds: w.settingsManager.isDrawCloudsMap,
        bump: w.settingsManager.isDrawBumpMap,
        rate: clock.propRate,
        offset: clock.staticOffset,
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

  const aim = (slot: number) => [Math.sin((slot * Math.PI) / 4), -Math.cos((slot * Math.PI) / 4)];
  /** Hold LB, point both sticks, let them return to center, let go. */
  const wheel = async (category: number, item: number) => {
    await setPad(4, true);
    await page.waitForTimeout(300);
    await setPad(4, true, [...aim(category), ...aim(item)]);
    await setPad(4, true);
    await setPad(4, false);
  };
  const icons = () => page.locator('#kt-gamepad .gp-hint svg').evaluateAll((all) => all.map((icon) => (icon as SVGElement).dataset.key));

  return { press, setPad, wheel, icons, state, title, items, choose, selected, errors };
}

/** Camera types as the visitor sees them. */
const VIEW = { orbit: 1, follow: 3, ride: 4, eye: 6, stand: 7, fly: 9 };

test('Controller camera views, with the D-pad and with the wheel', async ({ page }) => {
  const { press, wheel, icons, state, errors } = await launch(page);
  const isPro = await isProBuild(page);
  const camera = async () => (await state()).camera;
  const views = [VIEW.follow, VIEW.ride, VIEW.eye, ...(isPro ? [VIEW.stand] : []), VIEW.fly, VIEW.orbit];

  expect(await camera()).toBe(VIEW.orbit);
  for (const view of views) {
    // biome-ignore lint/performance/noAwaitInLoops: Each press starts from the view before it.
    await press(15);
    await expect.poll(camera).toBe(view);
  }
  await wheel(0, 5);
  await expect.poll(camera).toBe(VIEW.fly);
  // Free flight has its own prompts: stick, stick, triggers.
  expect((await icons()).slice(0, 4)).toEqual(['leftStick', 'rightStick', 'lt', 'rt']);
  await press(1);
  await expect.poll(camera).toBe(VIEW.follow);
  await press(1);
  await expect.poll(camera).toBe(VIEW.orbit);
  expect((await state()).selected).toBe(-1);
  expect(errors).toEqual([]);
});

test('Controller satellites, search, groups and planets', async ({ page }) => {
  const { press, wheel, state, title, selected, choose, errors } = await launch(page);

  await wheel(1, 0);
  let now = await state();

  expect(now.selected).toBe(now.iss);
  expect(now.camera).toBe(VIEW.follow);
  await press(5);
  expect((await state()).selected).not.toBe(now.iss);

  await press(3);
  await expect(selected).toHaveText('1');
  // Enter 25544 entirely with D-pad and A.
  for (const button of [15, 0, 15, 15, 15, 0, 0, 14, 0, 0, 3]) {
    // biome-ignore lint/performance/noAwaitInLoops: A controller types one key at a time.
    await press(button);
  }
  await expect(selected).toContainText('ISS');
  await press(0);
  expect((await state()).selected).toBe(now.iss);

  await press(9);
  await choose(/^Groups$/u);
  await expect(title).toHaveText('Groups');
  await choose(/^GPS$/u);
  now = await state();
  expect(now.group.length).toBeGreaterThan(10);
  await press(5);
  now = await state();
  expect(now.group).toContain(now.selected);
  await press(1);
  await press(1);
  expect((await state()).group).toEqual([]);

  // The build under test has the Earth and the Moon only.
  await wheel(2, 1);
  await expect.poll(async () => (await state()).body).toBe('Moon');
  await press(1);
  await expect.poll(async () => (await state()).body).toBe('Earth');
  expect(errors).toEqual([]);
});

test('Controller looks, layers, time and Start over', async ({ page }) => {
  const { press, wheel, state, choose, selected, errors } = await launch(page);
  const { selected: _none, ...before } = await state();

  await wheel(6, 1);
  expect((await state()).scheme).toBe('CountryColorScheme');
  await wheel(4, 3);
  expect(await state()).toMatchObject({ clouds: false, bump: false });
  await press(9);
  await choose(/^Layers$/u);
  await choose(/^Clouds$/u);
  expect((await state()).clouds).toBe(true);
  await expect(selected).toHaveAttribute('data-state', 'On');
  await press(9);

  await press(12);
  expect((await state()).rate).toBe(10);
  await press(8);
  expect((await state()).rate).toBe(0);
  await press(8, 700);
  expect(await state()).toMatchObject({ rate: 1, offset: 0 });
  await press(2);
  expect((await state()).selected).toBeGreaterThanOrEqual(0);

  await press(9);
  await choose(/^Start over$/u);
  await expect.poll(state).toMatchObject({ ...before, selected: -1 });
  expect(errors).toEqual([]);
});

test('Controller mode hides analysis until the mouse moves, and draws the connected pad', async ({ page }) => {
  const { press, title, items, errors } = await launch(page, 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)');
  const root = page.locator('#kt-gamepad');

  await expect(root).toHaveAttribute('data-pad', 'playstation');
  await expect(page.locator('#plugin-drawer')).toBeHidden();
  await expect(page.locator('#status-bar')).toBeHidden();
  await expect(page.locator('#nav-top-right')).toBeHidden();
  await press(9);
  await expect(title).toHaveText('Menu');
  await expect(items).toHaveText(['Find a satellite', 'Cameras', 'Satellites', 'Planets', 'Groups', 'Earth looks', 'Layers', 'Colors', 'Time', 'Wheel opens', 'Start over']);
  await page.mouse.move(300, 300);
  await page.mouse.move(340, 340);
  await expect(root).toBeHidden();
  await expect(page.locator('#nav-top-right')).toBeVisible();
  expect(errors).toEqual([]);
});
