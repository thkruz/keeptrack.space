/**
 * The key table of the capability registry: every host-known capability key is declared once here, with the plugin ids
 * that may provide it. This module is the only place that decides who may register what.
 *
 * - A first-party key is provided by its declared first-party plugin and nobody else; a second registration, or a
 *   registration by another plugin, throws.
 * - A derived key (`menu`, `statusBarItems`, `settingsContributions`, `commandPalette`, `keyboardShortcuts`,
 *   `scenarioState`) is produced by the host from what a plugin declares; no plugin may register it.
 * - A community plugin may register only keys that start with its own plugin id and a slash, such as `my-plugin/stats`.
 */

/** Marker for keys the host derives; nobody registers them. */
export const DERIVED_KEY = 'derived' as const;

/** Who may provide each host-known key, by plugin id. */
export const CAPABILITY_KEY_TABLE = Object.freeze({
  menu: DERIVED_KEY,
  statusBarItems: DERIVED_KEY,
  settingsContributions: DERIVED_KEY,
  commandPalette: DERIVED_KEY,
  keyboardShortcuts: DERIVED_KEY,
  scenarioState: DERIVED_KEY,
  account: Object.freeze(['UserAccountPlugin']),
  customSensors: Object.freeze(['CustomSensorPlugin']),
  savedSearches: Object.freeze(['FindSatPlugin']),
  favorites: Object.freeze(['FavoritesMenuPlugin']),
  selection: Object.freeze(['SelectSatManager']),
  watchlist: Object.freeze(['WatchlistPlugin']),
  batchReports: Object.freeze(['ReportsPlugin']),
  burnHistory: Object.freeze(['ManeuverPlugin']),
  theme: Object.freeze(['ThemeSwitcher']),
  statusBar: Object.freeze(['StatusBar']),
  persona: Object.freeze(['OnboardingPlugin']),
  missiles: Object.freeze(['MissileSimulatorPlugin']),
  stars: Object.freeze(['StarsPlugin']),
  sensorFov: Object.freeze(['SensorFov']),
  setScreening: Object.freeze(['DebrisScreening']),
  workspace: Object.freeze(['ScenarioManagementMenu']),
  launchFeed: Object.freeze(['TheSpaceDevLaunchCalendarPlugin']),
  noticeFeed: Object.freeze(['KtocNoticesPlugin']),
  reentryFeed: Object.freeze(['Reentries']),
  closeApproachFeed: Object.freeze(['Collisions']),
} as const);

export type HostCapabilityKey = keyof typeof CAPABILITY_KEY_TABLE;

/**
 * A key a community plugin may register: `<its plugin id>/<name>`. Pass the plugin's id literal as `Id` to pin the prefix
 * (`CommunityCapabilityKey<'my-plugin'>`); the host also checks the prefix at registration against the registering
 * plugin's verified id, so a plugin cannot register under another plugin's prefix.
 */
export type CommunityCapabilityKey<Id extends string = string> = `${Id}/${string}`;

/** Throws unless `ownerId` (a first-party scope) may provide `key`. */
export const assertMayProvide = (key: string, ownerId: string, isCommunity: boolean): void => {
  if (isCommunity) {
    if (!key.startsWith(`${ownerId}/`) || key.length === ownerId.length + 1) {
      throw new Error(`Capability '${key}': a community plugin may register only keys that start with its own id, such as '${ownerId}/name'.`);
    }

    return;
  }
  const allowed = (CAPABILITY_KEY_TABLE as Readonly<Record<string, unknown>>)[key];

  if (allowed === undefined) {
    throw new Error(`Capability '${key}' is not declared in the capability key table.`);
  }
  if (allowed === DERIVED_KEY) {
    throw new Error(`Capability '${key}' is derived by the host; no plugin registers it.`);
  }
  if (!(allowed as readonly string[]).includes(ownerId)) {
    throw new Error(`Capability '${key}' may be provided only by ${(allowed as readonly string[]).join(', ')}, not by ${ownerId}.`);
  }
};
