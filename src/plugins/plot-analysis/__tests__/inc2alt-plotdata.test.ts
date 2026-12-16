/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Inc2AltPlots } from '@app/plugins/plot-analysis/inc2alt';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { CatalogSource, PayloadStatus, SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const mkSat = (over: Record<string, unknown> = {}) => ({
  id: 0,
  type: SpaceObjectType.PAYLOAD,
  status: PayloadStatus.OPERATIONAL,
  source: CatalogSource.USSF,
  name: 'SOMESAT',
  inclination: 53,
  period: 95,
  rightAscension: 1,
  eccentricity: 0.001,
  country: 'US',
  lla: () => ({ alt: 550 }),
  ...over,
});

describe('Inc2AltPlots.getPlotData constellation grouping', () => {
  const stub = (sats: ReturnType<typeof mkSat>[]) => {
    const catalog = ServiceLocator.getCatalogManager();

    (catalog as unknown as { objectCache: unknown[] }).objectCache = sats;
    vi.spyOn(catalog, 'getSat').mockImplementation(((id: number) => sats.find((s) => s.id === id)) as never);
  };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
  });

  afterEach(() => vi.restoreAllMocks());

  it('sorts satellites into constellations by name and the rest into Other', () => {
    const names = ['STARLINK-1', 'ONEWEB-0001', 'IRIDIUM 33', 'ORBCOMM FM1', 'GLOBALSTAR M001', 'FLOCK 3P', 'LEMUR-2', 'ISS (ZARYA)'];

    stub(names.map((name, id) => mkSat({ id, name })));
    const data = new Inc2AltPlots().getPlotData();
    const counts = data.map((d) => d.value.length);

    expect(data.map((d) => d.name).slice(0, 7)).toEqual(['Starlink', 'OneWeb', 'Iridium', 'Orbcomm', 'Globalstar', 'Planet', 'Spire']);
    expect(counts).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(data[7].value[0][3]).toBe('ISS (ZARYA)');
    expect(data[0].value[0].slice(0, 3)).toEqual([53, 550, 95]);
  });

  it('applies the type, status, period, inclination, source and altitude filters', () => {
    stub([
      mkSat({ id: 0, name: 'KEEP' }),
      mkSat({ id: 1, type: SpaceObjectType.DEBRIS }),
      mkSat({ id: 2, status: PayloadStatus.NONOPERATIONAL }),
      mkSat({ id: 3, period: 900 }),
      mkSat({ id: 4, inclination: 200 }),
      mkSat({ id: 5, source: CatalogSource.VIMPEL }),
      mkSat({ id: 6, lla: () => ({ alt: 10 }) }),
      mkSat({ id: 7, lla: () => null }),
    ]);
    const data = new Inc2AltPlots().getPlotData();
    const all = data.flatMap((d) => d.value);

    expect(all.map((v) => v[3])).toEqual(['KEEP']);
  });

  it('skips objects whose position lookup fails', () => {
    const catalog = ServiceLocator.getCatalogManager();

    stub([mkSat()]);
    vi.spyOn(catalog, 'getSat').mockReturnValue(null as never);

    expect(new Inc2AltPlots().getPlotData().flatMap((d) => d.value)).toEqual([]);
  });
});
