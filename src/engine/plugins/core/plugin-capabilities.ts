/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { MenuMode } from '@app/engine/core/interfaces';
import type { BaseObject } from '@ootk/src/main';

// ============================================================================
// Icon Placement
// ============================================================================

/**
 * Where a plugin's icon should appear.
 */
export enum IconPlacement {
  /** Icon appears only in the bottom menu (default). */
  BOTTOM_ONLY = 'bottom',
  /** Icon appears only in the utility panel on the right. */
  UTILITY_ONLY = 'utility',
  /** Icon appears in both the bottom menu and the utility panel. */
  BOTH = 'both',
}

/**
 * Which section of the utility panel a plugin's icon belongs to.
 */
export enum UtilityGroup {
  /** Camera/view mode icons (radio behavior - one active at a time). */
  CAMERA_MODE = 'camera-mode',
  /** Layer toggle icons (checkbox behavior - multiple can be active). */
  LAYER_TOGGLE = 'layer-toggle',
  /** Settings toggle icons (checkbox behavior - multiple can be active). */
  SETTINGS_TOGGLE = 'settings-toggle',
}

// ============================================================================
// Bottom Icon Capability
// ============================================================================

/**
 * Configuration for a plugin's bottom menu icon.
 */
export interface IBottomIconConfig {
  /**
   * The DOM element ID for the bottom icon.
   * @example 'countries-bottom-icon'
   */
  elementName: string;

  /**
   * The label displayed below the icon.
   * Should be a localization key or plain text.
   */
  label: string;

  /**
   * The icon image source (imported PNG/SVG).
   */
  image: string;

  /**
   * Menu modes in which this icon is visible.
   * @default [MenuMode.ALL]
   */
  menuMode?: MenuMode[];

  /**
   * Display order of the icon in the bottom menu.
   * Lower numbers appear first.
   * @default 600 (MAX_BOTTOM_ICON_ORDER)
   */
  order?: number;

  /**
   * Whether the icon is disabled on initial load.
   * @default false
   */
  isDisabledOnLoad?: boolean;

  /**
   * Where this icon should appear.
   * @default IconPlacement.BOTTOM_ONLY
   */
  placement?: IconPlacement;

  /**
   * Which section of the utility panel this icon belongs to.
   * Only relevant when placement is UTILITY_ONLY or BOTH.
   */
  utilityGroup?: UtilityGroup;
}

/**
 * Interface for plugins that display a bottom menu icon.
 */
export interface IBottomIconCapable {
  /**
   * Configuration for the bottom icon.
   */
  getBottomIconConfig(): IBottomIconConfig;

  /**
   * Called when the bottom icon is clicked.
   * Return false to prevent default toggle behavior.
   */
  onBottomIconClick?(): void | boolean;

  /**
   * Called when the bottom icon is deselected.
   */
  onBottomIconDeselect?(): void;
}

// ============================================================================
// Side Menu Capability
// ============================================================================

/**
 * Options for click-and-drag resizing.
 */
export interface IDragOptions {
  /**
   * Left offset for the drag handle.
   */
  leftOffset?: number;

  /**
   * Whether the menu is draggable/resizable.
   * @default false
   */
  isDraggable?: boolean;

  /**
   * Minimum width of the menu when resizing.
   */
  minWidth?: number;

  /**
   * Maximum width of the menu when resizing.
   */
  maxWidth?: number;

  /**
   * Callback when resize is complete.
   */
  onResizeComplete?: () => void;
}

/**
 * Configuration for a plugin's side menu.
 */
export interface ISideMenuConfig {
  /**
   * The DOM element ID for the side menu.
   * @example 'countries-menu'
   */
  elementName: string;

  /**
   * The title displayed at the top of the side menu.
   */
  title: string;

  /**
   * The HTML content of the side menu.
   * This should be the inner content, not including the wrapper.
   */
  html: string;

  /**
   * Options for click-and-drag resizing.
   */
  dragOptions?: IDragOptions;

  /**
   * Z-index of the side menu.
   * @default 5
   */
  zIndex?: number;

  /**
   * Width of the side menu in pixels.
   */
  width?: number;
}

/**
 * Interface for plugins that display a side menu.
 */
export interface ISideMenuCapable {
  /**
   * Configuration for the side menu.
   */
  getSideMenuConfig(): ISideMenuConfig;

  /**
   * Called once each time the side menu opens, by any path (bottom icon, command palette,
   * keyboard shortcut, or a direct openSideMenu() call). KeepTrackPlugin.openSideMenu() is the
   * only caller. For the close side, use onBottomIconDeselect().
   */
  onSideMenuOpen?(): void;
}

// ============================================================================
// Secondary Menu Capability
// ============================================================================

/**
 * Configuration for a plugin's secondary (settings) menu.
 */
export interface ISecondaryMenuConfig {
  /**
   * The HTML content of the secondary menu.
   */
  html: string;

  /**
   * Optional title text for the secondary pane's title bar (#315: the Best Passes settings pane showed only the
   * close button). Omit it to keep the title-less bar.
   */
  title?: string;

  /**
   * Width of the secondary menu in pixels.
   * @default 300
   */
  width?: number;

  /**
   * Left offset override. If not set, defaults to right edge of side menu.
   */
  leftOffset?: number | null;

  /**
   * Z-index of the secondary menu.
   * @default 3
   */
  zIndex?: number;

  /**
   * Icon to use for the secondary menu button.
   * @default 'settings'
   */
  icon?: string;

  /**
   * Options for click-and-drag resizing.
   */
  dragOptions?: IDragOptions;
}

/**
 * Interface for plugins that display a secondary (settings) menu.
 */
export interface ISecondaryMenuCapable {
  /**
   * Configuration for the secondary menu.
   */
  getSecondaryMenuConfig(): ISecondaryMenuConfig;

  /**
   * Called when the secondary menu is opened.
   */
  onSecondaryMenuOpen?(): void;

  /**
   * Called when the secondary menu is closed.
   */
  onSecondaryMenuClose?(): void;
}

// ============================================================================
// Context Menu (Right Mouse Button) Capability
// ============================================================================

/**
 * Everything known about a right-click at the moment the context menu opens.
 * Built once per open by the InputManager and shared with every menu item.
 */
export interface RmbMenuContext {
  /**
   * Whether the click ray hit the globe ('earth') or empty space ('space').
   */
  surface: 'earth' | 'space';

  /**
   * Catalog id of the object under the cursor, or -1 when none.
   */
  targetId: number;

  /**
   * The clicked catalog object, if any. Narrow with instanceof
   * (Satellite, DetailedSensor, LaunchSite, MissileObject, ...).
   */
  target: BaseObject | null;

  /**
   * True when a primary object is currently selected, enabling
   * "relative to selected" actions.
   */
  hasPrimarySelection: boolean;
}

/**
 * Shared top-level submenus that keep the right-click menu short.
 *
 * - `object`: actions on the clicked object (edit, watchlist, tagging, analysis).
 * - `more`: less frequent actions (create, export, display presets, ground-point tools).
 *
 * The labels and order of each group are defined by the engine
 * (see context-menu-groups.ts), so plugins only name the group they belong to.
 */
export type ContextMenuGroupId = 'object' | 'more';

/**
 * Configuration for a plugin's context menu entry.
 */
export interface IContextMenuConfig {
  /**
   * Put this entry inside a shared group submenu instead of the top level.
   * A single-action entry becomes a row of the group's submenu; an entry with
   * a level 2 submenu becomes a headed section of it (its level 1 label is the
   * section heading). Omit to keep the entry at the top level.
   */
  group?: ContextMenuGroupId;

  /**
   * HTML for the level 1 (main) context menu item.
   * @example '<li class="rmb-menu-item">View Info</li>'
   */
  level1Html: string;

  /**
   * The DOM element ID for the level 1 menu item.
   */
  level1ElementName: string;

  /**
   * HTML for the level 2 (submenu) content.
   * Omit for a single-action item: clicking the level 1 item then fires
   * onContextMenuAction with the level 1 element id.
   */
  level2Html?: string;

  /**
   * The DOM element ID for the level 2 submenu container.
   * Required when level2Html is provided.
   */
  level2ElementName?: string;

  /**
   * Rows that trigger an action with a registered keyboard shortcut: the element id of the row (in the level 1
   * or level 2 html) and the plugin that owns the shortcut. The row shows the combo as the user has it bound.
   */
  shortcutHints?: { elementId: string; pluginId: string }[];

  /**
   * Display order in the context menu.
   * Lower numbers appear first.
   * @default 100
   */
  order?: number;

  /**
   * Fine-grained visibility predicate evaluated every time the menu opens.
   * When provided it takes precedence over the isVisibleOn* flags.
   */
  isVisible?: (ctx: RmbMenuContext) => boolean;

  /**
   * Show this menu item when clicking on Earth.
   * Ignored when {@link isVisible} is provided.
   * @default false
   */
  isVisibleOnEarth?: boolean;

  /**
   * Show this menu item when clicking off Earth (in space).
   * Ignored when {@link isVisible} is provided.
   * @default false
   */
  isVisibleOffEarth?: boolean;

  /**
   * Show this menu item when clicking on a satellite.
   * Ignored when {@link isVisible} is provided.
   * @default false
   */
  isVisibleOnSatellite?: boolean;
}

/**
 * Interface for plugins that add context menu items.
 */
export interface IContextMenuCapable {
  /**
   * Configuration for the context menu.
   */
  getContextMenuConfig(): IContextMenuConfig;

  /**
   * Called when a context menu action is triggered.
   * @param targetId The ID of the menu item clicked.
   * @param clickedSatId The ID of the satellite that was right-clicked, if any.
   */
  onContextMenuAction(targetId: string, clickedSatId?: number): void;

  /**
   * Called each time the context menu opens and this item is visible.
   * Use to show/hide or relabel level 2 items based on the click context.
   */
  onContextMenuOpen?(ctx: RmbMenuContext): void;
}

// ============================================================================
// Help Capability
// ============================================================================

/**
 * An image displayed inside a help section.
 */
export interface IHelpImage {
  /**
   * Image path relative to the install directory (e.g. 'img/help/stereo-map/menu.png').
   * Absolute URLs ('http...') and root-relative paths ('/...') are used as-is.
   */
  src: string;

  /**
   * Alt text for the image.
   */
  alt: string;

  /**
   * Optional caption rendered below the image.
   */
  caption?: string;
}

/**
 * A single content block in a structured help dialog.
 */
export interface IHelpSection {
  /**
   * Optional heading. Use the shared t7e('help.*') keys for standard headings
   * (Overview, How to Use, ...) so they are translated once.
   */
  heading?: string;

  /**
   * The section prose. Simple inline HTML is allowed (<ol>, <ul>, <li>, <strong>).
   */
  content: string;

  /**
   * Optional screenshot or diagram for this section.
   */
  image?: IHelpImage;
}

/**
 * A keyboard shortcut row in the help dialog.
 */
export interface IHelpShortcut {
  /**
   * Keys pressed together, each rendered as a <kbd> chip (e.g. ['Ctrl', 'F']).
   */
  keys: string[];

  /**
   * What the shortcut does.
   */
  description: string;
}

/**
 * Configuration for a plugin's help content.
 *
 * Either provide the legacy `body` HTML string, or the structured
 * `sections`/`tips`/`shortcuts` fields (preferred) which are rendered
 * with consistent styling by `buildHelpHtml`.
 */
export interface IHelpConfig {
  /**
   * The title of the help dialog.
   */
  title: string;

  /**
   * Legacy body content of the help dialog (can be HTML).
   * Ignored when `sections` is provided.
   */
  body?: string;

  /**
   * Ordered content blocks (preferred over `body`).
   */
  sections?: IHelpSection[];

  /**
   * Short, non-obvious usage tips rendered as a highlighted callout list.
   */
  tips?: string[];

  /**
   * Keyboard shortcuts rendered as a table. Should mirror getKeyboardShortcuts().
   */
  shortcuts?: IHelpShortcut[];
}

/**
 * Interface for plugins that provide help content.
 */
export interface IHelpCapable {
  /**
   * Configuration for the help content.
   */
  getHelpConfig(): IHelpConfig;
}

// ============================================================================
// Form Submit Capability
// ============================================================================

/**
 * Interface for plugins with form submission handling.
 */
export interface IFormSubmitCapable {
  /**
   * Called when the plugin's form is submitted.
   */
  onFormSubmit(): void;
}

// ============================================================================
// Download Capability
// ============================================================================

/**
 * Interface for plugins that support downloading/exporting data.
 */
export interface IDownloadCapable {
  /**
   * Called when the download button is clicked.
   */
  onDownload(): void;
}

// ============================================================================
// Keyboard Shortcut Capability
// ============================================================================

/**
 * Configuration for a keyboard shortcut.
 */
export interface IKeyboardShortcut {
  /**
   * The key to listen for (e.g., 'N', 'Escape', 'Enter').
   */
  key: string;

  /**
   * The key code to listen for (e.g., 'KeyN', 'Escape', 'Enter').
   */
  code?: string;

  /**
   * Whether Ctrl/Cmd must be held.
   * @default false
   */
  ctrl?: boolean;

  /**
   * Whether Shift must be held.
   * @default false
   */
  shift?: boolean;

  /**
   * Whether Alt must be held.
   * @default false
   */
  alt?: boolean;

  /**
   * What the shortcut does, already translated (e.g. "Toggle orbit lines").
   * Shown in the shortcuts overlay, the plugin help modal and the splash-screen
   * tips. A plugin with a bottom icon and a single shortcut gets a default of
   * "Toggle <label>" when this is omitted.
   */
  description?: string;

  /**
   * Callback when the shortcut is triggered.
   */
  callback: () => void;
}

/**
 * Interface for plugins that define keyboard shortcuts.
 */
export interface IKeyboardShortcutCapable {
  /**
   * Get the list of keyboard shortcuts for this plugin.
   */
  getKeyboardShortcuts(): IKeyboardShortcut[];
}

// ============================================================================
// Sensor/Satellite Requirements
// ============================================================================

/**
 * Interface for plugins that require a sensor to be selected.
 */
export interface IRequiresSensor {
  /**
   * Whether a sensor must be selected to use this plugin.
   */
  readonly requiresSensorSelected: boolean;
}

/**
 * Interface for plugins that require a satellite to be selected.
 */
export interface IRequiresSatellite {
  /**
   * Whether a satellite must be selected to use this plugin.
   */
  readonly requiresSatelliteSelected: boolean;
}

// ============================================================================
// Type Guards
// ============================================================================

/**
 * Type guard to check if a plugin has bottom icon capability.
 */
export function hasBottomIcon(plugin: unknown): plugin is IBottomIconCapable {
  return typeof plugin === 'object' && plugin !== null && 'getBottomIconConfig' in plugin;
}

/**
 * Type guard to check if a plugin has side menu capability.
 */
export function hasSideMenu(plugin: unknown): plugin is ISideMenuCapable {
  return typeof plugin === 'object' && plugin !== null && 'getSideMenuConfig' in plugin;
}

/**
 * Type guard to check if a plugin has secondary menu capability.
 */
export function hasSecondaryMenu(plugin: unknown): plugin is ISecondaryMenuCapable {
  return typeof plugin === 'object' && plugin !== null && 'getSecondaryMenuConfig' in plugin;
}

/**
 * Type guard to check if a plugin has context menu capability.
 */
export function hasContextMenu(plugin: unknown): plugin is IContextMenuCapable {
  return typeof plugin === 'object' && plugin !== null && 'getContextMenuConfig' in plugin;
}

/**
 * Type guard to check if a plugin has help capability.
 */
export function hasHelp(plugin: unknown): plugin is IHelpCapable {
  return typeof plugin === 'object' && plugin !== null && 'getHelpConfig' in plugin;
}

/**
 * Type guard to check if a plugin has form submit capability.
 */
export function hasFormSubmit(plugin: unknown): plugin is IFormSubmitCapable {
  return typeof plugin === 'object' && plugin !== null && 'onFormSubmit' in plugin;
}

/**
 * Type guard to check if a plugin has download capability.
 */
export function hasDownload(plugin: unknown): plugin is IDownloadCapable {
  return typeof plugin === 'object' && plugin !== null && 'onDownload' in plugin;
}

/**
 * Type guard to check if a plugin has keyboard shortcut capability.
 */
export function hasKeyboardShortcuts(plugin: unknown): plugin is IKeyboardShortcutCapable {
  return typeof plugin === 'object' && plugin !== null && 'getKeyboardShortcuts' in plugin;
}

// ============================================================================
// Command Palette Capability
// ============================================================================

/**
 * A command that can be registered in the command palette.
 */
export interface ICommandPaletteCommand {
  /**
   * Unique identifier for this command.
   * Convention: 'PluginId.commandName' (e.g., 'NightToggle.toggle')
   */
  id: string;

  /**
   * Human-readable label displayed in the palette.
   * @example 'Toggle Night Mode'
   */
  label: string;

  /**
   * Optional category for organizing commands. The palette groups results under
   * a section header per category, so this should be a stable group name shared
   * by related commands (not per-command metadata - use {@link description} for that).
   * @example 'Display', 'Sensors', 'Analysis'
   */
  category?: string;

  /**
   * Optional dim subtitle rendered under the label. Useful for clarifying what a
   * non-obvious command does, or for per-row metadata (e.g. a satellite's NORAD
   * number and country).
   * @example 'Resets all filters to their defaults'
   */
  description?: string;

  /**
   * Optional keyboard shortcut hint displayed alongside the command.
   * This is purely informational - it does not register the shortcut.
   * @example 'N', 'Ctrl+Shift+F'
   */
  shortcutHint?: string;

  /**
   * Optional synonyms/aliases scored by the command palette in addition to
   * the label and category, so commands are findable under alternate names.
   * @example ['dark mode', 'eclipse'] for a night-toggle command
   */
  keywords?: string[];

  /**
   * First-party plugins only: keep this row working while a login-gated plugin's gate is closed, for a command that
   * only undoes or leaves a gated state (for example "Single View"). Ignored for community plugins.
   */
  runsSignedOut?: boolean;

  /**
   * Marks a command that discards user data (e.g. Purge Local Settings). The
   * palette asks for confirmation before running it.
   */
  destructive?: boolean;

  /**
   * Callback invoked when the command is selected.
   */
  callback: () => Promise<void> | void;

  /**
   * Optional predicate returning false to hide this command when conditions
   * are not met (e.g., sensor not selected). Defaults to always visible.
   */
  isAvailable?: () => boolean;
}

/**
 * Interface for plugins that register commands in the command palette.
 */
export interface ICommandPaletteCapable {
  /**
   * Get the list of commands this plugin exposes to the command palette.
   */
  getCommandPaletteCommands(): ICommandPaletteCommand[];
}

/**
 * Type guard to check if a plugin has command palette capability.
 */
export function hasCommandPaletteCommands(plugin: unknown): plugin is ICommandPaletteCapable {
  return typeof plugin === 'object' && plugin !== null && 'getCommandPaletteCommands' in plugin;
}

/**
 * Implemented by plugins that hold simulation records a saved scenario captures and restores
 * (breakups, launches). The scenario code iterates the loaded plugins for this capability instead of
 * looking each plugin up by class, so a plugin that is disabled by config simply contributes nothing.
 * `State` is the serialized shape the scenario code passes in and reads back.
 */
export interface IScenarioCapable<State extends object = Record<string, unknown>> {
  /** The keys of `State` this plugin owns. The scenario code reports a missing owner for a key nobody claims. */
  readonly scenarioKeys: readonly string[];
  /** The records to save. Return an empty object when there is nothing to save. */
  captureScenario(): Partial<State>;
  /** Apply the saved records; push a user-facing line onto `warnings` for each outcome worth reporting. */
  restoreScenario(state: State, warnings: string[]): void;
}

/**
 * Type guard to check if a plugin has scenario capability.
 */
export function hasScenarioCapability<State extends object = Record<string, unknown>>(plugin: unknown): plugin is IScenarioCapable<State> {
  return typeof plugin === 'object' && plugin !== null && 'captureScenario' in plugin && 'restoreScenario' in plugin && 'scenarioKeys' in plugin;
}

/**
 * Implemented by the plugin that owns the command palette, so other UI (the top search box)
 * can open it with text already typed. The palette is Pro-only; OSS builds have no implementer.
 */
export interface ICommandPaletteOpener {
  /** Open the palette with `query` in its input (e.g. '>' for commands only). */
  openCommandPalette(query?: string): void;
}

/**
 * Type guard to check if a plugin can open the command palette.
 */
export function canOpenCommandPalette(plugin: unknown): plugin is ICommandPaletteOpener {
  return typeof plugin === 'object' && plugin !== null && 'openCommandPalette' in plugin;
}

// ============================================================================
// Status Bar Capability
// ============================================================================

/** Which end of the status bar an item sits at. */
export type StatusBarAlignment = 'left' | 'right';

/**
 * Colour role of a status bar item. Use 'warn' and 'ok' only for states the user should act on or
 * may rely on; 'accent' is the Engineering Orange fill and is meant for at most one item at a time.
 */
export type StatusBarTone = 'default' | 'accent' | 'warn' | 'ok';

/**
 * A status bar item, modelled on VS Code's StatusBarItem. Show only facts that are not already on
 * screen elsewhere (the clock, the selected sensor and the selected object already are).
 */
export interface IStatusBarItem {
  /** Unique id. Convention: 'PluginId.itemName'. Used to remember the user hiding the item. */
  id: string;
  /** Human-readable name, listed in the bar's right-click menu where the user can hide the item. */
  name: string;
  /** Side of the bar. Defaults to 'right'. */
  alignment?: StatusBarAlignment;
  /** Higher priority sits further left within its side (VS Code semantics). Defaults to 0. */
  priority?: number;
  /** Initial text. An item with empty text is not shown. */
  text?: string;
  /** Initial tooltip. */
  tooltip?: string;
  /** Initial tone. Defaults to 'default'. */
  tone?: StatusBarTone;
  /** Makes the item a button. Typically opens the menu that changes the value shown. */
  onClick?: () => void;
  /**
   * Called about once a second while the bar is shown, to refresh polled values. Keep it cheap: no
   * DOM reads, no WebGL calls. Event-driven items should call the handle's setters instead.
   */
  update?: (item: IStatusBarItemHandle) => void;
}

/** Returned for each registered item; setters only touch the DOM when the value changes. */
export interface IStatusBarItemHandle {
  readonly id: string;
  setText(text: string): void;
  setTooltip(tooltip: string): void;
  setTone(tone: StatusBarTone): void;
}

/**
 * Interface for plugins that add items to the status bar.
 */
export interface IStatusBarCapable {
  /** Items this plugin adds. Collected once, after every plugin has initialised. */
  getStatusBarItems(): IStatusBarItem[];
}

/**
 * Type guard to check if a plugin adds status bar items.
 */
export function hasStatusBarItems(plugin: unknown): plugin is IStatusBarCapable {
  return typeof plugin === 'object' && plugin !== null && 'getStatusBarItems' in plugin;
}

/**
 * Type guard to check if a plugin requires a sensor.
 */
export function requiresSensor(plugin: unknown): plugin is IRequiresSensor {
  return typeof plugin === 'object' && plugin !== null && 'requiresSensorSelected' in plugin;
}

/**
 * Type guard to check if a plugin requires a satellite.
 */
export function requiresSatellite(plugin: unknown): plugin is IRequiresSatellite {
  return typeof plugin === 'object' && plugin !== null && 'requiresSatelliteSelected' in plugin;
}

// ============================================================================
// Settings Contribution Capability
// ============================================================================

/**
 * Discriminator for the variants of {@link ISettingControl}.
 */
export type SettingControlType = 'toggle' | 'number' | 'select' | 'button';

/**
 * Overall graphics quality levels, lowest first. The Graphics menu's master
 * selector sets every quality-aware control to the value it declares for the
 * chosen level (see {@link ISettingQualityRule}).
 */
export type GraphicsQualityLevel = 'low' | 'medium' | 'high' | 'ultra';

/**
 * How a control follows the Graphics menu's overall quality selector. This rule
 * is the only place a control's "minimum quality" lives: nothing else may
 * hard-code which level enables which feature.
 *
 * - `minLevel` (toggles): on when the overall level is at or above `minLevel`, off below it.
 * - `byLevel` (selects / numbers): the explicit value for every level. Select
 *   values are the option `value` strings.
 */
export type ISettingQualityRule = { minLevel: GraphicsQualityLevel } | { byLevel: Record<GraphicsQualityLevel, string | number | boolean> };

/** Which menu renders a settings contribution. */
export type SettingsMenuTarget = 'general' | 'graphics';

/**
 * Fields shared by every settings control variant. Not intended to be used
 * directly - consume {@link ISettingControl} instead.
 */
interface ISettingControlBase {
  /**
   * Identifier for this control, unique within its contribution.
   * Convention: camelCase, descriptive of the underlying setting.
   * @example 'disableToasts', 'maxSearchResults'
   */
  id: string;

  /**
   * Pre-translated label rendered next to the control.
   * Plugins should call {@link t7e} before populating this field.
   */
  label: string;

  /**
   * Pre-translated tooltip / help text shown on hover.
   */
  helpText?: string;

  /**
   * Optional pre-translated sub-group label. Consecutive controls sharing the
   * same label render under one small heading inside the section; the control's
   * DOM id is unchanged.
   */
  group?: string;

  /**
   * Optional predicate returning false to hide this control. Defaults to
   * always visible. Emit {@link EventBusEvent.settingsMenuRefresh} if the
   * value would change after the menu has been rendered.
   */
  isAvailable?: () => boolean;

  /**
   * Optional predicate returning true to render this control in a disabled
   * (read-only) state - e.g., feature gated behind a pro license.
   */
  isDisabled?: () => boolean;

  /**
   * How this control follows the Graphics menu's overall quality selector.
   * Absent means the selector never touches it. Ignored for buttons (they hold
   * no value) and for controls whose {@link isAvailable} returns false.
   */
  quality?: ISettingQualityRule;
}

/**
 * Boolean checkbox / switch.
 */
export interface ISettingToggleControl extends ISettingControlBase {
  type: 'toggle';
  get: () => boolean;
  set: (next: boolean) => void;
}

/**
 * Numeric input. Optional min / max / step / unit drive rendering only -
 * plugins must still validate inside {@link set} if invariants matter.
 */
export interface ISettingNumberControl extends ISettingControlBase {
  type: 'number';
  get: () => number;
  set: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /**
   * Unit suffix rendered after the input.
   * @example 'km', '°', 'ms'
   */
  unit?: string;
  /**
   * Render as a range slider (with the value shown beside the label) instead of a number box.
   * Needs {@link min} and {@link max}; {@link set} runs on every move, so it must be cheap.
   */
  slider?: boolean;
}

/**
 * Dropdown with a fixed set of string options.
 */
export interface ISettingSelectControl<T extends string = string> extends ISettingControlBase {
  type: 'select';
  options: ReadonlyArray<{ value: T; label: string }>;
  get: () => T;
  set: (next: T) => void;
}

/**
 * Action button. Useful for one-shot operations like "Reset to defaults".
 */
export interface ISettingButtonControl extends ISettingControlBase {
  type: 'button';
  buttonLabel: string;
  onClick: () => void;
}

/**
 * Discriminated union of every supported settings control. Renderers switch
 * on {@link SettingControlType} via the `type` field.
 */
export type ISettingControl = ISettingToggleControl | ISettingNumberControl | ISettingSelectControl | ISettingButtonControl;

/**
 * One settings section, contributed by a single plugin. Rendered as a labeled
 * group inside the settings menu. Plugins persist their own state inside the
 * control's {@link ISettingControlBase.set} callback - settings-menu is
 * unaware of where the value lives.
 */
export interface ISettingsContribution {
  /**
   * First-party plugins only: keep this section, with working controls, while a login-gated plugin's gate is closed.
   * For display settings that do not run the gated feature. Ignored for community plugins.
   */
  runsSignedOut?: boolean;

  /**
   * Identifier for this section, unique across plugins.
   * Convention: the plugin's `id`.
   */
  sectionId: string;

  /**
   * Pre-translated section header.
   */
  sectionLabel: string;

  /**
   * Sort key (ascending). Sections without `order` are placed after sections
   * that specify one, preserving plugin manifest order as a tiebreaker.
   */
  order?: number;

  /**
   * Which menu renders this section. `'general'` (the default) is the Settings
   * menu; `'graphics'` is the Graphics menu. Each menu ignores the other's
   * sections. To add a graphics setting, return a contribution with
   * `target: 'graphics'` - never edit the Graphics menu directly.
   * @default 'general'
   */
  target?: SettingsMenuTarget;

  /**
   * Controls rendered inside this section, in declaration order.
   */
  controls: ISettingControl[];
}

/**
 * Interface for plugins that contribute one section to the settings menu.
 * Implementing this is the supported path for plugin-specific settings -
 * see issue #681. Do not add entries directly to the settings-menu plugin.
 */
export interface ISettingsContributor {
  /**
   * Returns this plugin's settings section. Called every time the settings
   * menu is opened, and again on {@link EventBusEvent.settingsMenuRefresh}.
   */
  getSettingsContribution(): ISettingsContribution;
}

/**
 * Interface for plugins that contribute several sections, possibly to different
 * menus (e.g. one `'general'` and one `'graphics'`). A plugin may implement this
 * alongside {@link ISettingsContributor}; the collector concatenates both.
 */
export interface ISettingsMultiContributor {
  /**
   * Returns this plugin's settings sections, in display order. Called on the
   * same schedule as {@link ISettingsContributor.getSettingsContribution}.
   */
  getSettingsContributions(): ISettingsContribution[];
}

/**
 * Type guard to check if a plugin contributes a settings section.
 */
export function hasSettingsContribution(plugin: unknown): plugin is ISettingsContributor {
  return typeof plugin === 'object' && plugin !== null && 'getSettingsContribution' in plugin;
}

/**
 * Type guard to check if a plugin contributes several settings sections.
 */
export function hasSettingsContributions(plugin: unknown): plugin is ISettingsMultiContributor {
  return typeof plugin === 'object' && plugin !== null && 'getSettingsContributions' in plugin;
}
