/**
 * The owner table of the owner-bound first-party commands: every command that changes or erases host state other plugins
 * depend on is declared once here, with the plugin ids that own the operation. This module is the only place that decides
 * who may call such a command; it is not exported from the public entry.
 *
 * A call is accepted only when all of these hold:
 * - the scope is one the host minted for a first-party plugin instance, and it is not disposed;
 * - the owner id comes from that mint record (never from an argument), and it is listed for the command below;
 * - the plugin registry holds exactly that plugin instance under that id (an impostor with the same id, or an instance
 *   that never finished loading, is refused).
 *
 * Adding an owner means editing this table; `__tests__/command-owners.test.ts` pins its contents and checks that only
 * the owners' plugin folders import each command, so a new owner also changes that test in review.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { liveFirstPartyScopeOwner } from '@app/engine/plugins/plugin-scope';
import { PluginApiUnavailableError } from './catalog-commands';

/** Who may call each owner-bound command, by plugin id. */
export const COMMAND_OWNER_TABLE = Object.freeze({
  clearAllPersistedSettings: Object.freeze(['DebugMenuPlugin']),
  replaceCatalog: Object.freeze(['CatalogBrowserPlugin', 'CatalogManagementPlugin', 'HistoricCatalogPlugin', 'ScenarioManagementMenu']),
  clearAllSimulations: Object.freeze(['MissileSimulatorPlugin']),
  setShortcutOverride: Object.freeze(['ShortcutEditor']),
  resetShortcutOverride: Object.freeze(['ShortcutEditor']),
  resetAllShortcutOverrides: Object.freeze(['ShortcutEditor']),
  markAllNotificationsRead: Object.freeze(['NotificationHistory']),
  clearNotificationHistory: Object.freeze(['NotificationHistory']),
  setDebugPicking: Object.freeze(['DebugMenuPlugin']),
  startTooltips: Object.freeze(['TooltipsPlugin']),
  reapplyLoginGates: Object.freeze(['ScenarioManagementMenu']),
} as const);

export type OwnedCommand = keyof typeof COMMAND_OWNER_TABLE;

/** True when `scope` belongs to the loaded plugin instance that owns `command`. */
export const isCommandOwnerScope = (scope: unknown, command: OwnedCommand): boolean => {
  const owner = liveFirstPartyScopeOwner(scope);
  const owners = (COMMAND_OWNER_TABLE as Readonly<Record<string, readonly string[] | undefined>>)[command];

  if (!owner || !owner.plugin || !owners?.includes(owner.ownerId)) {
    return false;
  }

  return (PluginRegistry.getPluginById(owner.ownerId) as object | null) === owner.plugin;
};

/** Throws {@link PluginApiUnavailableError} unless `scope` belongs to the loaded plugin instance that owns `command`. */
export const requireCommandOwner = (scope: unknown, command: OwnedCommand): void => {
  if (!isCommandOwnerScope(scope, command)) {
    throw new PluginApiUnavailableError(`${command}: only ${COMMAND_OWNER_TABLE[command].join(', ')} may call this, with its own scope`);
  }
};
