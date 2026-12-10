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
 * Docs: docs/plugin-api.md
 *
 * @packageDocumentation
 */

export {
  INFO_CIRCLE_CLASS,
  infoCircleHtml,
  plainValueText,
  setValueWithInfo,
} from '@app/app/ui/info-value';
/** App selection logic. */
export {
  /** The app's selection logic: routes selection by object type, moves the camera, highlights the dot. */
  SatSelection,
} from '@app/app/ui/sat-selection';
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
/** Settings shapes. */
export type {
  /** Which object categories the filter menu shows (`settingsManager.filter`). */
  FilterPluginSettings,
} from '@app/engine/core/engine-settings';
/** Selection and camera targets. */
export {
  /** The engine's primary and secondary focus ids (written by `SatSelection`). */
  FocusTarget,
} from '@app/engine/core/focus-target';
/** Menu groups and toast types. */
export {
  /** Which catalog slice `getSat`-style lookups return (`GetSatType.DEFAULT`, `EXTRA_ONLY`, ...). */
  GetSatType,
  /** One row of a look-angles table (azimuth, elevation, range at a time). */
  type lookanglesRow,
  /** Drawer/bottom-menu groups a plugin icon is listed under (`IBottomIconConfig.menuMode`). */
  MenuMode,
  /** Bodies of the solar system a view or calculation can target. */
  SolarBody,
  /** Optional action button on a toast (e.g. "Undo"). */
  type ToastAction,
  /** Toast severity/style for `toast()`. */
  ToastMsgType,
} from '@app/engine/core/interfaces';
export {
  /** Registry of keyboard shortcuts across plugins. */
  KeyboardShortcutRegistry,
} from '@app/engine/core/keyboard-shortcut-registry';
/** Registries. */
export {
  /** Loaded-plugin registry (`PluginRegistry.getPlugin(...)`). */
  PluginRegistry,
} from '@app/engine/core/plugin-registry';
/** The app-wide event bus. */
export {
  /** Payload tuple for each event: `EngineEventMap[EventBusEvent.x]`. */
  type EngineEventMap,
  /** The event bus singleton: `EventBus.getInstance().on(EventBusEvent.x, handler)`, `.emit(...)`. */
  EventBus,
} from '@app/engine/events/event-bus';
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
export {
  /** Options for a side menu's click-and-drag resize. */
  type ClickDragOptions,
  /** PNG icon for a `fileExcel`-style export button (set as `downloadIcon` for XLSX exports). */
  fileExcelPng,
  /** Base class every plugin extends. Capabilities are opt-in getters (`getBottomIconConfig()`, `getSideMenuConfig()`, ...). */
  KeepTrackPlugin,
} from '@app/engine/plugins/base-plugin';
/** Capability config types returned by the plugin's getters. */
export {
  /** Return type of `getBottomIconConfig()`: the drawer icon. */
  type IBottomIconConfig,
  /** A plugin that registers command-palette commands (`getCommandPaletteCommands()`). */
  type ICommandPaletteCapable,
  /** One entry of `getCommandPaletteCommands()`. */
  type ICommandPaletteCommand,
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
  /** Return type of `getSecondaryMenuConfig()`: a second panel beside the side menu. */
  type ISecondaryMenuConfig,
  /** A button control in a settings contribution. */
  type ISettingButtonControl,
  /** Any one Settings-menu control (toggle, number, select, button). */
  type ISettingControl,
  /** A number control in a settings contribution. */
  type ISettingNumberControl,
  /** A select control in a settings contribution. */
  type ISettingSelectControl,
  /** Return type of `getSettingsContribution()`: controls added to the Settings menu. */
  type ISettingsContribution,
  /** A plugin that contributes one section to the Settings menu. */
  type ISettingsContributor,
  /** A toggle control in a settings contribution. */
  type ISettingToggleControl,
  /** Return type of `getSideMenuConfig()`: the side menu. */
  type ISideMenuConfig,
  /** Context passed to right-click menu visibility predicates. */
  type RmbMenuContext,
  /** Utility-strip group for icons placed with `IconPlacement.UTILITY_ONLY`. */
  UtilityGroup,
} from '@app/engine/plugins/core/plugin-capabilities';
/** Plugin dependencies by id: augment `PluginApiMap` to expose a plugin to `requirePlugin_` / `optionalPlugin_`. */
export type { PluginApiMap, PluginId } from '@app/engine/plugins/plugin-api-map';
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
/** Styled dropdowns. */
export {
  /** Style the `<select>` elements under `root` (call in your `uiManagerFinal` handler). */
  initMaterialSelects,
  /** Re-render a styled `<select>` after changing its options or value from code. */
  refreshMaterialSelect,
  /** Replace the options of a styled `<select>` (optionally selecting `value`). */
  setMaterialSelectItems,
} from '@app/engine/ui/material-select';
/** Confirm dialog. */
export {
  /** Modal confirm dialog. */
  ModalConfirm,
} from '@app/engine/ui/modal-confirm';
/** Side-menu tab bars. */
export {
  /** Build the HTML for a tab bar plus panels inside a side menu. */
  buildSideMenuTabsHtml,
  /** Activate a tab bar built by `buildSideMenuTabsHtml` (call after the DOM exists). */
  initSideMenuTabs,
  /** One tab of `buildSideMenuTabsHtml`. */
  type SideMenuTabDef,
  /** Move the active-tab indicator of a tab bar (call after changing the active tab from code). */
  updateSideMenuTabIndicator,
} from '@app/engine/ui/side-menu-tabs';
/** Product analytics. */
export {
  /** Record a product-analytics event; a no-op when telemetry is not initialized. */
  trackEvent,
} from '@app/engine/utils/analytics';
/** Brand marks for exports (CSV rows, JSON meta, report headers, chart images). */
export {
  /** A copy of `canvas` as a data URL with the KeepTrack logo and URL drawn on it. */
  brandedCanvasDataUrl,
  /** Brand an HTML document string (logo header and URL footer). */
  brandHtmlDocument,
  /** Brand an image data URL (for example from a chart export); resolves a PNG data URL. */
  brandImageDataUrl,
  /** Top-level `meta` field for JSON exports whose root is an object. */
  brandJsonMeta,
  /** Draw the brand URL in the bottom-right corner of a canvas. */
  drawBrandUrl,
  /** Prepend the brand line to a comment list (CCSDS `COMMENT`, STK `#` lines). */
  withBrandComment,
} from '@app/engine/utils/branding';
/** The modal "colorbox" viewer. */
export {
  /** Close the colorbox opened by `openColorbox`. */
  closeColorbox,
  /** Open a URL (iframe) or image (`{ image: true }`) in the app's modal viewer. */
  openColorbox,
} from '@app/engine/utils/colorbox';
/** Date formatting. */
export {
  /** Format a date with a mask (`dateFormat(d, 'isoDateTime', true)` for UTC). */
  dateFormat,
} from '@app/engine/utils/dateFormat';
/** HTML templating. */
export {
  /** Template tag for GLSL strings (no transformation; marks the string for editor highlighting). */
  glsl,
  /** Template tag for HTML strings (whitespace-normalizing; interpolated values are NOT escaped). */
  html,
} from '@app/engine/utils/development/formatter';
/** Logging and error reporting. */
export {
  /** The app's logger/error reporter: `.debug()`, `.log()`, `.info()`, `.warn()`, `.error(err, funcName)`. */
  errorManagerInstance,
} from '@app/engine/utils/errorManager';
/** HTML escaping. */
export {
  /** Escape `& < > " '` before putting text in an HTML string. */
  escapeHtml,
} from '@app/engine/utils/escape-html';
/** DOM lookup. */
export {
  /** `document.getElementById` that logs a warning on a missing id (pass `true` as the 2nd arg when absence is expected). */
  getEl,
  /** Hide an element by id or reference (`display: none`). */
  hideEl,
  /** Set `innerHTML` of an element by id (no-op with a warning when the id is missing). */
  setInnerHtml,
  /** Show an element by id or reference (`display` defaults to `block`). */
  showEl,
} from '@app/engine/utils/get-el';
/** File export. */
export {
  /** Copy an array of row objects to the clipboard as tab-separated text (pastes into spreadsheets). */
  copyTsvToClipboard,
  /** Build a CSV `Blob` with the KeepTrack brand row added. */
  createBrandedCsvBlob,
  /** Download an array of row objects as a CSV file. */
  saveCsv,
  /** Download any value as a JSON/text file. */
  saveVariable,
  /** Download an array of row objects as an .xlsx file. */
  saveXlsx,
} from '@app/engine/utils/saveVariable';
/** The loading overlay. */
export {
  /** Hide the loading overlay shown by `showLoading`. */
  hideLoading,
  /** Show the loading overlay, run `callback`, then hide it (pass `delay = -1` to keep it up). */
  showLoading,
} from '@app/engine/utils/showLoading';
/** The service entry point. */
export {
  /** Type of `keepTrackApi`. */
  type KeepTrackApi,
  /**
   * Toast, event-bus shortcuts, plugin lookup (`getPlugin`), and getters for the app's managers
   * (`getCatalogManager()`, `getTimeManager()`, `getSensorManager()`, ...). Prefer the narrow
   * helpers in this module when one fits; managers are larger and change more often.
   */
  keepTrackApi,
} from '@app/keepTrackApi';
/** Plugin configuration shapes (`settingsManager.plugins`). */
export type { KeepTrackPluginsConfiguration, PluginConfiguration } from '@app/plugins/keeptrack-plugins-configuration';
/** Settings enums and shapes plugins read or write on `settingsManager`. */
export { OfflineIconBehavior, type SearchableFields, type SearchableTypes } from '@app/settings/core-settings';
/** The settings class (type only; use `settingsManager` for the live instance). */
export type {
  /** The app settings class; use it to type `settingsManager` parameters. */
  SettingsManager,
} from '@app/settings/settings';
/** App settings. */
export {
  /** The live app settings (`settingsManager.apiServer`, `settingsManager.plugins[configKey]`, ...). Treat as read-mostly. */
  settingsManager,
} from '@app/settings/settings';
export { SatLabelMode, UI_THEME_IDS, type UiThemeId } from '@app/settings/ui-settings';
/** Catalog object types (runtime ootk classes come from the `ootk` package itself). */
export type {
  /** Any catalog object (type only; import the class from `ootk` for `instanceof`). */
  BaseObject,
  /** A TLE-propagated catalog satellite (type only; import the class from `ootk` for `instanceof`). */
  Satellite,
} from '@ootk/src/main';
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
  type SatInfoBoxSectionOptions,
  selectSat,
  selectSatByNorad,
  toast,
} from './helpers';
/** Namespaced per-plugin storage (documented in ./plugin-storage). */
export { createPluginStorage, type PluginStorage } from './plugin-storage';
/** Semver of this facade. A plugin declares the range it needs as `pluginApi` in keeptrack-plugin.json. */
export { PLUGIN_API_VERSION } from './version';
