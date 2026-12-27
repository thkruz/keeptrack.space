/* eslint-disable dot-notation */
import { SatSelection } from '@app/app/ui/sat-selection';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { Time2LonPlots } from '@app/plugins/plot-analysis/time2lon';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import * as echarts from 'echarts';
import { SpaceObjectType } from 'ootk';
import { vi } from 'vitest';
import { loadCharts } from '../../shared/chart-loader';

beforeAll(() => loadCharts());

const NOW = Date.UTC(2026, 4, 31);

const filters = () => ({
  activePayloads: true,
  inactivePayloads: false,
  rocketBodies: false,
  debris: false,
  celestrak: true,
  vimpel: false,
  minInclination: 0,
  maxInclination: 10,
  maxEccentricity: 0.1,
  minPeriod: 1340,
  maxPeriod: 1540,
  samplePoints: 24,
  maxTimeMin: 1440,
});

const line = (country: string, id = 1) => ({ satId: id, satName: `S${id}`, country, points: [] });

describe('Time2LonPlots compute, chart and statistics', () => {
  let plugin: Time2LonPlots;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const fakeChart = () => ({ hideLoading: vi.fn(), setOption: vi.fn(), resize: vi.fn(), on: vi.fn(), showLoading: vi.fn() });

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new Time2LonPlots();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
    (ServiceLocator.getTimeManager() as unknown as { simulationTimeObj: Date }).simulationTimeObj = new Date(NOW);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('runWorkerCompute_', () => {
    const sat = (over: Record<string, unknown> = {}) => ({ id: 7, name: 'GEO', tle1: 'L1', tle2: 'L2', period: 1436, ...over });
    let start: ReturnType<typeof vi.fn>;

    const run = () => {
      start = vi.fn();
      p().threadManager_ = { startTime2Lon: start };
      p().runWorkerCompute_(filters());

      return start.mock.calls[0] as [{ sats: unknown[]; nowMs: number; samplePoints: number; maxTimeMin: number }, Record<string, (...a: unknown[]) => void>];
    };

    it('sends only satellites that have both TLE lines, with the resolved country', () => {
      vi.spyOn(p(), 'gatherCandidates_').mockReturnValue([
        { index: 0, sat: sat(), country: 'United States' },
        { index: 1, sat: sat({ id: 8, tle2: '' }), country: 'Other' },
      ]);

      const [payload] = run();

      expect(payload.sats).toEqual([{ satId: 7, satName: 'GEO', country: 'United States', tle1: 'L1', tle2: 'L2', periodMin: 1436 }]);
      expect(payload.nowMs).toBe(NOW);
      expect(payload.samplePoints).toBe(24);
      expect(payload.maxTimeMin).toBe(1440);
    });

    it('buffers streamed lines, skipping empty chunks, and renders everything on completion', () => {
      vi.spyOn(p(), 'gatherCandidates_').mockReturnValue([]);
      const chart = fakeChart();
      const renderSpy = vi.spyOn(p(), 'renderChart_').mockImplementation(() => undefined);
      const statsSpy = vi.spyOn(p(), 'updateStatistics_').mockImplementation(() => undefined);

      p().chart = chart;
      const [, cb] = run();
      const l1 = line('US', 1);
      const l2 = line('CN', 2);

      cb.onChunk(l1);
      cb.onChunk(null);
      cb.onChunk(l2);
      cb.onProgress();
      expect(renderSpy).not.toHaveBeenCalled();
      cb.onComplete();

      expect(chart.hideLoading).toHaveBeenCalledTimes(1);
      expect(renderSpy).toHaveBeenCalledWith([l1, l2]);
      expect(statsSpy).toHaveBeenCalledWith([l1, l2]);
      expect(p().streamBuffer_).toEqual([]);
    });

    it('ignores completion when the menu is closed or the chart is gone', () => {
      vi.spyOn(p(), 'gatherCandidates_').mockReturnValue([]);
      const renderSpy = vi.spyOn(p(), 'renderChart_').mockImplementation(() => undefined);
      const [, cb] = run();

      p().chart = null;
      cb.onComplete();
      p().chart = fakeChart();
      p().isMenuButtonActive = false;
      cb.onComplete();

      expect(renderSpy).not.toHaveBeenCalled();
    });

    it('hides the loading mask and warns when the worker reports an error', () => {
      vi.spyOn(p(), 'gatherCandidates_').mockReturnValue([]);
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const chart = fakeChart();

      p().chart = chart;
      const [, cb] = run();

      cb.onError('boom');

      expect(chart.hideLoading).toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });
  });

  describe('computePlot_ dispatch', () => {
    it.each([true, false])('queues the computation on an available worker (ready = %s)', (isReady) => {
      const worker = vi.spyOn(p(), 'runWorkerCompute_').mockImplementation(() => undefined);
      const sync = vi.spyOn(p(), 'runSyncCompute_').mockImplementation(() => undefined);

      vi.spyOn(p(), 'ensureThreadManager_').mockImplementation(() => undefined);
      p().threadManager_ = { canPost: true, isReady };
      p().computePlot_();

      expect(worker).toHaveBeenCalledWith(p().currentFilters_);
      expect(sync).not.toHaveBeenCalled();
    });

    it('falls back to the synchronous path otherwise', () => {
      const worker = vi.spyOn(p(), 'runWorkerCompute_').mockImplementation(() => undefined);
      const sync = vi.spyOn(p(), 'runSyncCompute_').mockImplementation(() => undefined);

      vi.spyOn(p(), 'ensureThreadManager_').mockImplementation(() => undefined);
      p().threadManager_ = { canPost: false, isReady: false };
      p().computePlot_();

      expect(sync).toHaveBeenCalledWith(p().currentFilters_);
      expect(worker).not.toHaveBeenCalled();
    });
  });

  describe('runSyncCompute_', () => {
    it('renders and summarizes the computed lines when the menu is open', async () => {
      const data = [line('US')];
      const chart = fakeChart();
      const renderSpy = vi.spyOn(p(), 'renderChart_').mockImplementation(() => undefined);
      const statsSpy = vi.spyOn(p(), 'updateStatistics_').mockImplementation(() => undefined);

      vi.spyOn(p(), 'getPlotDataAsync_').mockResolvedValue(data);
      p().chart = chart;
      p().runSyncCompute_(filters());
      await Promise.resolve();
      await Promise.resolve();

      expect(chart.hideLoading).toHaveBeenCalled();
      expect(renderSpy).toHaveBeenCalledWith(data);
      expect(statsSpy).toHaveBeenCalledWith(data);
    });

    it('does nothing when the menu was closed while computing', async () => {
      const renderSpy = vi.spyOn(p(), 'renderChart_').mockImplementation(() => undefined);

      vi.spyOn(p(), 'getPlotDataAsync_').mockResolvedValue([]);
      p().chart = fakeChart();
      p().isMenuButtonActive = false;
      p().runSyncCompute_(filters());
      await Promise.resolve();
      await Promise.resolve();

      expect(renderSpy).not.toHaveBeenCalled();
    });
  });

  describe('renderChart_', () => {
    it('resizes the chart and applies the option with replace-merge', () => {
      const chart = fakeChart();

      p().chart = chart;
      p().renderChart_([line('US')]);

      expect(chart.resize).toHaveBeenCalledTimes(1);
      expect(chart.setOption).toHaveBeenCalledTimes(1);
      expect(chart.setOption.mock.calls[0][1]).toBe(true);
    });

    it('does not draw without a chart or when the menu is closed', () => {
      const chart = fakeChart();

      p().chart = null;
      p().renderChart_([]);
      p().chart = chart;
      p().isMenuButtonActive = false;
      p().renderChart_([]);

      expect(chart.setOption).not.toHaveBeenCalled();
    });
  });

  describe('initChart_', () => {
    it('selects the clicked satellite and records plugin use; ignores clicks without a satId', () => {
      const chart = fakeChart();
      const dom = document.createElement('div');
      const emitSpy = vi.spyOn(EventBus.getInstance(), 'emit');

      vi.mocked(echarts.init).mockReturnValue(chart as never);
      const selectSpy = vi.spyOn(SatSelection.getInstance(), 'select').mockImplementation(() => undefined);

      p().initChart_(dom);
      const click = chart.on.mock.calls.find((c) => c[0] === 'click')![1];

      click({ data: { satId: 42 } });
      click({ data: {} });
      click({});

      expect(selectSpy).toHaveBeenCalledTimes(1);
      expect(selectSpy).toHaveBeenCalledWith(42);
      expect(emitSpy).toHaveBeenCalledWith(EventBusEvent.pluginActionUsed, plugin.id);
    });

    it('disposes the previous chart and replaces its resize listener', () => {
      const first = fakeChart();
      const second = fakeChart();
      const removeSpy = vi.spyOn(window, 'removeEventListener');

      vi.mocked(echarts.init)
        .mockReturnValueOnce(first as never)
        .mockReturnValueOnce(second as never);
      p().initChart_(document.createElement('div'));
      const handler = p().resizeHandler_;

      p().initChart_(document.createElement('div'));

      expect(echarts.dispose).toHaveBeenCalledWith(first);
      expect(removeSpy).toHaveBeenCalledWith('resize', handler);
      expect(p().resizeHandler_).not.toBe(handler);
      p().resizeHandler_();
      expect(second.resize).toHaveBeenCalled();
    });

    it('re-fits the chart through a ResizeObserver when one exists', () => {
      const observe = vi.fn();
      const disconnect = vi.fn();
      let trigger: () => void = () => undefined;
      const chart = fakeChart();

      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            trigger = cb;
          }
          observe = observe;
          disconnect = disconnect;
        }
      );
      vi.mocked(echarts.init).mockReturnValue(chart as never);
      const dom = document.createElement('div');

      p().initChart_(dom);
      p().initChart_(dom);
      trigger();
      vi.unstubAllGlobals();

      expect(observe).toHaveBeenCalledWith(dom);
      expect(disconnect).toHaveBeenCalledTimes(1);
      expect(chart.resize).toHaveBeenCalled();
    });
  });

  describe('updateStatistics_', () => {
    const mount = () => {
      for (const id of ['time2lon-total-count', 'time2lon-country-counts']) {
        const el = document.createElement('div');

        el.id = id;
        document.body.appendChild(el);
      }
    };

    it('writes the total and per-country counts, largest first', () => {
      mount();
      p().updateStatistics_([line('US', 1), line('CN', 2), line('US', 3)]);

      expect(document.getElementById('time2lon-total-count')?.textContent).toMatch(/: 3$/u);
      const spans = [...document.getElementById('time2lon-country-counts')!.querySelectorAll('span')];

      expect(spans.map((s) => s.textContent)).toEqual(['US: 2', 'CN: 1']);
    });

    it('replaces earlier counts instead of appending', () => {
      mount();
      p().updateStatistics_([line('US')]);
      p().updateStatistics_([line('CN')]);

      expect(document.getElementById('time2lon-country-counts')!.querySelectorAll('span')).toHaveLength(1);
    });
  });

  it('keeps the SpaceObjectType import honest: payload type is part of the allowed set', () => {
    expect(Time2LonPlots.buildAllowedTypes_(filters()).has(SpaceObjectType.PAYLOAD)).toBe(true);
  });
});
