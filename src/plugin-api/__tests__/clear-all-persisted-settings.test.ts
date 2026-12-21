/**
 * clearAllPersistedSettings erases every persisted setting for a live first-party plugin scope only. Hostile cases: a
 * community plugin, a hand-made scope under a first-party id and a destroyed plugin's kept scope erase nothing.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { constructFirstPartyPlugin } from '@app/engine/plugins/plugin-access';
import { PluginScope } from '@app/engine/plugins/plugin-scope';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import { clearAllPersistedSettings, PluginApiUnavailableError } from '@keeptrack/plugin-api';
import { setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';

class Purger extends KeepTrackPlugin {
  readonly id = 'DebugMenuPlugin';
  dependencies_: string[] = [];
  get scope(): PluginScope {
    return this.scope_;
  }
}

describe('clearAllPersistedSettings', () => {
  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
  });

  it('a first-party plugin scope erases the persisted settings', () => {
    const clear = vi.spyOn(PersistenceManager.getInstance(), 'clear').mockImplementation(() => undefined);

    const purger = constructFirstPartyPlugin(Purger);

    PluginRegistry.addPlugin(purger);
    clearAllPersistedSettings(purger.scope);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  describe('hostile', () => {
    it('a community plugin, a hand-made scope and a destroyed plugin erase nothing', () => {
      const clear = vi.spyOn(PersistenceManager.getInstance(), 'clear').mockImplementation(() => undefined);
      const kept = constructFirstPartyPlugin(Purger).scope;

      kept.dispose();
      expect(() => clearAllPersistedSettings(new Purger().scope)).toThrow(PluginApiUnavailableError);
      expect(() => clearAllPersistedSettings(new PluginScope('DebugMenuPlugin'))).toThrow(PluginApiUnavailableError);
      expect(() => clearAllPersistedSettings(kept)).toThrow(PluginApiUnavailableError);
      expect(() => clearAllPersistedSettings(undefined as never)).toThrow(PluginApiUnavailableError);
      expect(clear).not.toHaveBeenCalled();
    });

    it('the persistence manager is not on the public entry', async () => {
      const api = await import('@keeptrack/plugin-api');

      expect('PersistenceManager' in api).toBe(false);
    });
  });
});
