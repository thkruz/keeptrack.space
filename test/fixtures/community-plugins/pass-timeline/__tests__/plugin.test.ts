import { EventBus, EventBusEvent, keepTrackApi } from '@keeptrack/plugin-api';
import { builtInPlugin, setupStandardEnvironment, standardPluginMenuButtonTests, standardPluginSuite } from '@keeptrack/plugin-api/testing';
import { vi } from 'vitest';
import { PassTimelinePlugin } from '../src/plugin';
import { classifyPass, collectRowIds, findPasses } from '../src/plugin-data';

describe('PassTimelinePlugin', () => {
  beforeEach(() => {
    setupStandardEnvironment([builtInPlugin('SelectSatManager')]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  standardPluginSuite(PassTimelinePlugin, 'PassTimelinePlugin');
  standardPluginMenuButtonTests(PassTimelinePlugin, 'PassTimelinePlugin');
});

describe('plugin-data', () => {
  it('merges watchlist and selection into unique rows', () => {
    expect(collectRowIds([1, 2], 2)).toEqual([1, 2]);
    expect(collectRowIds([1, 2], 5)).toEqual([1, 2, 5]);
    expect(collectRowIds(null, 5)).toEqual([5]);
    expect(collectRowIds(null, -1)).toEqual([]);
    expect(collectRowIds([], -1)).toEqual([]);
  });

  it('classifies passes by length', () => {
    expect(classifyPass(60, 120, 240)).toBe('bad');
    expect(classifyPass(180, 120, 240)).toBe('average');
    expect(classifyPass(300, 120, 240)).toBe('good');
  });

  it('turns in-view samples into passes', () => {
    const t0 = Date.UTC(2026, 0, 1);
    // In view between 100 s and 400 s
    const passes = findPasses(
      3600,
      10,
      90,
      (ms) => new Date(t0 + ms),
      (d) => d.getTime() - t0 >= 100_000 && d.getTime() - t0 < 400_000,
    );

    expect(passes).toHaveLength(1);
    expect(passes[0].start.getTime() - t0).toBe(100_000);
    expect(passes[0].end.getTime() - t0).toBe(400_000);
  });
});

describe('PassTimelinePlugin rows', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const selectFirstSat = (): number => {
    const sat = keepTrackApi.getCatalogManager().objectCache[0];

    const ssm = keepTrackApi.getPlugin(builtInPlugin('SelectSatManager'));

    // Set the selection directly: selectSat() did not change the selection in the test environment
    if (ssm) {
      ssm.selectedSat = sat.id;
    }

    return sat.id;
  };

  it('plots only the selected satellite when the watchlist plugin is absent', () => {
    setupStandardEnvironment([builtInPlugin('SelectSatManager')]);
    const plugin = new PassTimelinePlugin();

    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);

    expect(keepTrackApi.checkIfLoaded('WatchlistPlugin')).toBe(false);
    const id = selectFirstSat();

    expect(plugin.rowIds()).toEqual([id]);
    expect(() => plugin.calculatePasses()).not.toThrow();
  });

  it('adds watchlist rows when the watchlist plugin is present', () => {
    setupStandardEnvironment([builtInPlugin('SelectSatManager'), builtInPlugin('WatchlistPlugin')]);
    const sats = keepTrackApi.getCatalogManager().objectCache;

    const plugin = new PassTimelinePlugin();

    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);

    expect(keepTrackApi.checkIfLoaded('WatchlistPlugin')).toBe(true);
    keepTrackApi.getPlugin(builtInPlugin('WatchlistPlugin'))?.addSat(sats[1].id);
    const id = selectFirstSat();

    expect(plugin.rowIds()).toEqual([sats[1].id, id]);
    expect(() => plugin.calculatePasses()).not.toThrow();
  });
});
