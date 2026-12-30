/**
 * `@keeptrack/plugin-api`: the public, versioned surface for KeepTrack plugins.
 *
 * External plugins (src/plugins-external/<name>) import ONLY from this module,
 * `@keeptrack/plugin-api/testing` (in tests), `ootk`, `vitest`, and their own
 * relative files. Everything here is a curated re-export or a thin wrapper over
 * existing app code; internal modules can be refactored freely as long as this
 * file keeps its contract.
 *
 * The contract is versioned by `PLUGIN_API_VERSION`. Removing, renaming, or
 * incompatibly changing an export is a MAJOR bump; adding one is MINOR. The
 * facade grows by demand: add an export only when a real plugin needs it, and
 * record it in docs/plugin-api.md.
 *
 * Exports are grouped by the module they come from (Biome keeps re-exports
 * sorted by source). Each specifier carries its own doc comment.
 *
 * First-party-only names (PluginRegistry, ServiceLocator, the full keepTrackApi type) live in
 * `@keeptrack/plugin-api/internal`, which the community import policy rejects. What is and is not a
 * contract: docs/plugin-api-compatibility.md.
 *
 * Docs: docs/plugin-api.md
 *
 * @packageDocumentation
 */

import type { ToastAction, ToastMsgType } from '@app/engine/core/interfaces';
import { keepTrackApi as appKeepTrackApi, type PublicKeepTrackApi } from '@app/keepTrackApi';
import type { Sgp4Wasm, Sgp4XpWasm } from '@ootk/src/main';
import { type CameraView, getCamera } from './camera';
import { EventBus as PluginEventBus } from './event-bus';
import { type SceneService, sceneService } from './scene';
import type { ColorSchemeService, DotsService, HoverService, LineService, OrbitService, RendererService, SoundService, UiService } from './services';
import {
  createColorSchemeService,
  createDotsService,
  createHoverService,
  createLineService,
  createOrbitService,
  createRendererService,
  createUiService,
  getSoundService,
} from './services-runtime';
import { getTime, type TimeView } from './time';

/** Classification banner levels. */
export { Classification, type ClassificationString } from '@app/app/ui/classification';
export { focusDeepSpaceSatellite, INTERPLANETARY_MAX_ZOOM, INTERPLANETARY_MIN_ZOOM } from '@app/app/ui/deep-space-focus';
/** Drawer preset groups. */
export { getPresetOpenGroups } from '@app/app/ui/drawer-presets';
export {
  INFO_CIRCLE_CLASS,
  infoCircleHtml,
  plainValueText,
  setValueWithInfo,
} from '@app/app/ui/info-value';
export { formatCatalogAge } from '@app/app/ui/offline-banner';
/** UI building blocks and app services Pro plugins use (modals, chip lists, search, layers, drawer helpers). */
/** Tooltip engine and placement. */
export { computeSideTooltipPlacement, type SideTooltipRects } from '@app/app/ui/tooltips';
/** Sound names. */
export {
  /** Names of the app's sound effects (`getSoundManager().play(SoundNames.CLICK)`). */
  SoundNames,
} from '@app/engine/audio/sounds';
/** Camera modes. */
export {
  /** Camera modes (`getMainCamera().cameraType`). */
  CameraType,
} from '@app/engine/camera/camera-type';
export { type Disposable, DisposableStore, NOOP_DISPOSABLE, toDisposable } from '@app/engine/core/disposable';
/** Settings shapes. */
export type {
  /** Which object categories the filter menu shows (`settingsManager.filter`). */
  FilterPluginSettings,
} from '@app/engine/core/engine-settings';
/** Selection and camera targets. */
/** Id meaning no focus. */
export { NO_FOCUS_ID } from '@app/engine/core/focus-target';
/** The element the app renders into (the old `KeepTrack.getInstance().containerRoot`). */
export { getContainerRoot } from '@app/engine/core/host';
/** Menu groups and toast types. */
/** Shared data shapes. */
export {
  type ColorInformation,
  type EChartsData,
  /** Which catalog slice `getSat`-style lookups return (`GetSatType.DEFAULT`, `EXTRA_ONLY`, ...). */
  GetSatType,
  /** One row of a look-angles table (azimuth, elevation, range at a time). */
  type lookanglesRow,
  /** Drawer/bottom-menu groups a plugin icon is listed under (`IBottomIconConfig.menuMode`). */
  MenuMode,
  type MissileParams,
  Pickable,
  type rgbaArray,
  type SatPassTimes,
  type SensorObjectCruncher,
  /** Bodies of the solar system a view or calculation can target. */
  SolarBody,
  /** Optional action button on a toast (e.g. "Undo"). */
  type ToastAction,
  /** Toast severity/style for `toast()`. */
  ToastMsgType,
} from '@app/engine/core/interfaces';
/** Registered shortcut type. */
export { type RegisteredShortcut } from '@app/engine/core/keyboard-shortcut-registry';
/** Shortcut override helpers. */
export { applyOverride, overrideFromEvent } from '@app/engine/core/shortcut-overrides';
/** Gate for actions that need a user gesture. */
export { userActionGate } from '@app/engine/core/user-action-gate';
export type { LineOverlayState } from '@app/engine/events/event-bus';
export type { EmptySkyClick, SkyBody, SkyObject, SkySpacecraft, SkyStar } from '@app/engine/events/sky-object';
/** Feature provider registry. */
/** The state of a list that a plugin downloads, for its own menu and for other plugins. */
export { DataFeed, type FeedCapability, type FeedState } from './data-feed';
/** Payload tuple for each event: `PluginEventMap[EventBusEvent.x]`. */
export type { PluginEventMap } from './event-map';
/** App selection logic (read view and validated commands). */
export { SatSelection, type SatSelectionView, ShortcutOverrides, Tooltips, type TooltipsView } from './member-views';
/** The event map under its 1.x name. */
export type EngineEventMap = import('./event-map').PluginEventMap;
export type { PluginActionSubject } from '@app/engine/events/event-bus-events';
/** Event names. */
export {
  /** Every event the bus emits (`uiManagerInit`, `uiManagerFinal`, `selectSatData`, `update`, ...). */
  EventBusEvent,
} from '@app/engine/events/event-bus-events';
/** Host locales. */
export {
  /** Union of every host locale key. */
  type TranslationKey,
  /** Translate a host locale key (`t7e('help.overview')`). For your own plugin's keys use `pluginT7e`. */
  t7e,
} from '@app/engine/locales/keys';
/** Plugin base class. */
/** Side menu options of a plugin. */
export {
  /** Options for a side menu's click-and-drag resize. */
  type ClickDragOptions,
  /** PNG icon for a `fileExcel`-style export button (set as `downloadIcon` for XLSX exports). */
  fileExcelPng,
  /** Base class every plugin extends. Capabilities are opt-in getters (`getBottomIconConfig()`, `getSideMenuConfig()`, ...). */
  KeepTrackPlugin,
  type SideMenuSettingsOptions,
} from '@app/engine/plugins/base-plugin';
export { migrateLegacyBottomIconId } from '@app/engine/plugins/bottom-icon-id';
/** Capability config types returned by the plugin's getters. */
/** Plugin capability interfaces and guards (status bar, settings, scenario, context menu). */
export {
  type GraphicsQualityLevel,
  hasCommandPaletteCommands,
  hasKeyboardShortcuts,
  hasScenarioCapability,
  hasSettingsContribution,
  hasSettingsContributions,
  hasStatusBarItems,
  /** Return type of `getBottomIconConfig()`: the drawer icon. */
  type IBottomIconConfig,
  /** A plugin that registers command-palette commands (`getCommandPaletteCommands()`). */
  type ICommandPaletteCapable,
  /** One entry of `getCommandPaletteCommands()`. */
  type ICommandPaletteCommand,
  type IContextMenuCapable,
  /** Return type of `getContextMenuConfig()`: right-click menu entries. */
  type IContextMenuConfig,
  /** Where a plugin's icon is placed (drawer, utility strip, both). */
  IconPlacement,
  /** Side-menu drag/resize options (`ISideMenuConfig.dragOptions`). */
  type IDragOptions,
  /** Return type of `getHelpConfig()`: the plugin's help panel. */
  type IHelpConfig,
  /** An image in a help panel. */
  type IHelpImage,
  /** One section of a help panel. */
  type IHelpSection,
  /** A keyboard-shortcut row in a help panel. */
  type IHelpShortcut,
  /** One entry of `getKeyboardShortcuts()`. */
  type IKeyboardShortcut,
  type IScenarioCapable,
  /** Return type of `getSecondaryMenuConfig()`: a second panel beside the side menu. */
  type ISecondaryMenuConfig,
  /** A button control in a settings contribution. */
  type ISettingButtonControl,
  /** Any one Settings-menu control (toggle, number, select, button). */
  type ISettingControl,
  /** A number control in a settings contribution. */
  type ISettingNumberControl,
  type ISettingQualityRule,
  /** A select control in a settings contribution. */
  type ISettingSelectControl,
  /** Return type of `getSettingsContribution()`: controls added to the Settings menu. */
  type ISettingsContribution,
  /** A plugin that contributes one section to the Settings menu. */
  type ISettingsContributor,
  type ISettingsMultiContributor,
  /** A toggle control in a settings contribution. */
  type ISettingToggleControl,
  /** Return type of `getSideMenuConfig()`: the side menu. */
  type ISideMenuConfig,
  type IStatusBarCapable,
  type IStatusBarItem,
  type IStatusBarItemHandle,
  /** Context passed to right-click menu visibility predicates. */
  type RmbMenuContext,
  type SettingsMenuTarget,
  type StatusBarTone,
  /** Utility-strip group for icons placed with `IconPlacement.UTILITY_ONLY`. */
  UtilityGroup,
} from '@app/engine/plugins/core/plugin-capabilities';
export { PluginScope } from '@app/engine/plugins/plugin-scope';
/** Top-menu plugin base class. */
export {
  /** DOM id of the wrapper around the top nav items. */
  TOP_NAV_WRAPPER_ID,
  /** DOM id of the top-right nav list. */
  TOP_RIGHT_NAV_ID,
  /** DOM id of the search results list under the top search box. */
  TOP_SEARCH_RESULT_ID,
  /** Base class for an icon in the top menu bar instead of the drawer. */
  TopMenuPlugin,
} from '@app/engine/plugins/top-menu-plugin';
/** Sensor types. */
export {
  /** A ground sensor with KeepTrack's display metadata, as returned by `getSensor()`. Also the class for `instanceof`. */
  DetailedSensor,
} from '@app/engine/sensors/DetailedSensor';
export { ChipList } from '@app/engine/ui/chip-list';
/** Lazy Draggabilly loader. */
export { withDraggabilly } from '@app/engine/ui/draggabilly-loader';
/** Draggable box widget. */
export { DraggableBox } from '@app/engine/ui/draggable-box';
export { DraggableModal } from '@app/engine/ui/draggable-modal';
/** Grouped picker widget. */
export { GroupedPicker } from '@app/engine/ui/grouped-picker';
/** Styled dropdowns. */
/** Material select helpers. */
export {
  getMaterialSelectItems,
  /** Style the `<select>` elements under `root` (call in your `uiManagerFinal` handler). */
  initMaterialSelects,
  type MaterialSelectItem,
  /** Re-render a styled `<select>` after changing its options or value from code. */
  refreshMaterialSelect,
  /** Replace the options of a styled `<select>` (optionally selecting `value`). */
  setMaterialSelectItems,
  syncMaterialSelect,
} from '@app/engine/ui/material-select';
/** Confirm dialog. */
export {
  /** Modal confirm dialog. */
  ModalConfirm,
} from '@app/engine/ui/modal-confirm';
export { ModalInput } from '@app/engine/ui/modal-input';
/** Side-menu tab bars. */
/** Side menu tab control. */
export {
  /** Build the HTML for a tab bar plus panels inside a side menu. */
  buildSideMenuTabsHtml,
  getActiveTabId,
  /** Activate a tab bar built by `buildSideMenuTabsHtml` (call after the DOM exists). */
  initSideMenuTabs,
  /** One tab of `buildSideMenuTabsHtml`. */
  type SideMenuTabDef,
  selectSideMenuTab,
  /** Move the active-tab indicator of a tab bar (call after changing the active tab from code). */
  updateSideMenuTabIndicator,
} from '@app/engine/ui/side-menu-tabs';
/** Product analytics: record an event; a no-op when telemetry is not initialized. Installing the sink is first-party only (`/internal`). */
export { trackEvent } from '@app/engine/utils/analytics';
/** Small busy indicator for async work. */
export { hideAsyncIndicator, showAsyncIndicator } from '@app/engine/utils/asyncIndicator';
/** Brand marks for exports (CSV rows, JSON meta, report headers, chart images). */
/** Brand footer and logo helpers for exports and recordings. */
export {
  appendCsvBrandFooter,
  appendTextBrandFooter,
  BRAND_NAME,
  BRAND_URL,
  /** A copy of `canvas` as a data URL with the KeepTrack logo and URL drawn on it. */
  brandedCanvasDataUrl,
  /** Brand an HTML document string (logo header and URL footer). */
  brandHtmlDocument,
  /** Brand an image data URL (for example from a chart export); resolves a PNG data URL. */
  brandImageDataUrl,
  /** Top-level `meta` field for JSON exports whose root is an object. */
  brandJsonMeta,
  drawBrandLogo,
  drawBrandMark,
  /** Draw the brand URL in the bottom-right corner of a canvas. */
  drawBrandUrl,
  getBrandLogo,
  preloadBrandLogo,
  /** Prepend the brand line to a comment list (CCSDS `COMMENT`, STK `#` lines). */
  withBrandComment,
} from '@app/engine/utils/branding';
/** Drag-resize a panel. */
export { clickAndDragWidth } from '@app/engine/utils/click-and-drag';
export { ColorPick } from '@app/engine/utils/color-pick';
/** The modal "colorbox" viewer. */
export {
  /** Close the colorbox opened by `openColorbox`. */
  closeColorbox,
  /** Open a URL (iframe) or image (`{ image: true }`) in the app's modal viewer. */
  openColorbox,
} from '@app/engine/utils/colorbox';
/** Gzip helpers. */
export { compressToGzip, decompressFromGzip, decompressGzipToBytes } from '@app/engine/utils/compression';
/** Date formatting. */
export {
  /** Format a date with a mask (`dateFormat(d, 'isoDateTime', true)` for UTC). */
  dateFormat,
} from '@app/engine/utils/dateFormat';
/** HTML templating. */
export {
  /** Template tag for HTML strings (whitespace-normalizing; interpolated values are NOT escaped). */
  html,
} from '@app/engine/utils/development/formatter';
export {
  /** Log verbosity levels for `errorManagerInstance.setLogLevel()` (mainly for tests). */
  LogLevel,
} from '@app/engine/utils/errorManager';
/** HTML escaping. */
export {
  /** Escape `& < > " '` before putting text in an HTML string. */
  escapeHtml,
} from '@app/engine/utils/escape-html';
/** Locale number formatting. */
export { formatLocaleNumber } from '@app/engine/utils/format-locale-number';
export { dropWeakFuzzyHits, fuzzyMatchIndices, fuzzyScore } from '@app/engine/utils/fuzzy-match';
/** Class lookup helper. */
export { getClass } from '@app/engine/utils/get-class';
/** DOM lookup. */
/** DOM write helpers that skip unchanged values. */
export {
  /** `document.getElementById` that logs a warning on a missing id (pass `true` as the 2nd arg when absence is expected). */
  getEl,
  /** Hide an element by id or reference (`display: none`). */
  hideEl,
  requestIdleWrite,
  /** Set `innerHTML` of an element by id (no-op with a warning when the id is missing). */
  setInnerHtml,
  /** Show an element by id or reference (`display` defaults to `block`). */
  showEl,
  writeAttrIfChanged,
  writeHtmlIfChanged,
  writeTextIfChanged,
  writeTitleIfChanged,
} from '@app/engine/utils/get-el';
/** Unique-values helper. */
export { getUnique } from '@app/engine/utils/get-unique';
/** Stale GP data helpers. */
export {
  formatGpAge,
  getStaleGpThresholdHours,
  gpAgeHours,
  gpEpochMs,
  isGpStale,
  MAX_STALE_GP_HOURS,
  MIN_STALE_GP_HOURS,
  setStaleGpThresholdHours,
} from '@app/engine/utils/gp-age';
/** True when running under Node (tests). */
export { isThisNode } from '@app/engine/utils/isThisNode';
/** Plugin manager search normalisation. */
export { normalizePluginSearch, pluginSearchAliases } from '@app/engine/utils/plugin-search';
/** Read a positive number from an input. */
export { readPositiveNumberInput } from '@app/engine/utils/positive-number-input';
/** File export. */
export {
  /** Copy an array of row objects to the clipboard as tab-separated text (pastes into spreadsheets). */
  copyTsvToClipboard,
  /** Build a CSV `Blob` with the KeepTrack brand row added. */
  createBrandedCsvBlob,
  type ExportFormat,
  /** Download an array of row objects as a CSV file. */
  saveCsv,
  saveTable,
  /** Download a string as a UTF-8 text file, unchanged (STK .e, CCSDS, plain text). */
  saveText,
  /** Download any value as a JSON/text file. */
  saveVariable,
  /** Download an array of row objects as an .xlsx file. */
  saveXlsx,
  stripUtf8Bom,
} from '@app/engine/utils/saveVariable';
/** Shake an element. */
export { shake } from '@app/engine/utils/shake';
/** The loading overlay. */
/** Loading overlay that stays until hidden. */
export {
  /** Hide the loading overlay shown by `showLoading`. */
  hideLoading,
  /** Show the loading overlay, run `callback`, then hide it (pass `delay = -1` to keep it up). */
  showLoading,
  showLoadingSticky,
} from '@app/engine/utils/showLoading';
/** Side panel slide animations. */
export { slideInRight, slideOutLeft } from '@app/engine/utils/slide';
/** STK .e ephemeris writer. */
export {
  /** Build the text of an STK .e ephemeris file (EphemerisTimePosVel, or EphemerisTimePos with `positionOnly`). */
  formatStkEphemeris,
  /** Format a date as an STK epoch string ("DD Mon YYYY HH:MM:SS.sss", UTC). */
  formatStkEpoch,
  type StkEphemerisExportOptions,
  type StkEphemerisRow,
} from '@app/engine/utils/stk-ephemeris-format';
export { extractTarEntry } from '@app/engine/utils/tar';
/** Submit a form element. */
export { triggerSubmit } from '@app/engine/utils/trigger-submit';
/** Truncate text. */
export { truncateString } from '@app/engine/utils/truncate-string';
export { SUPPORTED_LOCALES } from '@app/locales/locales';
/** Plugin configuration shapes (`settingsManager.plugins`). */
export type { KeepTrackPluginsConfiguration, PluginConfiguration } from '@app/plugins/keeptrack-plugins-configuration';
/** Camera settings shape and defaults. */
export { CameraSettings, defaultCameraSettings } from '@app/settings/camera-settings';
/** Settings enums and shapes plugins read or write on `settingsManager`. */
/** Core settings defaults. */
export { defaultCoreSettings, OfflineIconBehavior, type SearchableFields, type SearchableTypes } from '@app/settings/core-settings';
/** Graphics settings shape. */
export { GraphicsSettings } from '@app/settings/graphics-settings';
/** Orbital settings shape and defaults. */
export { defaultOrbitalSettings, OrbitalSettings } from '@app/settings/orbital-settings';
/** Hold a persisted value while a plugin overrides the live setting (a save writes the held value). */
export { holdPersistedValue, releasePersistedValue } from '@app/settings/persisted-settings-table';
/** UI settings defaults. */
export { defaultUiSettings, SatLabelMode, UI_THEME_IDS, type UiThemeId } from '@app/settings/ui-settings';
/** Catalog object types (runtime ootk classes come from the `ootk` package itself). */
export type {
  /** Any catalog object (type only; import the class from `ootk` for `instanceof`). */
  BaseObject,
  /** A TLE-propagated catalog satellite (type only; import the class from `ootk` for `instanceof`). */
  Satellite,
} from '@ootk/src/main';
export { FeatureProviders, FocusTarget, type FocusTargetView, KeyboardShortcutRegistry } from './admin-views';
/** When the orbit of a maneuvered copy starts to be true (documented in ./burn-start). */
export { burnStartNote, lastBurnMs } from './burn-start';
export {
  type AccountCapability,
  type BatchReportsCapability,
  type BurnHistoryCapability,
  type CapabilityEntry,
  type CloseApproach,
  type CommandPaletteCapability,
  type CommunityCapabilityKey,
  type CustomSensorsCapability,
  type FavoritesCapability,
  getCapability,
  getCapabilityEntries,
  getCommunityCapability,
  type KeyboardShortcutsCapability,
  type LaunchFeedItem,
  type MenuCapability,
  type MissilesCapability,
  type NoticeFeedItem,
  type PersonaCapability,
  type PluginCapabilityKey,
  type PluginCapabilityMap,
  type ReentryFeedItem,
  type SavedSearchesCapability,
  type ScenarioStateCapability,
  type SelectionCapability,
  type SensorFovCapability,
  type SetScreeningCapability,
  type SettingsContributionsCapability,
  type StarsCapability,
  type StatusBarCapability,
  type StatusBarItemsCapability,
  type ThemeCapability,
  type WatchlistCapability,
  type WorkspaceCapability,
} from './capabilities';
/** Selection, time, sensor, toast, tooltip, info-box, and locale helpers (documented in ./helpers). */
export {
  addSatInfoBoxSection,
  createTooltip,
  findObjectIdByNorad,
  formatCatalogSourceName,
  getSatByNorad,
  getSelectedSat,
  getSensor,
  getSimTime,
  isCurrentSelection,
  jumpToTime,
  pluginT7e,
  requestSettingsMenuRefresh,
  type SatInfoBoxSectionOptions,
  selectSat,
  selectSatByNorad,
  toast,
} from './helpers';
/** Logging and error reporting. */
export {
  /** The app's logger/error reporter: `.debug()`, `.log()`, `.info()`, `.warn()`, `.error(err, funcName)`. */
  errorManagerInstance,
  type PluginLogger,
} from './logger';
/** Simulation cleaner registry. */
export { NotificationHistoryStore, SimulationCleaners } from './member-views';
/** Namespaced per-plugin storage (documented in ./plugin-storage). */
export { createPluginStorage, type PluginStorage } from './plugin-storage';
export { getLoadedPlugins, isPluginLoaded, listPlugins, type PluginDescriptorInfo, type PluginInfo, type PluginState } from './plugins';
/** Semver of this facade. A plugin declares the range it needs as `pluginApi` in keeptrack-plugin.json. */
export { PLUGIN_API_VERSION } from './version';

/**
 * Type of `keepTrackApi`: its public members only (the full type is first-party only, `@keeptrack/plugin-api/internal`).
 * `getMainCamera()` and `getTimeManager()` return the read-only {@link CameraView} and {@link TimeView}; change the
 * camera and the clock with the command functions (`setCameraMode`, `jumpToTime`, ...).
 */
/** Raw manager getters: first-party only (`@keeptrack/plugin-api/internal`); plugins use `getCatalog()`, `getSensors()`, `getGroups()` and `getInput()`. */
export type RawManagerGetter = 'getCatalogManager' | 'getSensorManager' | 'getGroupsManager' | 'getInputManager';
/** Getters with no plugin use: first-party only (`@keeptrack/plugin-api/internal`). */
export type RemovedGetter = 'getSensorMath' | 'getSatLabelManager' | 'getMeshManager' | 'getViewportManager';
/**
 * The members of the host object that the public `keepTrackApi` passes through unchanged, written out so the public
 * declarations do not name the app class (and the managers it holds). A compile-time check below keeps them equal to the
 * app's own members.
 */
interface PassThroughMembers {
  /** Show a toast. Before the UI is built the text goes to the warning log. */
  toast(toastText: string, type: ToastMsgType, isLong?: boolean, action?: ToastAction): void;
  /** Save rows as a CSV file download. */
  readonly saveCsv: <T extends Record<string, unknown>>(items: T[], name?: string) => void;
  /** Save rows as an Excel file download. */
  readonly saveXlsx: <T extends Record<string, unknown>>(items: T[], name?: string) => Promise<void>;
  /** Copy rows to the clipboard as tab-separated text. */
  readonly copyTsvToClipboard: <T extends Record<string, unknown>>(items: T[]) => Promise<void>;
  /** Save a value as a JSON file download. */
  readonly saveVariable: <T>(variable: T, filename?: string) => void;
  /** Load the SGP4 WebAssembly module. */
  readonly loadSgp4Wasm: () => Promise<Sgp4Wasm>;
  /** Load the SGP4-XP WebAssembly module. */
  readonly loadSgp4XpWasm: () => Promise<Sgp4XpWasm>;
  /** Whether main-thread SGP4 propagation is routed through the wasm backend. */
  readonly isWasmPropagatorActive: () => Promise<boolean>;
}
/** Compile-time check: the app object still has every pass-through member with the same type. */
const PASS_THROUGH_MATCHES_APP_: [PublicKeepTrackApi] extends [PassThroughMembers]
  ? [PassThroughMembers] extends [Pick<PublicKeepTrackApi, keyof PassThroughMembers>]
    ? true
    : never
  : never = true;
export type KeepTrackApi = PassThroughMembers & {
  /** Subscribe to an event; same as `EventBus.getInstance().on`. Dispose the result to unsubscribe. */
  readonly on: PluginEventBus['on'];
  /** Subscribe for the next emission only. */
  readonly once: PluginEventBus['once'];
  /** Raise a plugin-emittable event (the host's own events are rejected). */
  readonly emit: PluginEventBus['emit'];
  /** Raise a plugin-emittable event and wait for async listeners. */
  readonly emitAsync: PluginEventBus['emitAsync'];
  /** Remove a listener added with `on`. */
  readonly unregister: PluginEventBus['unregister'];
  /** True when a plugin with this id is loaded. */
  readonly checkIfLoaded: (pluginId: string) => boolean;
  /** The main camera, read-only. Same object as {@link getCamera}. */
  readonly getMainCamera: () => CameraView;
  /** The simulation clock, read-only. Same object as {@link getTime}. */
  readonly getTimeManager: () => TimeView;
  /** Toasts, the search box, side menus. Wrapped: always the same object; members do nothing before the UI is built. */
  readonly getUiManager: () => UiService;
  /** Sound effects, or null when sound is not built. Wrapped. */
  readonly getSoundManager: () => SoundService | null;
  /** The object under the pointer. Wrapped. */
  readonly getHoverManager: () => HoverService;
  /** Dot buffers and position lookup. Wrapped; the typed arrays are read-only live views. */
  readonly getDotsManager: () => DotsService;
  /** Orbit lines. Wrapped. */
  readonly getOrbitManager: () => OrbitService;
  /** The line overlay. Wrapped. */
  readonly getLineManager: () => LineService;
  /** Colour-scheme state. Wrapped. */
  readonly getColorSchemeManager: () => ColorSchemeService;
  /** Frame camera state (no WebGL context, no canvas). Wrapped. */
  readonly getRenderer: () => RendererService;
  /** The sun, the celestial bodies and the frame timing, read-only; change the scene with the scene commands. Wrapped: always the same object. */
  readonly getScene: () => SceneService;
};

/**
 * Every member of the public `keepTrackApi`. The object has exactly these own properties, a `null` prototype and is
 * frozen, so what the type shows is all that exists at runtime: the app object, its raw manager getters and the
 * registry administration members are not reachable through it.
 */
const KEEPTRACK_API_MEMBERS = [
  'checkIfLoaded',
  'copyTsvToClipboard',
  'emit',
  'emitAsync',
  'getColorSchemeManager',
  'getDotsManager',
  'getHoverManager',
  'getLineManager',
  'getMainCamera',
  'getOrbitManager',
  'getRenderer',
  'getScene',
  'getSoundManager',
  'getTimeManager',
  'getUiManager',
  'isWasmPropagatorActive',
  'loadSgp4Wasm',
  'loadSgp4XpWasm',
  'on',
  'once',
  'saveCsv',
  'saveVariable',
  'saveXlsx',
  'toast',
  'unregister',
] as const satisfies readonly (keyof KeepTrackApi)[];
/** Compile-time check that the list covers the type: a member added to `KeepTrackApi` must be added above. */
const MEMBERS_COVER_TYPE_: [Exclude<keyof KeepTrackApi, (typeof KEEPTRACK_API_MEMBERS)[number]>] extends [never] ? true : never = true;

const buildPublicKeepTrackApi_ = (): KeepTrackApi => {
  const app = appKeepTrackApi as unknown as Record<string, (...args: unknown[]) => unknown>;
  const api = Object.create(null) as Record<string, unknown>;

  for (const name of KEEPTRACK_API_MEMBERS) {
    // Delegates on each call, so a test spy or a later re-assignment on the app object is honoured.
    api[name] = (...args: unknown[]) => app[name](...args);
  }
  const bus = PluginEventBus.getInstance();

  api.on = bus.on;
  api.once = bus.once;
  api.emit = bus.emit;
  api.emitAsync = bus.emitAsync;
  api.unregister = bus.unregister;
  api.getMainCamera = getCamera;
  api.getTimeManager = getTime;
  const uiService = createUiService(() => app.getUiManager());
  const hoverService = createHoverService(() => app.getHoverManager());

  api.getUiManager = () => uiService;
  api.getSoundManager = () => getSoundService(() => app.getSoundManager());
  api.getHoverManager = () => hoverService;
  api.getScene = () => sceneService;
  const dotsService = createDotsService(() => app.getDotsManager());
  const orbitService = createOrbitService(() => app.getOrbitManager());
  const lineService = createLineService(() => app.getLineManager());
  const colorSchemeService = createColorSchemeService(() => app.getColorSchemeManager());
  const rendererService = createRendererService(() => app.getRenderer());

  api.getDotsManager = () => dotsService;
  api.getOrbitManager = () => orbitService;
  api.getLineManager = () => lineService;
  api.getColorSchemeManager = () => colorSchemeService;
  api.getRenderer = () => rendererService;

  return Object.freeze(api) as unknown as KeepTrackApi;
};

/**
 * The service entry point: toast, event-bus shortcuts (`on`, `once`, `emit`, `unregister`), plugin presence
 * (`checkIfLoaded`), file export and the remaining manager getters. Prefer the narrow helpers and views
 * in this module when one fits (`getCatalog()`, `getSensors()`, `getSimTime()`, `toast()`): only the manager members
 * listed in docs/plugin-api-compatibility.md are part of the contract.
 *
 * A frozen object with a `null` prototype that holds exactly the members of {@link KeepTrackApi}; `getMainCamera()` and
 * `getTimeManager()` return the read-only views of {@link getCamera} and {@link getTime}.
 */
export const keepTrackApi: KeepTrackApi = MEMBERS_COVER_TYPE_ && PASS_THROUGH_MATCHES_APP_ && buildPublicKeepTrackApi_();
export type { AccountUserInfo } from '@app/engine/events/account-user';
/** Plugin API 2.0 boot state (`isAppInitialized()`, `isAppReady()`); replaces `currentKeepTrack`. */
export * from './app-state';
/** Plugin API 2.0 read-only views and command functions for settings, camera and simulation time (v14 decision 2). */
export * from './camera';
/** Plugin API 2.0 camera modes, camera input sources and the commands for the remaining direct writes (v14 decision 2). */
export * from './camera-commands';
export * from './camera-modes';
/** Plugin API 2.0 main view capture: renderer and scene state for rendering the canvas to an image. */
export * from './capture';
/** Plugin API 2.0 catalog commands: analyst slots, object replacement with a Disposable, static entries, export. */
export * from './catalog-commands';
/** Plugin API 2.0 colour scheme commands: switch, register (with a Disposable), theme entries, layer flags. */
export * from './color-scheme-commands';
/** The event bus as plugins see it: `EventBus.getInstance().on(EventBusEvent.x, handler)`, `.emit(...)`. Host operations are first-party only. */
export { EventBus, PLUGIN_EMITTABLE_EVENTS, PluginApiHostEventError, type PluginEmittableEvent } from './event-bus';
/** Plugin API 2.0 first-party commands: shortcut overrides and the notification history, for a first-party plugin scope. */
export * from './first-party-commands';
/** Plugin API 2.0 current-language view and switch (v14). */
export * from './language';
/** Plugin API 2.0 catalog, sensor, group and input views and the commands that replace the raw manager classes. */
export * from './managers';
/** Plugin API 2.0 owned lines: a set of the lines a plugin drew, cleared without touching anyone else's lines. */
export * from './owned-lines';
/** Plugin API 2.0 scene service (sun, bodies, frame timing) and scene commands (orbit paths, search box, covariance bubbles, FOV meshes). */
export * from './scene';
/** Plugin API 2.0 search-box commands (v14). */
export * from './search';
/** Plugin API 2.0 current TEARR readout: a read-only view and the command that publishes it. */
export * from './sensor-readout';
export * from './settings';
/** The read-only settings view under its 1.x name: `settingsManager.isDrawOrbits` reads as before. Same object as {@link settings}. */
export { settings as settingsManager } from './settings';
export * from './settings-commands';
export * from './time';
export * from './time-commands';
/** Plugin API 2.0 drawer, held-key, legend and UI service views and commands (v14). */
export * from './ui';
/** Plugin API 2.0 worker host: start a plugin-owned Web Worker tied to the plugin scope, post and receive typed messages. */
export * from './worker-host';
/** Plugin API 3.0 list of worlds and going to one. */
export * from './worlds';
