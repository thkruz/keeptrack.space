import { SensorMath } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { WatchlistOverlay } from '@app/plugins/watchlist/watchlist-overlay';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginSmokeSuite, websiteInit } from '@test/generic-tests';
import { SpaceObjectType } from 'ootk';
import { vi } from 'vitest';

const MIN = 60 * 1000;

describe('WatchlistOverlay_class', () => {
  beforeEach(() => {
    setupStandardEnvironment([WatchlistPlugin]);
  });

  standardPluginSmokeSuite(WatchlistOverlay, 'WatchlistOverlay');
});

describe('WatchlistOverlay behavior', () => {
  let plugin: WatchlistOverlay;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const T = WatchlistOverlay as unknown as {
    IMMINENT_MS_: number;
    UPCOMING_MS_: number;
    AWARE_MS_: number;
    DISPLAY_CAP_MS_: number;
    DEPARTED_MS_: number;
  };

  const pass = (sat = defaultSat, offsetMs = 0) => ({ sat, time: new Date(Date.now() + offsetMs) });

  beforeEach(() => {
    setupStandardEnvironment([WatchlistPlugin, SelectSatManager]);
    plugin = new WatchlistOverlay();
    websiteInit(plugin);
    // The overlay content element is created on ui-wrapper; ensure it exists.
    if (!getEl('info-overlay-content', true)) {
      document.body.insertAdjacentHTML('beforeend', '<div id="info-overlay-content"></div>');
    }
    ServiceLocator.getDotsManager().inViewData = new Int8Array(100) as never;
    // openOverlayMenu_ reads currentSensors[0].id synchronously in its guard.
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor] as never;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('classifyTier_', () => {
    it('returns active when in FOV and imminent', () => {
      expect(p().classifyTier_(T.IMMINENT_MS_ - 1, 1)).toBe('wl-tier-active');
    });

    it.each([
      ['imminent', T.IMMINENT_MS_ - 1, 'wl-tier-imminent'],
      ['upcoming', T.IMMINENT_MS_ + 1, 'wl-tier-upcoming'],
      ['aware', T.UPCOMING_MS_ + 1, 'wl-tier-aware'],
      ['background', T.AWARE_MS_ + 1, 'wl-tier-background'],
    ])('classifies a future pass as %s', (_label, delta, expected) => {
      expect(p().classifyTier_(delta, 0)).toBe(expected);
    });

    it('returns null beyond the 60-minute display cap', () => {
      expect(p().classifyTier_(T.DISPLAY_CAP_MS_ + 1, 0)).toBeNull();
    });

    it('classifies a recent past pass as departed and an old one as null', () => {
      expect(p().classifyTier_(-(T.DEPARTED_MS_ - 1), 0)).toBe('wl-tier-departed');
      expect(p().classifyTier_(-(T.DEPARTED_MS_ + 1), 0)).toBeNull();
    });
  });

  describe('formatPassTime_', () => {
    const now = Date.now();

    it('shows a leave-FOV countdown for active passes with an exit time', () => {
      const out = p().formatPassTime_(new Date(now), now, 'wl-tier-active', new Date(now + 90 * 1000));

      expect(out).toContain('T-1:30');
    });

    it('shows an entry countdown for imminent passes', () => {
      const out = p().formatPassTime_(new Date(now + 2 * MIN), now, 'wl-tier-imminent');

      expect(out).toContain('T-2:00');
    });

    it('shows an "ago" suffix for departed passes', () => {
      const out = p().formatPassTime_(new Date(now - 3 * MIN), now, 'wl-tier-departed');

      expect(out).toContain('+3m ago');
    });

    it('shows a plain clock for upcoming passes', () => {
      const out = p().formatPassTime_(new Date(now + 20 * MIN), now, 'wl-tier-upcoming');

      expect(out).toMatch(/\d{1,2}:\d{2}/u);
    });
  });

  describe('per-list color dot', () => {
    it('prefixes entries with a colored dot when the watchlist has a list color', () => {
      vi.spyOn(p().watchlistPlugin_, 'getListColor').mockReturnValue('#2ecc71');
      p().nextPassArray_ = [pass(defaultSat, 2 * MIN)];
      p().isMenuButtonActive = true;

      p().updateNextPassOverlay_(true);

      const html = getEl('info-overlay-content')!.innerHTML;

      expect(html).toContain('wl-list-dot');
      expect(html).toContain('background:#2ecc71');
    });

    it('renders no dot when no list color is set (OSS default)', () => {
      p().nextPassArray_ = [pass(defaultSat, 2 * MIN)];
      p().isMenuButtonActive = true;

      p().updateNextPassOverlay_(true);

      expect(getEl('info-overlay-content')!.innerHTML).not.toContain('wl-list-dot');
    });
  });

  describe('updateNextPassOverlay_', () => {
    it('renders bucketed entries with group headers', () => {
      // Two different tiers so headers are shown.
      p().nextPassArray_ = [pass(defaultSat, 2 * MIN), pass(defaultSat, 20 * MIN)];
      p().isMenuButtonActive = true;

      p().updateNextPassOverlay_(true);

      const html = getEl('info-overlay-content')!.innerHTML;

      expect(html).toContain('wl-entry');
      expect(html).toContain('wl-group-header');
    });

    it('shows a no-passes message when nothing is within the window', () => {
      // A pass far in the future is filtered out (beyond the 60-min cap).
      p().nextPassArray_ = [pass(defaultSat, 5 * 60 * MIN)];
      p().isMenuButtonActive = true;

      p().updateNextPassOverlay_(true);

      expect(getEl('info-overlay-content')!.innerHTML).toContain('No passes within 60 minutes');
    });

    it('returns early when there are no passes and the menu is closed', () => {
      p().nextPassArray_ = [];
      p().isMenuButtonActive = false;

      expect(() => p().updateNextPassOverlay_()).not.toThrow();
    });

    it('rotates departed entries when there are more than the visible cap', () => {
      // 7 recently-departed passes (> DEPARTED_MAX_VISIBLE_ of 5).
      p().nextPassArray_ = Array.from({ length: 7 }, (_, i) => pass(defaultSat, -(i * 1000 + 1000)));
      p().isMenuButtonActive = true;

      p().updateNextPassOverlay_(true);

      // Only 5 of the 7 departed entries render at once (the rest rotate in).
      expect(getEl('info-overlay-content')!.querySelectorAll('.wl-entry').length).toBe(5);
    });
  });

  describe('several selected sensors', () => {
    const makeSensor = (shortName: string, maxEl: number) =>
      Object.assign(Object.create(Object.getPrototypeOf(defaultSensor)), defaultSensor, { objName: shortName, shortName, uiName: undefined, fovParams: undefined, maxEl });
    // One face sees everything above the horizon and below, the other sees nothing
    const seesIt = () => Object.assign(makeSensor('SEES', 90), { minAz: 0, maxAz: 360, minEl: -90, minRng: 0, maxRng: 1e9 });
    const seesNothing = () => Object.assign(makeSensor('<b>BLIND', 90), { minAz: 0, maxAz: 360, minEl: 90, minRng: 1, maxRng: 2 });
    const rows = () => [...document.querySelectorAll('#info-overlay-content .wl-entry')];

    it('names the sensor of each pass, and judges "in view" by that sensor', () => {
      const [a, b] = [seesIt(), seesNothing()];

      ServiceLocator.getSensorManager().currentSensors = [a, b] as never;
      ServiceLocator.getDotsManager().inViewData = new Int8Array(100).fill(1) as never;
      const time = new Date(ServiceLocator.getTimeManager().simulationTimeObj.getTime() + MIN);

      p().nextPassArray_ = [
        { sat: defaultSat, time, sensor: a },
        { sat: defaultSat, time, sensor: b },
      ];
      p().updateNextPassOverlay_(true);

      expect(rows().map((r) => [r.querySelector('.wl-sensor')?.textContent, r.classList.contains('wl-tier-active')])).toEqual([
        ['SEES', true],
        ['<b>BLIND', false],
      ]);
    });

    it('does not call a satellite in shadow "in view" of an optical sensor', () => {
      const optical = Object.assign(seesIt(), { objName: 'SCOPE', shortName: 'SCOPE', type: SpaceObjectType.OPTICAL });
      const time = new Date(ServiceLocator.getTimeManager().simulationTimeObj.getTime() + MIN);
      const lighting = vi.spyOn(SensorMath, 'getLightingState').mockReturnValue({ sunlit: false, siteDark: true, sunElDeg: -30 });
      const active = () => rows().map((r) => [r.querySelector('.wl-sensor')?.textContent, r.classList.contains('wl-tier-active')]);

      ServiceLocator.getSensorManager().currentSensors = [seesIt(), optical] as never;
      p().nextPassArray_ = [
        { sat: defaultSat, time, sensor: seesIt() },
        { sat: defaultSat, time, sensor: optical },
      ];
      p().updateNextPassOverlay_(true);
      expect(active()).toEqual([
        ['SEES', true],
        ['SCOPE', false],
      ]);

      lighting.mockReturnValue({ sunlit: true, siteDark: true, sunElDeg: -30 });
      p().updateNextPassOverlay_(true);
      expect(active()).toEqual([
        ['SEES', true],
        ['SCOPE', true],
      ]);
    });

    it('shows no sensor name when only one sensor is selected', () => {
      p().nextPassArray_ = [{ ...pass(defaultSat, MIN), time: new Date(ServiceLocator.getTimeManager().simulationTimeObj.getTime() + MIN), sensor: defaultSensor }];
      p().updateNextPassOverlay_(true);

      expect(rows()).toHaveLength(1);
      expect(rows()[0].querySelector('.wl-sensor')).toBeNull();
    });

    it('searches again when a sensor other than the first changes', () => {
      const [a, b] = [seesIt(), seesNothing()];
      const refresh = vi.spyOn(p(), 'updateNextPassOverlay_').mockImplementation(() => undefined);
      const calc = vi.spyOn(SensorMath, 'nextpassList').mockReturnValue([]);

      p().nextPassArray_ = [pass()];
      p().lastSimTimeWhenCalc_ = ServiceLocator.getTimeManager().simulationTimeObj.getTime();
      p().lastSensorKey_ = SensorMath.selectionKey([a]);
      p().watchlistPlugin_.isWatchlistChanged = false;
      ServiceLocator.getSensorManager().currentSensors = [a] as never;
      p().openOverlayMenu_();
      expect(refresh).toHaveBeenCalledTimes(1);

      ServiceLocator.getSensorManager().currentSensors = [a, b] as never;
      vi.useFakeTimers();
      p().openOverlayMenu_();
      vi.advanceTimersByTime(500);
      vi.useRealTimers();
      expect(calc).toHaveBeenCalledTimes(1);
    });

    it('keeps the end of view of each sensor apart', () => {
      const [a, b] = [seesIt(), seesNothing()];
      const now = Date.now();

      expect(p().computeExitTime_(defaultSat, now, a)).toBeNull();
      expect(p().computeExitTime_(defaultSat, now, b)?.getTime()).toBe(now);
    });

    it('looks for the end of view again when the known one has passed', () => {
      const b = seesNothing();
      const now = Date.now();

      p().computeExitTime_(defaultSat, now, b);
      expect(
        p()
          .computeExitTime_(defaultSat, now + MIN, b)
          ?.getTime()
      ).toBe(now + MIN);
    });

    it('marks only one of several contacts with the same sensor as active', () => {
      const a = seesIt();
      const now = ServiceLocator.getTimeManager().simulationTimeObj.getTime();
      const contacts = (...minutes: number[]) => minutes.map((m) => ({ ...pass(defaultSat, m * MIN), time: new Date(now + m * MIN), sensor: a }));
      const activeOf = (list: { time: Date }[]) => [...(WatchlistOverlay as any).currentContacts_(list, now)].map(({ time }: { time: Date }) => (time.getTime() - now) / MIN);

      expect(activeOf(contacts(-1, 3))).toEqual([-1]);
      expect(activeOf(contacts(-6, -1, 4))).toEqual([-1]);
      expect(activeOf(contacts(4, 2))).toEqual([2]);

      ServiceLocator.getSensorManager().currentSensors = [a, seesNothing()] as never;
      p().nextPassArray_ = contacts(-1, 3);
      p().updateNextPassOverlay_(true);
      expect(rows().filter((row: Element) => row.classList.contains('wl-tier-active'))).toHaveLength(1);
    });
  });

  describe('lifecycle + misc', () => {
    it('computeExitTime_ returns a Date or null and caches the result', () => {
      ServiceLocator.getSensorManager().currentSensors = [defaultSensor] as never;
      const now = Date.now(); // One reading: an end that has passed, even by a millisecond, is searched for again
      const first = p().computeExitTime_(defaultSat, now);
      const cached = p().computeExitTime_(defaultSat, now);

      expect(first === null || first instanceof Date).toBe(true);
      expect(cached).toBe(first);
    });

    it('onWatchlistUpdated_ disables the icon for an empty list', () => {
      const disable = vi.spyOn(plugin, 'setBottomIconToDisabled').mockImplementation(() => undefined);

      p().onWatchlistUpdated_([]);

      expect(disable).toHaveBeenCalled();
    });

    it('keeps the icon disabled when a sensor is chosen while the watchlist is empty', () => {
      vi.spyOn(plugin as any, 'requirePlugin_').mockReturnValue({ watchlistList: [] });
      plugin.isIconDisabled = true;

      EventBus.getInstance().emit(EventBusEvent.setSensor, defaultSensor, 1);

      expect(plugin.isIconDisabled).toBe(true);
    });

    it('enables the icon when a sensor is chosen and the watchlist has satellites', () => {
      vi.spyOn(plugin as any, 'requirePlugin_').mockReturnValue({ watchlistList: [{ id: 1, inView: false }] });
      plugin.isIconDisabled = true;

      EventBus.getInstance().emit(EventBusEvent.setSensor, defaultSensor, 1);

      expect(plugin.isIconDisabled).toBe(false);
    });

    it('getCommandPaletteCommands exposes an open command', () => {
      const cmds = plugin.getCommandPaletteCommands();

      expect(cmds[0].id).toBe('WatchlistOverlay.open');
      expect(() => cmds[0].callback()).not.toThrow();
    });

    it('start/stop recalc timer toggles the interval handle', () => {
      p().startRecalcTimer_();
      expect(p().recalcTimer_).not.toBeNull();

      p().stopRecalcTimer_();
      expect(p().recalcTimer_).toBeNull();
    });

    it('updateLoop runs without throwing', () => {
      expect(() => plugin.updateLoop()).not.toThrow();
    });
  });
});
