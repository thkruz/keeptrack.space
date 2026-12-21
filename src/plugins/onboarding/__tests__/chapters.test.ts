import { sensors } from '@app/app/data/catalogs/sensors';
import { SatSelection } from '@app/app/ui/sat-selection';
import { FocusTarget } from '@app/engine/core/focus-target';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { settingsManager } from '@app/settings/settings';
import { provideCapabilityForTest as provideCapability } from '@keeptrack/plugin-api/testing';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analysisChapter } from '../chapters/chapter-analysis';
import { sensorsChapter } from '../chapters/chapter-sensors';
import { timeChapter } from '../chapters/chapter-time';
import { visualizationChapter } from '../chapters/chapter-visualization';
import { watchlistChapter } from '../chapters/chapter-watchlist';
import type { TourStep } from '../tour-engine';

const PLUGIN_IDS = [
  'FindSatPlugin',
  'FilterMenuPlugin',
  'PolarPlotPlugin',
  'DopsPlugin',
  'Breakup',
  'SensorListPlugin',
  'SensorFov',
  'SensorInfoPlugin',
  'CustomSensorPlugin',
  'MultiSensorLookAnglesPlugin',
  'ScenarioManagementMenu',
  'ColorMenu',
  'FlatMapView',
  'PolarView',
  'NightToggle',
  'Screenshot',
  'ShareMenuPlugin',
  'WatchlistPlugin',
  'WatchlistOverlay',
  'LookAnglesPlugin',
  'BestPassPlugin',
  'SensorTimeline',
];

const mountDom = (): void => {
  const drawer = document.createElement('div');
  const footer = document.createElement('div');

  drawer.id = 'drawer-content';
  footer.id = 'drawer-utility-footer';
  for (const id of PLUGIN_IDS) {
    drawer.insertAdjacentHTML('beforeend', `<div class="drawer-item" data-plugin-id="${id}-icon"></div>`);
    footer.insertAdjacentHTML('beforeend', `<div class="drawer-utility-icon" data-plugin-id="${id}-icon"></div>`);
    document.body.insertAdjacentHTML('beforeend', `<div id="${id}-menu" style="display:block"></div>`);
  }
  document.body.append(drawer, footer);
  for (const id of ['keeptrack-canvas', 'datetime', 'search-holder', 'time-slider-container']) {
    document.body.insertAdjacentHTML('beforeend', `<div id="${id}" style="display:block"></div>`);
  }
};

const registerStubs = (): void => {
  for (const id of PLUGIN_IDS) {
    PluginRegistry.addPlugin({
      id,
      bottomIconElementName: `${id}-icon`,
      sideMenuElementName: `${id}-menu`,
      isMenuButtonActive: false,
      isLoginRequired: false,
    } as unknown as KeepTrackPlugin);
  }
};

const stepById = (steps: TourStep[], id: string): TourStep => steps.find((s) => s.id === id) as TourStep;

describe('onboarding chapters', () => {
  const sensorManager = {
    clearSecondarySensors: vi.fn(),
    setSensor: vi.fn(),
    addSecondarySensor: vi.fn(),
    isSensorSelected: vi.fn(() => false),
  };
  const timeManager = { changePropRate: vi.fn(), changeStaticOffset: vi.fn(), changeSimulationTime: vi.fn(), staticOffset: 1000 };
  const catalog = { getSats: () => [{ id: 1, sccNum: '1' }], numSatellites: 1, sccNum2Id: () => 7 };

  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    vi.spyOn(SatSelection.getInstance(), 'select').mockImplementation(() => undefined);
    settingsManager.isDisableLoginGate = false;
    document.body.innerHTML = '';
    mountDom();
    registerStubs();
    for (const fn of Object.values(sensorManager)) {
      (fn as ReturnType<typeof vi.fn>).mockClear();
    }
    sensorManager.isSensorSelected.mockReturnValue(false);
    timeManager.changePropRate.mockClear();
    timeManager.changeStaticOffset.mockClear();
    timeManager.changeSimulationTime.mockClear();
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(sensorManager as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue(timeManager as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ pluginDrawer: { open: vi.fn() }, bottomIconPress: vi.fn() } as never);
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('every chapter step', () => {
    const chapters = [analysisChapter, sensorsChapter, timeChapter, visualizationChapter, watchlistChapter];

    it.each(chapters.map((c) => [c.id, c] as const))('%s: steps are available, anchored and enterable with all plugins present', (_id, chapter) => {
      const steps = chapter.buildSteps(null);

      expect(steps.length).toBeGreaterThanOrEqual(5);
      for (const s of steps) {
        expect(s.title.length, s.id).toBeGreaterThan(0);
        expect(s.isAvailable?.() ?? true, s.id).toBe(true);
        expect(s.target?.() ?? document.body, s.id).toBeInstanceOf(HTMLElement);
        s.beforeEnter?.();
        s.afterExit?.();
      }
      expect(chapter.isAvailable?.() ?? true).toBe(true);
    });

    it.each(chapters.map((c) => [c.id, c] as const))('%s: steps self-skip when their plugins are missing', (_id, chapter) => {
      PluginRegistry.unregisterAllPlugins();
      const steps = chapter.buildSteps(null).filter((s) => s.kind === 'coachmark' && s.isAvailable);

      expect(steps.length).toBeGreaterThan(0);
      const unavailable = steps.filter((s) => s.isAvailable?.() === false);

      expect(unavailable.length).toBeGreaterThan(0);
    });
  });

  describe('analysis chapter', () => {
    it('search predicate requires results and polar plot picks a sat and sensor', () => {
      const steps = analysisChapter.buildSteps(null);

      expect(stepById(steps, 'a1-advanced-search').advanceOn?.predicate?.('q', 2)).toBe(true);
      expect(stepById(steps, 'a1-advanced-search').advanceOn?.predicate?.('q', 0)).toBe(false);
      const select = vi.fn();

      mockSelection({ selectedSat: -1, selectSat: select });
      stepById(steps, 'a3-polar-plot').beforeEnter?.();
      expect(select).toHaveBeenCalledWith(7);
      expect(sensorManager.setSensor).toHaveBeenCalledWith(sensors.CODSFS);
    });

    it('polar plot leaves an existing selection and sensor alone', () => {
      const select = vi.fn();

      mockSelection({ selectedSat: 3, selectSat: select });
      sensorManager.isSensorSelected.mockReturnValue(true);
      analysisChapter
        .buildSteps(null)
        .find((s) => s.id === 'a3-polar-plot')
        ?.beforeEnter?.();
      expect(select).not.toHaveBeenCalled();
      expect(sensorManager.setSensor).not.toHaveBeenCalled();
    });

    it('swaps the DOPS step for a teaser when the plugin is login-gated', () => {
      PluginRegistry.unregisterAllPlugins();
      PluginRegistry.addPlugin({ id: 'DopsPlugin', isLoginRequired: true, bottomIconElementName: 'DopsPlugin-icon' } as unknown as KeepTrackPlugin);
      const ids = analysisChapter.buildSteps(null).map((s) => s.id);

      expect(ids).not.toContain('a4-dops');
      expect(ids).toHaveLength(5);
    });
  });

  describe('sensors chapter', () => {
    it('s2 accepts any real sensor and Do it for me selects the demo radar', () => {
      const s2 = stepById(sensorsChapter.buildSteps(null), 's2-select-sensor');

      expect(s2.advanceOn?.predicate?.(null)).toBe(false);
      expect(s2.advanceOn?.predicate?.({ objName: 'x' })).toBe(true);
      s2.actionButton?.action();
      expect(sensorManager.clearSecondarySensors).toHaveBeenCalled();
      expect(sensorManager.setSensor).toHaveBeenCalledWith(sensors.CODSFS);
    });

    it('s6 recognises custom sensors and places a demo observer', () => {
      const s6 = stepById(sensorsChapter.buildSteps(null), 's6-custom-sensor');

      expect(s6.advanceOn?.predicate?.({ objName: 'Custom Sensor 1' })).toBe(true);
      expect(s6.advanceOn?.predicate?.({ objName: 'Eglin' })).toBe(false);
      expect(s6.advanceOn?.predicate?.(null)).toBe(false);
      s6.actionButton?.action();
      expect(sensorManager.addSecondarySensor).toHaveBeenCalledTimes(1);
      const [sensor, isPrimary] = sensorManager.addSecondarySensor.mock.calls[0] as unknown as [{ lat: number }, boolean];

      expect(isPrimary).toBe(true);
      expect(sensor.lat).toBeCloseTo(38.9, 3);
    });

    it('s4 needs the footer icon and pins the footer open while shown', () => {
      const s4 = stepById(sensorsChapter.buildSteps(null), 's4-fov-layer');
      const footer = document.getElementById('drawer-utility-footer') as HTMLElement;

      s4.beforeEnter?.();
      expect(footer.classList.contains('expanded')).toBe(true);
      s4.afterExit?.();
      expect(footer.classList.contains('expanded')).toBe(false);
      footer.innerHTML = '';
      expect(s4.isAvailable?.()).toBe(false);
    });

    it('s7 selects the ISS only when nothing is selected', () => {
      const select = vi.fn();

      mockSelection({ selectedSat: -1, selectSat: select });
      const s7 = stepById(sensorsChapter.buildSteps(null), 's7-multi-look-angles');

      s7.beforeEnter?.();
      expect(select).toHaveBeenCalledTimes(1);
      FocusTarget.getInstance().setPrimaryId(4);
      s7.beforeEnter?.();
      expect(select).toHaveBeenCalledTimes(1);
    });

    it('s2 falls back to the drawer row when the menu is hidden', () => {
      const s2 = stepById(sensorsChapter.buildSteps(null), 's2-select-sensor');
      const menu = document.getElementById('SensorListPlugin-menu') as HTMLElement;

      expect(s2.target?.()).toBe(menu);
      menu.style.display = 'none';
      expect((s2.target?.() as HTMLElement | null)?.classList.contains('drawer-item')).toBe(true);
    });
  });

  describe('time chapter', () => {
    it('t2 anchors to the VCR group when visible, else the clock', () => {
      const t2 = stepById(timeChapter.buildSteps(null), 't2-pause-rewind');
      const clock = document.getElementById('datetime');

      expect(t2.target?.()).toBe(clock);
      const vcr = document.createElement('div');
      const btn = document.createElement('button');

      btn.id = 'vcr-play-pause-btn';
      vcr.appendChild(btn);
      document.body.appendChild(vcr);
      expect(t2.target?.()).toBe(vcr);
      vcr.style.display = 'none';
      expect(t2.target?.()).toBe(clock);
    });

    it('rate predicates and Do it for me actions drive the time manager', () => {
      const steps = timeChapter.buildSteps(null);
      const t1 = stepById(steps, 't1-speed-up');
      const t2 = stepById(steps, 't2-pause-rewind');

      expect(t1.advanceOn?.predicate?.(10)).toBe(true);
      expect(t1.advanceOn?.predicate?.(1)).toBe(false);
      expect(t2.advanceOn?.predicate?.(0)).toBe(true);
      expect(t2.advanceOn?.predicate?.(1)).toBe(false);
      t1.actionButton?.action();
      expect(timeManager.changePropRate).toHaveBeenLastCalledWith(10, true);
      t2.actionButton?.action();
      expect(timeManager.changePropRate).toHaveBeenLastCalledWith(0, true);
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      stepById(steps, 't3-jump-to-moment').actionButton?.action();
      // One hour past the current simulation time (wall clock plus the 1000 ms offset), through the jumpToTime command
      expect(timeManager.changeSimulationTime).toHaveBeenLastCalledWith(1_700_000_000_000 + 1000 + 3_600_000);
      stepById(steps, 't6-back-to-now').actionButton?.action();
      expect(timeManager.changeStaticOffset).toHaveBeenLastCalledWith(0);
      expect(timeManager.changePropRate).toHaveBeenLastCalledWith(1, true);
    });

    it('t4 is available only while the slider is visible', () => {
      const t4 = stepById(timeChapter.buildSteps(null), 't4-time-slider');

      expect(t4.isAvailable?.()).toBe(true);
      (document.getElementById('time-slider-container') as HTMLElement).style.display = 'none';
      expect(t4.isAvailable?.()).toBe(false);
    });
  });

  describe('visualization chapter', () => {
    it('the flat map Do it for me emits the plugin icon click', () => {
      const press = vi.spyOn(ServiceLocator.getUiManager(), 'bottomIconPress').mockImplementation(() => undefined);
      const v2 = stepById(visualizationChapter.buildSteps(null), 'v2-flat-map');

      v2.actionButton?.action();
      expect(press).toHaveBeenCalledWith({ id: 'FlatMapView-icon' });
    });

    it('the flat map Do it for me is silent when the plugin is missing', () => {
      const v2 = stepById(visualizationChapter.buildSteps(null), 'v2-flat-map');

      PluginRegistry.unregisterAllPlugins();
      const emit = vi.spyOn(ServiceLocator.getUiManager(), 'bottomIconPress').mockImplementation(() => undefined);

      v2.actionButton?.action();
      expect(emit).not.toHaveBeenCalled();
    });
  });

  describe('watchlist chapter', () => {
    const w2 = () => stepById(watchlistChapter.buildSteps(null), 'w2-add-watchlist');

    it('adds the current selection to the watchlist', () => {
      const addSat = vi.fn();
      const select = vi.fn();

      PluginRegistry.unregisterAllPlugins();
      PluginRegistry.addPlugin({ id: 'WatchlistProPlugin', addSat } as unknown as KeepTrackPlugin);
      provideCapability('WatchlistProPlugin', 'watchlist', { addSat });
      mockSelection({ selectedSat: 12, selectSat: select });
      w2().actionButton?.action();
      expect(select).not.toHaveBeenCalled();
      expect(addSat).toHaveBeenCalledWith(12);
    });

    it('selects the ISS first when nothing is selected, but skips adding if still unselected', () => {
      const addSat = vi.fn();
      const select = vi.fn();

      PluginRegistry.unregisterAllPlugins();
      PluginRegistry.addPlugin({ id: 'WatchlistProPlugin', addSat } as unknown as KeepTrackPlugin);
      provideCapability('WatchlistProPlugin', 'watchlist', { addSat });
      mockSelection({ selectedSat: -1, selectSat: select });
      w2().actionButton?.action();
      expect(select).toHaveBeenCalledWith(7);
      expect(addSat).not.toHaveBeenCalled();
    });

    it('tolerates a missing watchlist plugin or selection manager', () => {
      const select = vi.fn();

      mockSelection({ selectedSat: 3, selectSat: select });
      PluginRegistry.unregisterAllPlugins();
      expect(() => w2().actionButton?.action()).not.toThrow();
      expect(select).not.toHaveBeenCalled();
    });

    it('adds the ISS after selecting it for the user', () => {
      const addSat = vi.fn();
      const selectSat = vi.fn((id: number) => FocusTarget.getInstance().setPrimaryId(id));

      PluginRegistry.unregisterAllPlugins();
      PluginRegistry.addPlugin({ id: 'WatchlistPlugin', addSat } as unknown as KeepTrackPlugin);
      provideCapability('WatchlistPlugin', 'watchlist', { addSat });
      mockSelection({ selectedSat: -1, selectSat });
      w2().actionButton?.action();
      expect(selectSat).toHaveBeenCalledWith(7);
      expect(addSat).toHaveBeenCalledWith(7);
    });

    it('does nothing without an addSat hook', () => {
      PluginRegistry.unregisterAllPlugins();
      PluginRegistry.addPlugin({ id: 'WatchlistPlugin' } as unknown as KeepTrackPlugin);
      expect(() => w2().actionButton?.action()).not.toThrow();
      mockSelection({ selectedSat: 5, selectSat: vi.fn() });
      expect(() => w2().actionButton?.action()).not.toThrow();
    });

    it('w2 advances once the watchlist has entries', () => {
      const predicate = w2().advanceOn?.predicate;

      expect(predicate?.([1])).toBe(true);
      expect(predicate?.([])).toBe(false);
      expect(predicate?.(null)).toBe(false);
    });

    it('w1 falls back through search anchors and Do it for me selects a satellite', () => {
      const w1 = stepById(watchlistChapter.buildSteps(null), 'w1-pick-target');
      const select = vi.fn();

      expect(w1.target?.()).toBe(document.getElementById('search-holder'));
      document.getElementById('search-holder')?.remove();
      expect(w1.target?.()).toBeNull();
      mockSelection({ selectSat: select });
      w1.actionButton?.action();
      expect(select).toHaveBeenCalledWith(7);
    });

    it('overlay, look angles, best pass and timelines auto-select a sensor when missing', () => {
      const steps = watchlistChapter.buildSteps(null);

      for (const id of ['w3-overlay', 'w4-look-angles', 'w5-best-passes', 'w6-timelines']) {
        sensorManager.setSensor.mockClear();
        stepById(steps, id).beforeEnter?.();
        expect(sensorManager.setSensor, id).toHaveBeenCalledWith(sensors.CODSFS);
      }
      sensorManager.isSensorSelected.mockReturnValue(true);
      sensorManager.setSensor.mockClear();
      stepById(steps, 'w3-overlay').beforeEnter?.();
      expect(sensorManager.setSensor).not.toHaveBeenCalled();
    });

    it('chapter is available only with a watchlist plugin loaded', () => {
      PluginRegistry.unregisterAllPlugins();
      expect(watchlistChapter.isAvailable?.()).toBe(false);
      PluginRegistry.addPlugin({ id: 'WatchlistPlugin' } as unknown as KeepTrackPlugin);
      expect(watchlistChapter.isAvailable?.()).toBe(true);
    });
  });
});
