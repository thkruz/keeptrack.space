import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { TranslationKey, t7e } from '@app/engine/locales/keys';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { migrateLegacyBottomIconId } from '@app/engine/plugins/bottom-icon-id';
import { IconPlacement, UtilityGroup } from '@app/engine/plugins/core/plugin-capabilities';
import { TopMenuPlugin } from '@app/engine/plugins/top-menu-plugin';
import { escapeHtml } from '@app/engine/utils/escape-html';
import { getEl } from '@app/engine/utils/get-el';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { shake } from '@app/engine/utils/shake';
import { settingsManager } from '@app/settings/settings';
import { type DrawerTaskGroupKey, drawerTaskPlacement } from './drawer-task-groups';
import { getTopMenuNavItems, type TopMenuNavItem } from './top-menu-nav';

type DrawerKey_ = Parameters<typeof t7e>[0];

export interface DrawerBadge {
  type: 'active' | 'count';
  value?: string | number;
}

export interface DrawerItemData {
  id: string;
  pluginId?: string;
  label: string;
  imgSrc: string;
  isTopMenu: boolean;
  isDisabled?: boolean;
  isLoginRequired?: boolean;
  order: number;
  /** Position inside its task group (drawer-task-groups.ts); absent for utility and top-menu rows. */
  rank?: number;
  shortcutHint?: string;
  /** Plugin whose shortcut `shortcutHint` shows; lets a rebind refresh the badge in place. */
  shortcutPluginId?: string;
  /** Kept out of the Recent group (see KeepTrackPlugin.isExcludedFromDrawerRecent). */
  isExcludedFromRecent?: boolean;
}

export interface DrawerGroup {
  label: string;
  items: DrawerItemData[];
}

const MAX_RECENT_PLUGINS_ = 8;

/** Group keys that start open when the user has not chosen otherwise ("recent" plus the first menu group). */
export function defaultOpenGroupKeys(groupKeys: string[], extraOpen: string[] = []): Set<string> {
  const open = new Set<string>(['recent', ...extraOpen]);
  const first = groupKeys[0];

  if (first && extraOpen.length === 0) {
    open.add(first);
  }

  return open;
}

/**
 * Whether a drawer group renders expanded. A choice the user made (stored true/false) always wins;
 * otherwise groups start collapsed except the default-open ones. Nothing is hidden: collapsed groups
 * keep their header and item count and open on click.
 */
export function isGroupExpanded(key: string, states: Record<string, boolean>, defaultOpen: Set<string>): boolean {
  const stored = states[key];

  return typeof stored === 'boolean' ? stored : defaultOpen.has(key);
}

/**
 * Every plugin row in the drawer content. Rows in a plugin's own group carry
 * data-plugin-id; the copies in the Recent group carry data-recent-plugin-id and the
 * copies in the Pro Favorites group carry data-favorite-plugin-id, so a
 * `.drawer-item[data-plugin-id="x"]` selector matches exactly one row per plugin.
 */
export const ALL_DRAWER_PLUGIN_ITEMS_SELECTOR = '.drawer-item[data-plugin-id], .drawer-item[data-recent-plugin-id], .drawer-item[data-favorite-plugin-id]';

/** Selector for every row (own group, Recent and Favorites) of one plugin. */
export function drawerItemsForPluginSelector(pluginId: string): string {
  return `.drawer-item[data-plugin-id="${pluginId}"], .drawer-item[data-recent-plugin-id="${pluginId}"], .drawer-item[data-favorite-plugin-id="${pluginId}"]`;
}

/** The plugin (bottom-icon element) id behind a drawer row, from any of the three attributes. */
export function drawerItemPluginId(el: HTMLElement): string | undefined {
  return el.dataset.pluginId ?? el.dataset.recentPluginId ?? el.dataset.favoritePluginId;
}

/** Mirror the live bottom-icon selected/disabled classes onto a drawer row. */
export function syncDrawerItemState(el: HTMLElement): void {
  const pluginId = drawerItemPluginId(el);
  const bottomIcon = pluginId ? getEl(pluginId, true) : null;
  const isSelected = bottomIcon?.classList.contains('bmenu-item-selected') ?? false;
  const isDisabled = bottomIcon?.classList.contains('bmenu-item-disabled') ?? false;

  el.classList.toggle('active', isSelected);
  el.classList.toggle('disabled', isDisabled);
  syncDrawerItemReason(el, isDisabled);
}

/** A single valid id token: whitespace and other unsafe characters collapse to hyphens. */
export function sanitizeDrawerIdToken(raw: string): string {
  return raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/** Why a disabled drawer row is unavailable: missing sensor, missing satellite, or the plugin's own reason. */
export function drawerDisabledReasonText(pluginId: string | undefined): string {
  const plugin = pluginId ? PluginRegistry.plugins.find((p) => p.bottomIconElementName === pluginId) : undefined;

  if (!plugin) {
    return '';
  }
  if (plugin.isRequireSensorSelected && !ServiceLocator.getSensorManager()?.isSensorSelected()) {
    return t7e('pluginDrawer.reasonSelectSensor' as TranslationKey);
  }
  if (plugin.isRequireSatelliteSelected && !plugin.verifySatelliteSelected(false)) {
    return t7e('pluginDrawer.reasonSelectSatellite' as TranslationKey);
  }

  return plugin.getDisabledReason() ?? '';
}

/** Counter for fallback reason-line ids when a row has no plugin id. */
let reasonIdSeq_ = 0;

/**
 * Keep a drawer row's visible "why disabled" line, aria-disabled and aria-describedby in step with its disabled state.
 * The line is created on first use so rows copied elsewhere (Favorites) get it too.
 */
export function syncDrawerItemReason(el: HTMLElement, isDisabled: boolean): void {
  let reasonEl = el.querySelector<HTMLElement>(':scope > .drawer-item-reason');
  const text = isDisabled ? drawerDisabledReasonText(drawerItemPluginId(el)) : '';

  if (!reasonEl && text) {
    reasonEl = createDrawerReasonEl_(el);
  }
  if (reasonEl) {
    reasonEl.textContent = text;
  }

  syncDrawerReasonTooltip_(el, text);

  el.setAttribute('aria-disabled', String(isDisabled));

  // #438: the "Free account unlocks this" line follows the plugin's own gate on every row, disabled or not,
  // so a signed-in row that is only waiting for a sensor shows just its reason.
  const hintEl = el.querySelector<HTMLElement>(':scope > .drawer-item-account-hint');

  if (hintEl) {
    hintEl.hidden = !isSignedOutGatedRow(el);
  }

  syncDrawerDescribedBy_(el, isDisabled && !!text && !!reasonEl, reasonEl, hintEl);
}

/** Creates the "why disabled" line and appends it to the row. */
function createDrawerReasonEl_(el: HTMLElement): HTMLElement {
  const reasonEl = document.createElement('span');

  reasonEl.className = 'drawer-item-reason';
  const idSource = drawerItemPluginId(el) ?? el.dataset.topMenuId ?? `r${++reasonIdSeq_}`;

  reasonEl.id = `drawer-reason-${sanitizeDrawerIdToken(idSource) || `r${++reasonIdSeq_}`}${el.hasAttribute('data-recent-plugin-id') ? '-recent' : ''}`;
  el.appendChild(reasonEl);

  return reasonEl;
}

/** The reason line hides in rail mode, so the tooltip carries it there. */
function syncDrawerReasonTooltip_(el: HTMLElement, text: string): void {
  const baseLabel = el.dataset.drawerLabel ?? el.getAttribute('kt-tooltip') ?? '';

  if (baseLabel) {
    el.dataset.drawerLabel = baseLabel;
    el.setAttribute('kt-tooltip', text ? `${baseLabel}: ${text}` : baseLabel);
  }
}

function syncDrawerDescribedBy_(el: HTMLElement, pointsAtReason: boolean, reasonEl: HTMLElement | null, hintEl: HTMLElement | null): void {
  if (pointsAtReason && reasonEl) {
    el.setAttribute('aria-describedby', reasonEl.id);
  } else {
    // Locked (Pro) rows keep pointing at their "Free account unlocks this" line.
    const hintId = hintEl?.id;

    if (hintId && hintEl && !hintEl.hidden) {
      el.setAttribute('aria-describedby', hintId);
    } else {
      el.removeAttribute('aria-describedby');
    }
  }
}

/** Hide the shared tooltip popup, which would otherwise stay on screen after the row under it collapses. */
export function hideDrawerTooltips(): void {
  document.querySelectorAll('.kt-tooltip-popup.kt-tooltip-visible').forEach((el) => {
    el.classList.remove('kt-tooltip-visible');
  });
}

/** Drawer order inside a group: the task table first, then the plugin's own icon order. */
export function compareDrawerItems(a: DrawerItemData, b: DrawerItemData): number {
  return (a.rank ?? 0) - (b.rank ?? 0) || a.order - b.order;
}

// ---- Shared Item Collection ----

/** The collected drawer items, split into scrollable menu groups and the pinned utility groups. */
export interface CollectedDrawerItems {
  menuGroups: Record<string, DrawerGroup>;
  utilityGroups: Record<string, DrawerGroup>;
}

const TASK_LABEL_KEYS: Record<DrawerTaskGroupKey, DrawerKey_> = {
  'task-find': 'pluginDrawer.taskFind' as DrawerKey_,
  'task-passes': 'pluginDrawer.taskPasses' as DrawerKey_,
  'task-sensors': 'pluginDrawer.taskSensors' as DrawerKey_,
  'task-sky': 'pluginDrawer.taskSky' as DrawerKey_,
  'task-compare': 'pluginDrawer.taskCompare' as DrawerKey_,
  'task-approaches': 'pluginDrawer.taskApproaches' as DrawerKey_,
  'task-events': 'pluginDrawer.taskEvents' as DrawerKey_,
  'task-build': 'pluginDrawer.taskBuild' as DrawerKey_,
  'task-view': 'pluginDrawer.taskView' as DrawerKey_,
  'task-share': 'pluginDrawer.taskShare' as DrawerKey_,
  'task-settings': 'pluginDrawer.modeSettings' as DrawerKey_,
  'task-other': 'pluginDrawer.taskOther' as DrawerKey_,
};

/** Nav item IDs that should appear in the utility footer instead of Quick Actions */
const UTILITY_NAV_ITEM_IDS = new Set(['sound-btn', 'layers-menu-btn']);

/**
 * Resolve a plugin's bottom icon image source — preferring the already-rendered
 * DOM element (which may have a resolved or delayed src) over the raw module.
 */
export function resolveImgSrc(plugin: KeepTrackPlugin): string {
  const iconEl = getEl(plugin.bottomIconElementName, true);
  const img = iconEl?.querySelector('img') as HTMLImageElement | null;

  if (img) {
    return img.src || img.getAttribute('delayedsrc') || String(plugin.bottomIconImg);
  }

  return String(plugin.bottomIconImg);
}

/**
 * Look up the first registered keyboard shortcut for a plugin and return a display string.
 */
export function getShortcutHint(pluginId: string): string | undefined {
  const allShortcuts = KeyboardShortcutRegistry.getAll();

  for (const entry of allShortcuts) {
    if (entry.pluginId === pluginId) {
      return KeyboardShortcutRegistry.formatShortcut(entry.shortcut);
    }
  }

  return undefined;
}

function initDrawerGroups_(menuGroups: Record<string, DrawerGroup>, utilityGroups: Record<string, DrawerGroup>): void {
  // Initialize task groups (scrollable content), in drawer order
  for (const [key, labelKey] of Object.entries(TASK_LABEL_KEYS)) {
    menuGroups[key] = { label: t7e(labelKey), items: [] };
  }

  // Initialize utility groups (pinned footer)
  utilityGroups['utility-camera'] = { label: t7e('pluginDrawer.groupCameraModes' as DrawerKey_), items: [] };
  utilityGroups['utility-layers'] = { label: t7e('pluginDrawer.groupLayerToggles' as DrawerKey_), items: [] };
  utilityGroups['utility-settings'] = { label: t7e('pluginDrawer.groupSettingsToggles' as DrawerKey_), items: [] };

  // Development Tools group (Plugin Manager, Debug) — inserted just before About
  // so it renders as the second-to-last category.
  menuGroups['dev-tools'] = { label: t7e('pluginDrawer.groupDevTools' as DrawerKey_), items: [] };

  // About group for TopMenuPlugin instances (e.g., GithubLink)
  menuGroups.about = { label: t7e('pluginDrawer.groupAbout' as DrawerKey_), items: [] };
}

function collectTopMenuPlugin_(plugin: TopMenuPlugin, menuGroups: Record<string, DrawerGroup>): void {
  const btnEl = getEl(`${plugin.id}-btn`, true);
  const imgEl = btnEl?.querySelector('img') as HTMLImageElement | null;
  const tooltip = btnEl?.getAttribute('kt-tooltip') || plugin.id;

  if (imgEl) {
    menuGroups.about.items.push({
      id: plugin.id,
      label: tooltip,
      imgSrc: imgEl.src || imgEl.getAttribute('delayedsrc') || '',
      isTopMenu: true,
      order: 0,
    });
  }
}

function utilityGroupKeyFor_(plugin: KeepTrackPlugin): string {
  if (plugin.utilityGroup === UtilityGroup.CAMERA_MODE) {
    return 'utility-camera';
  } else if (plugin.utilityGroup === UtilityGroup.SETTINGS_TOGGLE) {
    return 'utility-settings';
  }

  return 'utility-layers';
}

function collectBottomIconPlugin_(plugin: KeepTrackPlugin, menuGroups: Record<string, DrawerGroup>, utilityGroups: Record<string, DrawerGroup>): void {
  // Handle bottom icon plugins
  if (!plugin.bottomIconElementName || !plugin.bottomIconImg || plugin.isBottomIconHidden) {
    return;
  }

  const order = plugin.bottomIconOrder ?? KeepTrackPlugin.MAX_BOTTOM_ICON_ORDER;

  // Resolve the image source — it may be a webpack module or a string
  const imgSrc = resolveImgSrc(plugin);

  // Put in utility group if applicable
  if (plugin.iconPlacement === IconPlacement.UTILITY_ONLY || plugin.iconPlacement === IconPlacement.BOTH) {
    pushUtilityItem_(plugin, utilityGroups, imgSrc, order);
  }

  // Put in its task group (only if not in the utility footer).
  // A plugin can override its group via drawerGroupKey (e.g. 'about').
  if (plugin.iconPlacement === IconPlacement.BOTTOM_ONLY) {
    pushMenuItem_(plugin, menuGroups, imgSrc, order);
  }
}

function pushUtilityItem_(plugin: KeepTrackPlugin, utilityGroups: Record<string, DrawerGroup>, imgSrc: string, order: number): void {
  const utilityKey = utilityGroupKeyFor_(plugin);

  utilityGroups[utilityKey].items.push({
    id: plugin.bottomIconElementName,
    pluginId: plugin.id,
    label: plugin.bottomIconLabel,
    imgSrc,
    isTopMenu: false,
    // Use the live disabled state, not the load-time default: a sensor/satellite
    // selection (e.g. restored from persistence or account sync) can flip this
    // before the footer renders. Rendering from isIconDisabledOnLoad here would
    // desync the DOM from the plugin's guarded setBottomIconToEnabled(), leaving
    // the icon permanently grayed and unclickable.
    isDisabled: plugin.isIconDisabled,
    isLoginRequired: plugin.isLoginRequired,
    order,
  });
}

function pushMenuItem_(plugin: KeepTrackPlugin, menuGroups: Record<string, DrawerGroup>, imgSrc: string, order: number): void {
  const placement = drawerTaskPlacement(plugin.id, plugin.menuMode);
  const groupKey = plugin.drawerGroupKey && menuGroups[plugin.drawerGroupKey] ? plugin.drawerGroupKey : placement.group;

  menuGroups[groupKey]?.items.push({
    id: plugin.bottomIconElementName,
    label: plugin.bottomIconLabel,
    imgSrc,
    isTopMenu: false,
    isDisabled: plugin.isIconDisabled,
    isLoginRequired: plugin.isLoginRequired,
    order,
    shortcutHint: getShortcutHint(plugin.id),
    shortcutPluginId: plugin.id,
    isExcludedFromRecent: plugin.isExcludedFromDrawerRecent,
    rank: placement.rank,
  });
}

function collectTopMenuNavItems_(utilityGroups: Record<string, DrawerGroup>): void {
  // Empty when no top menu plugin is loaded.
  for (const navItem of getTopMenuNavItems()) {
    const item = navItemToDrawerItem_(navItem);

    if (UTILITY_NAV_ITEM_IDS.has(navItem.id)) {
      utilityGroups['utility-settings'].items.push(item);
    }
  }
}

function navItemImgSrc_(btnEl: HTMLElement | null, navItem: TopMenuNavItem): string {
  const imgEl = btnEl?.querySelector('img') as HTMLImageElement | null;

  return imgEl?.src || imgEl?.getAttribute('delayedsrc') || String(navItem.icon);
}

function navItemToDrawerItem_(navItem: TopMenuNavItem): DrawerItemData {
  const btnEl = getEl(navItem.id, true);
  const imgSrc = navItemImgSrc_(btnEl, navItem);
  const tooltip = btnEl?.getAttribute('kt-tooltip') || navItem.tooltip || navItem.id;
  const isDisabled = btnEl?.classList.contains('bmenu-item-disabled') ?? false;

  return {
    id: navItem.id,
    label: tooltip,
    imgSrc,
    isTopMenu: true,
    isDisabled,
    order: navItem.order,
  };
}

/**
 * Collect every menu item that should appear in the plugin drawer, grouped by
 * task (scrollable content) and utility category (pinned footer). This is the
 * single source of truth shared by the {@link PluginDrawer} and the Launchpad grid
 * so the two never drift apart.
 */
export function collectDrawerItems(): CollectedDrawerItems {
  const plugins = PluginRegistry.plugins;
  const menuGroups: Record<string, DrawerGroup> = {};
  const utilityGroups: Record<string, DrawerGroup> = {};

  initDrawerGroups_(menuGroups, utilityGroups);

  for (const plugin of plugins) {
    // CompanionLinkPlugin is surfaced as an inline icon next to the status footer, not a drawer entry.
    if (plugin.id === 'CompanionLinkPlugin') {
      continue;
    }

    // Handle TopMenuPlugins — put in About group
    if (plugin instanceof TopMenuPlugin) {
      collectTopMenuPlugin_(plugin, menuGroups);
      continue;
    }

    collectBottomIconPlugin_(plugin, menuGroups, utilityGroups);
  }

  // Add TopMenu navItems (sound, layers, tutorial, etc.) to appropriate groups
  collectTopMenuNavItems_(utilityGroups);

  return { menuGroups, utilityGroups };
}

// ---- Utility Footer Rendering ----

function utilityIconFlags_(item: DrawerItemData): { disabledClass: string; proAttr: string; proClass: string } {
  return {
    disabledClass: item.isDisabled ? ' bmenu-item-disabled' : '',
    proAttr: item.isLoginRequired ? ' data-pro-gated' : '',
    proClass: item.isLoginRequired && !settingsManager.isDisableLoginGate ? ' bmenu-item-pro' : '',
  };
}

function utilityIconTipAndAria_(item: DrawerItemData): { tip: string; ariaAttr: string } {
  const reason = item.isDisabled && !item.isTopMenu ? drawerDisabledReasonText(item.id) : '';
  const tip = reason ? `${item.label}: ${reason}` : item.label;
  // A disabled icon can still be reached: its label says why it is disabled.
  const ariaAttr = ` role="button" tabindex="0"${item.isDisabled ? ` aria-disabled="true" aria-label="${tip}"` : ''}`;

  return { tip, ariaAttr };
}

function renderUtilityIconHtml_(item: DrawerItemData): string {
  let html = '';
  const { disabledClass, proAttr, proClass } = utilityIconFlags_(item);
  const dataAttr = item.isTopMenu ? `data-top-menu-id="${item.id}"` : `data-plugin-id="${item.id}"`;
  const idAttr = item.pluginId ? ` id="${item.pluginId}-utility-icon"` : '';
  const { tip, ariaAttr } = utilityIconTipAndAria_(item);

  html += `<div class="drawer-utility-icon${disabledClass}${proClass}"${idAttr} ${dataAttr}${proAttr}${ariaAttr} data-drawer-label="${item.label}" kt-tooltip="${tip}">`;
  html += `<img src="${item.imgSrc}" alt="${item.label}" />`;
  html += '</div>';

  return html;
}

/** Render the utility footer icons grouped by category. */
export function renderUtilityFooter(groups: Record<string, DrawerGroup>): void {
  const footerEl = getEl('drawer-utility-footer', true);

  if (!footerEl) {
    return;
  }

  let html = '';

  for (const [, group] of Object.entries(groups)) {
    if (group.items.length === 0) {
      continue;
    }

    group.items.sort((a, b) => a.order - b.order);

    html += '<div class="drawer-utility-section">';
    html += `<div class="drawer-utility-section-label">${group.label}</div>`;
    html += '<div class="drawer-utility-icons">';

    for (const item of group.items) {
      html += renderUtilityIconHtml_(item);
    }

    html += '</div>';
    html += '</div>';
  }

  footerEl.innerHTML = html;
}

// ---- Status Footer ----

/** Whether the user is signed in (required before the phone link is usable). */
function isCompanionSignedIn_(): boolean {
  const userPlugin = PluginRegistry.getPluginByName('UserAccountPlugin') as (KeepTrackPlugin & { cachedUser?: { id?: string } | null }) | null;

  return Boolean(userPlugin?.cachedUser?.id);
}

function phoneLinkTooltip_(signedIn: boolean): string {
  return signedIn ? t7e('pluginDrawer.phoneLink' as TranslationKey) : t7e('pluginDrawer.phoneLinkSignIn' as TranslationKey);
}

function connectivityLabel_(isOnline: boolean): string {
  return isOnline ? t7e('pluginDrawer.connected' as TranslationKey) : t7e('pluginDrawer.offline' as TranslationKey);
}

/**
 * Reflect the current sign-in state on the phone-link icon: yellow + disabled
 * when signed out, red (active) when signed in. Safe to call repeatedly.
 */
export function updatePhoneLinkState(): void {
  const phoneLinkEl = getEl('drawer-phone-link', true);

  if (!phoneLinkEl) {
    return;
  }

  const signedIn = isCompanionSignedIn_();

  phoneLinkEl.classList.toggle('drawer-phone-link--disabled', !signedIn);
  phoneLinkEl.setAttribute('aria-disabled', String(!signedIn));
  phoneLinkEl.setAttribute('kt-tooltip', phoneLinkTooltip_(signedIn));
}

/** Site pages linked from the status footer (credits and legal), opened in a new tab. */
const FOOTER_LINKS_ = [
  { key: 'about', href: 'https://keeptrack.space/about' },
  { key: 'data', href: 'https://keeptrack.space/data' },
  { key: 'terms', href: 'https://keeptrack.space/terms' },
  { key: 'privacy', href: 'https://keeptrack.space/privacy' },
] as const;

/** The About / Data / Terms / Privacy row. Plain links, so they are reachable signed out. */
function footerLinksHtml_(): string {
  const ownLinks = settingsManager.drawerFooter?.links;

  if (ownLinks?.length === 0) {
    return '';
  }

  const entries = ownLinks ?? FOOTER_LINKS_.map(({ key, href }) => ({ key, href, label: t7e(`pluginDrawer.footerLinks.${key}` as TranslationKey) }));
  const links = entries
    .map(
      ({ key, href, label }) =>
        `<a class="drawer-footer-link" data-footer-link="${escapeHtml(key)}" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`
    )
    .join('<span class="drawer-footer-links__sep" aria-hidden="true">·</span>');

  // A div with the navigation role, not <nav>: the global nav styles (materialize) take <nav> out of the flow.
  return `  <div class="drawer-footer-links" role="navigation" aria-label="${t7e('pluginDrawer.footerLinks.label' as TranslationKey)}">${links}</div>`;
}

/** Render the status footer showing connectivity, version and the site links. */
export function renderStatusFooter(): void {
  const footerEl = getEl('drawer-status-footer', true);

  if (!footerEl) {
    return;
  }

  const isOnline = navigator.onLine;
  const hasCompanionLink = Boolean(PluginRegistry.getPluginByName('CompanionLinkPlugin'));
  const signedIn = isCompanionSignedIn_();
  const phoneLinkIcon = hasCompanionLink
    ? [
        `    <div class="drawer-phone-link${signedIn ? '' : ' drawer-phone-link--disabled'}" id="drawer-phone-link"`,
        `      role="button" tabindex="0" aria-disabled="${String(!signedIn)}"`,
        `      kt-tooltip="${phoneLinkTooltip_(signedIn)}">`,
        '      <svg class="drawer-phone-link-icon" viewBox="0 0 24 24" aria-hidden="true">',
        '        <path fill="currentColor" d="M7 18v-8H3v8zm-4.5 2q-.625 0-1.062-.437T1 18.5v-9q0-.625.438-1.062T2.5 8h5q.625 0 1.063.438T9 9.5v9q0 .625-.437 1.063T7.5 20zM5 12.5q.325 0 .538-.225t.212-.525q0-.325-.213-.537T5 11q-.3 0-.525.213t-.225.537q0 .3.225.525T5 12.5M15.75 22v-5q-.225-.2-.363-.462T15.25 16q0-.525.375-.888t.875-.362q.525 0 .888.363t.362.887q0 .275-.112.55t-.388.45v5zm-2.075-3.175q-.55-.575-.862-1.3T12.5 16q0-1.675 1.175-2.838T16.5 12q1.675 0 2.838 1.163T20.5 16q0 .775-.288 1.5t-.862 1.3l-1.075-1.05q.35-.35.538-.8T19 16q0-1.05-.725-1.775T16.5 13.5t-1.775.725T14 16q0 .5.2.95t.55.8zM11.9 20.6q-.875-.95-1.388-2.138T10 16q0-2.725 1.9-4.612T16.5 9.5q2.725 0 4.613 1.888T23 16q0 1.275-.475 2.463t-1.4 2.112L20.05 19.5q.725-.725 1.088-1.625T21.5 16q0-2.1-1.45-3.55T16.5 11q-2.075 0-3.537 1.45T11.5 16q0 .975.388 1.888t1.087 1.637zM2 6q0-.825.588-1.412T4 4h15q.825 0 1.413.588T21 6v2.8q-.475-.275-.975-.513T19 7.876V6zm3 8"></path>',
        '      </svg>',
        '    </div>',
      ].join('')
    : '';

  footerEl.innerHTML = [
    '<div class="drawer-status-footer">',
    '  <div class="drawer-status-connectivity">',
    `    <span class="drawer-status-dot${isOnline ? '' : ' drawer-status-dot--offline'}"></span>`,
    `    <span class="drawer-status-connectivity-label${isOnline ? '' : ' drawer-status-connectivity-label--offline'}">${connectivityLabel_(isOnline)}</span>`,
    phoneLinkIcon,
    '  </div>',
    `  <span class="drawer-status-version">${escapeHtml(settingsManager.drawerFooter?.version ?? `KeepTrack v${__VERSION__}`)}</span>`,
    footerLinksHtml_(),
    '</div>',
  ].join('');
}

/** Update the connectivity status indicator in the drawer footer. */
export function updateConnectivityStatus(_drawerEl: HTMLElement | null, isOnline: boolean): void {
  const statusFooter = getEl('drawer-status-footer', true);
  const dot = statusFooter?.querySelector('.drawer-status-dot');
  const label = statusFooter?.querySelector('.drawer-status-connectivity-label');

  if (dot) {
    dot.classList.toggle('drawer-status-dot--offline', !isOnline);
  }
  if (label) {
    label.classList.toggle('drawer-status-connectivity-label--offline', !isOnline);
    label.textContent = connectivityLabel_(isOnline);
  }
}

// ---- Badges ----

/** Render a badge on a plugin's drawer item. */
export function renderBadge(pluginId: string, badges: Map<string, DrawerBadge>): void {
  const contentEl = getEl('drawer-content', true);

  if (!contentEl) {
    return;
  }

  const badge = badges.get(pluginId);

  contentEl.querySelectorAll(drawerItemsForPluginSelector(pluginId)).forEach((itemEl) => {
    const badgeEl = itemEl.querySelector('.drawer-item-badge');

    if (!badgeEl) {
      return;
    }

    if (!badge) {
      badgeEl.className = 'drawer-item-badge';
      badgeEl.textContent = '';
    } else if (badge.type === 'active') {
      badgeEl.className = 'drawer-item-badge drawer-item-badge--active';
      badgeEl.textContent = '';
    } else {
      badgeEl.className = 'drawer-item-badge drawer-item-badge--count';
      badgeEl.textContent = String(badge.value ?? '');
    }
  });
}

/** Sync badge state from bottom icon events. */
export function syncBadgesFromEvents(updateBadgeFn: (id: string, badge: DrawerBadge | null) => void): void {
  const sensorPluginIds = ['sensor-list-menu', 'sensor-info-menu', 'sensor-fov-menu', 'sensor-surv-menu'];

  for (const id of sensorPluginIds) {
    const bottomIcon = getEl(id, true);

    if (bottomIcon && !bottomIcon.classList.contains('bmenu-item-disabled')) {
      updateBadgeFn(id, { type: 'active' });
    } else {
      updateBadgeFn(id, null);
    }
  }
}

// ---- Disabled Utility Icons ----

/**
 * Explain a click on a disabled utility icon instead of swallowing it.
 *
 * The icon shakes, and its plugin explains why it is disabled
 * (KeepTrackPlugin.explainDisabledIcon): the matching "Select a ... first!"
 * toast when it needs a selection, else the plugin's own getDisabledReason().
 * Nothing is emitted, so the action itself never runs from a disabled icon.
 * @returns true when a message was shown.
 */
export function explainDisabledUtilityIcon(iconEl: HTMLElement): boolean {
  shake(iconEl);

  const bottomIconId = iconEl.dataset.pluginId;

  return bottomIconId ? (findPluginByBottomIcon_(bottomIconId)?.explainDisabledIcon() ?? false) : false;
}

function findPluginByBottomIcon_(bottomIconId: string) {
  return PluginRegistry.plugins.find((p) => p.bottomIconElementName === bottomIconId);
}

/**
 * Toasts the plugin's own reason for its disabled state (getDisabledReason),
 * without the sensor/satellite checks the base click handler already makes.
 * @returns true when a message was shown.
 */
export function explainDisabledPluginReason(bottomIconId: string): boolean {
  return findPluginByBottomIcon_(bottomIconId)?.explainDisabledReason() ?? false;
}

// ---- Utility Footer Sync ----

/**
 * Mirror a disabled state onto a utility footer icon: aria-disabled, plus the reason in the tooltip and
 * aria-label ("Watchlist filter: Add satellites to the watchlist first"). The plain label is kept in data-drawer-label.
 */
export function syncUtilityIconReason(el: HTMLElement, isDisabled: boolean, reasonOverride?: string): void {
  const baseLabel = el.dataset.drawerLabel ?? el.getAttribute('kt-tooltip') ?? '';
  const reason = isDisabled ? (reasonOverride ?? drawerDisabledReasonText(el.dataset.pluginId)) : '';

  el.setAttribute('aria-disabled', String(isDisabled));
  if (!baseLabel) {
    return;
  }
  el.dataset.drawerLabel = baseLabel;
  const text = reason ? `${baseLabel}: ${reason}` : baseLabel;

  el.setAttribute('kt-tooltip', text);
  el.setAttribute('aria-label', text);
}

/** Sync utility footer icon selection state with bottom menu. */
export function syncUtilityFooterState(): void {
  const footerEl = getEl('drawer-utility-footer', true);

  footerEl?.querySelectorAll('.drawer-utility-icon[data-plugin-id]').forEach((el) => {
    const pluginId = (el as HTMLElement).dataset.pluginId;
    const bottomIcon = pluginId ? getEl(pluginId, true) : null;

    if (!bottomIcon) {
      return;
    }
    const isSelected = bottomIcon.classList.contains('bmenu-item-selected');
    const isDisabled = bottomIcon.classList.contains('bmenu-item-disabled');

    el.classList.toggle('bmenu-item-selected', isSelected);
    el.classList.toggle('bmenu-item-disabled', isDisabled);
    syncUtilityIconReason(el as HTMLElement, isDisabled);
  });

  footerEl?.querySelectorAll('.drawer-utility-icon[data-top-menu-id]').forEach((el) => {
    syncTopMenuUtilityIcon_(el as HTMLElement);
  });
}

/**
 * Mirror a top-menu nav button onto its utility footer copy: the selected,
 * disabled and error classes plus the button image. Top-menu plugins (sound,
 * night, ...) change their nav button from shortcuts and other code paths, so
 * the footer copy must follow the nav button rather than its own clicks.
 */
function syncTopMenuUtilityIcon_(el: HTMLElement): void {
  const topMenuId = el.dataset.topMenuId;
  const navBtn = topMenuId ? getEl(topMenuId, true) : null;

  if (!navBtn) {
    return;
  }

  const isSelected = navBtn.classList.contains('bmenu-item-selected') || !!navBtn.querySelector('.bmenu-item-selected');

  el.classList.toggle('bmenu-item-selected', isSelected);
  el.classList.toggle('bmenu-item-disabled', navBtn.classList.contains('bmenu-item-disabled'));
  el.classList.toggle('bmenu-item-error', navBtn.classList.contains('bmenu-item-error'));

  const navSrc = navBtn.querySelector('img')?.getAttribute('src');
  const footerImg = el.querySelector('img');

  if (navSrc && footerImg && footerImg.getAttribute('src') !== navSrc) {
    footerImg.setAttribute('src', navSrc);
  }
}

/** Set initial selected/disabled state on utility footer icons. */
export function syncInitialUtilityState(): void {
  for (const plugin of PluginRegistry.plugins) {
    const utilityIcon = getEl(`${plugin.id}-utility-icon`, true);

    if (!utilityIcon) {
      continue;
    }
    if (plugin.isMenuButtonActive) {
      utilityIcon.classList.add('bmenu-item-selected');
    }
    if (plugin.isIconDisabled) {
      utilityIcon.classList.add('bmenu-item-disabled');
    }
    syncUtilityIconReason(utilityIcon, plugin.isIconDisabled);
  }

  const footerEl = getEl('drawer-utility-footer', true);

  footerEl?.querySelectorAll('.drawer-utility-icon[data-top-menu-id]').forEach((el) => {
    syncTopMenuUtilityIcon_(el as HTMLElement);
  });
}

// ---- Recent Items (shared by the drawer and the Launchpad) ----

/** Maximum number of recent activations persisted to storage. */
const RECENTS_MAX_STORED_ = 20;

/** One persisted recents entry: an item id plus the activation timestamp (epoch ms). */
export interface RecentEntry {
  id: string;
  t: number;
}

/**
 * Read the shared recents list (newest first), tolerating malformed data and
 * migrating the legacy plain-string-array format to timestamped entries. This is
 * the single source of truth for both the {@link PluginDrawer} "Recent" group and
 * the Launchpad "Recent" row, so activations from either surface stay in sync.
 */
export function loadRecents(raw?: string | null): RecentEntry[] {
  try {
    const stored = raw === undefined ? PersistenceManager.getInstance().getItem(StorageKey.DRAWER_RECENT_PLUGINS) : raw;

    if (!stored) {
      return [];
    }

    const parsed: unknown = JSON.parse(stored);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .map((entry): RecentEntry | null => {
        // Legacy format: a bare string[] of plugin ids with no timestamps.
        if (typeof entry === 'string') {
          return { id: migrateLegacyBottomIconId(entry), t: 0 };
        }
        if (typeof entry === 'object' && entry !== null && typeof (entry as RecentEntry).id === 'string' && typeof (entry as RecentEntry).t === 'number') {
          return { id: migrateLegacyBottomIconId((entry as RecentEntry).id), t: (entry as RecentEntry).t };
        }

        return null;
      })
      .filter((entry): entry is RecentEntry => entry !== null);
  } catch {
    return [];
  }
}

/**
 * Record an item activation: move it to the front of the shared recents list,
 * stamp the time, cap the persisted list, and return the updated entries.
 */
export function recordRecent(id: string): RecentEntry[] {
  const entries = loadRecents().filter((entry) => entry.id !== id);

  entries.unshift({ id, t: Date.now() });
  const capped = entries.slice(0, RECENTS_MAX_STORED_);

  try {
    PersistenceManager.getInstance().saveItem(StorageKey.DRAWER_RECENT_PLUGINS, JSON.stringify(capped));
  } catch {
    // Ignore storage errors
  }

  return capped;
}

/**
 * Build a DrawerGroup from recent item IDs, resolving only ids present in the
 * supplied cache and capping the resolved result to {@link maxItems}.
 */
export function buildRecentGroupFromCache(recentIds: string[], allItems: Map<string, DrawerItemData>, maxItems = MAX_RECENT_PLUGINS_): DrawerGroup {
  const recentItems: DrawerItemData[] = [];

  for (const pluginId of recentIds) {
    const item = allItems.get(pluginId);

    if (item && !item.isExcludedFromRecent) {
      recentItems.push({ ...item, order: recentItems.length });
    }
    if (recentItems.length >= maxItems) {
      break;
    }
  }

  return {
    label: t7e('pluginDrawer.modeRecent' as DrawerKey_),
    items: recentItems,
  };
}

// ---- Signed-out sign-in prompt ----

/** True when the row belongs to a login-gated plugin whose gate is currently closed (signed out). */
export function isSignedOutGatedRow(el: HTMLElement): boolean {
  if (el.dataset.proGated === undefined || settingsManager.isDisableLoginGate) {
    return false;
  }
  const pluginId = drawerItemPluginId(el);
  const plugin = pluginId ? findPluginByBottomIcon_(pluginId) : undefined;

  return plugin ? plugin.isLoginRequired && !plugin.isGateOpen() : !document.body.classList.contains('user-logged-in');
}

/**
 * Show a "Sign in to <feature>" prompt for a gated row. The Sign in button reuses the
 * existing login modal KeepTrackPlugin.requestSignIn; no auth flow lives here.
 */
export function showSignInPrompt(featureName: string): HTMLElement {
  document.getElementById('drawer-sign-in-prompt')?.remove();

  const overlay = document.createElement('div');

  overlay.id = 'drawer-sign-in-prompt';
  overlay.className = 'drawer-sign-in-prompt';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');

  const card = document.createElement('div');

  card.className = 'drawer-sign-in-prompt__card';

  const title = document.createElement('h2');

  title.className = 'drawer-sign-in-prompt__title';
  title.textContent = t7e('pluginDrawer.signInPromptTitle' as DrawerKey_, { feature: featureName });

  const body = document.createElement('p');

  body.className = 'drawer-sign-in-prompt__body';
  body.textContent = t7e('pluginDrawer.signInPromptBody' as DrawerKey_, { feature: featureName });

  const actions = document.createElement('div');

  actions.className = 'drawer-sign-in-prompt__actions';

  const cancel = document.createElement('button');

  cancel.type = 'button';
  cancel.className = 'drawer-sign-in-prompt__cancel';
  cancel.textContent = t7e('pluginDrawer.signInPromptCancel' as DrawerKey_);

  const signIn = document.createElement('button');

  signIn.type = 'button';
  signIn.className = 'drawer-sign-in-prompt__action';
  signIn.textContent = t7e('pluginDrawer.signInPromptAction' as DrawerKey_);

  const close = (): void => overlay.remove();

  cancel.addEventListener('click', close);
  overlay.addEventListener('click', (evt) => {
    if (evt.target === overlay) {
      close();
    }
  });
  overlay.addEventListener('keydown', (evt) => {
    if (evt.key === 'Escape') {
      close();
    }
  });
  signIn.addEventListener('click', () => {
    close();
    KeepTrackPlugin.requestSignIn();
  });

  actions.append(cancel, signIn);
  card.append(title, body, actions);
  overlay.append(card);
  document.body.append(overlay);
  signIn.focus();

  return overlay;
}

/** Label of a drawer row or utility icon, for naming the feature in the prompt. */
export function drawerRowFeatureName(el: HTMLElement): string {
  return el.querySelector('.drawer-item-label')?.textContent?.trim() || el.getAttribute('kt-tooltip') || el.querySelector('img')?.getAttribute('alt') || '';
}

/** Collapsed pill width, in px. */
export const FOOTER_PILL_SIZE = 48;
/** Gap kept between the pill and the menu / info box, in px. */
export const FOOTER_PILL_GAP = 8;
/** Default distance of the pill from the bottom edge, in px. */
export const FOOTER_PILL_BOTTOM = 12;

export interface FooterPlacementInput {
  viewportWidth: number;
  viewportHeight: number;
  /** Right edge of the right-most visible side menu (0 when none) */
  menuRight: number;
  /** Visible satellite info box rect, or null when hidden */
  infoBox: { left: number; top: number; right: number } | null;
}

export interface FooterPlacement {
  /** Horizontal centre of the pill, px */
  left: number;
  /** Distance of the pill's bottom edge from the viewport bottom, px */
  bottom: number;
}

function footerPillLeft_(menuRight: number, infoBox: FooterPlacementInput['infoBox'], centre: number, regionLeft: number, regionRight: number): number {
  const half = FOOTER_PILL_SIZE / 2;
  let left = centre;

  if (menuRight + half + FOOTER_PILL_GAP > centre || (infoBox && centre + half + FOOTER_PILL_GAP > infoBox.left)) {
    left = (regionLeft + regionRight) / 2;
  }

  return left;
}

/**
 * Pick where the floating utility pill sits (#513, #519). It stays at the viewport centre unless a
 * side menu covers it; then it is centred in the gap between the menu and the info box. When that
 * gap is too narrow for the pill, it keeps the menu-clear position but rides above the info box.
 */
export const computeFooterPlacement = ({ viewportWidth, viewportHeight, menuRight, infoBox }: FooterPlacementInput): FooterPlacement => {
  const half = FOOTER_PILL_SIZE / 2;
  const needed = FOOTER_PILL_SIZE + 2 * FOOTER_PILL_GAP;
  const regionLeft = menuRight > 0 ? menuRight : 0;
  // Info box is on the right; only treat it as a limit when it sits right of the menu.
  const regionRight = infoBox && infoBox.left > regionLeft ? infoBox.left : viewportWidth;
  const centre = viewportWidth / 2;
  const defaultBottom = FOOTER_PILL_BOTTOM;

  const left = footerPillLeft_(menuRight, infoBox, centre, regionLeft, regionRight);

  // Keep the pill off the info box vertically when it cannot clear it horizontally.
  const overlapsInfo = infoBox !== null && left + half + FOOTER_PILL_GAP > infoBox.left && left - half - FOOTER_PILL_GAP < infoBox.right;

  if (regionRight - regionLeft >= needed || !overlapsInfo || !infoBox) {
    return { left: Math.round(left), bottom: defaultBottom };
  }

  // Gap too narrow: sit just right of the menu edge, above the info box top.
  return {
    left: Math.round(Math.min(regionLeft + half + FOOTER_PILL_GAP, viewportWidth - half)),
    bottom: Math.max(defaultBottom, Math.round(viewportHeight - infoBox.top + FOOTER_PILL_GAP)),
  };
};
