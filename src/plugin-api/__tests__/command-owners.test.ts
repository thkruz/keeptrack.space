/**
 * Owner-bound first-party commands: each command acts only for the loaded plugin instance that owns the operation, as
 * declared in the command owner table. Hostile cases: another live first-party plugin, an impostor under the owner's id,
 * a community plugin under the owner's id, a hand-made scope, a Proxy or prototype copy of the owner's scope and a
 * disposed scope all change nothing. Gate: the table is pinned here, and only the owners' folders import each command.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { CatalogLoader } from '@app/app/data/catalog-loader';
import { Tooltips as HostTooltips } from '@app/app/ui/tooltips';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { ShortcutOverrides as HostShortcutOverrides } from '@app/engine/core/shortcut-overrides';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { constructFirstPartyPlugin, markCommunityPlugin } from '@app/engine/plugins/plugin-access';
import { PluginScope } from '@app/engine/plugins/plugin-scope';
import { SimulationCleaners as HostSimulationCleaners } from '@app/engine/simulation/simulation-cleaners';
import { NotificationHistoryStore as HostNotificationHistoryStore } from '@app/engine/ui/notification-history-store';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import {
  clearAllPersistedSettings,
  clearAllSimulations,
  clearNotificationHistory,
  markAllNotificationsRead,
  PluginApiUnavailableError,
  reapplyLoginGates,
  resetAllShortcutOverrides,
  resetShortcutOverride,
  setDebugPicking,
  setShortcutOverride,
  startTooltips,
} from '@keeptrack/plugin-api';
import { replaceCatalog } from '@keeptrack/plugin-api/catalog';
import { setUnregisteredPluginsFirstPartyForTests } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { COMMAND_OWNER_TABLE, type OwnedCommand } from '../command-owners';

const pluginWithId = (id: string): (new () => KeepTrackPlugin & { readonly scope: PluginScope }) =>
  class extends KeepTrackPlugin {
    readonly id = id;
    dependencies_: string[] = [];
    get scope(): PluginScope {
      return this.scope_;
    }
  } as never;

/** Loads a first-party plugin with this id the way the host does: constructed by the loader, then registered. */
const loadFirstParty = (id: string): PluginScope => {
  const plugin = constructFirstPartyPlugin(pluginWithId(id));

  PluginRegistry.addPlugin(plugin);

  return plugin.scope;
};

const SHORTCUT_ID = 'SearchTestPlugin|F';
const BINDING = { key: 'k', code: 'KeyK', ctrl: true, shift: false, alt: false };

/** One call per command, with the host side it writes spied so a refused call can be shown to change nothing. */
const CALLS: Record<OwnedCommand, (scope: PluginScope) => unknown> = {
  clearAllPersistedSettings: (s) => clearAllPersistedSettings(s),
  replaceCatalog: (s) => replaceCatalog(s, { kind: 'default' }),
  clearAllSimulations: (s) => clearAllSimulations(s),
  setShortcutOverride: (s) => setShortcutOverride(s, SHORTCUT_ID, BINDING),
  resetShortcutOverride: (s) => resetShortcutOverride(s, SHORTCUT_ID),
  resetAllShortcutOverrides: (s) => resetAllShortcutOverrides(s),
  markAllNotificationsRead: (s) => markAllNotificationsRead(s),
  clearNotificationHistory: (s) => clearNotificationHistory(s),
  setDebugPicking: (s) => setDebugPicking(s, { overlay: true }),
  startTooltips: (s) => startTooltips(s),
  reapplyLoginGates: (s) => reapplyLoginGates(s, { notify: false }),
};

const spyHostWrites_ = () => [
  vi.spyOn(PersistenceManager.getInstance(), 'clear').mockImplementation(() => undefined),
  vi.spyOn(CatalogLoader, 'load').mockResolvedValue(undefined),
  vi.spyOn(HostSimulationCleaners, 'clearAll').mockReturnValue([]),
  vi.spyOn(HostShortcutOverrides, 'set').mockImplementation(() => undefined),
  vi.spyOn(HostShortcutOverrides, 'reset').mockImplementation(() => undefined),
  vi.spyOn(HostShortcutOverrides, 'resetAll').mockImplementation(() => undefined),
  vi.spyOn(HostNotificationHistoryStore, 'markAllRead').mockImplementation(() => undefined),
  vi.spyOn(HostNotificationHistoryStore, 'clear').mockImplementation(() => undefined),
  vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ debugShowPicking: false } as never),
  vi.spyOn(HostTooltips.getInstance(), 'install').mockImplementation(() => undefined),
];

/** The login-gate re-check registers one updateLoop listener; a refused call registers none. */
const spyLoginGateRecheck_ = () => {
  const on = vi.spyOn(EventBus.getInstance(), 'on');

  return () => on.mock.calls.filter(([event]) => event === EventBusEvent.updateLoop).length;
};

/** Runs `call` and reports whether it was refused with PluginApiUnavailableError (sync throw or rejected promise). */
const isRefused = async (call: () => unknown): Promise<boolean> => {
  try {
    await call();

    return false;
  } catch (e) {
    return e instanceof PluginApiUnavailableError;
  }
};

const COMMANDS = Object.keys(COMMAND_OWNER_TABLE) as OwnedCommand[];

describe('owner-bound first-party commands', () => {
  beforeAll(() => setUnregisteredPluginsFirstPartyForTests(false));
  afterAll(() => setUnregisteredPluginsFirstPartyForTests(true));
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    vi.restoreAllMocks();
    KeyboardShortcutRegistry.clear();
    KeyboardShortcutRegistry.register('SearchTestPlugin', [{ key: 'F', callback: () => undefined }]);
  });

  it.each(COMMANDS)('%s runs for each loaded owner', async (command) => {
    spyHostWrites_();
    for (const ownerId of COMMAND_OWNER_TABLE[command]) {
      PluginRegistry.unregisterAllPlugins();
      // Any error (refusal, validation) fails the test: the owner's call must go through.
      await CALLS[command](loadFirstParty(ownerId));
    }
  });

  describe('hostile', () => {
    it.each(COMMANDS)('%s refuses another live first-party plugin', async (command) => {
      const spies = spyHostWrites_();
      const other = COMMANDS.flatMap((c) => COMMAND_OWNER_TABLE[c]).find((id) => !COMMAND_OWNER_TABLE[command].includes(id as never)) as string;

      for (const id of [other, 'SensorListPlugin']) {
        expect(await isRefused(() => CALLS[command](loadFirstParty(id)))).toBe(true);
      }
      for (const spy of spies) {
        expect(spy).not.toHaveBeenCalled();
      }
    });

    it.each(COMMANDS)('%s refuses an impostor under the owner id, while the owner is loaded and while it is not', async (command) => {
      const spies = spyHostWrites_();
      const ownerId = COMMAND_OWNER_TABLE[command][0];

      // Never registered: a first-party instance under the owner's id that the registry does not hold.
      const unregistered = constructFirstPartyPlugin(pluginWithId(ownerId)).scope;

      expect(await isRefused(() => CALLS[command](unregistered))).toBe(true);

      // The real owner is loaded; a second instance under the same id is not the one the registry holds.
      loadFirstParty(ownerId);
      const impostor = constructFirstPartyPlugin(pluginWithId(ownerId)).scope;

      expect(await isRefused(() => CALLS[command](impostor))).toBe(true);
      for (const spy of spies) {
        expect(spy).not.toHaveBeenCalled();
      }
    });

    it.each(COMMANDS)('%s refuses community, hand-made, Proxy, prototype-copy, disposed and missing scopes', async (command) => {
      const spies = spyHostWrites_();
      const ownerId = COMMAND_OWNER_TABLE[command][0];
      const community = new (pluginWithId(ownerId))();

      markCommunityPlugin(community);
      const real = loadFirstParty(ownerId);
      const forged: unknown[] = [community.scope, new PluginScope(ownerId), new Proxy(real, {}), Object.create(real) as PluginScope, { ownerId }, undefined, null];

      for (const scope of forged) {
        expect(await isRefused(() => CALLS[command](scope as PluginScope))).toBe(true);
      }
      real.dispose();
      expect(await isRefused(() => CALLS[command](real))).toBe(true);
      for (const spy of spies) {
        expect(spy).not.toHaveBeenCalled();
      }
    });

    it('reapplyLoginGates registers no re-check for any refused scope', async () => {
      const ownerId = COMMAND_OWNER_TABLE.reapplyLoginGates[0];
      const community = new (pluginWithId(ownerId))();

      markCommunityPlugin(community);
      const other = loadFirstParty('SensorListPlugin');
      const impostor = constructFirstPartyPlugin(pluginWithId(ownerId)).scope;
      const recheckCount = spyLoginGateRecheck_();

      for (const scope of [other, impostor, community.scope, new PluginScope(ownerId), undefined]) {
        expect(await isRefused(() => reapplyLoginGates(scope as PluginScope, { notify: true }))).toBe(true);
      }
      expect(recheckCount()).toBe(0);
      reapplyLoginGates(loadFirstParty(ownerId), { notify: false });
      expect(recheckCount()).toBe(1);
    });

    it('setDebugPicking and reapplyLoginGates validate their options before acting', () => {
      const debug = loadFirstParty('DebugMenuPlugin');
      const dots = { debugShowPicking: false };

      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
      for (const bad of [null, 'on', { overlay: 'yes' }, { mobile: 1 }]) {
        expect(() => setDebugPicking(debug, bad as never)).toThrow(TypeError);
      }
      expect(dots.debugShowPicking).toBe(false);
      setDebugPicking(debug, { overlay: true });
      expect(dots.debugShowPicking).toBe(true);
      PluginRegistry.unregisterAllPlugins();
      expect(() => reapplyLoginGates(loadFirstParty('ScenarioManagementMenu'), { notify: 'yes' } as never)).toThrow(TypeError);
    });

    it('startTooltips removes the tooltip layer when the owner scope is disposed', () => {
      const owner = loadFirstParty('TooltipsPlugin');
      const reset = vi.spyOn(HostTooltips, 'reset');

      startTooltips(owner);
      expect(reset).not.toHaveBeenCalled();
      owner.dispose();
      expect(reset).toHaveBeenCalledTimes(1);
    });

    it('the owner table is frozen at every level', () => {
      expect(Object.isFrozen(COMMAND_OWNER_TABLE)).toBe(true);
      for (const owners of Object.values(COMMAND_OWNER_TABLE)) {
        expect(Object.isFrozen(owners)).toBe(true);
      }
    });
  });

  describe('gate', () => {
    it('pins the owner table: adding an owner changes this reviewed test', () => {
      expect(COMMAND_OWNER_TABLE).toEqual({
        clearAllPersistedSettings: ['DebugMenuPlugin'],
        replaceCatalog: ['CatalogBrowserPlugin', 'CatalogManagementPlugin', 'HistoricCatalogPlugin', 'ScenarioManagementMenu'],
        clearAllSimulations: ['MissileSimulatorPlugin'],
        setShortcutOverride: ['ShortcutEditor'],
        resetShortcutOverride: ['ShortcutEditor'],
        resetAllShortcutOverrides: ['ShortcutEditor'],
        markAllNotificationsRead: ['NotificationHistory'],
        clearNotificationHistory: ['NotificationHistory'],
        setDebugPicking: ['DebugMenuPlugin'],
        startTooltips: ['TooltipsPlugin'],
        reapplyLoginGates: ['ScenarioManagementMenu'],
      });
    });

    /*
     * Files that call an owner-bound command but are not inside an owner's folder. Each one only forwards the scope it is
     * given; the runtime check above still decides. Adding a file here is a reviewed change.
     */
    const FORWARDERS: Partial<Record<OwnedCommand, readonly string[]>> = {
      clearAllSimulations: ['src/plugins/simulation-cleaners/clear-all-simulations.ts'],
    };

    const proDir = resolve(__dirname, '../../../src/plugins-pro');
    const hasPro = existsSync(proDir) && readdirSync(proDir).length > 0;
    const proOnly = new Set(['DebugMenuPlugin', 'HistoricCatalogPlugin', 'NotificationHistory']);

    it.each(hasPro ? ['OSS', 'Pro'] : ['OSS'])('only owners call each command in %s', (edition) => {
      const root = resolve(__dirname, '../../..');
      const files: string[] = [];
      const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
          const path = join(dir, name);

          if (statSync(path).isDirectory()) {
            if (name !== '__tests__' && name !== 'node_modules' && name !== 'scripts') {
              walk(path);
            }
          } else if (name.endsWith('.ts') && !name.endsWith('.d.ts') && !name.endsWith('.test.ts')) {
            files.push(path);
          }
        }
      };

      walk(join(root, 'src/plugins'));
      if (edition === 'Pro') {
        walk(proDir);
      }
      const sources = files.map((path) => ({ rel: relative(root, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }));
      const folderOf = (id: string): string[] => sources.filter((s) => s.text.includes(`readonly id = '${id}'`)).map((s) => s.rel.slice(0, s.rel.lastIndexOf('/') + 1));

      for (const command of COMMANDS) {
        const ownerFolders = COMMAND_OWNER_TABLE[command].flatMap(folderOf);
        const callers = sources.filter((s) => new RegExp(`\\b${command}\\(`, 'u').test(s.text) && /@keeptrack\/plugin-api/u.test(s.text)).map((s) => s.rel);
        const strays = callers.filter((rel) => !ownerFolders.some((f) => rel.startsWith(f)) && !(FORWARDERS[command] ?? []).includes(rel));

        for (const id of COMMAND_OWNER_TABLE[command]) {
          if (edition === 'Pro' || !proOnly.has(id)) {
            expect(folderOf(id).length, `${command}: no owner folder found for ${id}`).toBeGreaterThan(0);
          }
        }
        expect(strays, `${command} is called outside its owners' folders`).toEqual([]);
      }
    });
  });
});
