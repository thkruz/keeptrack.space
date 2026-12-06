import { FocusTarget } from '@app/engine/core/focus-target';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { KeepTrack } from '@app/keeptrack';
import * as appInstance from '@app/keeptrack-instance';
import { localesReady } from '@app/locales/locales';
import i18next from 'i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { darkClouds } from '../darkClouds';
import { starTalk } from '../startalk';
import { buildTimeMachineOverlay } from '../time-machine-overlay';

beforeAll(() => localesReady);

type Fakes = ReturnType<typeof installFakes>;

const installFakes = () => {
  document.body.innerHTML = '<div id="nav-footer"></div><div id="logo-primary"></div>';
  const tm = { isTimeMachineRunning: false, historyOfSatellitesRunCount: 0, historyOfSatellitesPlay: vi.fn() };
  const camera = {
    state: { mouseX: 3, mouseY: 4, camPitch: 0, camYaw: 0, zoomTarget: 0, isAutoPitchYawToTarget: true } as Record<string, unknown>,
    autoRotate: vi.fn(),
    camSnap: vi.fn(),
  };
  const ui = { dismissAllToasts: vi.fn() };
  const groups = { createGroup: vi.fn(() => ({ id: 'all' })), selectGroup: vi.fn() };
  const colors = { calculateColorBuffers: vi.fn() };
  const selectSat = vi.fn();
  const timeManager = { simulationTimeObj: new Date('2025-01-01T00:00:00Z'), setSelectedDate: vi.fn() };

  vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(ui as never);
  vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
  vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue(groups as never);
  vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(colors as never);
  vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(timeManager as never);
  vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue({ tempTransColor: [9, 9, 9, 9] } as never);
  vi.spyOn(PluginRegistry, 'getPluginById').mockImplementation(((id: string) => (id === 'TimeMachine' ? tm : { selectSat })) as never);
  vi.spyOn(FocusTarget.getInstance(), 'requestSelect').mockImplementation(((...args: unknown[]) => selectSat(...args)) as never);
  const root = document.createElement('div');

  document.body.appendChild(root);

  vi.spyOn(appInstance, 'currentKeepTrack', 'get').mockReturnValue({ containerRoot: root } as KeepTrack);

  return { tm, camera, ui, groups, colors, selectSat, timeManager, root };
};

const makeSettings = () =>
  ({
    disableAllPlugins: vi.fn(),
    plugins: {} as Record<string, unknown>,
    colors: {} as Record<string, unknown>,
    satShader: {} as Record<string, unknown>,
    lastInteractionTime: 0,
  }) as never as Record<string, any>;

describe('buildTimeMachineOverlay', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('puts the year after the words for non-Chinese languages', () => {
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('en');
    const out = buildTimeMachineOverlay('99', 'red', 'blue');

    expect(out.inYear.endsWith('1999')).toBe(true);
    expect(out.html.endsWith(out.inYear)).toBe(true);
    expect(out.html).toContain('color: red;');
    expect(out.html).toContain('color: blue;');
  });

  it('puts the year first for Chinese', () => {
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('zh');
    const out = buildTimeMachineOverlay('05', 'red', 'blue');

    expect(out.inYear.startsWith('2005')).toBe(true);
    expect(out.html.startsWith(out.inYear)).toBe(true);
  });
});

describe.each([
  ['darkClouds', darkClouds],
  ['starTalk', starTalk],
])('%s preset', (_name, preset) => {
  let fakes: Fakes;
  let settings: Record<string, any>;

  beforeEach(() => {
    vi.useFakeTimers();
    fakes = installFakes();
    settings = makeSettings();
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('en');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('configures settings and disables plugins', () => {
    preset(settings as never);

    expect(settings.disableAllPlugins).toHaveBeenCalled();
    expect(settings.plugins.TimeMachine).toEqual({ enabled: true });
    expect(settings.plugins.TopMenu).toEqual({ enabled: false });
    expect(settings.maxOrbitsDisplayed).toBe(200000);
    expect(settings.colors.payload).toEqual([0.2, 1.0, 0.0, 0.5]);
    expect(typeof settings.timeMachineString).toBe('function');
    expect(typeof settings.onLoadCb).toBe('function');
  });

  it('timeMachineString dismisses toasts and writes the overlay for 20xx and 19xx', () => {
    preset(settings as never);
    document.body.insertAdjacentHTML('beforeend', '<div id="textOverlay"></div>');

    expect(settings.timeMachineString('05')).toContain('2005');
    vi.advanceTimersByTime(5);
    expect(fakes.ui.dismissAllToasts).toHaveBeenCalledTimes(1);
    expect(document.getElementById('textOverlay')!.innerHTML).toContain('2005');
    expect(settings.timeMachineString('80')).toContain('1980');
  });

  it('timeMachineString writes the year first for Chinese', () => {
    preset(settings as never);
    document.body.insertAdjacentHTML('beforeend', '<div id="textOverlay"></div>');
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('zh');

    const result = settings.timeMachineString('12');

    vi.advanceTimersByTime(5);
    expect(result.startsWith('2012')).toBe(true);
    expect(document.getElementById('textOverlay')!.innerHTML.startsWith('2012')).toBe(true);
  });

  it('onLoadCb builds the overlay, starts the time machine and reacts to user activity', () => {
    preset(settings as never);
    settings.onLoadCb();

    expect(fakes.root.querySelector('#textOverlay')).not.toBeNull();
    expect(document.head.innerHTML).toContain('.toast-container');
    expect(settings.isDisableSelectSat).toBe(true);
    expect(settings.loopTimeMachine).toBe(true);
    expect(fakes.groups.selectGroup).toHaveBeenCalledTimes(1);

    // after the buffer delay the time machine starts
    vi.advanceTimersByTime(10000);
    expect(fakes.selectSat).toHaveBeenCalledWith(-1);
    vi.advanceTimersByTime(1000);
    expect(fakes.tm.historyOfSatellitesPlay).toHaveBeenCalledTimes(1);
    expect(fakes.camera.autoRotate).toHaveBeenCalledWith(true);
    expect(fakes.camera.state.isAutoPitchYawToTarget).toBe(false);

    // idle and not running -> restart
    settings.lastInteractionTime = 0;
    fakes.tm.isTimeMachineRunning = false;
    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(200);
    expect(fakes.tm.historyOfSatellitesPlay.mock.calls.length).toBeGreaterThan(1);

    // idle, running, finished -> delayed restart
    const before = fakes.tm.historyOfSatellitesPlay.mock.calls.length;

    fakes.tm.isTimeMachineRunning = true;
    fakes.tm.historyOfSatellitesRunCount = 70;
    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(settings.timeMachineDelay + 200);
    expect(fakes.tm.historyOfSatellitesPlay.mock.calls.length).toBeGreaterThan(before);

    // idle, running, not finished -> nothing new
    fakes.tm.historyOfSatellitesRunCount = 1;

    // recent interaction while running -> stop and reset colors
    settings.lastInteractionTime = Date.now();
    fakes.tm.isTimeMachineRunning = true;
    vi.advanceTimersByTime(1000);
    expect(fakes.tm.isTimeMachineRunning).toBe(false);
    expect(settings.colors.transparent).toEqual([9, 9, 9, 9]);
    expect(fakes.colors.calculateColorBuffers).toHaveBeenCalledWith(true);
    vi.advanceTimersByTime(1);
    expect(document.getElementById('textOverlay')!.innerHTML.length).toBeGreaterThan(0);

    // recent interaction while not running -> nothing
    settings.lastInteractionTime = Date.now();
    const calls = fakes.colors.calculateColorBuffers.mock.calls.length;

    vi.advanceTimersByTime(1000);
    expect(fakes.colors.calculateColorBuffers.mock.calls.length).toBe(calls);
  });
});

describe('darkClouds specifics', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('hides the primary logo when KeepTrack is ready and points the camera at the default view', () => {
    vi.useFakeTimers();
    const fakes = installFakes();
    const settings = makeSettings();

    darkClouds(settings as never);
    EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);
    expect(document.getElementById('logo-primary')!.style.display).toBe('none');

    settings.onLoadCb();
    vi.advanceTimersByTime(10000);
    expect(fakes.camera.state.zoomTarget).toBe(0.8);
    expect(fakes.camera.state.screenDragPoint).toEqual([3, 4]);
  });
});
