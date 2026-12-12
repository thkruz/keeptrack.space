import { CatalogManager } from '@app/app/data/catalog-manager';
import { SearchResultType } from '@app/app/ui/search-manager';
import { runRegularSearch } from '@app/app/ui/search-query';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Planet } from '@app/engine/objects/planet';
import { settingsManager } from '@app/settings/settings';
import { SpaceObjectType } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const celestialTypes = [
  SpaceObjectType.TERRESTRIAL_PLANET,
  SpaceObjectType.GAS_GIANT,
  SpaceObjectType.ICE_GIANT,
  SpaceObjectType.DWARF_PLANET,
  SpaceObjectType.ASTEROID,
  SpaceObjectType.MOON,
];

describe('search treats celestial bodies as planets (gates y2)', () => {
  const makeBody = (id: number, name: string, type: SpaceObjectType) => {
    const body = new Planet({ id, name, type } as ConstructorParameters<typeof Planet>[0]);

    body.active = true;

    return body;
  };

  const useCatalog = (objectCache: Planet[]) => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({
      objectCache,
      numSatellites: 0,
      oemSatelliteIds: new Set<number>(),
      getObject: (id: number) => objectCache[id],
    } as unknown as CatalogManager);
  };

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.minimumSearchCharacters = 0;
    settingsManager.searchLimit = 100;
    settingsManager.isShowDecayedInSearch = true;
    settingsManager.searchableTypes = { ...settingsManager.searchableTypes, planet: true };
    settingsManager.searchableFields = { name: true, altName: true, bus: true, noradId: true, intlDes: true, launchVehicle: true };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(celestialTypes)('finds a body of type %s as a PLANET result', (type) => {
    useCatalog([makeBody(0, 'Zorbulon', type)]);

    const { results } = runRegularSearch('ZORB');

    expect(results).toHaveLength(1);
    expect(results[0].searchType).toBe(SearchResultType.PLANET);
  });

  it('ignores a placeholder slot of UNKNOWN type', () => {
    useCatalog([makeBody(0, 'Zorbulon', SpaceObjectType.UNKNOWN)]);

    expect(runRegularSearch('ZORB').results).toHaveLength(0);
  });

  it('hides celestial bodies when the planet toggle is off', () => {
    settingsManager.searchableTypes = { ...settingsManager.searchableTypes, planet: false };
    useCatalog([makeBody(0, 'Zorbulon', SpaceObjectType.MOON)]);

    expect(runRegularSearch('ZORB').results).toHaveLength(0);
  });
});
