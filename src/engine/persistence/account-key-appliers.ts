import { type Disposable, toDisposable } from '../core/disposable';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { PersistenceManager } from './persistence-manager';
import { StorageKey } from './storage-key';
import { isAccountKey } from './storage-scope';

/**
 * Applies one synced key to the running app. `raw` is the stored value, or null when the profile being shown never
 * stored the key: the applier then restores the key's default, taken from the code's own initial values (settings class
 * defaults, store initial state), so a profile switch leaves nothing of the previous profile's value behind.
 *
 * An applier may return a function to run once after the whole batch (for example "redraw the orbits" or "rebuild the
 * menu"): the same function returned for several keys runs once, so applying every key costs one refresh, not 60.
 */
export type AccountKeyApplier = (raw: string | null) => void | (() => void);

/** Who applies the key: `oss` appliers register here, `pro` appliers register from the Pro plugin that owns the key. */
export type AccountKeyOwner = 'oss' | 'pro' | 'unused';

export interface AccountKeyEntry {
  readonly key: StorageKey;
  readonly owner: AccountKeyOwner;
  /** Where the default comes from (read by people; the applier is what restores it). */
  readonly defaultSource: string;
}

const SETTINGS_TABLE = 'persisted settings table: the value the settings class held at boot, before any stored value loaded';
const SEARCH = 'search settings plugin: the settings class value captured when the plugin initialises';

/**
 * Every key whose storage scope is Account has one row here. A drift test fails when the scope list and this table
 * disagree, so a key added later cannot ship without a default and an owner.
 */
export const ACCOUNT_KEY_TABLE: readonly AccountKeyEntry[] = [
  // Settings menu (persisted settings table)
  ...[
    StorageKey.SETTINGS_DRAW_CAMERA_WIDGET,
    StorageKey.SETTINGS_DRAW_ORBITS,
    StorageKey.SETTINGS_DRAW_TRAILING_ORBITS,
    StorageKey.SETTINGS_DRAW_ECF,
    StorageKey.SETTINGS_DRAW_IN_COVERAGE_LINES,
    StorageKey.SETTINGS_THEME,
    StorageKey.SETTINGS_DRAW_BLACK_EARTH,
    StorageKey.SETTINGS_DRAW_ATMOSPHERE,
    StorageKey.SETTINGS_DRAW_MILKY_WAY,
    StorageKey.SETTINGS_DRAW_ASTEROID_BELT,
    StorageKey.SETTINGS_GRAY_SKYBOX,
    StorageKey.SETTINGS_ECI_ON_HOVER,
    StorageKey.SETTINGS_COMPENSATE_EARTH_ROTATION,
    StorageKey.SETTINGS_ECF_ORBIT_COUNT,
    StorageKey.SETTINGS_DEMO_MODE,
    StorageKey.SETTINGS_SAT_LABEL_MODE_V2,
    StorageKey.SETTINGS_FREEZE_PROP_RATE_ON_DRAG,
    StorageKey.SETTINGS_DISABLE_TIME_MACHINE_TOASTS,
    StorageKey.SETTINGS_DISABLE_TOASTS,
    StorageKey.SETTINGS_FOCUS_ON_SAT_WHEN_SELECTED,
    StorageKey.SETTINGS_DRAW_AURORA,
    StorageKey.SETTINGS_DRAW_GRATICULE,
    StorageKey.SETTINGS_DRAW_NIGHT_AS_DAY,
    StorageKey.SETTINGS_DRAW_FLAT_MAP_TERMINATOR,
    StorageKey.SETTINGS_DRAW_SUN,
    StorageKey.SETTINGS_CONFIDENCE_LEVELS,
    StorageKey.SETTINGS_DRAW_COVARIANCE_ELLIPSOID,
    StorageKey.SETTINGS_COVARIANCE_CONFIDENCE_LEVEL,
  ].map((key): AccountKeyEntry => ({ key, owner: 'oss', defaultSource: SETTINGS_TABLE })),

  // Search settings
  ...[
    StorageKey.SETTINGS_SEARCH_LIMIT,
    StorageKey.SETTINGS_SHOW_DECAYED_IN_SEARCH,
    StorageKey.SETTINGS_MINIMUM_SEARCH_CHARACTERS,
    StorageKey.SETTINGS_SHOW_VIMPEL_IN_SEARCH,
    StorageKey.SETTINGS_SEARCHABLE_FIELDS,
    StorageKey.SETTINGS_SEARCHABLE_TYPES,
  ].map((key): AccountKeyEntry => ({ key, owner: 'oss', defaultSource: SEARCH })),

  { key: StorageKey.IS_ADVICE_ENABLED, owner: 'oss', defaultSource: 'advice manager: advice is on' },
  { key: StorageKey.SETTINGS_HIDE_OTHER_SATS, owner: 'oss', defaultSource: 'hide-other-sats plugin: off' },
  { key: StorageKey.LAST_MAP, owner: 'oss', defaultSource: 'settings class: the earth day-texture style the session booted with' },
  { key: StorageKey.EARTH_PRESET, owner: 'oss', defaultSource: 'earth presets plugin: the preset the plugin initialised with' },
  { key: StorageKey.COLOR_SCHEME, owner: 'oss', defaultSource: 'color scheme manager: the default scheme of the settings class' },
  { key: StorageKey.LEGEND_HIDDEN_FLAGS, owner: 'oss', defaultSource: 'color scheme manager: no hidden legend entries' },
  { key: StorageKey.SETTINGS_DOT_COLORS, owner: 'oss', defaultSource: 'settings class: default dot colours (setColorSettings)' },
  { key: StorageKey.DRAWER_GROUP_STATES, owner: 'oss', defaultSource: 'plugin drawer: no stored group states' },
  { key: StorageKey.DRAWER_RECENT_PLUGINS, owner: 'oss', defaultSource: 'plugin drawer: empty recent list' },
  { key: StorageKey.STATUS_BAR_VISIBLE, owner: 'oss', defaultSource: 'status bar: visible' },
  { key: StorageKey.STATUS_BAR_HIDDEN_ITEMS, owner: 'oss', defaultSource: 'status bar: nothing hidden' },
  { key: StorageKey.SHORTCUT_OVERRIDES, owner: 'oss', defaultSource: 'shortcut overrides: no overrides' },
  { key: StorageKey.DISPLAY_TIME_ZONE, owner: 'oss', defaultSource: 'display time zone: UTC' },
  { key: StorageKey.CURRENT_SENSOR, owner: 'oss', defaultSource: 'sensor manager: no sensor selected' },
  { key: StorageKey.CUSTOM_SENSORS, owner: 'oss', defaultSource: 'custom sensor plugin: no custom sensors' },
  { key: StorageKey.CUSTOM_SITE_REGISTRY, owner: 'oss', defaultSource: 'custom site registry: no saved sites' },
  { key: StorageKey.WATCHLIST_LIST, owner: 'oss', defaultSource: 'watchlist plugin: empty list' },

  // Pro-owned: appliers register from the Pro plugins (later package)
  { key: StorageKey.SATELLITE_LISTS, owner: 'pro', defaultSource: 'pro watchlist: no saved lists' },
  { key: StorageKey.FAVORITES_LIST, owner: 'pro', defaultSource: 'pro favourites: empty list' },
  { key: StorageKey.NEIGHBORHOOD_WATCH_LIST, owner: 'pro', defaultSource: 'pro neighborhood watch: empty list' },
  { key: StorageKey.FIND_SAT_PRO_SAVED_SEARCHES, owner: 'pro', defaultSource: 'pro find-sat: no saved searches' },
  { key: StorageKey.OBSERVATION_STATIONS, owner: 'pro', defaultSource: 'pro observation reader: no saved stations (empty list)' },
  { key: StorageKey.SCENARIO_LIBRARY, owner: 'pro', defaultSource: 'pro scenario library: empty library' },
  { key: StorageKey.ACHIEVEMENT_COUNTERS, owner: 'pro', defaultSource: 'pro achievements: no counters' },
  { key: StorageKey.COLOR_SCHEME_OVERRIDES, owner: 'pro', defaultSource: 'pro color scheme editor: no overrides' },
  { key: StorageKey.SYMBOLOGY_CONFIG, owner: 'pro', defaultSource: 'pro symbology: default config' },
  { key: StorageKey.SAVED_LAYOUTS, owner: 'pro', defaultSource: 'pro layouts: no saved layouts' },
  { key: StorageKey.MULTI_VIEW_SETTINGS, owner: 'pro', defaultSource: 'pro multi-view: plugin defaults' },
  { key: StorageKey.STARS_SETTINGS, owner: 'pro', defaultSource: 'pro stars: plugin defaults' },
  { key: StorageKey.STEREO_MAP_SETTINGS, owner: 'pro', defaultSource: 'pro stereo map: plugin defaults' },

  // Nothing reads this key; it is listed so the table covers every Account key
  { key: StorageKey.SYMBOLOGY_ENABLED, owner: 'unused', defaultSource: 'none: no reader' },
];

const tableByKey_ = new Map<StorageKey, AccountKeyEntry>(ACCOUNT_KEY_TABLE.map((entry) => [entry.key, entry]));
/** Per key: the main applier (part '') and any side-effect parts other plugins add; the main part runs first. */
const appliers_ = new Map<StorageKey, Map<string, AccountKeyApplier>>();

export const getAccountKeyEntry = (key: StorageKey): AccountKeyEntry | undefined => tableByKey_.get(key);

const recordedDefaults_ = new Map<StorageKey, string | null>();

/** Record the value a key shows when a profile stores nothing for it, where the app only knows it at boot (before a stored value loads). */
export const recordAccountKeyDefault = (key: StorageKey, raw: string | null): void => {
  recordedDefaults_.set(key, raw);
};

export const getAccountKeyDefault = (key: StorageKey): string | null => recordedDefaults_.get(key) ?? null;

export const hasAccountKeyApplier = (key: StorageKey): boolean => (appliers_.get(key)?.size ?? 0) > 0;

/**
 * Register the function that applies `key` to the running app. Only Account keys are accepted: a Device key is never
 * touched by a profile switch. A later registration for the same key replaces the earlier one (a plugin re-created in
 * a test); the returned handle removes the registration while it is still the current one.
 */
export const registerAccountKeyApplier = (key: StorageKey, applier: AccountKeyApplier, part = ''): Disposable => {
  if (!isAccountKey(key)) {
    throw new Error(`registerAccountKeyApplier: ${key} is not an account key`);
  }
  ensureListening_();
  const parts = appliers_.get(key) ?? new Map<string, AccountKeyApplier>();

  parts.set(part, applier);
  appliers_.set(key, parts);

  return toDisposable(() => {
    if (parts.get(part) === applier) {
      parts.delete(part);
    }
  });
};

/**
 * Apply `raw` (or the default when `raw` is null) to the running app for one key. Returns false when the key is not an
 * Account key or nothing is registered for it. Device keys never run a handler.
 */
export const applyAccountKey = (key: StorageKey, raw: string | null): boolean => {
  const finalizers = new Set<() => void>();
  const applied = runApplier_(key, raw, finalizers);

  runFinalizers_(finalizers);

  return applied;
};

/**
 * Apply every key in `keys` from the stored values (the persistence cache), each null meaning the default, then run
 * the batch finalizers once. This is the entry point of a profile switch and of `remoteSettingsApplied`.
 */
export const applyAccountKeys = (keys: readonly StorageKey[]): void => {
  const persistence = PersistenceManager.getInstance();
  const finalizers = new Set<() => void>();

  for (const key of keys) {
    if (isAccountKey(key)) {
      runApplier_(key, persistence.getItem(key), finalizers);
    }
  }
  runFinalizers_(finalizers);
};

/** Every Account key, for the caller that moves the whole app to another profile. */
export const applyAllAccountKeys = (): void => {
  applyAccountKeys(ACCOUNT_KEY_TABLE.map((entry) => entry.key));
};

function runApplier_(key: StorageKey, raw: string | null, finalizers: Set<() => void>): boolean {
  const parts = isAccountKey(key) ? appliers_.get(key) : undefined;

  if (!parts || parts.size === 0) {
    return false;
  }
  const ordered = [...parts.entries()].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0));

  for (const [, applier] of ordered) {
    try {
      const finalizer = applier(raw);

      if (typeof finalizer === 'function') {
        finalizers.add(finalizer);
      }
    } catch (err) {
      // One owner failing must not leave the keys after it on the previous profile's values
      // eslint-disable-next-line no-console
      console.warn(`Account key ${key} could not be applied`, err);
    }
  }

  return true;
}

function runFinalizers_(finalizers: Set<() => void>): void {
  for (const finalizer of finalizers) {
    try {
      finalizer();
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('Account key batch refresh failed', err);
    }
  }
}

let subscription_: Disposable | null = null;

/**
 * The one `remoteSettingsApplied` subscription, owned by no plugin so a plugin being destroyed cannot take it away.
 * It is re-made on every registration, which also covers an event bus that was cleared or replaced (tests).
 */
function ensureListening_(): void {
  const bus = EventBus.getInstance();

  subscription_?.dispose();
  subscription_ = bus.runAs(null, () => bus.on(EventBusEvent.remoteSettingsApplied, (changedKeys) => applyAccountKeys(changedKeys)));
}
