/**
 * Plugin capabilities (Plugin API 2.0): the one way a plugin offers a narrow, frozen object to other plugins.
 *
 * A capability is a typed key plus a provider object. The owning plugin registers the provider with
 * {@link provideCapability}; consumers read it with {@link getCapability} or {@link getCapabilityEntries}. A consumer never
 * receives the plugin instance. Providers are frozen, so a consumer cannot replace a member. When the owner is not loaded
 * (disabled, failed to load or destroyed) its providers are absent: `getCapability` returns `undefined` and
 * `getCapabilityEntries` omits them. Look a capability up at use time and do not cache it.
 *
 * Some capabilities are derived by the host from what a plugin already declares (a bottom icon, status-bar items,
 * settings sections, command-palette commands, scenario state), so those plugins publish nothing themselves.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { ICommandPaletteCommand, IKeyboardShortcut, ISettingsContribution } from '@app/engine/plugins/core/plugin-capabilities';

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
  /** Click the bottom icon as a user would (opens a closed menu, closes an open one). */
  toggle(): void;
  /** Runs the icon's own click handler (what a user click does), falling back to {@link MenuCapability.toggle}. */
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

/** The account plugin's read-only view and its one command. */
export interface AccountCapability {
  readonly isSignedIn: boolean;
  readonly userId: string | undefined;
  readonly userName: string | undefined;
  readonly userOrganisation: string | undefined;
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
  addSat(id: number): void;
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

/** Plugin capability keys. Plugins and tests may add keys by declaration merging. */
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
}

export type PluginCapabilityKey = keyof PluginCapabilityMap;

/** A provider with the id of the plugin that owns it. */
export interface CapabilityEntry<K extends PluginCapabilityKey> {
  readonly ownerId: string;
  readonly provider: Readonly<PluginCapabilityMap[K]>;
}

type Derive_<K extends PluginCapabilityKey> = (plugin: KeepTrackPlugin) => PluginCapabilityMap[K] | undefined;

const explicit_ = new Map<string, { ownerId: string; provider: object }[]>();
const derivers_ = new Map<string, Derive_<PluginCapabilityKey>>();
const derived_ = new Map<string, WeakMap<KeepTrackPlugin, object | null>>();

/**
 * Registers `provider` under `key` for the plugin `ownerId`. The provider object is frozen. Returns a function that
 * removes it. The provider is visible only while a plugin with `ownerId` is loaded.
 */
export function provideCapability<K extends PluginCapabilityKey>(ownerId: string, key: K, provider: PluginCapabilityMap[K]): () => void {
  if (!ownerId || typeof provider !== 'object' || provider === null) {
    throw new TypeError('provideCapability needs an owner id and a provider object');
  }
  const entry = { ownerId, provider: Object.freeze(provider) as object };
  const list = (explicit_.get(key) ?? []).filter((e) => e.ownerId !== ownerId);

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
    if (PluginRegistry.getPluginById(entry.ownerId)) {
      result.push(Object.freeze({ ownerId: entry.ownerId, provider: entry.provider }) as CapabilityEntry<K>);
    }
  }

  return Object.freeze(result);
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
    toggle: () => plugin.bottomMenuClicked(),
    click: () => (typeof plugin.bottomIconCallback === 'function' ? plugin.bottomIconCallback() : plugin.bottomMenuClicked()),
    open: () => {
      if (!plugin.isMenuButtonActive) {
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

  return typeof source.getStatusBarItems === 'function' ? { getItems: () => source.getStatusBarItems!() } : undefined;
});

defineDerivedCapability('settingsContributions', (plugin) => {
  const source = plugin as unknown as { getSettingsContribution?: () => ISettingsContribution; getSettingsContributions?: () => ISettingsContribution[] };

  if (typeof source.getSettingsContribution !== 'function' && typeof source.getSettingsContributions !== 'function') {
    return undefined;
  }

  return {
    getContributions: () => {
      const own: ISettingsContribution[] = [];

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

      return own;
    },
  };
});

defineDerivedCapability('commandPalette', (plugin) => {
  const source = plugin as unknown as { getCommandPaletteCommands?: () => ICommandPaletteCommand[] };

  return typeof source.getCommandPaletteCommands === 'function' ? { getCommands: () => source.getCommandPaletteCommands!() } : undefined;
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
    capture: () => source.captureScenario!(),
    restore: (state, warnings) => source.restoreScenario!(state, warnings),
  };
});
