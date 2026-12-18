/**
 * First-party commands for the shortcut overrides and the notification history: they act for a live first-party plugin
 * scope only. Hostile cases: a community plugin, a hand-made scope under the owner's id and a destroyed plugin's kept
 * scope change nothing, and the public store views still lack the write members.
 */

import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ShortcutOverrides as HostShortcutOverrides } from '@app/engine/core/shortcut-overrides';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { constructFirstPartyPlugin } from '@app/engine/plugins/plugin-access';
import { PluginScope } from '@app/engine/plugins/plugin-scope';
import { SimulationCleaners as HostSimulationCleaners } from '@app/engine/simulation/simulation-cleaners';
import { NotificationHistoryStore as HostNotificationHistoryStore } from '@app/engine/ui/notification-history-store';
import {
  clearAllSimulations,
  clearNotificationHistory,
  markAllNotificationsRead,
  NotificationHistoryStore,
  PluginApiUnavailableError,
  resetAllShortcutOverrides,
  resetShortcutOverride,
  ShortcutOverrides,
  SimulationCleaners,
  setShortcutOverride,
} from '@keeptrack/plugin-api';
import { setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';

class Owner extends KeepTrackPlugin {
  readonly id: string = 'OwnerUnderTest';
  dependencies_: string[] = [];
  get scope(): PluginScope {
    return this.scope_;
  }
}

class ShortcutOwner extends Owner {
  readonly id = 'ShortcutEditor';
}

class NotificationOwner extends Owner {
  readonly id = 'NotificationHistory';
}

class MissileOwner extends Owner {
  readonly id = 'MissileSimulatorPlugin';
}

/** Constructs and registers the plugin the way the host loader does. */
const load = (PluginClass: new () => Owner): Owner => {
  const plugin = constructFirstPartyPlugin(PluginClass);

  PluginRegistry.addPlugin(plugin);

  return plugin;
};

const BINDING = { key: 'k', code: 'KeyK', ctrl: true, shift: false, alt: false };

describe('first-party commands', () => {
  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
  });

  it('a first-party scope sets, resets and resets all shortcut overrides, with a copied binding', () => {
    const set = vi.spyOn(HostShortcutOverrides, 'set').mockImplementation(() => undefined);
    const reset = vi.spyOn(HostShortcutOverrides, 'reset').mockImplementation(() => undefined);
    const resetAll = vi.spyOn(HostShortcutOverrides, 'resetAll').mockImplementation(() => undefined);
    const { scope } = load(ShortcutOwner);
    const binding = { ...BINDING, extra: 'dropped' };

    setShortcutOverride(scope, 'search.open', binding);
    resetShortcutOverride(scope, 'search.open');
    resetAllShortcutOverrides(scope);

    expect(set).toHaveBeenCalledWith('search.open', BINDING);
    expect(set.mock.calls[0][1]).not.toBe(binding);
    expect(reset).toHaveBeenCalledWith('search.open');
    expect(resetAll).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed id or binding before writing', () => {
    const set = vi.spyOn(HostShortcutOverrides, 'set').mockImplementation(() => undefined);
    const { scope } = load(ShortcutOwner);

    expect(() => setShortcutOverride(scope, '', BINDING)).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, 'x'.repeat(201), BINDING)).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, 'a', { ...BINDING, key: '' })).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, 'a', { ...BINDING, ctrl: 'yes' as never })).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, 'a', null as never)).toThrow(TypeError);
    expect(() => resetShortcutOverride(scope, 5 as never)).toThrow(TypeError);
    expect(set).not.toHaveBeenCalled();
  });

  it('a first-party scope marks the notification history read and clears it', () => {
    const markAllRead = vi.spyOn(HostNotificationHistoryStore, 'markAllRead').mockImplementation(() => undefined);
    const clear = vi.spyOn(HostNotificationHistoryStore, 'clear').mockImplementation(() => undefined);
    const { scope } = load(NotificationOwner);

    markAllNotificationsRead(scope);
    clearNotificationHistory(scope);
    expect(markAllRead).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('a first-party scope runs every simulation cleaner and gets a frozen copy of the counts', () => {
    const results = [{ id: 'a', label: 'A', count: 2 }];
    vi.spyOn(HostSimulationCleaners, 'clearAll').mockReturnValue(results);
    const cleared = clearAllSimulations(load(MissileOwner).scope);

    expect(cleared).toEqual(results);
    expect(cleared[0]).not.toBe(results[0]);
    expect(Object.isFrozen(cleared) && Object.isFrozen(cleared[0])).toBe(true);
  });

  describe('hostile', () => {
    it('community, hand-made and destroyed scopes change nothing', () => {
      const spies = [
        vi.spyOn(HostShortcutOverrides, 'set').mockImplementation(() => undefined),
        vi.spyOn(HostShortcutOverrides, 'reset').mockImplementation(() => undefined),
        vi.spyOn(HostShortcutOverrides, 'resetAll').mockImplementation(() => undefined),
        vi.spyOn(HostNotificationHistoryStore, 'markAllRead').mockImplementation(() => undefined),
        vi.spyOn(HostNotificationHistoryStore, 'clear').mockImplementation(() => undefined),
        vi.spyOn(HostSimulationCleaners, 'clearAll').mockReturnValue([]),
      ];
      const kept = constructFirstPartyPlugin(Owner).scope;

      kept.dispose();
      for (const scope of [new Owner().scope, new PluginScope('ShortcutEditorPlugin'), new PluginScope('NotificationHistoryPlugin'), kept, undefined as never]) {
        expect(() => setShortcutOverride(scope, 'search.open', BINDING)).toThrow(PluginApiUnavailableError);
        expect(() => resetShortcutOverride(scope, 'search.open')).toThrow(PluginApiUnavailableError);
        expect(() => resetAllShortcutOverrides(scope)).toThrow(PluginApiUnavailableError);
        expect(() => markAllNotificationsRead(scope)).toThrow(PluginApiUnavailableError);
        expect(() => clearNotificationHistory(scope)).toThrow(PluginApiUnavailableError);
        expect(() => clearAllSimulations(scope)).toThrow(PluginApiUnavailableError);
      }
      for (const spy of spies) {
        expect(spy).not.toHaveBeenCalled();
      }
    });

    it('the public store views still have no write members', () => {
      for (const name of ['set', 'reset', 'resetAll']) {
        expect((ShortcutOverrides as unknown as Record<string, unknown>)[name]).toBeUndefined();
      }
      for (const name of ['clearAll', 'unregister', 'reset']) {
        expect((SimulationCleaners as unknown as Record<string, unknown>)[name]).toBeUndefined();
      }
      for (const name of ['clear', 'markAllRead', 'resetForTests']) {
        expect((NotificationHistoryStore as unknown as Record<string, unknown>)[name]).toBeUndefined();
      }
    });
  });
});
