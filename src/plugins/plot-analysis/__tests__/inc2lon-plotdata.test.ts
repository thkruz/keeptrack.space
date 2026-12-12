/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Inc2LonPlots } from '@app/plugins/plot-analysis/inc2lon';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { CatalogSource, PayloadStatus, SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const baseFilters = (over: Record<string, unknown> = {}) => ({
  activePayloads: true,
  inactivePayloads: false,
  rocketBodies: false,
  debris: false,
  celestrak: true,
  vimpel: false,
  minInclination: 0,
  maxInclination: 100,
  maxEccentricity: 0.5,
  minPeriod: 90,
  maxPeriod: 2000,
  ...over,
});

const satLike = (over: Record<string, unknown> = {}) => ({
  isSatellite: () => true,
  type: SpaceObjectType.PAYLOAD,
  status: PayloadStatus.OPERATIONAL,
  eccentricity: 0.01,
  period: 100,
  inclination: 50,
  source: CatalogSource.CELESTRAK,
  country: 'US',
  name: 'SAT',
  id: 1,
  lla: () => ({ lon: 12, lat: 1, alt: 500 }),
  ...over,
});

describe('Inc2LonPlots data gathering', () => {
  let plugin: Inc2LonPlots;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;

  const stubCatalog = (sats: unknown[]) => {
    const catalog = ServiceLocator.getCatalogManager();

    (catalog as unknown as { objectCache: unknown[] }).objectCache = sats;
    const tm = ServiceLocator.getTimeManager();

    (tm as unknown as { simulationTimeObj: Date }).simulationTimeObj = new Date(Date.UTC(2026, 4, 31));
  };

  const runAll = async <T>(promise: Promise<T>): Promise<T> => {
    await vi.runAllTimersAsync();

    return promise;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setupStandardEnvironment([SelectSatManager]);
    plugin = new Inc2LonPlots();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('groups matching satellites by country with [inclination, lon, period, name, id]', async () => {
    stubCatalog([satLike({ name: 'A', id: 1 }), satLike({ name: 'B', id: 2, country: 'CN', lla: () => ({ lon: -30 }) })]);

    const data = await p().getPlotDataAsync_(baseFilters());
    const values = data.map((d: { value: unknown[] }) => d.value);

    expect(data).toHaveLength(2);
    expect(values).toContainEqual([[50, 12, 100, 'A', 1]]);
    expect(values).toContainEqual([[50, -30, 100, 'B', 2]]);
  });

  it('skips satellites with no position and returns nothing when none match', async () => {
    stubCatalog([satLike({ lla: () => null })]);

    expect(await p().getPlotDataAsync_(baseFilters())).toEqual([]);
  });

  it('processes more than one chunk while the menu is open', async () => {
    const sats = Array.from({ length: 120 }, (_, i) => satLike({ id: i, name: `S${i}` }));

    stubCatalog(sats);

    const data = await runAll(p().getPlotDataAsync_(baseFilters()));

    expect(data).toHaveLength(1);
    expect(data[0].value).toHaveLength(120);
  });

  it('stops after the first chunk when the menu is closed', async () => {
    p().isMenuButtonActive = false;
    stubCatalog(Array.from({ length: 120 }, (_, i) => satLike({ id: i })));

    const data = await runAll(p().getPlotDataAsync_(baseFilters()));

    expect(data[0].value).toHaveLength(50);
  });

  it('puts countries outside the top list under the "other" bucket', async () => {
    const sats = [];

    for (let c = 0; c < 20; c++) {
      for (let k = 0; k <= c; k++) {
        sats.push(satLike({ country: `C${c}`, id: c * 100 + k }));
      }
    }
    stubCatalog(sats);

    const data = await runAll(p().getPlotDataAsync_(baseFilters()));
    const total = data.reduce((sum: number, d: { value: unknown[] }) => sum + d.value.length, 0);

    expect(total).toBe(210);
    expect(data.length).toBeLessThan(20);
  });

  describe('filters', () => {
    const find = (sats: unknown[], filters = baseFilters()) => Inc2LonPlots.findMatchingIndices_(sats as never, filters, Inc2LonPlots.buildAllowedTypes_(filters));

    it('drops non-satellites and types that are not selected', () => {
      const sats = [satLike(), { isSatellite: () => false }, satLike({ type: SpaceObjectType.DEBRIS }), satLike({ type: SpaceObjectType.ROCKET_BODY })];

      expect(find(sats)).toEqual([0]);
      expect(find(sats, baseFilters({ debris: true, rocketBodies: true }))).toEqual([0, 2, 3]);
    });

    it('applies the active and inactive payload switches', () => {
      const active = satLike();
      const inactive = satLike({ status: PayloadStatus.NONOPERATIONAL });

      expect(find([active, inactive])).toEqual([0]);
      expect(find([active, inactive], baseFilters({ activePayloads: false, inactivePayloads: true }))).toEqual([1]);
      expect(find([active, inactive], baseFilters({ inactivePayloads: true }))).toEqual([0, 1]);
    });

    it('applies eccentricity, period and inclination limits', () => {
      const f = baseFilters({ maxEccentricity: 0.1, minPeriod: 95, maxPeriod: 105, minInclination: 40, maxInclination: 60 });
      const sats = [satLike(), satLike({ eccentricity: 0.2 }), satLike({ period: 94 }), satLike({ period: 106 }), satLike({ inclination: 39 }), satLike({ inclination: 61 })];

      expect(find(sats, f)).toEqual([0]);
    });

    it('applies the catalog source switches', () => {
      const celestrak = satLike();
      const vimpel = satLike({ source: CatalogSource.VIMPEL });

      expect(find([celestrak, vimpel])).toEqual([0]);
      expect(find([celestrak, vimpel], baseFilters({ celestrak: false, vimpel: true }))).toEqual([1]);
      expect(find([celestrak, vimpel], baseFilters({ vimpel: true }))).toEqual([0, 1]);
    });

    it('keeps objects whose orbit values are NaN, since NaN fails every exclusion comparison', () => {
      const nan = satLike({ eccentricity: NaN, period: NaN, inclination: NaN });

      expect(find([nan])).toEqual([0]);
    });
  });

  it('counts satellites per country', () => {
    const sats = [satLike({ country: 'US' }), satLike({ country: 'US' }), satLike({ country: 'CN' })];

    expect(Inc2LonPlots.countCountries_(sats as never, [0, 1, 2])).toEqual({ US: 2, CN: 1 });
    expect(Inc2LonPlots.countCountries_(sats as never, [2])).toEqual({ CN: 1 });
  });
});
