import { CatalogManager } from '@app/app/data/catalog-manager';
import { SearchResultType } from '@app/app/ui/search-manager';
import { runNumOnlySearch } from '@app/app/ui/search-query';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { STATION_MODULES } from '@app/engine/data/station-modules';
import { settingsManager } from '@app/settings/settings';
import { Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const CATALOG_SIZE = 400;
const TERM_COUNT = 60;

describe('numeric search does not rescan the station modules for every catalog object', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    const objectCache = Array.from({ length: CATALOG_SIZE }, (_, i) => new Satellite({ ...defaultSat, id: i, name: `SAT ${i}`, sccNum: String(i === 0 ? 25544 : 40000 + i) }));

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({
      objectCache,
      numSatellites: CATALOG_SIZE,
      oemSatelliteIds: new Set<number>(),
      getObject: (id: number) => objectCache[id],
    } as unknown as CatalogManager);
    settingsManager.minimumSearchCharacters = 0;
    settingsManager.searchLimit = 100;
    settingsManager.isShowDecayedInSearch = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a list of ids costs at most one module-table scan per catalog object, not one per id and object', () => {
    const scans = vi.spyOn(STATION_MODULES, 'filter');
    const terms = Array.from({ length: TERM_COUNT }, (_, i) => String(40001 + i));
    const { results } = runNumOnlySearch(terms.join(','));

    expect(results).toHaveLength(TERM_COUNT);
    // Before the fix this was TERM_COUNT * CATALOG_SIZE (24,000); the Historic Catalog breakup list searched about 3,400 ids over 67,000 objects.
    expect(scans.mock.calls.length).toBeLessThanOrEqual(CATALOG_SIZE);
  });

  it('a module id in a list still finds its host', () => {
    const { results } = runNumOnlySearch('25575,40001');

    expect(results.map((r) => r.id).sort()).toEqual([0, 1]);
    expect(results.find((r) => r.id === 0)).toMatchObject({ searchType: SearchResultType.MODULE, moduleName: 'Unity', moduleScc: '25575' });
  });
});
