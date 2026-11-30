import { EMBED_API_VERSION, EMBED_CONFIG_PROPERTY, EMBED_MAX_CAPACITY, type EmbedCatalogMode, type EmbedConfig, type EmbedErrorCode, type EmbedUiFlags } from './embed-types';

export type SettingsOverrideLike = Record<string, unknown>;

/** Analyst slots needed in scenario mode; the catalog is empty so a large block is cheap. */
export const SCENARIO_MIN_ANALYST_SLOTS = 1024;

/**
 * Read the config the SDK set on the hosting <iframe>. Null when not embedded, when the config is
 * absent, or when the parent is cross-origin (frameElement access throws or returns null).
 */
export function readEmbedBootConfig(): EmbedConfig | null {
  try {
    const frame = (window as unknown as { frameElement?: Record<string, unknown> | null }).frameElement;
    const config = frame?.[EMBED_CONFIG_PROPERTY];

    return config !== null && typeof config === 'object' ? (config as EmbedConfig) : null;
  } catch {
    return null;
  }
}

function majorOf(version: string): string {
  return version.split('.')[0] ?? '';
}

/** VERSION_MISMATCH when the host asked for a different API major; null when compatible or unspecified. */
export function checkApiVersion(config: EmbedConfig): EmbedErrorCode | null {
  if (config.apiVersion === undefined) {
    return null;
  }

  return majorOf(String(config.apiVersion)) === majorOf(EMBED_API_VERSION) ? null : 'VERSION_MISMATCH';
}

export function catalogModeOf(config: EmbedConfig | null): EmbedCatalogMode {
  return config?.catalog?.mode ?? 'full';
}

/** UI flags after defaults and ownership rules (time controls are forced off when the host owns time). */
export function resolveUiFlags(config: EmbedConfig): Partial<EmbedUiFlags> {
  const flags: Partial<EmbedUiFlags> = { ...config.ui };

  if (config.ownership?.time === 'host') {
    flags.timeControls = false;
  }

  return flags;
}

function applyScenarioCatalog(out: SettingsOverrideLike, config: EmbedConfig, baseOverride: SettingsOverrideLike): void {
  if (config.catalog?.mode === 'scenario') {
    const baseSlots = typeof baseOverride.maxAnalystSats === 'number' ? baseOverride.maxAnalystSats : 0;

    out.noCatalogOnLoad = true;
    const capacity = Number.isInteger(config.catalog.capacity) ? Math.min(Math.max(config.catalog.capacity as number, 0), EMBED_MAX_CAPACITY) : 0;

    out.maxAnalystSats = Math.max(baseSlots, SCENARIO_MIN_ANALYST_SLOTS, (config.catalog.objects?.length ?? 0) + 256, capacity);
    out.isEnableJscCatalog = false;
    out.isDisableLaunchSites = true;
    out.isDisableControlSites = true;
    // Scenario embeds show only host content: no planets and no deep-space probes (they load together).
    out.isDisablePlanets = true;
    // No star catalog or constellation figures: the Stars plugin would fetch both from the CDN at init.
    out.plugins = { ...(baseOverride.plugins as Record<string, unknown> | undefined), StarsPlugin: { enabled: false } };
  }
}

function applyPluginAllowList(out: SettingsOverrideLike, config: EmbedConfig, baseOverride: SettingsOverrideLike): void {
  const allow = config.plugins?.allow;

  if (Array.isArray(allow)) {
    const plugins: Record<string, unknown> = {};

    for (const id of allow) {
      plugins[id] = { enabled: true };
    }
    out.plugins = { ...((out.plugins ?? baseOverride.plugins) as Record<string, unknown> | undefined), ...plugins };
    out.isStrictPluginList = true;
  }
}

function applyUiFlagSettings(out: SettingsOverrideLike, ui: ReturnType<typeof resolveUiFlags>): void {
  if (ui.bottomMenu === false) {
    out.isDisableBottomMenu = true;
  }
  if (ui.search === false) {
    out.isDisableSearchBox = true;
  }
  if (ui.keyboard === false) {
    out.isDisableKeyboard = true;
  }
  if (ui.contextMenu === false) {
    out.isAllowRightClick = false;
  }
  if (ui.toasts === false) {
    out.isDisableToasts = true;
  }
}

function applyHoverSettings(out: SettingsOverrideLike, ui: ReturnType<typeof resolveUiFlags>): void {
  // The tooltip follows ui.hover; when omitted it follows infoBox (the same info card). The `hover` event does not
  // depend on either: the engine polls the picker, not the tooltip state.
  const tooltip = typeof ui.hover === 'boolean' ? ui.hover : ui.infoBox;

  if (tooltip === false) {
    out.enableHoverOverlay = false;
    out.enableHoverOrbits = false;
  } else if (ui.hover === true) {
    out.enableHoverOverlay = true;
    out.enableHoverOrbits = true;
  }
}

function applyUiSettings(out: SettingsOverrideLike, ui: ReturnType<typeof resolveUiFlags>): void {
  applyUiFlagSettings(out, ui);
  applyHoverSettings(out, ui);
}

/**
 * Convert an EmbedConfig into settingsOverride keys, merged over baseOverride. config.settings wins
 * last. Pure: returns a new object.
 *
 * Mapping:
 *  - always: isEmbedMode, isAutoStart, isDisableServiceWorker, isDisableTelemetry, isDisableOnboarding,
 *    isBlockPersistence, isDisableLoginGate, isShowSplashScreen=false, isShowLoadingHints=false,
 *    isShowSecondaryLogo=false, isDisableUrlBar
 *  - catalog.mode 'scenario': noCatalogOnLoad, maxAnalystSats (>= 1024, objects + 256, or catalog.capacity up to EMBED_MAX_CAPACITY), isEnableJscCatalog=false,
 *    isDisableLaunchSites, isDisableControlSites, isDisablePlanets (also drops deep-space probes)
 *    and StarsPlugin disabled (no star-catalog / constellations fetch)
 *  - ownership.sensors 'host': isDisableSensors (built-in sensor list never loads)
 *  - plugins.allow: plugins {id: {enabled: true}} + isStrictPluginList
 *  - ui.bottomMenu/search/keyboard/contextMenu/toasts: isDisableBottomMenu / isDisableSearchBox /
 *    isDisableKeyboard / isAllowRightClick / isDisableToasts. topMenu and timeControls have no setting; they
 *    are hidden with CSS (embed-ui.ts). infoBox false is hidden with CSS. ui.hover (default: follows infoBox) sets
 *    enableHoverOverlay / enableHoverOrbits; the `hover` event fires regardless.
 *  - ownership.selection 'host': isDisableSelectSat (the facade lifts it around host calls)
 */
export function mapEmbedConfigToSettings(config: EmbedConfig, baseOverride: SettingsOverrideLike = {}): SettingsOverrideLike {
  const out: SettingsOverrideLike = {
    ...baseOverride,
    isEmbedMode: true,
    isAutoStart: true,
    isDisableServiceWorker: true,
    isDisableTelemetry: true,
    isDisableOnboarding: true,
    isBlockPersistence: true,
    isDisableLoginGate: true,
    isShowSplashScreen: false,
    isShowLoadingHints: false,
    isShowSecondaryLogo: false,
    isDisableUrlBar: true,
  };

  applyScenarioCatalog(out, config, baseOverride);

  // A host that owns sensors supplies the whole list; KeepTrack's built-in sensors never load.
  if (config.ownership?.sensors === 'host') {
    out.isDisableSensors = true;
  }

  applyPluginAllowList(out, config, baseOverride);

  const ui = resolveUiFlags(config);

  applyUiSettings(out, ui);

  if (config.ownership?.selection === 'host') {
    out.isDisableSelectSat = true;
  }

  if (config.settings && typeof config.settings === 'object') {
    Object.assign(out, config.settings);
  }

  return out;
}
