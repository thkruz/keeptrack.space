/* eslint-disable dot-notation */
import { SatSelection } from '@app/app/ui/sat-selection';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { SatelliteTimeline } from '@app/plugins/timeline-satellite/satellite-timeline';
import { WatchlistPlugin } from '@app/plugins/watchlist/watchlist';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

// A 2D-context double where every method is a vi.fn and `canvas` reports a size.
const mockCtx = () =>
  new Proxy({} as Record<string, unknown>, {
    get: (_t, prop) => (prop === 'canvas' ? { width: 800, height: 400 } : vi.fn()),
    set: () => true,
  });

// Same double, but measureText reports a width so tooltip drawing can run.
const measuringCtx = () =>
  new Proxy({} as Record<string, unknown>, {
    get: (_t, prop) => (prop === 'measureText' ? () => ({ width: 50 }) : vi.fn()),
    set: () => true,
  });

const NOW = Date.UTC(2026, 4, 31, 12, 0, 0);

const satPass = (sccNum: string, id: number, passes: { start: Date; end: Date }[]) => ({
  satellite: { sccNum, id },
  passes,
});

describe('SatelliteTimeline drawing and canvas interactions', () => {
  let plugin: SatelliteTimeline;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, WatchlistPlugin]);
    plugin = new SatelliteTimeline();
    websiteInit(plugin);

    // jsdom has no 2D context. drawTimeline_ clones the canvas and pulls a context from the
    // clone - a prototype spy does NOT reach cloneNode-created elements, so override cloneNode
    // on the instance to return a canvas whose getContext returns a working mock.
    const clone = document.createElement('canvas');

    clone.getContext = vi.fn(() => mockCtx()) as never;
    p().canvas_.cloneNode = vi.fn(() => clone) as never;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (p().canvasStatic_ as any).getContext = vi.fn(() => mockCtx());

    const tm = ServiceLocator.getTimeManager();

    (tm as unknown as { simulationTimeObj: Date }).simulationTimeObj = new Date(NOW);
    p().lengthOfLookAngles_ = 6;
  });

  afterEach(() => vi.restoreAllMocks());

  describe('drawTimeline_', () => {
    it('registers a clickable draw-event for each pass', () => {
      const passes = [satPass('25544', 1, [{ start: new Date(NOW + 60_000), end: new Date(NOW + 360_000) }])];

      p().drawTimeline_(passes);

      const keys = Object.keys(p().drawEvents_);

      expect(keys.length).toBe(1);
      expect(keys[0]).toContain('0-');
    });

    it('draws a no-pass bar with its own draw-event when a satellite has no passes', () => {
      const passes = [satPass('25544', 7, [])];

      p().drawTimeline_(passes);

      const keys = Object.keys(p().drawEvents_);

      expect(keys.some((k) => k.endsWith('-no-passes'))).toBe(true);
    });

    it('handles short / average / long passes without throwing (color tiers)', () => {
      p().lengthOfBadPass_ = 120;
      p().lengthOfAvgPass_ = 240;
      const passes = [
        satPass('A', 1, [{ start: new Date(NOW), end: new Date(NOW + 60_000) }]), // short -> red
        satPass('B', 2, [{ start: new Date(NOW), end: new Date(NOW + 200_000) }]), // avg -> yellow
        satPass('C', 3, [{ start: new Date(NOW), end: new Date(NOW + 600_000) }]), // long -> green
      ];

      expect(() => p().drawTimeline_(passes)).not.toThrow();
      expect(Object.keys(p().drawEvents_).length).toBe(3);
    });
  });

  describe('handleOnMouseMove_', () => {
    it('invokes each registered draw-event and resets the cursor when not hovering', () => {
      p().ctx_ = mockCtx();
      const evtFn = vi.fn(() => false);

      p().drawEvents_ = { k: evtFn };
      p().canvas_.style.cursor = 'pointer';

      p().handleOnMouseMove_({ clientX: 5, clientY: 5 } as never);

      expect(evtFn).toHaveBeenCalled();
      expect(p().canvas_.style.cursor).toBe('default');
    });

    it('keeps the pointer cursor while hovering a pass', () => {
      p().ctx_ = mockCtx();
      p().drawEvents_ = { k: vi.fn(() => true) };
      p().canvas_.style.cursor = 'pointer';

      p().handleOnMouseMove_({ clientX: 5, clientY: 5 } as never);

      expect(p().canvas_.style.cursor).toBe('pointer');
    });
  });

  describe('resizeCanvas_', () => {
    it('resizes the canvas to the window and refreshes the timeline (widescreen)', () => {
      const update = vi.spyOn(plugin, 'updateTimeline').mockImplementation(() => undefined);

      getEl('satellite-timeline-menu')!.style.display = 'block';

      p().resizeCanvas_(true);

      expect(p().canvas_.width).toBe(window.innerWidth);
      expect(update).toHaveBeenCalled();
    });

    it('sizes the portrait timeline to the portrait stereo map width (F-017)', () => {
      vi.spyOn(plugin, 'updateTimeline').mockImplementation(() => undefined);
      vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(400);
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
      getEl('satellite-timeline-menu')!.style.display = 'block';

      p().resizeCanvas_();

      expect(getEl('satellite-timeline-menu')!.style.width).toBe('1400px');
    });

    it('does nothing when the menu is hidden', () => {
      const update = vi.spyOn(plugin, 'updateTimeline').mockImplementation(() => undefined);

      getEl('satellite-timeline-menu')!.style.display = 'none';

      p().resizeCanvas_();

      expect(update).not.toHaveBeenCalled();
    });
  });
});

describe('SatelliteTimeline pass drawing helpers', () => {
  let plugin: SatelliteTimeline;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const HOUR = 3_600_000;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, WatchlistPlugin]);
    plugin = new SatelliteTimeline();
    websiteInit(plugin);

    const clone = document.createElement('canvas');

    clone.getContext = vi.fn(() => mockCtx()) as never;
    p().canvas_.cloneNode = vi.fn(() => clone) as never;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (p().canvasStatic_ as any).getContext = vi.fn(() => mockCtx());

    (ServiceLocator.getTimeManager() as unknown as { simulationTimeObj: Date }).simulationTimeObj = new Date(NOW);
    p().lengthOfLookAngles_ = 6;
  });

  afterEach(() => vi.restoreAllMocks());

  it('passColor_ maps the pass length to red, yellow or green', () => {
    p().lengthOfBadPass_ = 120;
    p().lengthOfAvgPass_ = 240;

    expect(p().passColor_(60)).toBe('rgb(255, 42, 4)');
    expect(p().passColor_(120)).toBe('rgb(252, 232, 58)');
    expect(p().passColor_(239)).toBe('rgb(252, 232, 58)');
    expect(p().passColor_(240)).toBe('rgb(86, 240, 0)');
  });

  it('a pass draw-event is true only inside the pass bar and turns the cursor to a pointer', () => {
    p().drawTimeline_([satPass('25544', 1, [{ start: new Date(NOW + HOUR), end: new Date(NOW + 2 * HOUR) }])]);
    p().ctx_ = measuringCtx();
    const [drawEvent] = Object.values(p().drawEvents_) as ((x: number, y: number) => boolean)[];

    p().canvas_.style.cursor = 'default';
    expect(drawEvent(200, 63)).toBe(false);
    expect(drawEvent(100, 5)).toBe(false);
    expect(p().canvas_.style.cursor).toBe('default');
    expect(drawEvent(100, 63)).toBe(true);
    expect(p().canvas_.style.cursor).toBe('pointer');
  });

  it('clicking a pass jumps to its start and selects the satellite; clicking elsewhere does nothing', () => {
    const tm = ServiceLocator.getTimeManager();
    const change = vi.spyOn(tm, 'changeSimulationTime').mockImplementation(() => undefined);
    const select = vi.spyOn(SatSelection.getInstance(), 'select').mockImplementation(() => undefined);

    p().drawTimeline_([satPass('25544', 9, [{ start: new Date(NOW + HOUR), end: new Date(NOW + 2 * HOUR) }])]);
    p().ctx_ = measuringCtx();
    p().canvas_.getBoundingClientRect = () => ({ left: 0, top: 0 });

    p().canvas_.dispatchEvent(new MouseEvent('click', { clientX: 200, clientY: 63 }));
    expect(change).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();

    p().canvas_.dispatchEvent(new MouseEvent('click', { clientX: 100, clientY: 63 }));
    expect(change).toHaveBeenCalledWith(NOW + HOUR);
    // changeSimulationTime recalculates the clock itself, so the plugin no longer calls calculateSimulationTime after it
    expect(select).toHaveBeenCalledWith(9);
  });

  it('the no-passes bar draw-event covers the whole timeline width', () => {
    p().drawTimeline_([satPass('25544', 7, [])]);
    p().ctx_ = measuringCtx();
    const key = Object.keys(p().drawEvents_).find((k) => k.endsWith('-no-passes'))!;
    const drawEvent = p().drawEvents_[key] as (x: number, y: number) => boolean;

    p().canvas_.style.cursor = 'default';
    expect(drawEvent(10, 63)).toBe(false);
    expect(drawEvent(100, 5)).toBe(false);
    expect(drawEvent(280, 63)).toBe(false);
    expect(p().canvas_.style.cursor).toBe('default');
    expect(drawEvent(100, 63)).toBe(true);
    expect(p().canvas_.style.cursor).toBe('pointer');
  });

  describe('findPasses_', () => {
    const SECOND = 1000;
    const run = (inViewFrom: number, inViewUntil: number) => {
      p().lengthOfLookAngles_ = 1;
      p().angleCalculationInterval_ = 600;
      vi.spyOn(ServiceLocator.getTimeManager(), 'getOffsetTimeObj').mockImplementation(((offset: number) => new Date(NOW + offset)) as never);
      vi.spyOn(SatelliteTimeline, 'propagateMultiSite').mockImplementation(((now: Date) => ({
        time: now.getTime() >= NOW + inViewFrom * SECOND && now.getTime() < NOW + inViewUntil * SECOND ? now : null,
      })) as never);
      const sensorPass = { satellite: { satrec: {}, period: 0 }, passes: [] as { start: Date; end: Date }[] };

      p().findPasses_(sensorPass.satellite, {}, sensorPass);

      return sensorPass.passes;
    };

    it('records a pass from the step it enters view to the step it leaves', () => {
      const passes = run(600, 1500);

      expect(passes).toHaveLength(1);
      expect(passes[0].start.getTime()).toBe(NOW + 600 * SECOND);
      expect(passes[0].end.getTime()).toBe(NOW + 1800 * SECOND);
    });

    it('closes a pass still in view on the last step at that step', () => {
      const passes = run(2400, 99999);

      expect(passes).toHaveLength(1);
      expect(passes[0].start.getTime()).toBe(NOW + 2400 * SECOND);
      expect(passes[0].end.getTime()).toBe(NOW + 3000 * SECOND);
    });

    it('records nothing for a satellite that never enters view', () => {
      expect(run(99998, 99999)).toHaveLength(0);
    });
  });
});
