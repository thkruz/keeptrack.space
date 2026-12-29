/**
 * Plugin capabilities (Plugin API 2.0): the one way a plugin offers a narrow, frozen object to other plugins.
 *
 * A capability is a typed key plus a provider object. The owning plugin registers the provider with
 * `scope_.provideCapability`; consumers read it with {@link getCapability} or {@link getCapabilityEntries}. A consumer never
 * receives the plugin instance. Providers are deep-frozen at registration, so a consumer cannot replace a member. When the
 * owner is not loaded (disabled, failed to load or destroyed) its providers are absent: `getCapability` returns
 * `undefined` and `getCapabilityEntries` omits them, and a reference a consumer kept becomes inert: every call or read
 * throws {@link PluginApiUnavailableError}. Look a capability up at use time and do not cache it.
 *
 * Registration goes through the plugin's own scope (`this.scope_.provideCapability(key, provider)`), so the owner is the
 * registering plugin, never a string the caller chooses. Host keys are declared once in `capability-keys.ts`; a community
 * plugin registers only keys under its own id, such as `my-plugin/stats`.
 *
 * Some capabilities are derived by the host from what a plugin already declares (a bottom icon, status-bar items,
 * settings sections, command-palette commands, scenario state), so those plugins publish nothing themselves.
 */

import type { Disposable } from '@app/engine/core/disposable';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { ICommandPaletteCommand, IKeyboardShortcut, ISettingsContribution } from '@app/engine/plugins/core/plugin-capabilities';
import { isCommunityPlugin, isFirstPartyPluginId, isTestLegacyOriginMode } from '@app/engine/plugins/plugin-access';
import { installCapabilityRegistrar, installOwnerVerifier } from '@app/engine/plugins/plugin-scope';
import { assertMayProvide, type CommunityCapabilityKey } from './capability-keys';
import { PluginApiUnavailableError } from './catalog-commands';
import type { FeedCapability } from './data-feed';

/** The bottom-icon menu of a plugin that has one. Derived by the host. */
export interface MenuCapability {
  /** Element id of the bottom icon; undefined for a plugin that has a side menu but no bottom icon. */
  readonly iconElementId: string | undefined;
  readonly iconLabel: string;
  readonly iconImage: string | undefined;
  readonly sideMenuElementId: string | undefined;
  readonly sideMenuTitle: string | undefined;
  readonly isOpen: boolean;
  readonly isIconDisabled: boolean;
  readonly requiresSensor: boolean;
  readonly requiresSatellite: boolean;
  /** True when the menu sits behind the login gate. */
  readonly isLoginRequired: boolean;
  /** The shortcut keys the plugin declares, as `key` strings. */
  readonly shortcutKeys: readonly string[];
  /** Click the bottom icon as a user would (opens a closed menu, closes an open one). A gated menu does nothing while the gate is closed. */
  toggle(): void;
  /** Runs the login gate check as a click would: false (and the sign-in prompt) when the menu is gated and the user is signed out. */
  enforceLoginGate(): boolean;
  /** Runs the icon's own click handler (what a user click does), falling back to {@link MenuCapability.toggle}. A gated menu does nothing while the gate is closed. */
  click(): void;
  open(): void;
  close(): void;
}

/** A plugin's status-bar items. Derived by the host. */
export interface StatusBarItemsCapability {
  getItems(): readonly unknown[];
}

/** A plugin's settings sections. Derived by the host. */
export interface SettingsContributionsCapability {
  /** The plugin's sections, singular one first. A throwing plugin yields an empty list (logged). */
  getContributions(): readonly ISettingsContribution[];
}

/** A plugin's command-palette commands. Derived by the host. */
export interface CommandPaletteCapability {
  getCommands(): readonly ICommandPaletteCommand[];
}

/** A plugin's keyboard shortcuts. Derived by the host. */
export interface KeyboardShortcutsCapability {
  getShortcuts(): readonly IKeyboardShortcut[];
}

/** A plugin's scenario hooks (the plugin implements captureScenario, restoreScenario and scenarioKeys). Derived by the host. */
export interface ScenarioStateCapability {
  readonly scenarioKeys: readonly string[];
  capture(): object;
  restore(state: object, warnings: string[]): void;
}

/**
 * The account plugin's public view: whether a user is signed in, and the command that opens the login dialog. Identity
 * (id, name, organisation, email) and the API key are never on this view; first-party consumers read the identity through
 * `/internal`.
 */
export interface AccountCapability {
  readonly isSignedIn: boolean;
  /** Opens the login dialog. */
  openLogin(): void;
}

/** The custom-sensor plugin's saved sites. */
export interface CustomSensorsCapability {
  listSavedSites(): readonly { readonly id: string; readonly name: string; readonly location: string }[];
  makeSavedSiteCurrent(id: string): void;
  /** Keeps the listed local saves from being overwritten while a remote copy loads. */
  holdSavesForRemote(changed: readonly string[]): void;
}

/** The find-satellite plugin's saved searches. */
export interface SavedSearchesCapability {
  listSavedSearchNames(): readonly string[];
  hasSavedSearch(name: string): boolean;
  runSavedSearch(name: string): unknown[];
}

/** The favourites drawer. */
export interface FavoritesCapability {
  handleExternalFavoritesChange(): void;
}

/** Selection read-out of the select-satellite manager. */
export interface SelectionCapability {
  readonly selectedSat: number;
  readonly secondarySat: number;
}

/** The watchlist plugin. */
export interface WatchlistCapability {
  /** Add a catalog object. Throws RangeError for an id that is not a non-negative integer; a duplicate shows the plugin's own warning. */
  addSat(id: number): void;
  /** Remove a catalog object. Throws RangeError for an id that is not a non-negative integer; an id not on the list is ignored. */
  removeSat(id: number): void;
  /** True when the catalog id is on the active list. */
  hasSat(id: number): boolean;
  /** The catalog ids on the active list, as a new frozen array. */
  getSatelliteIds(): readonly number[];
}

/** The batch report launcher. */
export interface BatchReportsCapability {
  openForBatch(source: 'watchlist'): void;
}

/** Burn history of the maneuver plugin. */
export interface BurnHistoryCapability {
  /** The burn chain that produced the object with this catalog number, or null. */
  getBurnChain(sccNum: string): { readonly records: readonly object[] } | null | undefined;
}

/** The theme switcher. */
export interface ThemeCapability {
  readonly theme: string;
  setTheme(theme: string): void;
}

/** The status bar visibility. */
export interface StatusBarCapability {
  readonly isVisible: boolean;
  readonly hiddenItemIds: readonly string[];
  setVisible(visible: boolean): void;
  setItemHidden(id: string, hidden: boolean): void;
}

/** The onboarding persona. */
export interface PersonaCapability {
  getPersona(): string | null;
  setPersona(persona: string | null): void;
}

/** The sensor field-of-view plugin's command. */
export interface SensorFovCapability {
  enableFovView(): void;
}

/** The star layer's view and commands. */
export interface StarsCapability {
  readonly isConstellationsShown: boolean;
  readonly isShowLabels: boolean;
  readonly vmagLimit: number;
  readonly loadedStarCount: number;
  readonly loadedConstellationCount: number;
  toggleConstellations(): void;
  setShowLabels(value: boolean): void;
  setVmagLimit(value: number): void;
  /** Highlights the constellation matching `query`; returns its name, or null. */
  highlightConstellation(query: string): string | null;
}

/** The missile simulator's saved missiles, as plain records. */
export interface MissilesCapability {
  captureMissiles(): object[];
  /** Replaces the missiles; returns the names that found no free slot. */
  restoreMissiles(saved: readonly object[]): string[];
}

/** The last set-screening run of the debris-screening plugin, as a read-only snapshot. */
export interface SetScreeningCapability {
  readonly setScreening:
    | {
        readonly events?: readonly object[];
        readonly status?: 'complete' | 'cancelled' | 'capped' | null;
        readonly windowsAssessed?: number | null;
        readonly windowsTotal?: number | null;
        readonly lastStats?: { readonly windows?: number } | null;
      }
    | undefined;
}

/** The scenario plugin's workspace capture and restore. */
export interface WorkspaceCapability {
  captureWorkspace(flags: Readonly<Record<string, boolean>>): object;
  /** Applies a captured workspace; returns user-facing warnings. */
  restoreWorkspace(workspace: object): string[];
}

/** An upcoming launch from the launch calendar. Times are ms since the Unix epoch, or null when the source gives none. */
export interface LaunchFeedItem {
  readonly name: string;
  readonly agency: string;
  readonly country: string;
  readonly location: string;
  readonly rocket: string;
  readonly missionName: string;
  readonly missionType: string;
  readonly windowStartMs: number | null;
  readonly windowEndMs: number | null;
}

/** A KTOC notice: the newest 100, canceled ones included. Times are ms since the Unix epoch. */
export interface NoticeFeedItem {
  readonly id: string;
  readonly noradId: number;
  readonly eventType: string;
  readonly title: string;
  readonly url: string;
  /** As the server sends it, such as POTENTIAL, CONFIRMED or CANCELED. */
  readonly status: string;
  readonly eventMs: number;
  readonly updatedMs: number;
}

/** A predicted reentry: the newest message for each object. */
export interface ReentryFeedItem {
  readonly id: string;
  /** Null when the message names no catalog number. */
  readonly noradId: number | null;
  /** The predicted time, in ms since the Unix epoch, or null when the message gives none. */
  readonly decayMs: number | null;
  /** The uncertainty in minutes, before and after `decayMs`. Null when the message gives none. */
  readonly windowMinutes: number | null;
  readonly messageMs: number | null;
}

/** One close approach between two objects, in the order of its source. */
export interface CloseApproach {
  readonly id: string;
  readonly first: { readonly noradId: number; readonly name: string };
  readonly second: { readonly noradId: number; readonly name: string };
  /** The closest approach as its source writes it (ISO 8601, UTC). */
  readonly utc: string;
  readonly timeMs: number;
  readonly missDistanceKm: number;
  /** The highest probability of collision that fits the data, or null when the source gives none. */
  readonly maxProbability: number | null;
}

/** Host capability keys. Each key is declared once in `capability-keys.ts` with the plugin ids that may provide it. */
export interface PluginCapabilityMap {
  menu: MenuCapability;
  statusBarItems: StatusBarItemsCapability;
  settingsContributions: SettingsContributionsCapability;
  commandPalette: CommandPaletteCapability;
  keyboardShortcuts: KeyboardShortcutsCapability;
  scenarioState: ScenarioStateCapability;
  account: AccountCapability;
  customSensors: CustomSensorsCapability;
  savedSearches: SavedSearchesCapability;
  favorites: FavoritesCapability;
  selection: SelectionCapability;
  watchlist: WatchlistCapability;
  batchReports: BatchReportsCapability;
  burnHistory: BurnHistoryCapability;
  theme: ThemeCapability;
  statusBar: StatusBarCapability;
  persona: PersonaCapability;
  missiles: MissilesCapability;
  stars: StarsCapability;
  sensorFov: SensorFovCapability;
  setScreening: SetScreeningCapability;
  workspace: WorkspaceCapability;
  launchFeed: FeedCapability<LaunchFeedItem>;
  noticeFeed: FeedCapability<NoticeFeedItem>;
  reentryFeed: FeedCapability<ReentryFeedItem>;
  /** The compact list of the Collisions menu. The daily screen is a large download and has no feed. */
  closeApproachFeed: FeedCapability<CloseApproach>;
}

export type PluginCapabilityKey = keyof PluginCapabilityMap;

/** A provider with the id of the plugin that owns it. */
export interface CapabilityEntry<K extends PluginCapabilityKey> {
  readonly ownerId: string;
  readonly provider: Readonly<PluginCapabilityMap[K]>;
}

type Derive_<K extends PluginCapabilityKey> = (plugin: KeepTrackPlugin) => PluginCapabilityMap[K] | undefined;

const explicit_ = new Map<string, { ownerId: string; provider: object; registrant?: object }[]>();
const derivers_ = new Map<string, Derive_<PluginCapabilityKey>>();
const derived_ = new Map<string, WeakMap<KeepTrackPlugin, object | null>>();

/** Freezes plain objects and arrays all the way down; functions and class instances are left as they are. */
const deepFreeze_ = <T>(value: T, seen = new WeakSet<object>()): T => {
  if (value === null || typeof value !== 'object' || seen.has(value)) {
    return value;
  }
  seen.add(value);
  const proto = Object.getPrototypeOf(value) as object | null;

  if (proto !== Object.prototype && proto !== null && !Array.isArray(value)) {
    return value;
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);

    if (descriptor && 'value' in descriptor) {
      deepFreeze_(descriptor.value, seen);
    }
  }

  return Object.freeze(value);
};

/**
 * A plugin cannot act under the id of one that is already loaded, and a community instance can never act under a
 * first-party id at all (loaded or not, enabled or not): that id belongs to the first-party plugin table.
 */
const isRegisteredOwner_ = (plugin: object | undefined, ownerId: string): boolean => {
  if (isTestLegacyOriginMode()) {
    return true;
  }
  if (plugin && isCommunityPlugin(plugin) && isFirstPartyPluginId(ownerId)) {
    return false;
  }
  const loaded = PluginRegistry.getPluginById(ownerId);

  return !loaded || loaded === plugin;
};

const isOwnerLive_ = (ownerId: string): boolean => {
  const owner = PluginRegistry.getPluginById(ownerId);

  return !!owner && !owner.isDestroyed;
};

/**
 * Wraps a provider so every call and read first checks that the owner is still loaded. A consumer that kept the object
 * after the owner was destroyed gets {@link PluginApiUnavailableError} instead of a call into a dead instance, and the
 * wrapper does not keep the provider's closure reachable once the registry drops it.
 */
const sealProvider_ = (ownerId: string, key: string, provider: object): object => {
  deepFreeze_(provider);
  const assertLive = (): void => {
    if (!isOwnerLive_(ownerId)) {
      throw new PluginApiUnavailableError(`Capability '${key}' is no longer available: ${ownerId} is not loaded.`);
    }
  };
  const sealed = Object.create(null) as Record<PropertyKey, unknown>;

  for (const name of Reflect.ownKeys(provider)) {
    const descriptor = Object.getOwnPropertyDescriptor(provider, name) as PropertyDescriptor;
    const member = 'value' in descriptor ? descriptor.value : undefined;

    if (typeof member === 'function') {
      Object.defineProperty(sealed, name, {
        enumerable: true,
        value: (...args: unknown[]): unknown => {
          assertLive();

          return Reflect.apply(member as (...a: unknown[]) => unknown, provider, args);
        },
      });
    } else {
      Object.defineProperty(sealed, name, {
        enumerable: true,
        get: (): unknown => {
          assertLive();

          return Reflect.get(provider, name, provider);
        },
      });
    }
  }

  return Object.freeze(sealed);
};

/**
 * Host registration, used by `PluginScope.provideCapability` (the owner is the scope's verified plugin id). Applies the
 * key table: a first-party key only by its declared plugin, one registration per key and owner, community keys only
 * under the community plugin's own id. Returns a function that removes the provider.
 */
export function registerCapability(registrant: object, ownerId: string, isCommunity: boolean, key: string, provider: object, plugin?: object): () => void {
  if (!ownerId || typeof provider !== 'object' || provider === null) {
    throw new TypeError('provideCapability needs an owner and a provider object');
  }
  assertMayProvide(key, ownerId, isCommunity);
  if (!isRegisteredOwner_(plugin, ownerId)) {
    throw new Error(`Capability '${key}': another plugin instance is registered under the id ${ownerId}.`);
  }
  if ((explicit_.get(key) ?? []).some((e) => e.registrant === registrant)) {
    throw new Error(`Capability '${key}' is already registered by ${ownerId}.`);
  }
  if (isCommunity && (explicit_.get(key) ?? []).some((e) => e.ownerId === ownerId)) {
    throw new Error(`Capability '${key}' is already registered by ${ownerId}.`);
  }
  // A new instance of the same plugin (a reload) supersedes the one it replaces; a different plugin never gets here.
  const list = (explicit_.get(key) ?? []).filter((e) => e.ownerId !== ownerId);
  const entry = { ownerId, registrant, provider: sealProvider_(ownerId, key, provider) };

  list.push(entry);
  explicit_.set(key, list);

  return () => {
    const current = explicit_.get(key);
    const index = current?.indexOf(entry) ?? -1;

    if (current && index >= 0) {
      current.splice(index, 1);
    }
  };
}

/**
 * Test helper (`@keeptrack/plugin-api/testing`): registers a provider for a fake owner without the key table. Real code
 * registers through `this.scope_.provideCapability`.
 */
export function provideCapabilityForTest<K extends PluginCapabilityKey>(ownerId: string, key: K, provider: PluginCapabilityMap[K]): () => void {
  if (!ownerId || typeof provider !== 'object' || provider === null) {
    throw new TypeError('provideCapability needs an owner and a provider object');
  }
  const list = explicit_.get(key) ?? [];
  const entry = { ownerId, provider: sealProvider_(ownerId, key, provider) };

  explicit_.set(
    key,
    list.filter((e) => e.ownerId !== ownerId)
  );
  explicit_.get(key)!.push(entry);

  return () => {
    const current = explicit_.get(key);
    const index = current?.indexOf(entry) ?? -1;

    if (current && index >= 0) {
      current.splice(index, 1);
    }
  };
}

export type { CommunityCapabilityKey };

/** Host-only: derive a capability from what loaded plugins already declare. */
export function defineDerivedCapability<K extends PluginCapabilityKey>(key: K, derive: Derive_<K>): void {
  derivers_.set(key, derive as Derive_<PluginCapabilityKey>);
  derived_.set(key, new WeakMap());
}

/** Every provider for `key` whose owner is loaded: derived ones in load order, then explicit ones in registration order. */
export function getCapabilityEntries<K extends PluginCapabilityKey>(key: K): readonly CapabilityEntry<K>[] {
  const result: CapabilityEntry<K>[] = [];
  const derive = derivers_.get(key);

  if (derive) {
    const cache = derived_.get(key) as WeakMap<KeepTrackPlugin, object | null>;

    for (const plugin of PluginRegistry.plugins) {
      if (plugin.isDestroyed) {
        continue;
      }
      let provider = cache.get(plugin);

      if (provider === undefined) {
        const made = derive(plugin);

        // Only a found provider is cached: a plugin may gain the member later (for example a side menu built in init).
        provider = made ? Object.freeze(made) : null;
        if (provider) {
          cache.set(plugin, provider);
        }
      }
      if (provider) {
        result.push(Object.freeze({ ownerId: plugin.id, provider }) as CapabilityEntry<K>);
      }
    }
  }
  for (const entry of explicit_.get(key) ?? []) {
    if (isOwnerLive_(entry.ownerId)) {
      result.push(Object.freeze({ ownerId: entry.ownerId, provider: entry.provider }) as CapabilityEntry<K>);
    }
  }

  return Object.freeze(result);
}

/**
 * A provider another community plugin registered under `<its id>/<name>`, or `undefined` when its owner is not loaded or
 * offers none. The type argument is the shape the provider documents; nothing checks it at run time, so treat the value as
 * untrusted input. Host keys are read with {@link getCapability}.
 */
export function getCommunityCapability<T extends object = object>(key: CommunityCapabilityKey, ownerId?: string): Readonly<T> | undefined {
  if (!key.includes('/')) {
    return undefined;
  }
  const entry = (explicit_.get(key) ?? []).find((e) => isOwnerLive_(e.ownerId) && (ownerId === undefined || e.ownerId === ownerId));

  return entry ? (entry.provider as Readonly<T>) : undefined;
}

/**
 * The provider for `key`, from the plugin `ownerId` when given, otherwise the first one. `undefined` when the owner is not
 * loaded or offers no such capability.
 */
export function getCapability<K extends PluginCapabilityKey>(key: K, ownerId?: string): Readonly<PluginCapabilityMap[K]> | undefined {
  return getCapabilityEntries(key).find((e) => ownerId === undefined || e.ownerId === ownerId)?.provider;
}

/** Test helper: drop every explicit provider. */
export function resetCapabilitiesForTest(): void {
  explicit_.clear();
  for (const key of derived_.keys()) {
    derived_.set(key, new WeakMap());
  }
}

// ---- derived capabilities ----

/** A login-gated plugin whose gate is closed offers nothing through a derived capability: lists are empty, state is {}. */
const isOffered_ = (plugin: KeepTrackPlugin): boolean => !plugin.isLoginRequired || plugin.isGateOpen();

const isPlain_ = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;

  return proto === Object.prototype || proto === null;
};

/**
 * An owned, frozen copy of what a plugin returned: plain objects and arrays are copied, functions are wrapped so they
 * check the gate again when called (a gated plugin's callback does nothing while the gate is closed), anything else
 * (DOM nodes, class instances) is passed through untouched.
 */
const gateCopy_ = (value: unknown, plugin: KeepTrackPlugin, seen = new WeakMap<object, unknown>()): unknown => {
  if (typeof value === 'function') {
    const fn = value as (...args: unknown[]) => unknown;

    return (...args: unknown[]): unknown => (isOffered_(plugin) ? fn(...args) : undefined);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return seen.get(value);
    }
    const out: unknown[] = [];

    seen.set(value, out);
    for (const item of value) {
      out.push(gateCopy_(item, plugin, seen));
    }

    return Object.freeze(out);
  }
  if (isPlain_(value)) {
    if (seen.has(value)) {
      return seen.get(value);
    }
    const out: Record<string, unknown> = {};

    seen.set(value, out);
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!;

      if (descriptor.get || descriptor.set) {
        Object.defineProperty(out, key, {
          enumerable: true,
          get: descriptor.get ? () => gateCopy_(descriptor.get!.call(value), plugin, seen) : undefined,
          set: descriptor.set ? (v: unknown) => (isOffered_(plugin) ? descriptor.set!.call(value, v) : undefined) : undefined,
        });
      } else {
        out[key] = gateCopy_(descriptor.value, plugin, seen);
      }
    }

    return Object.freeze(out);
  }

  return value;
};

const nonEmpty_ = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 && v !== 'undefined' ? v : undefined);

defineDerivedCapability('menu', (plugin) => {
  if (!nonEmpty_(plugin.bottomIconElementName) && !nonEmpty_(plugin.sideMenuElementName)) {
    return undefined;
  }

  return {
    get iconElementId(): string | undefined {
      return nonEmpty_(plugin.bottomIconElementName);
    },
    get iconLabel(): string {
      return String(plugin.bottomIconLabel ?? '');
    },
    get iconImage(): string | undefined {
      return nonEmpty_(plugin.bottomIconImg === undefined || plugin.bottomIconImg === null ? undefined : String(plugin.bottomIconImg));
    },
    get sideMenuElementId(): string | undefined {
      return nonEmpty_(plugin.sideMenuElementName);
    },
    get sideMenuTitle(): string | undefined {
      return nonEmpty_(plugin.sideMenuTitle);
    },
    get isOpen(): boolean {
      return !!plugin.isMenuButtonActive;
    },
    get isIconDisabled(): boolean {
      return !!plugin.isIconDisabled;
    },
    get requiresSensor(): boolean {
      return !!plugin.isRequireSensorSelected;
    },
    get requiresSatellite(): boolean {
      return !!plugin.isRequireSatelliteSelected;
    },
    get isLoginRequired(): boolean {
      return !!plugin.isLoginRequired;
    },
    get shortcutKeys(): readonly string[] {
      const source = plugin as unknown as { getKeyboardShortcuts?: () => readonly { key?: unknown }[] };

      return Object.freeze((source.getKeyboardShortcuts?.() ?? []).map((s) => String(s.key ?? '')).filter(Boolean));
    },
    // A gated plugin's menu opens only through the gate check, as a click on its icon does: a caller cannot skip the gate.
    toggle: () => {
      if (plugin.enforceLoginGate()) {
        plugin.bottomMenuClicked();
      }
    },
    enforceLoginGate: () => plugin.enforceLoginGate(),
    click: () => {
      if (!plugin.enforceLoginGate()) {
        return;
      }
      if (typeof plugin.bottomIconCallback === 'function') {
        plugin.bottomIconCallback();
      } else {
        plugin.bottomMenuClicked();
      }
    },
    open: () => {
      if (!plugin.isMenuButtonActive && plugin.enforceLoginGate()) {
        plugin.bottomMenuClicked();
      }
    },
    close: () => {
      if (plugin.isMenuButtonActive) {
        plugin.bottomMenuClicked();
      }
    },
  };
});

defineDerivedCapability('statusBarItems', (plugin) => {
  const source = plugin as unknown as { getStatusBarItems?: () => readonly unknown[] };

  return typeof source.getStatusBarItems === 'function'
    ? { getItems: () => (isOffered_(plugin) ? (gateCopy_([...source.getStatusBarItems!()], plugin) as readonly unknown[]) : []) }
    : undefined;
});

defineDerivedCapability('settingsContributions', (plugin) => {
  const source = plugin as unknown as { getSettingsContribution?: () => ISettingsContribution; getSettingsContributions?: () => ISettingsContribution[] };

  if (typeof source.getSettingsContribution !== 'function' && typeof source.getSettingsContributions !== 'function') {
    return undefined;
  }

  return {
    getContributions: () => {
      const own: ISettingsContribution[] = [];

      if (!isOffered_(plugin)) {
        // Display settings that never touch the gated feature stay available signed out (first-party sections only).
        if (!isCommunityPlugin(plugin)) {
          const all = [...(source.getSettingsContribution ? [source.getSettingsContribution()] : []), ...(source.getSettingsContributions?.() ?? [])];

          return all.filter((section) => section.runsSignedOut === true).map((section) => Object.freeze({ ...section }) as ISettingsContribution);
        }

        return own;
      }

      for (const [name, fn] of [
        ['getSettingsContribution', () => (source.getSettingsContribution ? [source.getSettingsContribution()] : [])],
        ['getSettingsContributions', () => source.getSettingsContributions?.() ?? []],
      ] as const) {
        try {
          own.push(...fn());
        } catch (err) {
          // A misbehaving plugin must not break the menu.
          // eslint-disable-next-line no-console
          console.error(`SettingsMenuPlugin: ${plugin.id}.${name}() threw`, err);
        }
      }

      return gateCopy_(own, plugin) as ISettingsContribution[];
    },
  };
});

/**
 * What a signed-out user sees for a gated plugin's palette commands: the rows stay listed (so the palette still names
 * "Switch to Polar View") but each one only runs the login gate, which shows the sign-in prompt (a first-party row marked `runsSignedOut` keeps its own callback). The plugin's own
 * callback and availability check are never reached while the gate is closed.
 */
const loginPromptCommands_ = (plugin: KeepTrackPlugin, commands: readonly ICommandPaletteCommand[]): ICommandPaletteCommand[] =>
  commands.map((command) =>
    Object.freeze({
      id: String(command.id),
      label: String(command.label),
      ...(typeof command.category === 'string' ? { category: command.category } : {}),
      ...(typeof command.description === 'string' ? { description: command.description } : {}),
      ...(Array.isArray(command.keywords) ? { keywords: Object.freeze(command.keywords.map(String)) as string[] } : {}),
      // The plugin's own availability check still decides whether the row is listed (a row such as "Clear All" hides
      // until there is something to clear); a throwing check hides the row. It only reads state, never acts.
      ...(typeof command.isAvailable === 'function'
        ? {
            isAvailable: () => {
              try {
                return command.isAvailable!() === true;
              } catch {
                return false;
              }
            },
          }
        : {}),
      callback:
        command.runsSignedOut === true && !isCommunityPlugin(plugin)
          ? command.callback
          : () => {
              plugin.enforceLoginGate();
            },
    })
  );

defineDerivedCapability('commandPalette', (plugin) => {
  const source = plugin as unknown as { getCommandPaletteCommands?: () => ICommandPaletteCommand[] };

  return typeof source.getCommandPaletteCommands === 'function'
    ? {
        getCommands: () =>
          isOffered_(plugin)
            ? (gateCopy_(source.getCommandPaletteCommands!(), plugin) as ICommandPaletteCommand[])
            : loginPromptCommands_(plugin, source.getCommandPaletteCommands!()),
      }
    : undefined;
});

defineDerivedCapability('keyboardShortcuts', (plugin) => {
  const source = plugin as unknown as { getKeyboardShortcuts?: () => IKeyboardShortcut[] };

  return typeof source.getKeyboardShortcuts === 'function' ? { getShortcuts: () => source.getKeyboardShortcuts!() } : undefined;
});

defineDerivedCapability('scenarioState', (plugin) => {
  const source = plugin as unknown as {
    scenarioKeys?: readonly string[];
    captureScenario?: () => object;
    restoreScenario?: (state: object, warnings: string[]) => void;
  };

  if (!Array.isArray(source.scenarioKeys) || typeof source.captureScenario !== 'function' || typeof source.restoreScenario !== 'function') {
    return undefined;
  }

  return {
    scenarioKeys: Object.freeze([...source.scenarioKeys]),
    capture: () => {
      if (!isOffered_(plugin)) {
        return {};
      }
      try {
        return structuredClone(source.captureScenario!());
      } catch {
        return {};
      }
    },
    restore: (state, warnings) => {
      if (!Array.isArray(warnings) || !isPlain_(state)) {
        return;
      }
      if (!isOffered_(plugin)) {
        warnings.push(`${plugin.id}: sign in to restore this part of the scenario`);

        return;
      }
      const own: string[] = [];

      try {
        source.restoreScenario!(structuredClone(state), own);
      } catch {
        own.push(`${plugin.id}: scenario state could not be applied`);
      }
      for (const w of own) {
        warnings.push(String(w));
      }
    },
  };
});

declare module '../engine/plugins/plugin-scope' {
  interface PluginScope {
    provideCapability<K extends PluginCapabilityKey>(key: K, provider: PluginCapabilityMap[K]): Disposable;
    provideCapability(key: CommunityCapabilityKey, provider: object): Disposable;
  }
}

installCapabilityRegistrar(registerCapability);
installOwnerVerifier(isRegisteredOwner_);
