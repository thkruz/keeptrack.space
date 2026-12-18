/**
 * First-party commands for the shortcut overrides and the notification history: they act for a live first-party plugin
 * scope only. Hostile cases: a community plugin, a hand-made scope under the owner's id and a destroyed plugin's kept
 * scope change nothing, and the public store views still lack the write members.
 */

import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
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
/** A registered, rebindable shortcut ('F' for the test search plugin) and a key the host dispatches itself. */
const SHORTCUT_ID = 'SearchTestPlugin|F';
const registerShortcuts_ = (): void => {
  KeyboardShortcutRegistry.clear();
  KeyboardShortcutRegistry.register('SearchTestPlugin', [{ key: 'F', callback: () => undefined }]);
  KeyboardShortcutRegistry.register('OtherTestPlugin', [{ key: 'G', callback: () => undefined }]);
  KeyboardShortcutRegistry.registerInfo('HostCamera', [{ key: 'W', callback: () => undefined }]);
};

describe('first-party commands', () => {
  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
    registerShortcuts_();
  });

  it('a first-party scope sets, resets and resets all shortcut overrides, with a copied binding', () => {
    const set = vi.spyOn(HostShortcutOverrides, 'set').mockImplementation(() => undefined);
    const reset = vi.spyOn(HostShortcutOverrides, 'reset').mockImplementation(() => undefined);
    const resetAll = vi.spyOn(HostShortcutOverrides, 'resetAll').mockImplementation(() => undefined);
    const { scope } = load(ShortcutOwner);
    const binding = { ...BINDING, extra: 'dropped' };

    setShortcutOverride(scope, SHORTCUT_ID, binding);
    resetShortcutOverride(scope, SHORTCUT_ID);
    resetAllShortcutOverrides(scope);

    expect(set).toHaveBeenCalledWith(SHORTCUT_ID, BINDING);
    expect(set.mock.calls[0][1]).not.toBe(binding);
    expect(reset).toHaveBeenCalledWith(SHORTCUT_ID);
    expect(resetAll).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed id or binding before writing', () => {
    const set = vi.spyOn(HostShortcutOverrides, 'set').mockImplementation(() => undefined);
    const { scope } = load(ShortcutOwner);

    expect(() => setShortcutOverride(scope, '', BINDING)).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, 'x'.repeat(201), BINDING)).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, { ...BINDING, key: '' })).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, { ...BINDING, ctrl: 'yes' as never })).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, null as never)).toThrow(TypeError);
    expect(() => resetShortcutOverride(scope, 5 as never)).toThrow(TypeError);
    expect(set).not.toHaveBeenCalled();
  });

  it('rejects an unregistered id, a bare modifier, an over-long key and a taken or reserved combination before writing', () => {
    const set = vi.spyOn(HostShortcutOverrides, 'set').mockImplementation(() => undefined);
    const reset = vi.spyOn(HostShortcutOverrides, 'reset').mockImplementation(() => undefined);
    const { scope } = load(ShortcutOwner);
    const plain = { ctrl: false, shift: false, alt: false };

    expect(() => setShortcutOverride(scope, 'NoSuchPlugin|F', BINDING)).toThrow(RangeError);
    expect(() => setShortcutOverride(scope, 'HostCamera|W', BINDING)).toThrow(RangeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, { key: 'Shift', ...plain })).toThrow(RangeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, { key: 'G', ...plain })).toThrow(RangeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, { key: 'W', ...plain })).toThrow(RangeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, { key: 'x'.repeat(33), ...plain })).toThrow(TypeError);
    expect(() => setShortcutOverride(scope, SHORTCUT_ID, { key: 'x', code: 'y'.repeat(33), ...plain })).toThrow(TypeError);
    expect(() => resetShortcutOverride(scope, 'NoSuchPlugin|F')).toThrow(RangeError);
    expect(set).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();

    // Rebinding to its own default combination and to a free key both pass.
    setShortcutOverride(scope, SHORTCUT_ID, { key: 'F', ...plain });
    setShortcutOverride(scope, SHORTCUT_ID, { key: 'H', ...plain });
    expect(set).toHaveBeenCalledTimes(2);
  });

  it('resets a stored override whose plugin is no longer registered', () => {
    const reset = vi.spyOn(HostShortcutOverrides, 'reset').mockImplementation(() => undefined);
    const { scope } = load(ShortcutOwner);

    vi.spyOn(HostShortcutOverrides, 'get').mockImplementation((id) => (id === 'GonePlugin|Q' ? { key: 'R', ctrl: false, shift: false, alt: false } : undefined));
    resetShortcutOverride(scope, 'GonePlugin|Q');
    expect(reset).toHaveBeenCalledWith('GonePlugin|Q');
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
        expect(() => setShortcutOverride(scope, SHORTCUT_ID, BINDING)).toThrow(PluginApiUnavailableError);
        expect(() => resetShortcutOverride(scope, SHORTCUT_ID)).toThrow(PluginApiUnavailableError);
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
