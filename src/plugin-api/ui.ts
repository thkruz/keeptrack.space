/**
 * UI views and commands: the plugin drawer, held keys, colour-scheme legends and the UI service type
 * (Plugin API 2.0, v14). Stable.
 *
 * Availability: drawer commands return `false` and do nothing when the drawer is not built (before the UI manager
 * exists, or in a host without it). `releaseHeldKeys` and `refreshColorSchemeLegend` do nothing when the input or
 * colour-scheme service is absent. Reads work at any time and return empty results before the drawer is built.
 * `registerColorSchemeLegend` works before the layers menu exists; the legend shows when the scheme is picked.
 */

import { LayersManager } from '@app/app/ui/layers-manager';
import { ALL_DRAWER_PLUGIN_ITEMS_SELECTOR, collectDrawerItems, drawerItemPluginId, loadRecents, recordRecent, syncDrawerItemState } from '@app/app/ui/plugin-drawer-helpers';
import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import type { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';

/**
 * The UI service members a plugin may hold a reference to (for a helper that takes it as a parameter). The UI
 * manager passed by the host satisfies it. Prefer the `toast` helper for one-off messages.
 */
export interface UiService {
  toast(message: string, type: ToastMsgType, isLong?: boolean): void;
}

/** One drawer entry (a plugin menu, a top-menu action or a utility). */
export interface DrawerItemView {
  /** Element id the drawer uses for the entry. */
  readonly id: string;
  /** Plugin that owns the entry, when it belongs to one. */
  readonly pluginId?: string;
  readonly label: string;
  readonly imgSrc: string;
  /** True for a top-menu action rather than a plugin menu. */
  readonly isTopMenu: boolean;
  readonly isDisabled?: boolean;
  readonly isLoginRequired?: boolean;
  /** Sort order inside its group. */
  readonly order: number;
  /** Keyboard shortcut text, when the plugin has one. */
  readonly shortcutHint?: string;
  /** Kept out of the drawer's Recent group. */
  readonly isExcludedFromRecent?: boolean;
}

/** A labelled drawer group. */
export interface DrawerGroupView {
  readonly label: string;
  readonly items: readonly DrawerItemView[];
}

/** The drawer's entries: scrollable menu groups and the pinned utility groups, keyed by group key. */
export interface DrawerItemsView {
  readonly menuGroups: Readonly<Record<string, DrawerGroupView>>;
  readonly utilityGroups: Readonly<Record<string, DrawerGroupView>>;
}

/** A drawer entry the user opened recently: its id and when (ms since epoch; 0 when unknown). */
export interface RecentDrawerItem {
  readonly id: string;
  readonly t: number;
}

/** CSS selector matching every drawer element that opens a plugin (group items, Recent and Favorites copies). */
export const DRAWER_PLUGIN_ITEM_SELECTOR: string = ALL_DRAWER_PLUGIN_ITEMS_SELECTOR;

/** The drawer's entries as they are now, built fresh on each call from the loaded plugins. */
export function getDrawerItems(): DrawerItemsView {
  return collectDrawerItems();
}

/** The plugin id a drawer item element opens (any element matching {@link DRAWER_PLUGIN_ITEM_SELECTOR}), or undefined. */
export function getDrawerItemPluginId(el: HTMLElement): string | undefined {
  return drawerItemPluginId(el);
}

/** Bring a drawer item element's disabled state and reason text in line with its plugin (for a copy a plugin renders). */
export function refreshDrawerItemState(el: HTMLElement): void {
  syncDrawerItemState(el);
}

/** Recently opened drawer entries, newest first, as stored for the user. Empty when nothing is stored. */
export function getRecentDrawerItems(): readonly RecentDrawerItem[] {
  return loadRecents();
}

/** Record that the user opened this drawer entry (moves it to the front of the recents). */
export function recordRecentDrawerItem(id: string): void {
  recordRecent(id);
}

const drawer_ = () => ServiceLocator.getUiManager()?.pluginDrawer ?? null;

/** Open the plugin drawer. Returns false when the drawer is not built. */
export function openDrawer(): boolean {
  const drawer = drawer_();

  drawer?.open();

  return !!drawer;
}

/** Close the plugin drawer. Returns false when the drawer is not built. */
export function closeDrawer(): boolean {
  const drawer = drawer_();

  drawer?.close();

  return !!drawer;
}

/** Set which drawer groups start expanded when the user has not chosen (group keys). Returns false when the drawer is not built. */
export function setDrawerDefaultOpenGroups(groupKeys: readonly string[]): boolean {
  const drawer = drawer_();

  drawer?.setDefaultOpenGroups([...groupKeys]);

  return !!drawer;
}

/**
 * Mark every keyboard key released, as when the window loses focus. Call it after UI that swallowed keyup events
 * (a modal text input, a guided-tour card), so no shortcut sees a phantom held modifier. Camera speed modifiers are
 * separate: `releaseCameraSpeedModifiers`. No-op without the input service.
 */
export function releaseHeldKeys(): void {
  ServiceLocator.getInputManager()?.keyboard?.releaseAllKeys();
}

/** A colour scheme's entry in the layers legend. */
export interface ColorSchemeLegend {
  /** The colour scheme id (its class id) the legend belongs to. */
  readonly schemeId: string;
  /** Legend HTML, or a function building it on use so labels translate. */
  readonly html: string | (() => string);
  /** Object-type flags the legend shows; each needs a `.layers-<flag>-box` swatch in the HTML. */
  readonly flags: readonly string[];
}

/** Add a colour scheme's legend to the layers menu. Dispose the handle (or track it with `scope_.track`) to remove it. */
export function registerColorSchemeLegend(legend: ColorSchemeLegend): Disposable {
  return toDisposable(LayersManager.registerLegend(legend.schemeId, legend.html, legend.flags));
}

/**
 * Recolour the legend swatches from the current object colours and hidden flags, after a plugin changed them.
 * Returns false (and does nothing) without the colour-scheme service.
 */
export function refreshColorSchemeLegend(): boolean {
  if (!ServiceLocator.getColorSchemeManager()) {
    return false;
  }
  LayersManager.layersColorsChange();

  return true;
}
