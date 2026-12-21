/**
 * Catalog loading commands: pure TLE parsers for every plugin, whole-catalog replacement only through a live
 * first-party plugin scope. Hostile cases: a community plugin, a hand-made scope and a destroyed plugin cannot replace
 * the catalog, and the loader itself is not on the public entry.
 */
import { CatalogLoader } from '@app/app/data/catalog-loader';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { constructFirstPartyPlugin } from '@app/engine/plugins/plugin-access';
import { PluginScope } from '@app/engine/plugins/plugin-scope';
import * as api from '@keeptrack/plugin-api';
import * as catalogApi from '@keeptrack/plugin-api/catalog';
import { canonicalSccKey, isTleText, parseTleText, replaceCatalog, tryParseTleText } from '@keeptrack/plugin-api/catalog';
import { setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { MAX_CATALOG_OBJECTS, MAX_TLE_TEXT_LENGTH } from '../catalog-loading';

const TLE1 = '1 25544U 98067A   24001.00000000  .00016717  00000-0  10270-3 0  9005';
const TLE2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.49815383 1003';

class CatalogSource extends KeepTrackPlugin {
  readonly id = 'CatalogBrowserPlugin';
  dependencies_: string[] = [];
  get scope(): PluginScope {
    return this.scope_;
  }
}

describe('catalog loading', () => {
  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
  });

  it('parses TLE text into new records and checks TLE text', () => {
    const parsed = parseTleText(`ISS\n${TLE1}\n${TLE2}\n`);

    expect(parsed).toHaveLength(1);
    expect(parsed[0].TLE1).toBe(TLE1);
    expect(isTleText(`${TLE1}\n${TLE2}`)).toBe(true);
    expect(isTleText('<html>')).toBe(false);
    expect(isTleText(42 as never)).toBe(false);
    expect(tryParseTleText('not a catalog')).toBeNull();
    expect(tryParseTleText(null as never)).toBeNull();
    expect(() => parseTleText(5 as never)).toThrow(TypeError);
  });

  it('canonicalSccKey folds alpha-5 and leading zeros', () => {
    expect(canonicalSccKey('00005')).toBe('5');
    expect(canonicalSccKey(5)).toBe('5');
    expect(canonicalSccKey('T0001')).toBe('270001');
    expect(canonicalSccKey({} as never)).toBeNull();
  });

  it('a first-party plugin scope replaces the catalog through the matching loader path, with copied arrays', async () => {
    const reload = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue();
    const merge = vi.spyOn(CatalogLoader, 'mergeAndReloadCatalog').mockResolvedValue();
    const fromData = vi.spyOn(CatalogLoader, 'reloadCatalogFromData').mockResolvedValue();
    const vimpelOnly = vi.spyOn(CatalogLoader, 'reloadVimpelCatalog').mockResolvedValue();
    const load = vi.spyOn(CatalogLoader, 'load').mockResolvedValue();
    const plugin = constructFirstPartyPlugin(CatalogSource);

    PluginRegistry.addPlugin(plugin);
    const vimpel = [{ TLE1, TLE2 }] as never[];
    const records = [{ tle1: TLE1, tle2: TLE2 }] as never[];

    await replaceCatalog(plugin.scope, { kind: 'tle', text: TLE1, vimpel });
    await replaceCatalog(plugin.scope, { kind: 'tle', text: TLE1, merge: true });
    await replaceCatalog(plugin.scope, { kind: 'records', records, vimpel });
    await replaceCatalog(plugin.scope, { kind: 'vimpel', vimpel });
    await replaceCatalog(plugin.scope, { kind: 'default' });

    expect(reload).toHaveBeenCalledWith(TLE1, vimpel);
    expect(reload.mock.calls[0][1]).not.toBe(vimpel);
    expect(merge).toHaveBeenCalledWith(TLE1);
    expect(fromData).toHaveBeenCalledWith(records, vimpel);
    expect(fromData.mock.calls[0][0]).not.toBe(records);
    expect(vimpelOnly).toHaveBeenCalledWith(vimpel);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a TLE source with no NORAD text but JSC Vimpel objects loads them, as reloadCatalog("", vimpel) did', async () => {
    const reload = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue();
    const plugin = constructFirstPartyPlugin(CatalogSource);

    PluginRegistry.addPlugin(plugin);
    const vimpel = [{ TLE1, TLE2 }] as never[];

    await replaceCatalog(plugin.scope, { kind: 'tle', text: '', vimpel });

    expect(reload).toHaveBeenCalledWith('', vimpel);
  });

  it('bounds the input of the pure parsers', () => {
    const huge = 'x'.repeat(MAX_TLE_TEXT_LENGTH + 1);

    expect(() => parseTleText(huge)).toThrow(RangeError);
    expect(tryParseTleText(huge)).toBeNull();
    expect(isTleText(huge)).toBe(false);
    expect(canonicalSccKey('2'.repeat(17))).toBeNull();
  });

  it('refuses oversized sources and entries of the wrong shape before touching the loader', async () => {
    const reload = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue();
    const fromData = vi.spyOn(CatalogLoader, 'reloadCatalogFromData').mockResolvedValue();
    const vimpelOnly = vi.spyOn(CatalogLoader, 'reloadVimpelCatalog').mockResolvedValue();
    const plugin = constructFirstPartyPlugin(CatalogSource);

    PluginRegistry.addPlugin(plugin);
    const tooMany = new Array(MAX_CATALOG_OBJECTS + 1).fill({ TLE1, TLE2 }) as never[];

    await expect(replaceCatalog(plugin.scope, { kind: 'tle', text: 'x'.repeat(MAX_TLE_TEXT_LENGTH + 1) })).rejects.toBeInstanceOf(RangeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'vimpel', vimpel: tooMany })).rejects.toBeInstanceOf(RangeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'records', records: [{ tle1: TLE1 }] as never[] })).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'records', records: [null] as never[] })).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'vimpel', vimpel: [{ TLE1, TLE2, vmag: '5' }] as never[] })).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'tle', text: '', vimpel: [{ TLE1 }] as never[] })).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'tle', text: 5 as never })).rejects.toBeInstanceOf(TypeError);
    expect(reload).not.toHaveBeenCalled();
    expect(fromData).not.toHaveBeenCalled();
    expect(vimpelOnly).not.toHaveBeenCalled();
  });

  it('rejects a malformed source without touching the loader', async () => {
    const reload = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue();
    const plugin = constructFirstPartyPlugin(CatalogSource);

    PluginRegistry.addPlugin(plugin);

    await expect(replaceCatalog(plugin.scope, { kind: 'tle', text: '' })).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'tle', text: TLE1, merge: true, vimpel: [{}] as never[] })).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'records', records: 'x' as never })).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, { kind: 'wipe' } as never)).rejects.toBeInstanceOf(TypeError);
    await expect(replaceCatalog(plugin.scope, null as never)).rejects.toBeInstanceOf(TypeError);
    expect(reload).not.toHaveBeenCalled();
  });

  describe('hostile', () => {
    it('a community plugin cannot replace the catalog', async () => {
      const load = vi.spyOn(CatalogLoader, 'load').mockResolvedValue();
      const reload = vi.spyOn(CatalogLoader, 'reloadCatalog').mockResolvedValue();
      const community = new CatalogSource();

      await expect(replaceCatalog(community.scope, { kind: 'default' })).rejects.toBeInstanceOf(api.PluginApiUnavailableError);
      await expect(replaceCatalog(community.scope, { kind: 'tle', text: TLE1 })).rejects.toBeInstanceOf(api.PluginApiUnavailableError);
      expect(load).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });

    it('a hand-made scope, even under a first-party id, cannot replace the catalog', async () => {
      const load = vi.spyOn(CatalogLoader, 'load').mockResolvedValue();
      const forged = new PluginScope('CatalogBrowser');

      await expect(replaceCatalog(forged, { kind: 'default' })).rejects.toBeInstanceOf(api.PluginApiUnavailableError);
      await expect(replaceCatalog({ track: () => null } as never, { kind: 'default' })).rejects.toBeInstanceOf(api.PluginApiUnavailableError);
      expect(load).not.toHaveBeenCalled();
    });

    it('a destroyed first-party plugin cannot replace the catalog with a scope it kept', async () => {
      const load = vi.spyOn(CatalogLoader, 'load').mockResolvedValue();
      const plugin = constructFirstPartyPlugin(CatalogSource);

      PluginRegistry.addPlugin(plugin);
      const kept = plugin.scope;

      kept.dispose();
      await expect(replaceCatalog(kept, { kind: 'default' })).rejects.toBeInstanceOf(api.PluginApiUnavailableError);
      expect(load).not.toHaveBeenCalled();
    });

    it('the loader is on neither the public entry nor the catalog subpath', () => {
      expect('CatalogLoader' in api).toBe(false);
      expect('CatalogLoader' in catalogApi).toBe(false);
    });
  });
});
