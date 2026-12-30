import { SoundNames } from '@app/engine/audio/sounds';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SHORTCUT_HINT_ATTR, tooltipWithShortcut } from '@app/engine/core/shortcut-hints';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { isKeyboardFocusableTarget } from '@app/engine/input/input-manager/keyboard-native-target';
import { TranslationKey, t7e } from '@app/engine/locales/keys';
import { registerAccountKeyApplier } from '@app/engine/persistence/account-key-appliers';
import { TOP_RIGHT_NAV_ID } from '@app/engine/plugins/top-menu-plugin';
import { getEl } from '@app/engine/utils/get-el';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { shake } from '@app/engine/utils/shake';
import { settingsManager } from '@app/settings/settings';
import appsPng from '@public/img/icons/apps.png';
import leftPanelClosePng from '@public/img/icons/left-panel-close.png';
import leftPanelOpenPng from '@public/img/icons/left-panel-open.png';
import lockPng from '@public/img/icons/lock.png';
import searchPng from '@public/img/icons/search.png';
import ktsOrangeLogoPng from '@public/img/kts-orange-logo.png';
import {
  ALL_DRAWER_PLUGIN_ITEMS_SELECTOR,
  buildRecentGroupFromCache,
  collectDrawerItems,
  compareDrawerItems,
  computeFooterPlacement,
  type DrawerBadge,
  type DrawerGroup,
  type DrawerItemData,
  defaultOpenGroupKeys,
  drawerItemPluginId,
  drawerItemsForPluginSelector,
  drawerRowFeatureName,
  explainDisabledPluginReason,
  explainDisabledUtilityIcon,
  hideDrawerTooltips,
  isGroupExpanded,
  isSignedOutGatedRow,
  loadRecents,
  type RecentEntry,
  recordRecent,
  renderBadge,
  renderStatusFooter,
  renderUtilityFooter,
  sanitizeDrawerIdToken,
  showSignInPrompt,
  syncBadgesFromEvents,
  syncDrawerItemReason,
  syncDrawerItemState,
  syncInitialUtilityState,
  syncUtilityFooterState,
  updateConnectivityStatus,
  updatePhoneLinkState,
} from './plugin-drawer-helpers';
import './plugin-drawer.css';
import { escapeHtml } from '@app/engine/utils/escape-html';

/** Rect of the visible satellite info box, in viewport px. */
type FooterInfoBox = { left: number; top: number; right: number };

export class PluginDrawer {
  private isOpen_ = false;
  private isMobileMode_ = false;
  private drawerEl_: HTMLElement | null = null;
  private overlayEl_: HTMLElement | null = null;
  private hamburgerEl_: HTMLElement | null = null;
  private groupStates_: Record<string, boolean> = {};
  /** Groups that start open when the user has no stored choice; onboarding (#124) can override via setDefaultOpenGroups. */
  private extraOpenGroups_: string[] = [];
  private readonly allDrawerItems_: Map<string, DrawerItemData> = new Map();
  private isRailMode_ = false;
  private readonly badges_: Map<string, DrawerBadge> = new Map();
  private hasItems_ = false;
  /** Pending rail hover-expansion (hover intent), or -1. */
  private railHoverTimer_ = -1;
  /** Drawer item under the pointer at the last mousedown, used if the layout shifts before mouseup. */
  private pressedItem_: HTMLElement | null = null;
  private pressedAt_ = 0;

  /**
   * Rail hover-expansion waits this long before widening the drawer. Expanding reflows the whole
   * column (search box and top actions appear, collapsed groups fold, group headers become
   * clickable), so expanding instantly on mouseenter moved the icon out from under a cursor that
   * entered and clicked in one motion: the click landed on a header or empty space and the first
   * click only "expanded the drawer". With the delay, an aimed click activates the icon it was
   * aimed at, and resting on the rail still expands it to show labels.
   */
  /** Body class mirroring the drawer rail-mode class, so CSS does not need a root-level :has(). */
  static readonly RAIL_BODY_CLASS = 'kt-drawer-rail';
  private static readonly OPEN_BODY_CLASS = 'plugin-drawer-open';
  private static readonly RAIL_HOVER_INTENT_MS = 150;
  /** A press older than this is not used to resolve a click. */
  private static readonly PRESS_MEMORY_MS = 1000;

  init(): void {
    this.isMobileMode_ = settingsManager.isMobileModeEnabled;

    document.body.classList.add('drawer-mode');
    if (this.isMobileMode_) {
      document.body.classList.add('is-mobile-mode');
    }

    this.loadGroupStates_();

    // Rail mode is automatic on tablet+ (non-mobile)
    this.isRailMode_ = !this.isMobileMode_;

    // A profile switch or account sync replaced the saved group states or recents: show them now (null: the defaults)
    registerAccountKeyApplier(StorageKey.DRAWER_GROUP_STATES, (raw) => this.applyGroupStates_(raw));
    registerAccountKeyApplier(StorageKey.DRAWER_RECENT_PLUGINS, (raw) => this.refreshRecentGroup_(loadRecents(raw)));
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      this.createDrawerDom_();
      this.createHamburgerButton_();
    });

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      this.populateDrawerItems_();
      this.wireEventListeners_();
      this.observeBottomIconState_();
      this.observeTopMenuState_();
      this.observeSideMenuClearance_();
    });

    EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
      this.drawerEl_?.classList.add('ready');
    });

    EventBus.getInstance().on(EventBusEvent.hideSideMenus, () => {
      // Don't close the drawer if it's in rail mode — only close full open
      if (this.isOpen_) {
        this.close();
      }
    });

    // Opening any side menu (drawer row, palette, shortcut, icon) must not leave the expanded drawer over it
    EventBus.getInstance().on(EventBusEvent.bottomMenuClick, () => {
      if (this.isOpen_) {
        this.close();
      }
    });

    EventBus.getInstance().on(EventBusEvent.selectSatData, () => {
      this.close();
      this.syncDisabledState_();
    });

    // #438: the lock hint follows each plugin's own gate, so re-sync it whenever the account state changes.
    EventBus.getInstance().on(EventBusEvent.userLogin, () => this.syncDisabledState_());
    EventBus.getInstance().on(EventBusEvent.userLogout, () => this.syncDisabledState_());

    EventBus.getInstance().on(EventBusEvent.setSecondarySat, () => {
      // Selecting a secondary satellite can enable plugins (e.g. RIC plots) without
      // firing selectSatData, so re-sync the drawer item disabled state here too.
      this.syncDisabledState_();
    });

    EventBus.getInstance().on(EventBusEvent.setSensor, () => {
      this.syncDisabledState_();
      this.syncBadgesFromEvents_();
    });

    EventBus.getInstance().on(EventBusEvent.resetSensor, () => {
      this.syncBadgesFromEvents_();
    });

    EventBus.getInstance().on(EventBusEvent.onWatchlistUpdated, (watchlist: { id: number; inView: boolean }[]) => {
      this.updateBadge_('watchlist-overlay-menu', watchlist.length > 0 ? { type: 'count', value: watchlist.length } : null);
    });

    EventBus.getInstance().on(EventBusEvent.connectivityChange, (isOnline: boolean) => {
      this.updateConnectivityStatus_(isOnline);
    });

    // Phone-link icon: red (active) when signed in, yellow + disabled when signed out.
    EventBus.getInstance().on(EventBusEvent.userLogin, () => updatePhoneLinkState());
    EventBus.getInstance().on(EventBusEvent.userLogout, () => updatePhoneLinkState());
  }

  open(): void {
    if (this.isOpen_) {
      return;
    }
    this.isOpen_ = true;
    this.exitRailMode_();
    this.syncActiveState_();
    // Re-read recents so activations made from the Launchpad show up here too.
    this.refreshRecentGroup_();
    this.drawerEl_?.classList.add('open');
    this.overlayEl_?.classList.add('open');
    this.hamburgerEl_?.classList.add('open');
    document.body.classList.add(PluginDrawer.OPEN_BODY_CLASS);
  }

  close(): void {
    if (!this.isOpen_) {
      return;
    }
    this.isOpen_ = false;
    this.drawerEl_?.classList.remove('open');
    this.overlayEl_?.classList.remove('open');
    this.hamburgerEl_?.classList.remove('open');
    document.body.classList.remove(PluginDrawer.OPEN_BODY_CLASS);

    // Re-enter rail mode after closing on tablet+ (rail is always active)
    if (this.isRailMode_ && !this.isMobileMode_) {
      this.enterRailMode_();
    }
  }

  toggle(): void {
    ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
    if (this.isOpen_) {
      this.close();
    } else {
      this.open();
    }
  }

  toggleRailMode(): void {
    if (this.isMobileMode_) {
      return;
    }

    // On tablet+, toggle between rail and locked-open
    this.toggle();
  }

  private createHamburgerButton_(): void {
    const btn = document.createElement('div');

    btn.id = 'drawer-hamburger';
    btn.className = 'drawer-hamburger';
    btn.setAttribute('role', 'button');
    btn.setAttribute('aria-label', t7e('pluginDrawer.openPluginMenu' as TranslationKey));
    btn.innerHTML = ['<span class="drawer-hamburger-bar"></span>', '<span class="drawer-hamburger-bar"></span>', '<span class="drawer-hamburger-bar"></span>'].join('');

    const logoEl = settingsManager.navBarLogoUrl ? document.createElement('a') : document.createElement('div');

    logoEl.id = 'nav-logo';
    logoEl.className = 'nav-logo';
    if (settingsManager.navBarLogoUrl && logoEl instanceof HTMLAnchorElement) {
      logoEl.href = 'https://keeptrack.space';
      logoEl.target = '_blank';
      logoEl.rel = 'noopener noreferrer';
      logoEl.innerHTML = `<img src="${escapeHtml(settingsManager.navBarLogoUrl)}" alt="KeepTrack" />`;
    }

    const navWrapper = getEl('nav-wrapper', true);

    if (this.isMobileMode_) {
      // Mobile: hamburger + compact logo in the nav bar (top-left)
      logoEl.innerHTML = `<img src="${ktsOrangeLogoPng}" alt="KeepTrack" />`;
      navWrapper?.prepend(logoEl);
      navWrapper?.prepend(btn);
    } else {
      // Desktop: hamburger + logo in the nav bar (top-left)
      navWrapper?.prepend(logoEl);
      navWrapper?.prepend(btn);
    }

    this.hamburgerEl_ = btn;
  }

  private createDrawerDom_(): void {
    const root = getEl('keeptrack-root', true);

    if (!root) {
      return;
    }

    const modeClass = this.isMobileMode_ ? 'mobile-mode' : 'desktop-mode';

    const overlay = document.createElement('div');

    overlay.id = 'drawer-overlay';
    overlay.className = 'drawer-overlay';

    const drawer = document.createElement('div');

    // Only show the app-launcher button when the Launchpad plugin is loaded.
    const hasLauncher = !!PluginRegistry.getPluginByName('LaunchpadPlugin');
    const launcherHtml = hasLauncher
      ? [
          '    <div class="drawer-app-launcher" id="drawer-app-launcher" role="button" tabindex="0"',
          `      aria-label="${t7e('pluginDrawer.openAppLauncher' as TranslationKey)}" kt-tooltip="${t7e('pluginDrawer.appLauncherTooltip' as TranslationKey)}">`,
          `      <img class="drawer-app-launcher-icon" src="${appsPng}" alt="${t7e('pluginDrawer.appLauncher' as TranslationKey)}" />`,
          '    </div>',
        ].join('')
      : '';

    // Phone search uses the same catalog as the magnifier. Keep commands separate so matching
    // tool names ("Deep Space Missions" for ISS) cannot push the satellite below the keyboard.
    const hasCommandPalette = PluginRegistry.checkIfLoaded('CommandPalettePlugin');
    const paletteHtml = hasCommandPalette
      ? [
          '    <div class="drawer-search" id="drawer-search-trigger" role="button" tabindex="0">',
          `      <img class="drawer-search-icon" src=${searchPng} alt="${t7e('pluginDrawer.search' as TranslationKey)}" />`,
          `      <span class="drawer-search-label">${t7e('pluginDrawer.searchEllipsis' as TranslationKey)}</span>`,
          '      <span class="drawer-search-shortcut">Ctrl+⇧+K</span>',
          '    </div>',
        ].join('')
      : '';

    drawer.id = 'plugin-drawer';
    drawer.className = `plugin-drawer ${modeClass}`;
    // Phone drawer covers the nav bar and its hamburger, so it carries its own close control.
    const closeHtml = this.isMobileMode_ ? `<div id="drawer-close-btn" class="drawer-close-btn" role="button" tabindex="0" aria-label="${t7e('Common.close')}">&times;</div>` : '';

    drawer.innerHTML = [
      closeHtml,
      '<div class="drawer-inner">',
      '  <div class="drawer-top-actions">',
      this.isMobileMode_ ? this.phoneSearchHtml_(hasCommandPalette) : paletteHtml,
      launcherHtml,
      '  </div>',
      // Stable slot for the onboarding "Get started" card. It must live OUTSIDE
      // #drawer-content because renderMenuGroups_ rebuilds that element with
      // innerHTML and would clobber anything injected inside it.
      '  <div id="drawer-getting-started-slot" class="drawer-getting-started-slot"></div>',
      '  <div id="drawer-content" class="drawer-content"></div>',
      '</div>',
      // The status footer sits ABOVE the account row so the account row is anchored directly on
      // the rail toggle. In rail mode the status footer collapses to zero height and expands on
      // rail hover; if it sat below the account row, that expansion would slide the login row out
      // from under the cursor (and leave the rail toggle in its place).
      '<div id="drawer-status-footer" class="drawer-status-footer-container"></div>',
      '<div id="drawer-user-account" class="drawer-user-account"></div>',
      `<div id="drawer-rail-toggle" class="drawer-rail-toggle" role="button" aria-label="${t7e('pluginDrawer.toggleRailMode' as TranslationKey)}">`,
      `  <img class="drawer-rail-toggle-icon" src="${leftPanelClosePng}" alt="" />`,
      `  <span class="drawer-rail-toggle-label">${t7e('pluginDrawer.collapse' as TranslationKey)}</span>`,
      '  <span class="drawer-rail-toggle-shortcut">Tab</span>',
      '</div>',
    ].join('');

    // Utility footer inside ui-wrapper so it shares the same stacking context as side menus
    const utilityFooter = document.createElement('div');

    utilityFooter.id = 'drawer-utility-footer';
    utilityFooter.className = 'drawer-utility-footer';

    root.appendChild(overlay);
    root.appendChild(drawer);

    const uiWrapper = getEl('ui-wrapper', true);

    (uiWrapper ?? root).appendChild(utilityFooter);

    this.overlayEl_ = overlay;
    this.drawerEl_ = drawer;
  }

  private populateDrawerItems_(): void {
    const { menuGroups, utilityGroups } = collectDrawerItems();

    // Build the "Recent" group from persisted recent plugin IDs
    const recentGroup = this.buildRecentGroup_(menuGroups);

    this.renderMenuGroups_(menuGroups, recentGroup);
    this.syncRenderedReasons_();
    this.renderUtilityFooter_(utilityGroups);
    this.renderStatusFooter_();
    this.syncInitialUtilityState_();
    PluginDrawer.updateBottomMenuCssVars_();

    // Check if the drawer has any items at all
    this.hasItems_ = this.allDrawerItems_.size > 0;
    if (!this.hasItems_) {
      this.drawerEl_?.classList.add('drawer-empty');
      this.hamburgerEl_?.classList.add('drawer-empty');

      return;
    }

    // Apply rail mode if it was persisted (desktop only)
    if (this.isRailMode_ && !this.isMobileMode_) {
      this.enterRailMode_();
    }
  }

  /**
   * A fresh render only knows load-time state, and no icon-class change fires for rows that start
   * disabled, so give every row its aria-disabled and "why" line up front (#193).
   */
  private syncRenderedReasons_(): void {
    getEl('drawer-content', true)
      ?.querySelectorAll<HTMLElement>(ALL_DRAWER_PLUGIN_ITEMS_SELECTOR)
      .forEach((el) => {
        const pluginId = drawerItemPluginId(el);
        const bottomIcon = pluginId ? getEl(pluginId, true) : null;
        const isDisabled = bottomIcon ? bottomIcon.classList.contains('bmenu-item-disabled') : el.classList.contains('disabled');

        syncDrawerItemReason(el, isDisabled);
      });
  }

  private renderMenuGroups_(groups: Record<string, DrawerGroup>, recentGroup?: DrawerGroup): void {
    const contentEl = getEl('drawer-content', true);

    if (!contentEl) {
      return;
    }

    let html = '';

    // Render "Recent" group first if it has items
    if (recentGroup && recentGroup.items.length > 0) {
      html += PluginDrawer.renderGroupHtml_('recent', recentGroup, true);
    }

    const nonEmptyKeys = Object.entries(groups)
      .filter(([, g]) => g.items.length > 0)
      .map(([k]) => k);
    const defaultOpen = defaultOpenGroupKeys(nonEmptyKeys, this.extraOpenGroups_);

    for (const [key, group] of Object.entries(groups)) {
      if (group.items.length === 0) {
        continue;
      }

      group.items.sort(compareDrawerItems);

      const isExpanded = isGroupExpanded(key, this.groupStates_, defaultOpen);

      html += PluginDrawer.renderGroupHtml_(key, group, isExpanded);
    }

    contentEl.innerHTML = html;

    // Wire group header click handlers for collapsible behavior
    contentEl.querySelectorAll('.drawer-group').forEach((groupEl) => {
      this.wireGroupHeader_(groupEl as HTMLElement);
    });
  }

  private renderUtilityFooter_(groups: Record<string, DrawerGroup>): void {
    renderUtilityFooter(groups);
  }

  private wireEventListeners_(): void {
    this.wireDrawerContentListeners_();
    this.wireUtilityFooterListeners_();
    this.wireSearchTrigger_();
    this.wireAppLauncher_();
    this.wirePhoneLink_();
    this.wireRailToggle_();
    this.wireRailHoverExpansion_();
    this.wireDrawerButtons_();
    this.wireKeyboardShortcuts_();
  }

  private wireDrawerContentListeners_(): void {
    const drawerContent = getEl('drawer-content', true);

    if (drawerContent) {
      drawerContent.addEventListener('mousedown', (evt: MouseEvent) => {
        // Freeze the rail layout for the rest of this press so the item cannot move between
        // mousedown and mouseup, and remember what was pressed.
        this.cancelRailHoverTimer_();
        this.pressedItem_ = (evt.target as HTMLElement).closest('.drawer-item');
        this.pressedAt_ = Date.now();
      });

      drawerContent.addEventListener('click', (evt: Event) => {
        this.onDrawerContentClick_(evt);
      });

      // Keyboard activation (Enter/Space) for drawer items
      drawerContent.addEventListener('keydown', (evt: KeyboardEvent) => {
        if (evt.key !== 'Enter' && evt.key !== ' ') {
          return;
        }
        const itemEl = evt.target as HTMLElement;

        if (!itemEl.classList.contains('drawer-item') || itemEl.classList.contains('disabled')) {
          return;
        }
        evt.preventDefault();
        itemEl.click();
      });
    }
  }

  private onDrawerContentClick_(evt: Event): void {
    const itemEl = (evt.target as HTMLElement).closest<HTMLElement>('.drawer-item') ?? this.consumePressedItem_();

    this.pressedItem_ = null;

    if (!itemEl) {
      return;
    }

    const pluginId = drawerItemPluginId(itemEl);
    const topMenuId = itemEl.dataset.topMenuId;

    // Signed out: a gated row stays clickable and names the feature in a sign-in prompt.
    if (isSignedOutGatedRow(itemEl)) {
      this.showSignInPromptFor_(itemEl);

      return;
    }

    // A disabled item should explain itself rather than silently ignore the
    // click. Shake it for feedback. A plugin with a reason for its disabled
    // state (getDisabledReason, e.g. "add satellites to the watchlist") toasts
    // it here; otherwise forward the click so the plugin's onBottomIconClick
    // can explain. The base handler's isIconDisabled guard keeps the side
    // menu from opening; the drawer stays open so the hint is visible.
    if (itemEl.classList.contains('disabled')) {
      shake(itemEl);
      if (pluginId && !explainDisabledPluginReason(pluginId)) {
        EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, pluginId);
      }

      return;
    }

    this.activateDrawerItem_(pluginId, topMenuId);
  }

  private activateDrawerItem_(pluginId: string | undefined, topMenuId: string | undefined): void {
    if (pluginId) {
      ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
      this.trackRecentPlugin_(pluginId);
      // Collapse rail-hover so the side menu underneath is visible
      this.drawerEl_?.classList.remove('rail-hover');
      // Close drawer first so the side menu can animate cleanly
      this.close();
      // Small delay to let the drawer close before emitting the event
      setTimeout(() => {
        EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, pluginId);
      }, 100);
    } else if (topMenuId) {
      ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
      const btnEl = getEl(`${topMenuId}-btn`, true);

      btnEl?.click();
      // Collapse rail-hover so the side menu underneath is visible
      this.drawerEl_?.classList.remove('rail-hover');
      this.close();
    }
  }

  private wireUtilityFooterListeners_(): void {
    // Utility footer click handler
    const utilityFooter = getEl('drawer-utility-footer', true);

    if (utilityFooter) {
      utilityFooter.addEventListener('click', (evt: Event) => {
        this.onUtilityFooterClick_(evt, utilityFooter);
      });
      utilityFooter.addEventListener('keydown', (evt: KeyboardEvent) => {
        const iconEl = evt.target as HTMLElement;

        if ((evt.key === 'Enter' || evt.key === ' ') && iconEl.classList.contains('drawer-utility-icon')) {
          evt.preventDefault();
          iconEl.click();
        }
      });

      // On mobile, collapse utility footer when tapping outside it.
      // Use touchstart because the WebGL canvas swallows click events.
      if (this.isMobileMode_) {
        const collapseIfOutside = (evt: Event) => {
          if (utilityFooter.classList.contains('expanded') && !utilityFooter.contains(evt.target as Node)) {
            utilityFooter.classList.remove('expanded');
          }
        };

        document.addEventListener('touchstart', collapseIfOutside, { passive: true });
        document.addEventListener('click', collapseIfOutside);
      }
    }
  }

  private onUtilityFooterClick_(evt: Event, utilityFooter: HTMLElement): void {
    // On mobile, first tap expands the footer; subsequent taps act on icons
    if (this.isMobileMode_ && !utilityFooter.classList.contains('expanded')) {
      utilityFooter.classList.add('expanded');

      return;
    }

    const iconEl = (evt.target as HTMLElement).closest('.drawer-utility-icon') as HTMLElement | null;

    if (!iconEl || iconEl.classList.contains('disabled')) {
      return;
    }

    if (this.isUtilityIconBlocked_(iconEl)) {
      return;
    }

    this.runUtilityIconAction_(iconEl);
  }

  /** @returns true when the click was consumed by the sign-in prompt or the disabled explanation */
  private isUtilityIconBlocked_(iconEl: HTMLElement): boolean {
    if (isSignedOutGatedRow(iconEl)) {
      this.showSignInPromptFor_(iconEl);

      return true;
    }

    // A disabled icon stays clickable so it can explain itself ("Select a
    // satellite first!") without running the action.
    if (iconEl.classList.contains('bmenu-item-disabled')) {
      explainDisabledUtilityIcon(iconEl);

      return true;
    }

    return false;
  }

  private runUtilityIconAction_(iconEl: HTMLElement): void {
    const pluginId = iconEl.dataset.pluginId;
    const topMenuId = iconEl.dataset.topMenuId;

    if (pluginId) {
      ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, pluginId);
    } else if (topMenuId) {
      ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
      const btnEl = getEl(topMenuId, true);

      btnEl?.click();
      // The nav-button observer mirrors the real state; this keeps it
      // synchronous for handlers that change the nav button immediately.
      this.syncUtilityFooterState_();
    }
  }

  private phoneSearchHtml_(hasCommandPalette: boolean): string {
    const button = (id: string, label: string) =>
      `<button type="button" class="drawer-search" id="${id}"><img class="drawer-search-icon" src="${searchPng}" alt="">${label}</button>`;

    return button('drawer-search-trigger', t7e('pluginDrawer.search')) + (hasCommandPalette ? button('drawer-command-trigger', t7e('pluginDrawer.modeTools')) : '');
  }

  private wireSearchTrigger_(): void {
    const searchTrigger = getEl('drawer-search-trigger', true);

    if (this.isMobileMode_) {
      searchTrigger?.addEventListener('click', () => {
        this.close();
        // Focus in the tap handler so mobile browsers open their software keyboard.
        const search = getEl('search', true) as HTMLInputElement | null;

        search?.focus();
        search?.select();
      });
      getEl('drawer-command-trigger', true)?.addEventListener('click', PluginDrawer.openCommandPalette_);

      return;
    }

    if (searchTrigger) {
      searchTrigger.addEventListener('click', () => {
        PluginDrawer.openCommandPalette_();
      });
      searchTrigger.addEventListener('keydown', (evt: KeyboardEvent) => {
        if (evt.key === 'Enter' || evt.key === ' ') {
          evt.preventDefault();
          PluginDrawer.openCommandPalette_();
        }
      });
    }
  }

  private wireAppLauncher_(): void {
    // App launcher trigger — opens the Launchpad grid
    const appLauncher = getEl('drawer-app-launcher', true);

    if (appLauncher) {
      appLauncher.addEventListener('click', () => {
        ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
        PluginDrawer.openAppLauncher_();
      });
      appLauncher.addEventListener('keydown', (evt: KeyboardEvent) => {
        if (evt.key === 'Enter' || evt.key === ' ') {
          evt.preventDefault();
          PluginDrawer.openAppLauncher_();
        }
      });
    }
  }

  private wirePhoneLink_(): void {
    // Phone Link trigger — opens the CompanionLinkPlugin side menu
    const phoneLink = getEl('drawer-phone-link', true);

    if (phoneLink) {
      const openPhoneLink = () => {
        // Disabled until the user signs in.
        if (phoneLink.classList.contains('drawer-phone-link--disabled')) {
          return;
        }
        ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
        this.close();
        // Small delay to let the drawer close before the side menu toggles
        setTimeout(() => {
          EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, 'menu-companion-link');
        }, 100);
      };

      phoneLink.addEventListener('click', openPhoneLink);
      phoneLink.addEventListener('keydown', (evt: KeyboardEvent) => {
        if (evt.key === 'Enter' || evt.key === ' ') {
          evt.preventDefault();
          openPhoneLink();
        }
      });
    }
  }

  private wireRailToggle_(): void {
    // Rail toggle button
    const railToggle = getEl('drawer-rail-toggle', true);

    if (railToggle) {
      railToggle.addEventListener('click', () => {
        ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
        this.toggleRailMode();
      });
    }
  }

  private wireRailHoverExpansion_(): void {
    // Rail hover expansion — entire drawer triggers expand except the toggle button
    if (!this.isMobileMode_ && this.drawerEl_) {
      const drawer = this.drawerEl_;

      drawer.addEventListener('mouseenter', () => {
        this.onRailMouseEnter_(drawer);
      });
      // Any press inside the rail (drawer items, the account row, the status footer) cancels a
      // pending hover-expansion so the row under the cursor cannot reflow before mouseup.
      drawer.addEventListener('mousedown', () => {
        this.cancelRailHoverTimer_();
      });
      drawer.addEventListener('mouseleave', () => {
        this.cancelRailHoverTimer_();
        drawer.classList.remove('rail-hover');
        hideDrawerTooltips();
      });

      // Prevent the toggle button from triggering hover expansion
      const railToggleEl = getEl('drawer-rail-toggle', true);

      if (railToggleEl) {
        railToggleEl.addEventListener('mouseenter', (evt) => {
          evt.stopPropagation();
          this.cancelRailHoverTimer_();
          drawer.classList.remove('rail-hover');
        });
      }
    }
  }

  private onRailMouseEnter_(drawer: HTMLElement): void {
    if (!drawer.classList.contains('rail-mode') || drawer.classList.contains('rail-hover')) {
      return;
    }
    this.cancelRailHoverTimer_();
    this.railHoverTimer_ = window.setTimeout(() => {
      this.railHoverTimer_ = -1;
      if (drawer.classList.contains('rail-mode')) {
        drawer.classList.add('rail-hover');
      }
    }, PluginDrawer.RAIL_HOVER_INTENT_MS);
  }

  private wireDrawerButtons_(): void {
    // Hamburger button
    this.hamburgerEl_?.addEventListener('click', () => {
      ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
      this.toggle();
    });

    // Phone drawer close button
    getEl('drawer-close-btn', true)?.addEventListener('click', () => {
      this.close();
    });

    // Overlay click closes drawer
    this.overlayEl_?.addEventListener('click', () => {
      this.close();
    });
  }

  private wireKeyboardShortcuts_(): void {
    // Documented only: Tab is handled below on the raw event so it can
    // preventDefault before the browser moves focus.
    KeyboardShortcutRegistry.registerInfo('PluginDrawer', [
      { key: 'Tab', description: t7e('keyboard.descriptions.toggleDrawer' as TranslationKey), callback: () => this.toggle() },
    ]);

    // Escape key closes drawer, Tab key toggles drawer
    window.addEventListener('keydown', (evt: KeyboardEvent) => {
      this.onWindowKeydown_(evt);
    });
  }

  private onWindowKeydown_(evt: KeyboardEvent): void {
    if (evt.key === 'Escape' && this.isOpen_) {
      this.close();
    }

    if (evt.key === 'Tab') {
      if (!this.hasItems_) {
        return;
      }

      // The drawer shortcut is plain forward Tab on the scene. Controls keep
      // browser focus traversal, and another keyboard scope retains ownership.
      if (PluginDrawer.isTabToggleBlocked_(evt)) {
        return;
      }

      evt.preventDefault();
      this.toggle();

      // #453: Tab from the scene still opens the drawer (#202), but focus now moves into it so the next Tab keeps going.
      if (this.isOpen_) {
        this.focusFirstItem_();
      }
    }
  }

  private static isTabToggleBlocked_(evt: KeyboardEvent): boolean {
    return (
      evt.defaultPrevented || evt.shiftKey || evt.ctrlKey || evt.altKey || evt.metaKey || isKeyboardFocusableTarget(evt.target) || isKeyboardFocusableTarget(document.activeElement)
    );
  }

  /** Move keyboard focus to the first enabled drawer row (after a keyboard open from the scene). */
  private focusFirstItem_(): void {
    const first = getEl('drawer-content', true)?.querySelector<HTMLElement>('.drawer-item[tabindex="0"]:not(.disabled)');

    first?.focus({ preventScroll: true });
  }

  private syncActiveState_(): void {
    // Sync menu items (both selected and disabled state)
    const contentEl = getEl('drawer-content', true);

    contentEl?.querySelectorAll(ALL_DRAWER_PLUGIN_ITEMS_SELECTOR).forEach((el) => {
      PluginDrawer.syncItemState_(el as HTMLElement);
    });

    this.syncUtilityFooterState_();
  }

  /**
   * The hidden bottom-icon bar is the single source of truth for a plugin's
   * selected/disabled state, but its classes flip through several code paths
   * (base-plugin setters, the bottomMenuClick toggle handler, hideSideMenus
   * listeners, and a few plugins that toggle classList directly). Observing the
   * icons themselves keeps every drawer row — including the duplicate rows in
   * the Recent group — in sync no matter which path changed the state, even
   * while the drawer is closed or in rail mode. Without this, rows are only
   * synced on open()/rebuild, which happens *before* the deferred
   * bottomMenuClick toggle lands, leaving the Recent rows showing the inverse
   * of the real state.
   */
  private observeBottomIconState_(): void {
    const bottomIcons = getEl('bottom-icons', true);

    if (!bottomIcons) {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      const syncedIds = new Set<string>();

      for (const mutation of mutations) {
        const id = (mutation.target as HTMLElement).id;

        if (!id || syncedIds.has(id)) {
          continue;
        }
        syncedIds.add(id);

        getEl('drawer-content', true)
          ?.querySelectorAll(drawerItemsForPluginSelector(id))
          .forEach((el) => {
            PluginDrawer.syncItemState_(el as HTMLElement);
          });
      }

      this.syncUtilityFooterState_();
    });

    observer.observe(bottomIcons, { attributes: true, attributeFilter: ['class'], subtree: true });
  }

  /**
   * Keep the floating utility button clear of open side menus (#513). The pill sits at the
   * horizontal centre of the viewport, which at 1366 px lands on the right edge (and scrollbar)
   * of any wide menu such as the Optical Observability Planner. While a menu covers the centre,
   * centre the pill in the free space to the right of the menu instead.
   */
  private observeSideMenuClearance_(): void {
    const footer = getEl('drawer-utility-footer', true);

    if (!footer) {
      return;
    }

    let rafId = 0;
    let lastLeft = '';
    let lastBottom = '';
    let pendingObserver: IntersectionObserver | null = null;
    const apply = (menuRight: number, infoBox: FooterInfoBox | null) => {
      const placement = computeFooterPlacement({ viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, menuRight, infoBox });
      const left = `${placement.left}px`;
      const bottom = `${placement.bottom}px`;

      if (left !== lastLeft) {
        lastLeft = left;
        footer.style.setProperty('--drawer-footer-left', left);
      }
      if (bottom !== lastBottom) {
        lastBottom = bottom;
        footer.style.setProperty('--drawer-footer-bottom', bottom);
      }
    };

    /*
     * A new IntersectionObserver reports every target once, with the rect the browser computed in its own
     * layout pass. Nothing is read synchronously, so this never forces a style recalc or layout, whatever the
     * rest of the app wrote since the last frame (#554: getComputedStyle here cost 269 ms in a short trace).
     * A hidden menu or info box (display: none) reports an empty rect.
     */
    const measureWithObserver = () => {
      pendingObserver?.disconnect();
      const infoEl = document.getElementById('sat-infobox');
      const observer = new IntersectionObserver((entries) => {
        observer.disconnect();
        if (pendingObserver === observer) {
          pendingObserver = null;
        }
        const { menuRight, infoBox } = PluginDrawer.footerRectsFromEntries_(entries, infoEl);

        apply(menuRight, infoBox);
      });

      const observed = PluginDrawer.observeFooterTargets_(observer, infoEl);

      if (observed === 0) {
        // Nothing to measure, and an observer with no targets never calls back.
        observer.disconnect();
        apply(0, null);

        return;
      }
      pendingObserver = observer;
    };
    const update = () => {
      rafId = 0;
      if (typeof IntersectionObserver !== 'undefined') {
        measureWithObserver();

        return;
      }
      // No IntersectionObserver (old browsers, jsdom): read the rects directly.
      const menuRight = PluginDrawer.readMenuRightDirect_();
      const infoBox = PluginDrawer.readInfoBoxDirect_();

      apply(menuRight, infoBox);
    };
    const schedule = () => {
      if (!rafId) {
        // Two frames: the rects below are read after the frame that applied the menu/info box change has laid out,
        // so the reads never force a synchronous layout (a single rAF runs before that frame's layout).
        // Then a macrotask: a rAF callback runs before the frame's style/layout, so reading rects there forces a
        // synchronous layout of everything the selection just dirtied (measured at 160 ms). After the frame has been
        // rendered the layout is clean and the reads are free.
        rafId = requestAnimationFrame(() => {
          setTimeout(update, 0);
        });
      }
    };

    PluginDrawer.watchSideMenuChanges_(schedule);
    window.addEventListener('resize', schedule);
    schedule();
  }

  /** Right edge of the right-most visible side menu, from the IntersectionObserver entries (info box rect included). */
  private static footerRectsFromEntries_(entries: IntersectionObserverEntry[], infoEl: HTMLElement | null): { menuRight: number; infoBox: FooterInfoBox | null } {
    let menuRight = 0;
    let infoBox: FooterInfoBox | null = null;

    for (const entry of entries) {
      const rect = entry.boundingClientRect;

      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      if (entry.target === infoEl) {
        if (window.innerWidth >= 640) {
          infoBox = { left: rect.left, top: rect.top, right: rect.right };
        }
      } else {
        menuRight = Math.max(menuRight, rect.right);
      }
    }

    return { menuRight, infoBox };
  }

  /** Observes every visible side menu and the info box; returns how many targets were observed. */
  private static observeFooterTargets_(observer: IntersectionObserver, infoEl: HTMLElement | null): number {
    let observed = 0;

    document.querySelectorAll<HTMLElement>('.side-menu-parent').forEach((menu) => {
      // Inline styles are plain attribute reads; a closed menu is skipped without asking for its rect.
      if (menu.style.display !== 'none' && menu.style.visibility !== 'hidden') {
        observer.observe(menu);
        observed++;
      }
    });
    if (infoEl && infoEl.style.display !== 'none') {
      observer.observe(infoEl);
      observed++;
    }

    return observed;
  }

  private static readMenuRightDirect_(): number {
    let menuRight = 0;

    document.querySelectorAll<HTMLElement>('.side-menu-parent').forEach((menu) => {
      const style = getComputedStyle(menu);

      if (style.display === 'none' || style.visibility === 'hidden') {
        return;
      }
      const rect = menu.getBoundingClientRect();

      if (rect.width > 0 && rect.height > 0) {
        menuRight = Math.max(menuRight, rect.right);
      }
    });

    return menuRight;
  }

  private static readInfoBoxDirect_(): FooterInfoBox | null {
    const infoEl = document.getElementById('sat-infobox');
    let infoBox: FooterInfoBox | null = null;

    if (infoEl && window.innerWidth >= 640 && getComputedStyle(infoEl).display !== 'none') {
      const r = infoEl.getBoundingClientRect();

      if (r.width > 0 && r.height > 0) {
        infoBox = { left: r.left, top: r.top, right: r.right };
      }
    }

    return infoBox;
  }

  /** Re-measures (via `schedule`) whenever a side menu or the info box changes class, style, size or finishes a transition. */
  private static watchSideMenuChanges_(schedule: () => void): void {
    // Skip attribute writes that did not change the value (selection hide/show can re-apply the same class/style).
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((m) => m.attributeName && (m.target as HTMLElement).getAttribute(m.attributeName) !== m.oldValue)) {
        schedule();
      }
    });

    document.querySelectorAll('.side-menu-parent').forEach((menu) => {
      observer.observe(menu, { attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style'] });
      menu.addEventListener('transitionend', schedule);
    });
    const infoEl = document.getElementById('sat-infobox');

    if (infoEl) {
      observer.observe(infoEl, { attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style'] });
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(schedule).observe(infoEl);
      }
    }
  }

  /**
   * Top-menu nav buttons (sound, night, ...) are the source of truth for their
   * utility footer copies, and their state changes from shortcuts and
   * programmatic calls as well as clicks. Observe the class and image src of
   * every nav button so the footer always shows the real state.
   */
  private observeTopMenuState_(): void {
    const navEl = getEl(TOP_RIGHT_NAV_ID, true);

    if (!navEl) {
      return;
    }

    const observer = new MutationObserver(() => {
      this.syncUtilityFooterState_();
    });

    observer.observe(navEl, { attributes: true, attributeFilter: ['class', 'src'], subtree: true });
  }

  /** Mirror the live bottom-icon selected/disabled classes onto a drawer item. */
  private static syncItemState_(el: HTMLElement): void {
    syncDrawerItemState(el);
  }

  private syncUtilityFooterState_(): void {
    syncUtilityFooterState();
  }

  private syncInitialUtilityState_(): void {
    syncInitialUtilityState();
  }

  private syncDisabledState_(): void {
    const contentEl = getEl('drawer-content', true);

    contentEl?.querySelectorAll(ALL_DRAWER_PLUGIN_ITEMS_SELECTOR).forEach((el) => {
      const pluginId = drawerItemPluginId(el as HTMLElement);
      const bottomIcon = pluginId ? getEl(pluginId, true) : null;
      const isDisabled = bottomIcon?.classList.contains('bmenu-item-disabled') ?? false;

      el.classList.toggle('disabled', isDisabled);
      syncDrawerItemReason(el as HTMLElement, isDisabled);
    });

    this.syncUtilityFooterState_();
  }

  private static updateBottomMenuCssVars_(): void {
    // const footerEl = getEl('drawer-utility-footer', true);
    // const height = footerEl?.offsetHeight ?? 0;
    const height = 0;

    document.documentElement.style.setProperty('--bottom-menu-top', `${height}px`);
    document.documentElement.style.setProperty('--bottom-menu-height', `${height}px`);
  }

  /** Click and keyboard (Enter/Space) toggle for a group header; persists the user's choice. */
  private wireGroupHeader_(groupEl: HTMLElement): void {
    const header = groupEl.querySelector('.drawer-group-header');

    const toggle = () => {
      groupEl.classList.toggle('collapsed');
      const collapsed = groupEl.classList.contains('collapsed');

      header?.setAttribute('aria-expanded', String(!collapsed));
      const key = groupEl.dataset.groupKey;

      if (key) {
        this.groupStates_[key] = !collapsed;
        this.saveGroupStates_();
      }
    };

    header?.addEventListener('click', toggle);
    header?.addEventListener('keydown', (evt) => {
      const e = evt as KeyboardEvent;

      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
  }

  /**
   * Choose which groups start open for a user with no stored choice (used by onboarding, #124).
   * Re-renders only if the drawer is already built. Stored user choices still win.
   */
  setDefaultOpenGroups(keys: string[]): void {
    this.extraOpenGroups_ = [...keys];
    this.applyDefaultsToDom_();
  }

  /**
   * Update already-rendered groups to the current defaults without persisting anything.
   * Groups the user has toggled (stored true/false) are left alone.
   */
  private applyDefaultsToDom_(): void {
    const groupEls = Array.from(getEl('drawer-content', true)?.querySelectorAll('.drawer-group[data-group-key]') ?? []) as HTMLElement[];

    if (groupEls.length === 0) {
      return;
    }

    const menuKeys = groupEls.map((el) => el.dataset.groupKey as string).filter((k) => k !== 'recent');
    const defaultOpen = defaultOpenGroupKeys(menuKeys, this.extraOpenGroups_);

    for (const groupEl of groupEls) {
      const key = groupEl.dataset.groupKey as string;
      const expanded = isGroupExpanded(key, this.groupStates_, defaultOpen);

      groupEl.classList.toggle('collapsed', !expanded);
      groupEl.querySelector('.drawer-group-header')?.setAttribute('aria-expanded', String(expanded));
    }
  }

  private applyGroupStates_(raw: string | null): void {
    this.groupStates_ = {};
    this.loadGroupStates_(raw);
    this.applyDefaultsToDom_();
  }

  /** Open or close one group programmatically and persist it as the user's choice. */
  setGroupExpanded(key: string, expanded: boolean): void {
    this.groupStates_[key] = expanded;
    this.saveGroupStates_();
    const groupEl = getEl('drawer-content', true)?.querySelector(`.drawer-group[data-group-key="${key}"]`);

    groupEl?.classList.toggle('collapsed', !expanded);
    groupEl?.querySelector('.drawer-group-header')?.setAttribute('aria-expanded', String(expanded));
  }

  private loadGroupStates_(raw?: string | null): void {
    try {
      const stored = raw === undefined ? PersistenceManager.getInstance().getItem(StorageKey.DRAWER_GROUP_STATES) : raw;

      if (stored) {
        this.groupStates_ = JSON.parse(stored) as Record<string, boolean>;
      }
    } catch {
      // Ignore parse errors — use defaults (all expanded)
    }
  }

  private saveGroupStates_(): void {
    try {
      PersistenceManager.getInstance().saveItem(StorageKey.DRAWER_GROUP_STATES, JSON.stringify(this.groupStates_));
    } catch {
      // Ignore storage errors
    }
  }

  /**
   * Render a single drawer group to HTML.
   */
  private static renderGroupHtml_(key: string, group: DrawerGroup, isExpanded: boolean): string {
    const collapsedClass = isExpanded ? '' : ' collapsed';
    let html = `<div class="drawer-group${collapsedClass}" data-group-key="${key}">`;

    html += `<div class="drawer-group-header" role="button" tabindex="0" aria-expanded="${isExpanded}">`;
    html += `<span class="drawer-group-label">${group.label}</span>`;
    html += key === 'recent' ? '' : `<span class="drawer-group-count">${group.items.length}</span>`;
    html += '<span class="drawer-group-chevron">&#x25BE;</span>';
    html += '</div>';
    html += '<div class="drawer-group-items">';

    for (const item of group.items) {
      html += PluginDrawer.renderItemHtml_(key, item);
    }

    html += '</div>';
    html += '</div>';

    return html;
  }

  private static itemFlagParts_(item: DrawerItemData): { disabledClass: string; proAttr: string; proClass: string; tabIdx: string } {
    const disabledClass = item.isDisabled ? ' disabled' : '';
    const proAttr = item.isLoginRequired ? ' data-pro-gated' : '';
    const proClass = item.isLoginRequired && !settingsManager.isDisableLoginGate ? ' bmenu-item-pro' : '';
    const tabIdx = item.isDisabled ? '' : ' tabindex="0"';

    return { disabledClass, proAttr, proClass, tabIdx };
  }

  private static renderItemHtml_(key: string, item: DrawerItemData): string {
    /*
     * Recent rows repeat a plugin that already has a row in its own group. They carry
     * data-recent-plugin-id so `.drawer-item[data-plugin-id="x"]` stays one element per plugin.
     */
    const pluginAttr = key === 'recent' ? 'data-recent-plugin-id' : 'data-plugin-id';
    const dataAttr = item.isTopMenu ? `data-top-menu-id="${item.id}"` : `${pluginAttr}="${item.id}"`;
    const { disabledClass, proAttr, proClass, tabIdx } = PluginDrawer.itemFlagParts_(item);
    const loginRequiredText = t7e('errorMsgs.LoginRequired' as TranslationKey);
    const shortcutBadge = item.shortcutHint
      ? `<span class="drawer-item-shortcut"${item.shortcutPluginId ? ` ${SHORTCUT_HINT_ATTR}="${item.shortcutPluginId}"` : ''}>${item.shortcutHint}</span>`
      : '';

    // Lets favorites-menu.css right-align the star without a :has() rule (it re-ran on every DOM insertion).
    const shortcutClass = item.shortcutHint ? ' drawer-item--has-shortcut' : '';

    const tooltip = item.shortcutPluginId ? tooltipWithShortcut(item.label, item.shortcutPluginId) : item.label;
    const tooltipAttrs = item.shortcutPluginId ? ` data-shortcut-tooltip-plugin="${item.shortcutPluginId}" data-shortcut-tooltip-base="${item.label}"` : '';
    const hintId = `drawer-hint-${sanitizeDrawerIdToken(`${key}-${item.id}`)}`;
    const hintAttr = proClass ? ` aria-describedby="${hintId}"` : '';

    let html = `<div class="drawer-item${disabledClass}${proClass}${shortcutClass}" ${dataAttr}${proAttr}${tabIdx}${hintAttr} role="button" kt-tooltip="${tooltip}"${tooltipAttrs}>`;
    html += `<img class="drawer-item-icon" src="${item.imgSrc}" alt="${item.label}" />`;
    html += `<span class="drawer-item-label">${item.label}</span>`;
    html += '<span class="drawer-item-badge"></span>';
    html += proClass
      ? `<span class="drawer-item-lock" aria-label="${loginRequiredText}" title="${loginRequiredText}"><img class="drawer-item-lock-icon" src="${lockPng}" alt="" /></span>`
      : '';
    html += proClass ? `<span class="drawer-item-account-hint" id="${hintId}">${t7e('pluginDrawer.reasonFreeAccount' as TranslationKey)}</span>` : '';
    html += shortcutBadge;
    html += '</div>';

    return html;
  }

  private showSignInPromptFor_(el: HTMLElement): void {
    ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
    this.drawerEl_?.classList.remove('rail-hover');
    this.close();
    showSignInPrompt(drawerRowFeatureName(el));
  }

  // ---- Command Palette ----

  private static openCommandPalette_(): void {
    // Dispatch the keyboard shortcut that the CommandPalettePlugin listens for
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        code: 'KeyK',
        key: 'K',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
      })
    );
  }

  // ---- App Launcher ----

  private static openAppLauncher_(): void {
    // Dispatch the keyboard shortcut that the LaunchpadPlugin listens for
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        code: 'KeyZ',
        key: 'Z',
        shiftKey: true,
        bubbles: true,
      })
    );
  }

  // ---- Recent Plugins ----

  private trackRecentPlugin_(pluginId: string): void {
    // recordRecent returns the updated list, so reuse it instead of re-reading storage.
    this.refreshRecentGroup_(recordRecent(pluginId));
  }

  private buildRecentGroup_(menuGroups: Record<string, DrawerGroup>): DrawerGroup {
    this.allDrawerItems_.clear();
    for (const group of Object.values(menuGroups)) {
      for (const item of group.items) {
        if (!item.isTopMenu) {
          this.allDrawerItems_.set(item.id, item);
        }
      }
    }

    return buildRecentGroupFromCache(
      loadRecents().map((entry) => entry.id),
      this.allDrawerItems_
    );
  }

  private refreshRecentGroup_(entries: RecentEntry[] = loadRecents()): void {
    const contentEl = getEl('drawer-content', true);

    if (!contentEl) {
      return;
    }

    // Remove old recent group if present
    const oldRecent = contentEl.querySelector('.drawer-group[data-group-key="recent"]');

    oldRecent?.remove();

    const recentGroup = buildRecentGroupFromCache(
      entries.map((entry) => entry.id),
      this.allDrawerItems_
    );

    if (recentGroup.items.length === 0) {
      return;
    }

    const html = PluginDrawer.renderGroupHtml_('recent', recentGroup, true);
    const template = document.createElement('template');

    template.innerHTML = html;
    const newGroupEl = template.content.firstElementChild;

    if (newGroupEl) {
      contentEl.prepend(newGroupEl);

      // The cached item data only knows load-time state, so the rebuilt rows
      // would otherwise show plugins as disabled/inactive even when their
      // bottom icon says otherwise. Re-sync each row and re-apply badges.
      newGroupEl.querySelectorAll(ALL_DRAWER_PLUGIN_ITEMS_SELECTOR).forEach((el) => {
        PluginDrawer.syncItemState_(el as HTMLElement);
      });
      this.badges_.forEach((_badge, pluginId) => {
        renderBadge(pluginId, this.badges_);
      });

      // Wire collapsible header for the new group
      this.wireGroupHeader_(newGroupEl as HTMLElement);
    }
  }

  // ---- Status Footer ----

  private renderStatusFooter_(): void {
    renderStatusFooter();
  }

  private updateConnectivityStatus_(isOnline: boolean): void {
    updateConnectivityStatus(this.drawerEl_, isOnline);
  }

  // ---- Badges ----

  updateBadge_(pluginId: string, badge: DrawerBadge | null): void {
    if (badge) {
      this.badges_.set(pluginId, badge);
    } else {
      this.badges_.delete(pluginId);
    }
    renderBadge(pluginId, this.badges_);
  }

  private syncBadgesFromEvents_(): void {
    syncBadgesFromEvents((id, badge) => this.updateBadge_(id, badge));
  }

  // ---- Rail Mode ----

  private cancelRailHoverTimer_(): void {
    if (this.railHoverTimer_ !== -1) {
      window.clearTimeout(this.railHoverTimer_);
      this.railHoverTimer_ = -1;
    }
  }

  /**
   * The item pressed at mousedown, when the click itself resolved to no item (mousedown and
   * mouseup hit different elements because the drawer reflowed in between). Stale or detached
   * presses are ignored.
   */
  private consumePressedItem_(): HTMLElement | null {
    const pressed = this.pressedItem_;

    this.pressedItem_ = null;
    if (!pressed || !pressed.isConnected || Date.now() - this.pressedAt_ > PluginDrawer.PRESS_MEMORY_MS) {
      return null;
    }

    return pressed;
  }

  private enterRailMode_(): void {
    this.cancelRailHoverTimer_();
    hideDrawerTooltips();
    this.drawerEl_?.classList.remove('rail-hover');
    this.drawerEl_?.classList.add('rail-mode');
    if (this.drawerEl_) {
      document.body.classList.add(PluginDrawer.RAIL_BODY_CLASS);
    }
    document.documentElement.style.setProperty('--drawer-offset', '60px');
    this.updateRailToggleIcon_(true);
  }

  private exitRailMode_(): void {
    this.cancelRailHoverTimer_();
    this.drawerEl_?.classList.remove('rail-hover', 'rail-mode');
    document.body.classList.remove(PluginDrawer.RAIL_BODY_CLASS);
    document.documentElement.style.setProperty('--drawer-offset', '0px');
    this.updateRailToggleIcon_(false);
  }

  private updateRailToggleIcon_(isRail: boolean): void {
    const icon = this.drawerEl_?.querySelector('.drawer-rail-toggle-icon') as HTMLImageElement | null;
    const label = this.drawerEl_?.querySelector('.drawer-rail-toggle-label');

    if (icon) {
      icon.src = isRail ? leftPanelOpenPng : leftPanelClosePng;
    }
    if (label) {
      label.textContent = isRail ? t7e('pluginDrawer.expand' as TranslationKey) : t7e('pluginDrawer.collapse' as TranslationKey);
    }
  }
}
