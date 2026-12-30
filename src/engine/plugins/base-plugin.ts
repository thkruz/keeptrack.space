/* eslint-disable max-lines */

import { SoundNames } from '@app/engine/audio/sounds';
import { GetSatType, MenuMode, ToastMsgType } from '@app/engine/core/interfaces';
import { BOTTOM_MENU_IDS, OfflineIconBehavior } from '@app/engine/core/leaf-types';
import { TranslationKey, t7e } from '@app/engine/locales/keys';
import { adviceManagerInstance } from '@app/engine/utils/adviceManager';
import { getActiveEngine } from '@engine/core/host';
import { BaseObject } from '@ootk/src/main';
import downloadPng from '@public/img/icons/download.png';
import helpPng from '@public/img/icons/help.png';
import leftPanelClosePng from '@public/img/icons/left-panel-close.png';
import settingsPng from '@public/img/icons/settings.png';
import { FeatureProviders, type FeatureProvidersSnapshot } from '../core/feature-providers';
import { FocusTarget } from '../core/focus-target';
import { KeyboardShortcutRegistry } from '../core/keyboard-shortcut-registry';
import { PluginRegistry } from '../core/plugin-registry';
import { ServiceLocator } from '../core/service-locator';
import { bindShortcutTooltip, getPluginShortcutText } from '../core/shortcut-hints';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { clickAndDragWidth } from '../utils/click-and-drag';
import { html } from '../utils/development/formatter';
import { errorManagerInstance } from '../utils/errorManager';
import { getEl, hideEl } from '../utils/get-el';
import { shake } from '../utils/shake';
import { slideInRight, slideOutLeft } from '../utils/slide';
import { bottomIconSlug } from './bottom-icon-id';
// Component imports for composition-based architecture
import { BottomIconComponent } from './components/bottom-icon/bottom-icon-component';
import { ContextMenuComponent } from './components/context-menu/context-menu-component';
import { HelpComponent } from './components/help/help-component';
import { KeyboardComponent } from './components/keyboard/keyboard-component';
import { holdsCurrentLoginGateToken, isSignInModalAvailable, requestSignInModal } from './login-gate-host';
import { isCommunityPlugin, isPluginLoginRequired, recordPluginOrigin } from './plugin-access';
import type { PluginId, PluginOf } from './plugin-api-map';
import { mintPluginScope, PluginScope } from './plugin-scope';

export { default as fileExcelPng } from '@public/img/icons/file-excel.png';

import { getPluginConfig, settingsManager } from '@app/engine/core/engine-settings';
// Type guard imports for capability detection
import {
  hasBottomIcon,
  hasContextMenu,
  hasDownload,
  hasFormSubmit,
  hasHelp,
  hasKeyboardShortcuts,
  hasSecondaryMenu,
  hasSideMenu,
  IContextMenuConfig,
  IconPlacement,
  IKeyboardShortcut,
  ISecondaryMenuConfig,
  UtilityGroup,
} from './core/plugin-capabilities';

export interface ClickDragOptions {
  leftOffset?: number;
  isDraggable?: boolean;
  minWidth?: number;
  maxWidth?: number;
  attachedElement?: HTMLElement | null;
  callback?: () => void;
}

export interface SideMenuSettingsOptions {
  /**
   * The width of the side menu's settings sub-menu.
   */
  width: number;
  /**
   * Override for the left offset of the side menu's settings sub-menu.
   * If this is not set then it will default to the right edge of the side menu.
   */
  leftOffset?: number | null;
  /**
   * The z-index of the side menu's settings sub-menu.
   */
  zIndex: number;
}

/** The members the help resolver reads; the class keeps them private or protected. */
interface HelpCandidate_ {
  isMenuButtonActive: boolean;
  hasHelp_: boolean;
  helpRole: KeepTrackPlugin['helpRole'];
  sideMenuElementName: string;
  utilityGroup: UtilityGroup | null;
}

/**
 * Module-private (never on the public class): picks the single plugin that answers a help request (Shift+F1), or null
 * when the general KeepTrack help should be shown instead (see AdviceManager). Only active plugins that registered help
 * are candidates, in this order:
 * 1. a plugin whose side menu is open;
 * 2. an active overlay (`helpRole: 'view'`, or a plain toggle with no utility group);
 * 3. an active camera/view mode (Flat Map, Polar View, Astronomy, Planetarium, ...).
 *
 * Layer and settings toggles stay "active" for as long as the layer is on, so they never answer by default.
 */
const resolveHelpTarget_ = (): KeepTrackPlugin | null => {
  const candidates = PluginRegistry.plugins.filter((p) => {
    const c = p as unknown as HelpCandidate_;

    return c.isMenuButtonActive && c.hasHelp_ && c.helpRole !== 'none';
  });
  const as_ = (p: KeepTrackPlugin): HelpCandidate_ => p as unknown as HelpCandidate_;
  const isOverlay = (p: KeepTrackPlugin): boolean => {
    const c = as_(p);

    return c.helpRole === 'view' || (c.helpRole === 'auto' && !c.sideMenuElementName && c.utilityGroup === null);
  };

  return (
    candidates.find((p) => as_(p).helpRole === 'auto' && Boolean(as_(p).sideMenuElementName)) ??
    candidates.find(isOverlay) ??
    candidates.find((p) => as_(p).helpRole === 'auto' && !as_(p).sideMenuElementName && as_(p).utilityGroup === UtilityGroup.CAMERA_MODE) ??
    null
  );
};

/**
 * Represents a plugin for KeepTrack.
 */
export abstract class KeepTrackPlugin {
  static readonly bottomIconsContainerId = 'bottom-icons';
  static readonly sideMenuContainerId = 'left-menus';
  static readonly rmbMenuL1ContainerId = 'right-btn-menu-ul';
  static readonly rmbMenuL2ContainerId = 'rmb-wrapper';
  static readonly iconSelectedClassString = 'bmenu-item-selected';
  static readonly iconDisabledClassString = 'bmenu-item-disabled';

  /**
   * This should be the same as the class name, but won't be impacted by minification.
   */
  id: string;

  /**
   * Ids of plugins this plugin cannot run without. They must load first, or init fails.
   * Reach them with {@link requirePlugin_}.
   */
  protected dependencies_: readonly string[] = [];
  /**
   * Ids of plugins this plugin uses when they are loaded. Reach them with {@link optionalPlugin_},
   * at use time, and handle `null`. Import only their types, never their values.
   */
  protected optionalDependencies_: readonly string[] = [];
  /**
   * Whether the plugin's HTML has been added.
   */
  isHtmlAdded: boolean;
  /**
   * Whether the plugin's JavaScript has been added.
   */
  isJsAdded: boolean;
  /**
   * Whether the plugin's menu button is currently active.
   */
  isMenuButtonActive: boolean;

  /**
   * The name of the bottom icon element to select.
   * default: `${bottomIconSlug}-bottom-icon` (requires bottomIconLabel to be defined)
   * @example 'menu-day-night'
   */
  bottomIconElementName: string;

  /** Locale key of the name in the menus and in help, for a plugin that has another name in this build */
  readonly nameKey?: string;

  /**
   * The label of the bottom icon element.
   * This should be set in the localization files! Not in the plugin itself.
   * @example 'Countries'
   */
  bottomIconLabel: string;

  /**
   * The name of the side menu element to show.
   * @example 'countries-menu'
   */
  sideMenuElementName: string;

  /**
   * The title of the side menu.
   * @example 'Countries Menu'
   */
  sideMenuTitle: string;

  /**
   * The html to use for the side menu.
   */
  sideMenuElementHtml: string;

  /**
   * The html to use for the side menu's attached settings menu.
   */
  sideMenuSecondaryHtml: string;

  /** Optional title shown in the secondary pane's title bar. */
  sideMenuSecondaryTitle?: string;

  sideMenuSecondaryOptions: SideMenuSettingsOptions = {
    width: 400,
    leftOffset: null,
    zIndex: 3,
  };

  /**
   * The callback to run when the download icon is clicked.
   * Download icon is automatically added if this is defined.
   */
  downloadIconCb: (() => void) | null = null;

  /**
   * The image source for the download button icon.
   * Defaults to the generic download icon. Set to `fileExcelPng` for XLSX exports.
   */
  downloadIconSrc: string = downloadPng;

  /**
   * Whether the side menu settings are open.
   */
  isSideMenuSettingsOpen = false;
  /**
   * The title of the help dialog.
   * @example 'Countries Menu'
   */
  helpTitle: string;

  /**
   * The body of the help dialog.
   * @example 'The countries menu allows you to...'
   */
  helpBody: string;

  /**
   * How this plugin takes part in answering a help request (Shift+F1). See
   * the help resolution (the single plugin whose menu or view is active).
   *
   * - `'auto'` (default): a side-menu plugin answers while its menu is open. A camera/view mode
   *   (or a plain toggle with its own UI) answers while active and no side menu is open. Layer and
   *   settings toggles never answer, since they have no menu of their own to explain.
   * - `'view'`: answer like a full-screen view while active, even when grouped as a layer toggle
   *   (for example a full-screen overlay).
   * - `'none'`: never answer.
   */
  helpRole: 'auto' | 'view' | 'none' = 'auto';

  /** True once this plugin registered help content (config or title/body). */
  protected hasHelp_ = false;

  /** Title and body passed to registerHelp, so the menu's own help button can show them directly. */
  private helpPayload_: { title: string; text: string } | null = null;

  /** Shows this plugin's own help (the menu that owns the title-bar button), not whichever menu is open first. */
  private showOwnHelp_(): void {
    if (!this.helpPayload_) {
      adviceManagerInstance.showContextHelp();

      return;
    }
    adviceManagerInstance.showAdvice(this.helpPayload_.title, this.helpPayload_.text);
    EventBus.getInstance().emit(EventBusEvent.helpMenuShown, this.id);
  }

  /**
   * Whether the bottom icon is disabled by default.
   */
  isIconDisabledOnLoad = false;

  /**
   * Whether this plugin requires internet connectivity to function.
   * When true, the icon will be disabled or hidden when offline,
   * based on settingsManager.offlineIconBehavior.
   */
  requiresInternet = false;

  /**
   * Whether the icon is currently disabled due to being offline.
   * Prevents sensor/satellite enable handlers from re-enabling an offline-disabled icon.
   */
  private isOfflineDisabled_ = false;

  /**
   * The image to use for the bottom icon.
   */
  bottomIconImg: string;

  /**
   * The callback to run when the bottom icon is clicked.
   * @example () => { console.log('Bottom icon clicked!'); }
   */
  bottomIconCallback: () => void;

  /**
   * Whether the bottom icon is hidden via plugin configuration.
   * When true, the plugin is still active (RMB menus, event handlers, etc.)
   * but no bottom bar icon is rendered.
   */
  protected isBottomIconHidden_ = false;

  get isBottomIconHidden(): boolean {
    return this.isBottomIconHidden_;
  }

  /**
   * Whether the bottom icon is currently disabled.
   */
  isIconDisabled = false;

  /**
   * Whether the side menus must be hidden when the bottom icon is clicked.
   */
  isForceHideSideMenus = false;

  /**
   * Level 1 Context Menu Html for Right Mouse Button
   */
  rmbL1Html: string;

  /**
   * Level 2 Context Menu Html for Right Mouse Button
   */
  rmbL2Html: string;

  /**
   * Callback for Right Mouse Button
   * @param targetId The id of the menu option clicked.
   * @param clickedSat The id of the satellite clicked.
   */
  rmbCallback: (targetId: string, clickedSat?: number) => void;

  /**
   * The name of the element to select for the right mouse button menu.
   */
  rmbL1ElementName: string;

  /**
   * The name of the container of the right mouse button dropdowns
   */
  rmbL2ElementName: string;

  /**
   * The callback to run when the forms submit event is triggered.
   */
  submitCallback: () => void;

  /**
   * Determins if the side menu is adjustable by clicking and dragging.
   */
  dragOptions: ClickDragOptions;
  /**
   * Determines if the side menu's secondary menu is adjustable by clicking and dragging.
   */
  dragOptionsSecondary: ClickDragOptions;
  menuMode: MenuMode[] = [MenuMode.ALL];

  /**
   * When true, the engine render loop is paused while the side menu is open.
   * This improves performance when the canvas is fully hidden behind a full-width menu.
   */
  isRenderPausedOnOpen = false;

  /**
   * The callback to run when the bottom icon is deselected for any reason
   */
  onSetBottomIconToUnselected: () => void;

  /**
   * The icon to use for the secondary menu button.
   * @default 'settings'
   */
  secondaryMenuIcon = 'settings';
  bottomIconOrder: number | null = null;

  /**
   * Where this plugin's icon should appear.
   * @default IconPlacement.BOTTOM_ONLY
   */
  iconPlacement: IconPlacement = IconPlacement.BOTTOM_ONLY;

  /**
   * Which section of the utility panel this icon belongs to.
   * Only relevant when iconPlacement is UTILITY_ONLY or BOTH.
   */
  utilityGroup: UtilityGroup | null = null;

  /**
   * Overrides the plugin drawer group this plugin's item is placed in. By
   * default the drawer groups items by the plugin's first MenuMode; set this
   * to a group key (e.g. 'about') to place the item elsewhere. Unknown keys
   * fall back to the MenuMode group.
   */
  drawerGroupKey: string | null = null;
  /**
   * Keeps this plugin out of the drawer's Recent group. For one-shot action toggles
   * (e.g. the screen recorder) whose own row already shows their state, a Recent copy
   * is only a duplicate entry.
   */
  isExcludedFromDrawerRecent = false;

  /**
   * The maximum order for the bottom icon.
   * This is used to ensure that the bottom icons are sorted correctly.
   */
  static readonly MAX_BOTTOM_ICON_ORDER: number = 600;
  private isInitialized_ = false;

  // ============================================================================
  // Login gate — anti-spoofing token system
  // ============================================================================

  /**
   * Whether this plugin requires login to use. Read-only: the host decides when it loads a gated first-party plugin
   * (the manifest descriptor); plugin code cannot write it, and the gate itself reads the host record, not this member.
   */
  get isLoginRequired(): boolean {
    return isPluginLoginRequired(this);
  }

  /** Asks the host to show the sign-in modal. Does nothing when the build has no account plugin. */
  static requestSignIn(): void {
    requestSignInModal();
  }

  /** True when the host can show a sign-in modal (an account plugin is present). */
  static isSignInAvailable(): boolean {
    return isSignInModalAvailable();
  }

  /**
   * Read-only answer for "may this plugin's gated content be used right now". True when the plugin is not gated, the gate is
   * bypassed, or the host has issued this instance its current token. A plugin cannot issue or forge a token.
   */
  isGateOpen(): boolean {
    return this.isLoginGateValid_();
  }

  /** Gate check. Subclasses may add conditions and call `super`; callers outside the class use {@link isGateOpen}. */
  protected isLoginGateValid_(): boolean {
    if (!isPluginLoginRequired(this)) {
      return true;
    }

    if (settingsManager.isDisableLoginGate) {
      return true;
    }

    return holdsCurrentLoginGateToken(this);
  }

  // ============================================================================
  // Component instances for composition-based architecture
  // These are initialized when config methods are detected on the plugin
  // ============================================================================

  /**
   * Bottom icon component instance (when using composition pattern).
   */
  protected bottomIconComponent_: BottomIconComponent | null = null;

  /**
   * Context menu component instance (when using composition pattern).
   */
  protected contextMenuComponent_: ContextMenuComponent | null = null;

  /**
   * Help component instance (when using composition pattern).
   */
  protected helpComponent_: HelpComponent | null = null;

  /**
   * Keyboard component instance (when using composition pattern).
   */
  protected keyboardComponent_: KeyboardComponent | null = null;

  /**
   * Whether this plugin uses the new composition-based architecture.
   * This is automatically set based on the presence of config methods.
   */
  protected usesCompositionPattern_ = false;

  /**
   * Creates a new instance of the KeepTrackPlugin class.
   * @param pluginName The name of the plugin.
   */
  constructor() {
    recordPluginOrigin(this, new.target);
    this.isJsAdded = false;
    this.isHtmlAdded = false;
    this.isMenuButtonActive = false;
  }

  /**
   * Ids of DOM elements this plugin inserts outside its own menus (top-bar buttons, overlays, panels, popovers).
   * {@link destroy} removes each one, and the listeners attached to it go with it. Subclasses override the field:
   * `protected override readonly ownedElementIds_ = ['my-overlay'];`. An id whose element does not exist is skipped.
   */
  protected readonly ownedElementIds_: readonly string[] = [];

  private scope__: PluginScope | null = null;
  private isDestroyed_ = false;
  private providersBeforeInit_: FeatureProvidersSnapshot | null = null;
  private providersAfterInit_: FeatureProvidersSnapshot | null = null;

  /**
   * This plugin's disposal scope. Event subscriptions, DOM listeners, timers, intervals, animation frames and any
   * other handle registered through it are released when the plugin is destroyed. Created on first use.
   */
  protected get scope_(): PluginScope {
    this.scope__ ??= mintPluginScope(this.id, isCommunityPlugin(this), this);

    return this.scope__;
  }

  /** True after {@link destroy} ran. A destroyed plugin is out of the registry and cannot be initialized again. */
  get isDestroyed(): boolean {
    return this.isDestroyed_;
  }

  /**
   * Teardown hook: release what the plugin created outside its {@link scope_} (GPU buffers, meshes, workers,
   * charts, caches, globals it patched). Runs once, from {@link destroy}, before the scope is disposed, so the
   * plugin's subscriptions are still live while it runs. Override it; do not override {@link destroy}.
   */
  protected onDestroy(): void {
    // Nothing to release by default.
  }

  /**
   * Destroys the plugin. The host calls this (`PluginRegistry.destroyPlugin(id)`); plugins do not call it on
   * themselves. In order: closes its open menu, runs {@link onDestroy}, disposes {@link scope_}, drops every
   * EventBus listener registered while the plugin's own code ran (init and its listeners), removes its bottom icon,
   * utility icon, side menu, secondary menu and context-menu entries, unregisters its keyboard shortcuts, releases
   * the feature-provider slots its init set, and removes it from the registry. Safe to call twice; a step that
   * throws is reported and the remaining steps still run.
   */
  destroy(): void {
    if (this.isDestroyed_) {
      return;
    }
    this.isDestroyed_ = true;

    const failures: unknown[] = [];
    const attempt = (step: () => void): void => {
      try {
        step();
      } catch (e) {
        failures.push(e);
      }
    };

    if (this.isMenuButtonActive) {
      attempt(() => this.hideSideMenus());
    }
    attempt(() => this.onDestroy());
    attempt(() => this.scope_.dispose());
    attempt(() => EventBus.getInstance().disposeOwner(this.id));
    attempt(() => this.removeOwnUi_());
    attempt(() => KeyboardShortcutRegistry.unregisterPlugin(this.id));
    attempt(() => {
      if (this.providersBeforeInit_ && this.providersAfterInit_) {
        FeatureProviders.release(this.providersBeforeInit_, this.providersAfterInit_);
      }
    });
    PluginRegistry.removePlugin(this);

    for (const e of failures) {
      errorManagerInstance.warn(`${this.id} teardown: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Removes the DOM and menu bookkeeping the base class created for this plugin. */
  private removeOwnUi_(): void {
    this.bottomIconComponent_?.destroy();
    this.contextMenuComponent_?.destroy();
    this.helpComponent_?.destroy();
    this.keyboardComponent_?.destroy();

    const ids = [
      this.bottomIconElementName,
      `${this.id}-utility-icon`,
      this.sideMenuElementName,
      this.sideMenuElementName ? `${this.sideMenuElementName}-secondary` : '',
      this.rmbL1ElementName,
      this.rmbL2ElementName,
      ...this.ownedElementIds_,
    ];
    for (const id of ids) {
      if (id) {
        getEl(id, true)?.remove();
      }
    }

    for (const menuIds of Object.values(KeepTrackPlugin.registeredMenus) as string[][]) {
      const index = menuIds.indexOf(this.bottomIconElementName);

      if (index >= 0) {
        menuIds.splice(index, 1);
      }
    }

    if (this.rmbL1ElementName) {
      const inputManager = ServiceLocator.getInputManager();

      if (inputManager) {
        inputManager.rmbMenuItems = inputManager.rmbMenuItems.filter((item) => item.elementIdL1 !== this.rmbL1ElementName);
      }
    }
  }

  /**
   * Checks if all the dependencies of the plugin are loaded.
   * @returns {void}
   * @throws {Error} If any of the dependencies are not loaded.
   */
  /** Community plugins never get another plugin's live instance: they use the public views and commands. */
  private assertFirstPartyCaller_(id: string): void {
    if (isCommunityPlugin(this)) {
      throw new Error(`${this.id} cannot reach ${id}: only first-party plugins reach other plugins. Use the read-only views and commands of @keeptrack/plugin-api.`);
    }
  }

  /**
   * Returns a required plugin by id. Throws if the id is missing from `dependencies_` or the plugin is not loaded.
   */
  protected requirePlugin_<K extends PluginId>(id: K): PluginOf<K> {
    this.assertFirstPartyCaller_(id);
    if (!this.dependencies_.includes(id)) {
      throw new Error(`${this.id} uses ${id} without listing it in dependencies_.`);
    }

    const plugin = PluginRegistry.getPluginById(id);

    if (!plugin) {
      throw new Error(`${this.id} requires ${id}, which is not loaded.`);
    }

    return plugin as unknown as PluginOf<K>;
  }

  /**
   * Returns an optional plugin by id, or `null` when it is not loaded. Look it up at use time; do not cache it.
   * Throws if the id is in neither `optionalDependencies_` nor `dependencies_`.
   */
  protected optionalPlugin_<K extends PluginId>(id: K): PluginOf<K> | null {
    this.assertFirstPartyCaller_(id);
    if (!this.optionalDependencies_.includes(id) && !this.dependencies_.includes(id)) {
      throw new Error(`${this.id} uses ${id} without listing it in optionalDependencies_.`);
    }

    return (PluginRegistry.getPluginById(id) as unknown as PluginOf<K> | null) ?? null;
  }

  checkDependencies(): void {
    this.dependencies_?.forEach((dependency) => {
      if (!PluginRegistry.checkIfLoaded(dependency)) {
        throw new Error(`${this.constructor.name} depends on ${dependency}. Please adjust the load order of the plugins.`);
      }
    });
  }

  /**
   * Initializes the KeepTrackPlugin by checking its dependencies.
   * @returns void
   */
  init(): void {
    // Stamp every EventBus registration made during init with this plugin's id, so destroy() can release them.
    EventBus.getInstance().runAs(this.id ?? null, () => this.initAsOwner_());
  }

  private initAsOwner_(): void {
    if (this.isDestroyed_) {
      throw new Error(`${this.id} was destroyed; create a new instance instead.`);
    }
    if (this.isInitialized_) {
      throw new Error(`${this.id} is already initialized.`);
    }

    // A second plugin under a registered id is refused before it registers anything (DOM, listeners, shortcuts, capabilities).
    if (PluginRegistry.getPluginById(this.id)) {
      throw new Error(`Plugin with id ${this.id} is already registered.`);
    }

    const pluginConfig = settingsManager.plugins[this.id];

    if (pluginConfig === false || pluginConfig?.enabled === false) {
      errorManagerInstance.debug(`${this.id} is disabled in the settings.`);

      return;
    }

    this.checkDependencies();

    this.applySettingsOverrides_();

    // Check if this plugin uses the new composition-based architecture
    this.detectAndInitializeComponents_();

    /*
     * addJs() may register feature providers. If init fails before the plugin is in the registry,
     * put the slots back so the engine never consults a plugin that did not finish loading.
     */
    const providersBefore = FeatureProviders.snapshot();

    try {
      this.addHtml();
      this.addJs();

      this.registerHelpOnInit_();

      PluginRegistry.addPlugin(this);
    } catch (e) {
      FeatureProviders.restore(providersBefore);
      // Whatever this instance registered through its scope (listeners, capabilities, timers) goes with the failed init.
      this.scope__?.dispose();
      throw e;
    }

    this.providersBeforeInit_ = providersBefore;
    this.providersAfterInit_ = FeatureProviders.snapshot();
    this.isInitialized_ = true;
  }

  /**
   * Apply the per-plugin settings (menu mode, icon order, icon visibility) during init.
   */
  private applySettingsOverrides_(): void {
    const config = getPluginConfig(this.id);

    if (config?.menuMode) {
      this.menuMode = config.menuMode;
    }

    this.bottomIconOrder = config?.order ?? null;
    this.isBottomIconHidden_ = config?.hideBottomIcon ?? false;
  }

  /**
   * Register help during init - prefer config method, fall back to properties.
   */
  private registerHelpOnInit_(): void {
    if (hasHelp(this)) {
      const helpConfig = this.getHelpConfig();

      this.hasHelp_ = true;
      this.helpComponent_ = new HelpComponent(this.id, helpConfig, () => this.isHelpTarget_());
      this.helpComponent_.init();
    } else if (this.helpTitle && this.helpBody) {
      this.registerHelp(this.helpTitle, this.helpBody);
    } else if (this.helpBody) {
      throw new Error(`${this.id} help title and body must both be defined.`);
    }
  }

  /**
   * Detect if this plugin uses config methods and initialize components accordingly.
   * This enables the composition-based architecture when config methods are present.
   */
  private detectAndInitializeComponents_(): void {
    // Check for any config methods to determine if using composition pattern
    this.usesCompositionPattern_ = hasBottomIcon(this) || hasSideMenu(this) || hasSecondaryMenu(this) || hasContextMenu(this) || hasHelp(this) || hasKeyboardShortcuts(this);

    if (!this.usesCompositionPattern_) {
      return;
    }

    this.initBottomIconComponent_();
    this.initSideMenuConfig_();
    this.initSecondaryMenuConfig_();
    this.initContextMenuComponent_();
    this.initKeyboardComponent_();
    this.syncFormAndDownloadCallbacks_();
  }

  /**
   * Sync the side menu config into the legacy properties.
   */
  private initSideMenuConfig_(): void {
    if (!hasSideMenu(this)) {
      return;
    }

    const config = this.getSideMenuConfig();

    // Sync with legacy properties for backwards compatibility
    this.sideMenuElementName = config.elementName;
    this.sideMenuTitle = config.title;
    this.sideMenuElementHtml = config.html;
    if (config.dragOptions) {
      this.dragOptions = config.dragOptions as ClickDragOptions;
    }
    // addHtml() builds the panel from these legacy properties and openSideMenu() calls onSideMenuOpen.
  }

  /*
   * Secondary menu: the config feeds the legacy properties, and addHtml() builds the
   * `-secondary` panel, the gear toggle and the close button from them.
   * openSecondaryMenu()/closeSecondaryMenu() call onSecondaryMenuOpen/Close.
   */
  private initSecondaryMenuConfig_(): void {
    if (!(hasSecondaryMenu(this) && hasSideMenu(this))) {
      return;
    }

    const config: ISecondaryMenuConfig = this.getSecondaryMenuConfig();

    this.sideMenuSecondaryHtml = config.html;
    this.sideMenuSecondaryTitle = config.title;
    this.sideMenuSecondaryOptions = {
      width: config.width ?? 300,
      leftOffset: config.leftOffset ?? null,
      zIndex: config.zIndex ?? 3,
    };
    if (config.icon) {
      this.secondaryMenuIcon = config.icon;
    }
    if (config.dragOptions) {
      this.dragOptionsSecondary = config.dragOptions as ClickDragOptions;
    }
  }

  /**
   * Initialize the context menu component if the config method exists.
   */
  private initContextMenuComponent_(): void {
    if (!hasContextMenu(this)) {
      return;
    }

    const config = this.getContextMenuConfig();

    this.syncContextMenuLegacyProps_(config);

    this.contextMenuComponent_ = new ContextMenuComponent(this.id, config, {
      onAction: (targetId: string, clickedSatId?: number) => {
        this.onContextMenuAction(targetId, clickedSatId);
      },
      onOpen: typeof this.onContextMenuOpen === 'function' ? (ctx) => this.onContextMenuOpen!(ctx) : undefined,
    });
    this.contextMenuComponent_.init();
  }

  /**
   * Sync the context menu config with the legacy properties for backwards compatibility.
   */
  private syncContextMenuLegacyProps_(config: IContextMenuConfig): void {
    this.rmbL1Html = config.level1Html;
    this.rmbL1ElementName = config.level1ElementName;
    this.rmbL2Html = config.level2Html ?? '';
    this.rmbL2ElementName = config.level2ElementName ?? '';
    this.rmbMenuOrder = config.order ?? 100;
    this.isRmbOnEarth = config.isVisibleOnEarth ?? false;
    this.isRmbOffEarth = config.isVisibleOffEarth ?? false;
    this.isRmbOnSat = config.isVisibleOnSatellite ?? false;
  }

  /**
   * Initialize the keyboard component if the config method exists.
   */
  private initKeyboardComponent_(): void {
    if (!hasKeyboardShortcuts(this)) {
      return;
    }

    const shortcuts = this.getKeyboardShortcuts();

    this.describeLoneShortcut_(shortcuts);

    this.keyboardComponent_ = new KeyboardComponent(
      this.id,
      shortcuts,
      isPluginLoginRequired(this) ? () => this.isGateOpen() : undefined,
      isPluginLoginRequired(this)
        ? () => {
            errorManagerInstance.warn(t7e('errorMsgs.LoginRequired' as TranslationKey) ?? 'This feature requires login. Please sign in to continue.', true);
            this.shakeBottomIcon();
            KeepTrackPlugin.requestSignIn();
          }
        : undefined
    );
    this.keyboardComponent_.init();
  }

  /**
   * A lone shortcut on a plugin with a bottom icon is, by convention, its
   * menu toggle; give it a description so guides never fall back to the id.
   */
  private describeLoneShortcut_(shortcuts: IKeyboardShortcut[]): void {
    if (shortcuts.length === 1 && !shortcuts[0].description && this.bottomIconLabel) {
      // addHtml() localizes bottomIconLabel later, so read the translated label directly here.
      const name = this.t7eIfFound_(this.nameKey ?? `plugins.${this.id}.bottomIconLabel`) ?? this.bottomIconLabel;

      shortcuts[0].description = t7e('keyboard.toggleMenu' as TranslationKey, { name });
    }
  }

  /**
   * Sync the form submit and download callbacks when the plugin has them.
   */
  private syncFormAndDownloadCallbacks_(): void {
    // Sync form submit callback if present
    if (hasFormSubmit(this)) {
      this.submitCallback = () => this.onFormSubmit();
    }

    /*
     * Sync download callback: addHtml() renders the title-bar download icon and wires its
     * click to downloadIconCb. A callback a subclass already assigned is kept.
     */
    if (hasDownload(this)) {
      this.downloadIconCb ??= () => this.onDownload();
    }
  }

  /**
   * Initialize the bottom icon component from its config method and sync the
   * legacy properties for backwards compatibility.
   */
  private initBottomIconComponent_(): void {
    if (!hasBottomIcon(this)) {
      return;
    }

    const config = this.getBottomIconConfig();

    // Sync with legacy properties for backwards compatibility
    this.bottomIconElementName = config.elementName;
    this.bottomIconLabel = config.label;
    this.bottomIconImg = config.image as unknown as string;
    this.isIconDisabledOnLoad = config.isDisabledOnLoad ?? this.isIconDisabledOnLoad;
    if (config.menuMode) {
      this.menuMode = config.menuMode;
    }
    if (config.order !== undefined) {
      this.bottomIconOrder = config.order;
    }
    if (config.placement) {
      this.iconPlacement = config.placement;
    }
    if (config.utilityGroup) {
      this.utilityGroup = config.utilityGroup;
    }

    this.bottomIconComponent_ = new BottomIconComponent(this.id, config, {
      onClick: () => {
        if ('onBottomIconClick' in this && typeof this.onBottomIconClick === 'function') {
          return this.onBottomIconClick();
        }

        return undefined;
      },
      // No onDeselect: markMenuButtonInactive_() runs onBottomIconDeselect for every plugin, so
      // wiring it here too would call the hook twice when setBottomIconToUnselected() runs.
    });
  }

  protected isSettingsMenuEnabled_ = true;

  /**
   * Adds HTML for the KeepTrackPlugin.
   * @throws {Error} If HTML has already been added.
   */
  addHtml(): void {
    if (this.isHtmlAdded) {
      throw new Error(`${this.id} HTML already added.`);
    }

    this.localizeLabels_();
    this.addBottomAndUtilityIcons_();
    this.addPrimarySideMenu_();

    if (this.sideMenuSecondaryHtml) {
      this.addSecondaryMenu_();
    }

    if (this.downloadIconCb) {
      this.registerDownloadButtonClick_();
    }

    if (this.submitCallback) {
      this.registerSubmitButtonClicked(this.submitCallback);
    }

    this.registerDragOptions_();

    // Capability-based context menus register themselves via ContextMenuComponent.init()
    if (!this.contextMenuComponent_) {
      this.addLegacyContextMenu_();
    }

    this.isHtmlAdded = true;
  }

  /**
   * Add the primary side menu when both its element name and html are defined.
   */
  private addPrimarySideMenu_(): void {
    if (this.sideMenuElementName && this.sideMenuElementHtml) {
      this.addSideMenuWithCloseButton_();
    } else if (this.sideMenuElementName || this.sideMenuElementHtml) {
      throw new Error(`${this.id} side menu element name and html must both be defined.`);
    }
  }

  /**
   * Register click-and-drag resizing for the primary and secondary side menus.
   */
  private registerDragOptions_(): void {
    if (this.dragOptions) {
      this.registerClickAndDragOptions(this.dragOptions);
    }

    if (this.dragOptionsSecondary) {
      this.registerClickAndDragOptionsSecondary(this.dragOptionsSecondary);
    }
  }

  /**
   * Resolve the localized titles and labels used by addHtml().
   */
  private localizeLabels_(): void {
    this.sideMenuSecondaryOptions.leftOffset = typeof this.sideMenuSecondaryOptions.leftOffset === 'number' ? this.sideMenuSecondaryOptions.leftOffset : null;

    this.helpTitle = this.t7eIfFound_(this.nameKey ?? `plugins.${this.id}.title`) ?? this.helpTitle ?? this.sideMenuTitle;
    this.helpBody = this.t7eIfFound_(`plugins.${this.id}.helpBody`) ?? this.helpBody;
    this.sideMenuTitle = this.t7eIfFound_(this.nameKey ?? `plugins.${this.id}.title`) ?? this.sideMenuTitle;
    this.bottomIconLabel = this.t7eIfFound_(this.nameKey ?? `plugins.${this.id}.bottomIconLabel`) ?? this.bottomIconLabel;
  }

  /**
   * Validate the bottom icon definition and add the bottom and/or utility icons.
   */
  private addBottomAndUtilityIcons_(): void {
    this.validateBottomIconDefinition_();

    if (this.bottomIconImg && this.bottomIconElementName && !this.isBottomIconHidden_) {
      if (this.iconPlacement !== IconPlacement.UTILITY_ONLY) {
        this.addBottomIcon(this.bottomIconImg, this.isIconDisabledOnLoad);
      }
      if (this.iconPlacement === IconPlacement.UTILITY_ONLY || this.iconPlacement === IconPlacement.BOTH) {
        this.addUtilityIcon(this.bottomIconImg, this.isIconDisabledOnLoad);
      }
      this.isIconDisabled = this.isIconDisabledOnLoad;
    }
  }

  /**
   * Default the bottom icon element name and throw when the definition is incomplete.
   */
  private validateBottomIconDefinition_(): void {
    if (this.bottomIconLabel) {
      this.bottomIconElementName = this.bottomIconElementName ?? KeepTrackPlugin.defaultBottomIconElementName(this.id, this.bottomIconLabel);
    }

    if (this.bottomIconImg || this.bottomIconElementName || this.bottomIconLabel) {
      if (!this.bottomIconElementName || !this.bottomIconLabel) {
        throw new Error(`${this.id} bottom icon element name, image, and label must all be defined.`);
      }
    }
  }

  /**
   * Add the secondary side menu panel and wire its gear and close buttons.
   */
  private addSecondaryMenu_(): void {
    const secondaryWidthStyle = settingsManager.isMobileModeEnabled ? '' : `width: ${this.sideMenuSecondaryOptions.width.toString()}px;`;

    const sideMenuHtmlWrapped = html`
        <div id="${this.sideMenuElementName}-secondary"
          class="side-menu-parent start-hidden"
          style="z-index: ${this.sideMenuSecondaryOptions.zIndex.toString()};
          ${secondaryWidthStyle}"
        >
          <div id="${this.sideMenuElementName}-secondary-content" class="side-menu-settings" style="padding: 0px 10px;">
            <div class="side-menu-title-bar secondary-title-bar">
              <div class="side-menu-title-left"></div>
              ${this.sideMenuSecondaryTitle ? html`<h5 class="side-menu-title-text secondary-title-text">${this.sideMenuSecondaryTitle}</h5>` : ''}
              <div class="side-menu-title-right">
                <button id="${this.sideMenuElementName}-secondary-close-btn"
                  class="center-align btn btn-ui waves-effect waves-light icon-btn"
                  type="button">
                  <img src="${leftPanelClosePng}" alt="${t7e('Common.close' as TranslationKey)}" class="icon-btn-img" />
                </button>
              </div>
            </div>
            ${this.sideMenuSecondaryHtml}
          </div>
        </div>
      `;

    this.addSideMenu(sideMenuHtmlWrapped);

    this.registerSecondaryMenuButtons_();
  }

  /**
   * Wire the secondary menu gear toggle and close button once the UI is final.
   */
  private registerSecondaryMenuButtons_(): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      getEl(`${this.sideMenuElementName}-secondary-btn`)?.addEventListener('click', () => {
        if (!this.isSettingsMenuEnabled_) {
          errorManagerInstance.debug('Settings menu is disabled');

          return;
        }

        ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
        if (this.isSideMenuSettingsOpen) {
          this.closeSecondaryMenu();
          this.setSecondaryButtonColor_('var(--color-dark-text-accent)');
        } else {
          this.openSecondaryMenu();
          this.setSecondaryButtonColor_('var(--statusDarkNormal)');
        }
      });

      getEl(`${this.sideMenuElementName}-secondary-close-btn`)?.addEventListener('click', () => {
        this.closeSecondaryMenu();
        this.setSecondaryButtonColor_('var(--color-dark-text-accent)');
      });
    });
  }

  /**
   * Tint the secondary menu gear button (when it exists).
   */
  private setSecondaryButtonColor_(color: string): void {
    const settingsButtonElement = getEl(`${this.sideMenuElementName}-secondary-btn`);

    if (settingsButtonElement) {
      settingsButtonElement.style.color = color;
    }
  }

  /**
   * Wire the title-bar download button once the UI is final.
   */
  private registerDownloadButtonClick_(): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      getEl(`${this.sideMenuElementName}-download-btn`)?.addEventListener('click', () => {
        ServiceLocator.getSoundManager()?.play(SoundNames.EXPORT);

        if (this.downloadIconCb) {
          this.downloadIconCb();
        }
      });
    });
  }

  /**
   * Register the legacy (non-composition) right mouse button menu items.
   */
  private addLegacyContextMenu_(): void {
    if ((this.rmbL1Html || this.rmbL2Html) && !this.rmbCallback) {
      throw new Error(`${this.id} right mouse button callback must be defined if right mouse button html is defined.`);
    }

    if (this.isLegacyContextMenuComplete_()) {
      this.registerLegacyContextMenuItems_(this.rmbL1Html, this.rmbL1ElementName, this.rmbL2Html, this.rmbL2ElementName);
    } else if (this.hasAnyLegacyContextMenuField_()) {
      throw new Error(`${this.id} right mouse button level 1 html, element name, level 2 html, and element name must all be defined.`);
    }
  }

  private isLegacyContextMenuComplete_(): boolean {
    return !!(this.rmbL1Html && this.rmbL1ElementName && this.rmbL2Html && this.rmbL2ElementName);
  }

  private hasAnyLegacyContextMenuField_(): boolean {
    return !!(this.rmbL1Html || this.rmbL1ElementName || this.rmbL2Html || this.rmbL2ElementName);
  }

  private registerLegacyContextMenuItems_(level1Html: string, level1ElementName: string, level2Html: string, level2ElementName: string): void {
    ServiceLocator.getInputManager().rmbMenuItems.push({
      elementIdL1: level1ElementName,
      elementIdL2: level2ElementName,
      order: this.rmbMenuOrder,
      isRmbOnEarth: this.isRmbOnEarth,
      isRmbOffEarth: this.isRmbOffEarth,
      isRmbOnSat: this.isRmbOnSat,
    });
    this.addContextMenuLevel1Item(level1Html);
    this.addContextMenuLevel2Item(level2ElementName, level2Html);
  }

  rmbMenuOrder: number = 100;

  /**
   * Whether the context menu opens when earth is clicked
   */
  isRmbOnEarth = false;

  /**
   * Whether the context menu opens when earth is not clicked (space)
   */
  isRmbOffEarth = false;

  /**
   * Whether the context menu opens when a satellite is clicked
   */
  isRmbOnSat = false;

  private addSideMenuWithCloseButton_() {
    if (this.sideMenuElementHtml.includes('side-menu-parent')) {
      // Legacy: plugin provides full wrapper HTML — inject title bar, preserving existing IDs
      const titleBarHtml = this.generateTitleBarHtml_();

      // Extract title from existing h5 if sideMenuTitle isn't set
      if (!this.sideMenuTitle) {
        const titleMatch = this.sideMenuElementHtml.match(/<h5[^>]*class="[^"]*center-align[^"]*"[^>]*>(?<title>[^<]*)<\/h5>/u);

        if (titleMatch?.groups?.title) {
          this.sideMenuTitle = titleMatch.groups.title.trim();
        }
      }

      // Remove the first center-aligned h5 to avoid duplication with title bar
      let modified = this.sideMenuElementHtml.replace(/<h5[^>]*class="[^"]*center-align[^"]*"[^>]*>[^<]*<\/h5>/u, '');

      // Inject title bar after the inner side-menu div opening tag
      // Use (?![-\w]) to match class "side-menu" but NOT "side-menu-parent" etc.
      modified = modified.replace(/(?<openTag><div[^>]*class="[^"]*\bside-menu\b(?![-\w])[^"]*"[^>]*>)/u, `$<openTag>${titleBarHtml}`);

      this.addSideMenu(modified);
    } else {
      // Modern: plugin provides inner content only — wrap with standard wrapper
      const sideMenuHtmlWrapped = this.generateSideMenuHtml_();

      this.addSideMenu(sideMenuHtmlWrapped);
    }

    // Register close button click handler (same pattern as secondary-btn handler)
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      getEl(`${this.sideMenuElementName}-close-btn`)?.addEventListener('click', () => {
        this.hideSideMenus();
      });
      this.showMenuHelpButton_();
    });
  }

  /**
   * Reveals the title-bar help button when this plugin has help and wires it to the same path as
   * Shift+F1, so free users can find the per-menu help without knowing the shortcut.
   */
  private showMenuHelpButton_(): void {
    const btn = getEl(`${this.sideMenuElementName}-help-btn`);

    if (!btn || !this.hasHelp_ || this.helpRole === 'none') {
      return;
    }

    btn.hidden = false;
    btn.addEventListener('click', () => this.showOwnHelp_());
  }

  private generateTitleBarHtml_(): string {
    const downloadIconHtml = this.downloadIconCb
      ? html`
      <button id="${this.sideMenuElementName}-download-btn"
        class="center-align btn btn-ui waves-effect waves-light icon-btn"
        type="button" aria-label="${t7e('Common.download' as TranslationKey)}" title="${t7e('Common.download' as TranslationKey)}">
        <img src="${this.downloadIconSrc}" alt="" aria-hidden="true" class="icon-btn-img" />
      </button>
    `
      : '';
    const isIconUrl = this.secondaryMenuIcon.includes('/') || this.secondaryMenuIcon.includes('data:');
    const secondaryIconSrc = isIconUrl ? this.secondaryMenuIcon : settingsPng;
    const settingsIconHtml = this.sideMenuSecondaryHtml
      ? html`
      <button id="${this.sideMenuElementName}-secondary-btn"
        class="center-align btn btn-ui waves-effect waves-light icon-btn"
        type="button" aria-label="${t7e('pluginDrawer.modeSettings' as TranslationKey)}" title="${t7e('pluginDrawer.modeSettings' as TranslationKey)}">
        <img src="${secondaryIconSrc}" alt="" aria-hidden="true" class="icon-btn-img" />
      </button>`
      : '';
    // Hidden until uiManagerFinal confirms the plugin has help (see showMenuHelpButton_).
    const helpIconHtml = html`
      <button id="${this.sideMenuElementName}-help-btn"
        class="center-align btn btn-ui waves-effect waves-light icon-btn side-menu-help-btn"
        type="button" hidden
        aria-label="${t7e('Common.menuHelp' as TranslationKey)}"
        kt-tooltip="${t7e('Common.menuHelp' as TranslationKey)}">
        <img src="${helpPng}" alt="" aria-hidden="true" class="icon-btn-img" />
      </button>`;
    const closeIconHtml = html`
      <button id="${this.sideMenuElementName}-close-btn"
        class="center-align btn btn-ui waves-effect waves-light icon-btn"
        type="button" aria-label="${t7e('Common.close' as TranslationKey)}" title="${t7e('Common.close' as TranslationKey)}">
        <img src="${leftPanelClosePng}" alt="" aria-hidden="true" class="icon-btn-img" />
      </button>`;

    return html`
      <div class="side-menu-title-bar">
        <div class="side-menu-title-left"></div>
        <h5 class="side-menu-title-text">${this.sideMenuTitle ?? ''}</h5>
        <div class="side-menu-title-right">
          ${downloadIconHtml}
          ${settingsIconHtml}
          ${helpIconHtml}
          ${closeIconHtml}
        </div>
      </div>`;
  }

  private generateSideMenuHtml_() {
    const widthStyle = settingsManager.isMobileModeEnabled ? '' : `width: ${this.sideMenuSecondaryOptions.width.toString()}px !important;`;

    return html`
          <div id="${this.sideMenuElementName}" class="side-menu-parent start-hidden"
            style="z-index: 5; ${widthStyle}">
            <div id="${this.sideMenuElementName}-content" class="side-menu">
              ${this.generateTitleBarHtml_()}
              ${this.sideMenuElementHtml}
            </div>
          </div>`;
  }

  /**
   * Adds the JS for the KeepTrackPlugin.
   * @throws {Error} If the JS has already been added.
   */
  addJs(): void {
    if (this.isJsAdded) {
      throw new Error(`${this.id} JS already added.`);
    }

    this.registerBottomIconHandlers_();

    if (this.rmbCallback) {
      this.registerRmbCallback(this.rmbCallback);
    }

    this.registerMenuModeHandlers_();

    if (this.requiresInternet) {
      this.registerConnectivityHandlers_();
    }

    this.isJsAdded = true;
  }

  /**
   * Register the bottom icon click handler and the side menu hide handlers.
   */
  private registerBottomIconHandlers_(): void {
    if (this.bottomIconElementName && !this.isBottomIconHidden_) {
      if (this.bottomIconCallback) {
        this.registerBottomMenuClicked(this.bottomIconCallback);
      } else {
        this.registerBottomMenuClicked();
      }
    }

    if (this.sideMenuElementName && !this.isBottomIconHidden_) {
      this.registerHideSideMenu(this.bottomIconElementName, this.closeSideMenu.bind(this));
    }

    if (this.sideMenuSecondaryHtml && !this.isBottomIconHidden_) {
      this.registerHideSideMenu(this.bottomIconElementName, this.closeSecondaryMenu.bind(this));
    }
  }

  /**
   * Register the menu mode handler and record this icon in the registered menus.
   */
  private registerMenuModeHandlers_(): void {
    if (this.bottomIconElementName && !this.isBottomIconHidden_ && this.iconPlacement !== IconPlacement.UTILITY_ONLY) {
      this.registerMenuMode();
      this.menuMode.forEach((menuMode) => {
        KeepTrackPlugin.registeredMenus[menuMode].push(this.bottomIconElementName);
      });
    }
  }

  static readonly registeredMenus = {
    [MenuMode.CATALOG]: [] as string[],
    [MenuMode.SENSORS]: [] as string[],
    [MenuMode.EVENTS]: [] as string[],
    [MenuMode.CREATE]: [] as string[],
    [MenuMode.ANALYSIS]: [] as string[],
    [MenuMode.CONJUNCTIONS]: [] as string[],
    [MenuMode.DISPLAY]: [] as string[],
    [MenuMode.TOOLS]: [] as string[],
    [MenuMode.SETTINGS]: [] as string[],
    [MenuMode.EXPERIMENTAL]: [] as string[],
    [MenuMode.ALL]: [] as string[],
  };

  static hideUnusedMenuModes(): void {
    for (const menuMode in Object.keys(KeepTrackPlugin.registeredMenus)) {
      if (Object.hasOwn(KeepTrackPlugin.registeredMenus, menuMode)) {
        const menuElements = KeepTrackPlugin.registeredMenus[menuMode];

        if (menuElements.length === 0) {
          KeepTrackPlugin.hideMenuForMode_(parseInt(menuMode));
        }
      }
    }
  }

  /**
   * Hide the bottom menu belonging to a menu mode (modes without a menu are ignored).
   */
  private static hideMenuForMode_(menuMode: number): void {
    const menuIds = {
      [MenuMode.CATALOG]: BOTTOM_MENU_IDS.catalogMenuId,
      [MenuMode.SENSORS]: BOTTOM_MENU_IDS.sensorsMenuId,
      [MenuMode.EVENTS]: BOTTOM_MENU_IDS.eventsMenuId,
      [MenuMode.CREATE]: BOTTOM_MENU_IDS.createMenuId,
      [MenuMode.ANALYSIS]: BOTTOM_MENU_IDS.analysisMenuId,
      [MenuMode.CONJUNCTIONS]: BOTTOM_MENU_IDS.conjunctionsMenuId,
      [MenuMode.DISPLAY]: BOTTOM_MENU_IDS.displayMenuId,
      [MenuMode.TOOLS]: BOTTOM_MENU_IDS.toolsMenuId,
      [MenuMode.SETTINGS]: BOTTOM_MENU_IDS.settingsMenuId,
      [MenuMode.EXPERIMENTAL]: BOTTOM_MENU_IDS.experimentalMenuId,
    };

    if (Object.hasOwn(menuIds, menuMode)) {
      hideEl(menuIds[menuMode]);
    }
  }

  registerMenuMode(): void {
    EventBus.getInstance().on(EventBusEvent.bottomMenuModeChange, (): void => {
      this.hideBottomIcon();
      if (this.menuMode.includes(settingsManager.activeMenuMode) && !this.isOfflineDisabled_) {
        this.showBottomIcon();
      }
    });
  }

  showBottomIcon(): void {
    if (!this.bottomIconImg) {
      return;
    }

    const bottomIconElement = getEl(this.bottomIconElementName);

    if (bottomIconElement) {
      bottomIconElement.style.display = 'block';
    }
  }

  hideBottomIcon(): void {
    if (!this.bottomIconImg) {
      return;
    }

    const bottomIconElement = getEl(this.bottomIconElementName);

    if (bottomIconElement) {
      bottomIconElement.style.display = 'none';
    }
  }

  registerRmbCallback(callback: (targetId: string, clickedSatId?: number) => void): void {
    EventBus.getInstance().on(EventBusEvent.rmbMenuActions, callback);
  }

  addContextMenuLevel1Item(html: string): void {
    EventBus.getInstance().on(EventBusEvent.rightBtnMenuAdd, () => {
      const item = document.createElement('div');

      item.innerHTML = html;

      // Trim empty child nodes
      item.childNodes.forEach((child) => {
        if (child.nodeType === 3 && child.textContent?.trim() === '') {
          item.removeChild(child);
        }
      });

      const lastChild = item.lastChild;

      // Replace outer element with first child
      if (lastChild) {
        getEl(KeepTrackPlugin.rmbMenuL1ContainerId)?.appendChild(lastChild);
      }
    });
  }

  addContextMenuLevel2Item(elementId: string, html: string): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      const item = document.createElement('div');

      item.id = elementId;
      item.className = 'right-btn-menu';
      item.innerHTML = html;
      getEl(KeepTrackPlugin.rmbMenuL2ContainerId)?.appendChild(item);
    });
  }

  /**
   * Registers a callback function to add the bottom icon element to the bottom menu.
   * @param icon The icon to add to the bottom menu.
   */
  addBottomIcon(icon: string, isDisabled = false): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      const button = document.createElement('div');

      button.id = this.bottomIconElementName;
      // embed an order id to allow for sorting
      button.dataset.order = this.bottomIconOrder?.toString() ?? KeepTrackPlugin.MAX_BOTTOM_ICON_ORDER.toString();
      button.classList.add('bmenu-item');
      if (isDisabled) {
        button.classList.add('bmenu-item-disabled');
      }
      if (isPluginLoginRequired(this)) {
        button.dataset.proGated = '';
        if (!settingsManager.isDisableLoginGate) {
          button.classList.add('bmenu-item-pro');
        }
      }

      button.innerHTML = `
          <div class="bmenu-item-inner">
            <img
              alt="${this.id}"
              src=""
              delayedsrc="${icon}"
            />
          </div>
          <span class="bmenu-title">${this.bottomIconLabel}</span>
          `;
      if (getPluginShortcutText(this.id)) {
        bindShortcutTooltip(button, this.bottomIconLabel, this.id);
      }
      getEl(KeepTrackPlugin.bottomIconsContainerId)?.appendChild(button);
    });
  }

  static readonly utilityPanelContainerId = 'bottom-icons-utility';
  static readonly utilityCameraContainerId = 'utility-camera-icons';
  static readonly utilityLayerContainerId = 'utility-layer-icons';
  static readonly utilitySettingsContainerId = 'utility-settings-icons';

  /**
   * Adds a utility panel icon for this plugin.
   * The icon uses the same click flow as the bottom icon (emits bottomMenuClick).
   */
  addUtilityIcon(icon: string, isDisabled = false): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      // In drawer mode the PluginDrawer creates its own utility icons with this ID
      if (document.body.classList.contains('drawer-mode')) {
        return;
      }

      const item = this.createUtilityIconItem_(icon, isDisabled);

      const containerId = this.getUtilityContainerId_();
      const container = getEl(containerId) ?? getEl(KeepTrackPlugin.utilityPanelContainerId);

      container?.appendChild(item);
    });
  }

  /**
   * Build the utility panel icon element for this plugin, with its click handler attached.
   */
  private createUtilityIconItem_(icon: string, isDisabled: boolean): HTMLDivElement {
    const item = document.createElement('div');

    item.id = `${this.id}-utility-icon`;
    item.dataset.order = this.bottomIconOrder?.toString() ?? '100';
    item.classList.add('bmenu-filter-item');
    if (isDisabled) {
      item.classList.add('bmenu-item-disabled');
    }
    if (isPluginLoginRequired(this)) {
      item.dataset.proGated = '';
      if (!settingsManager.isDisableLoginGate) {
        item.classList.add('bmenu-item-pro');
      }
    }

    item.innerHTML = `
          <div class="bmenu-filter-item-inner">
            <img
              alt="${this.id}"
              src=""
              delayedsrc="${icon}"
              kt-tooltip="${this.bottomIconLabel}"
            />
          </div>
        `;
    item.addEventListener('click', () => {
      if (item.classList.contains(KeepTrackPlugin.iconDisabledClassString)) {
        shake(item);
        // Explain why, like the drawer footer does (explainDisabledUtilityIcon). Only toasts;
        // the action never runs from here.
        this.explainDisabledIcon();

        return;
      }
      ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
      EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, this.bottomIconElementName);
    });

    return item;
  }

  /**
   * The utility panel container id for this plugin's utility group.
   */
  private getUtilityContainerId_(): string {
    if (this.utilityGroup === UtilityGroup.CAMERA_MODE) {
      return KeepTrackPlugin.utilityCameraContainerId;
    }
    if (this.utilityGroup === UtilityGroup.SETTINGS_TOGGLE) {
      return KeepTrackPlugin.utilitySettingsContainerId;
    }

    return KeepTrackPlugin.utilityLayerContainerId;
  }

  shakeBottomIcon(): void {
    if (this.iconPlacement === IconPlacement.UTILITY_ONLY) {
      shake(getEl(`${this.id}-utility-icon`, true));
    } else {
      shake(getEl(this.bottomIconElementName));
    }
  }

  /** Toggles a class only when the element does not already have that state, so redundant calls never invalidate style. */
  private static setIconClass_(el: HTMLElement | null, className: string, isOn: boolean): void {
    if (el && el.classList.contains(className) !== isOn) {
      el.classList.toggle(className, isOn);
    }
  }

  setBottomIconToSelected(): void {
    if (this.isMenuButtonActive) {
      return;
    }
    this.isMenuButtonActive = true;
    this.bottomIconComponent_?.select();
    KeepTrackPlugin.setIconClass_(getEl(this.bottomIconElementName, true), 'bmenu-item-selected', true);
    KeepTrackPlugin.setIconClass_(getEl(`${this.id}-utility-icon`, true), 'bmenu-item-selected', true);
  }

  setBottomIconToUnselected(isHideSideMenus = true): void {
    if (!this.isMenuButtonActive) {
      return;
    }
    this.markMenuButtonInactive_();
    this.bottomIconComponent_?.deselect(false);
    if (this.onSetBottomIconToUnselected) {
      this.onSetBottomIconToUnselected();
    }
    if (isHideSideMenus) {
      EventBus.getInstance().emit(EventBusEvent.hideSideMenus);
    }
    KeepTrackPlugin.setIconClass_(getEl(this.bottomIconElementName, true), 'bmenu-item-selected', false);
    KeepTrackPlugin.setIconClass_(getEl(`${this.id}-utility-icon`, true), 'bmenu-item-selected', false);
  }

  /**
   * Disables the icon when the satellite or sensor it needs goes away. Only a plugin with its own
   * side menu closes menus here: a camera-mode or toggle icon (Satellite ECI View, ...) losing its
   * selection must not close another plugin's open menu, e.g. the Countries menu after a pick
   * deselects the satellite.
   */
  private disableForMissingSelection_(): void {
    const isHideSideMenus = Boolean(this.sideMenuElementName) || this.isForceHideSideMenus;

    this.setBottomIconToDisabled(isHideSideMenus);
    this.setBottomIconToUnselected(isHideSideMenus);
  }

  /**
   * Whether the current satellite selection can be used by this plugin. Only consulted when
   * isRequireSatelliteSelected is set; override to reject selections the plugin cannot handle
   * (e.g. an OEM object that has no TLE).
   */
  protected isSelectionSupported_(_obj: BaseObject): boolean {
    return true;
  }

  /**
   * Why this plugin's icon is disabled, for gates other than the sensor/satellite
   * selection (e.g. "Add satellites to the watchlist first"). Override it in a
   * plugin that disables its own icon; null means no explanation.
   */
  getDisabledReason(): string | null {
    return null;
  }

  /**
   * Explain a click on the disabled icon without running the action: the
   * missing sensor first, then the missing satellite, then the plugin's own
   * getDisabledReason(). Shared by the drawer item, the drawer footer and the
   * utility panel icon.
   * @returns true when a message was shown.
   */
  explainDisabledIcon(): boolean {
    if (this.isRequireSensorSelected && !this.verifySensorSelected()) {
      return true;
    }

    if (this.isRequireSatelliteSelected && !this.verifySatelliteSelected()) {
      return true;
    }

    return this.explainDisabledReason();
  }

  /**
   * Toasts getDisabledReason() when the plugin has one.
   * @returns true when a message was shown.
   */
  explainDisabledReason(): boolean {
    const reason = this.getDisabledReason();

    if (!reason) {
      return false;
    }

    ServiceLocator.getUiManager().toast(reason, ToastMsgType.caution);

    return true;
  }

  setBottomIconToDisabled(isHideSideMenus = true): void {
    if (this.isIconDisabled) {
      return;
    }
    this.setBottomIconToUnselected(isHideSideMenus);
    this.isIconDisabled = true;
    this.bottomIconComponent_?.disable(false);
    KeepTrackPlugin.setIconClass_(getEl(this.bottomIconElementName, true), 'bmenu-item-disabled', true);
    KeepTrackPlugin.setIconClass_(getEl(`${this.id}-utility-icon`, true), 'bmenu-item-disabled', true);
    this.syncUtilityIconReason_(true);
  }

  setBottomIconToEnabled(): void {
    if (!this.isIconDisabled) {
      return;
    }
    this.isIconDisabled = false;
    this.bottomIconComponent_?.enable();
    KeepTrackPlugin.setIconClass_(getEl(this.bottomIconElementName, true), 'bmenu-item-disabled', false);
    KeepTrackPlugin.setIconClass_(getEl(`${this.id}-utility-icon`, true), 'bmenu-item-disabled', false);
    this.syncUtilityIconReason_(false);
  }

  /**
   * Keep the drawer footer copy's aria-disabled, tooltip and aria-label in step with the icon state. Utility-only
   * plugins have no bottom icon element for the drawer's observer to follow, so the plugin updates its footer icon
   * directly. The plain label lives in data-drawer-label (set by the drawer).
   */
  private syncUtilityIconReason_(isDisabled: boolean): void {
    const el = getEl(`${this.id}-utility-icon`, true);

    if (!el) {
      return;
    }
    el.setAttribute('aria-disabled', String(isDisabled));
    const baseLabel = el.dataset.drawerLabel;

    if (!baseLabel) {
      return;
    }
    const reason = isDisabled ? this.silentDisabledReason_() : '';
    const text = reason ? `${baseLabel}: ${reason}` : baseLabel;

    el.setAttribute('kt-tooltip', text);
    el.setAttribute('aria-label', text);
  }

  /** The reason explainDisabledIcon() would give, without showing a toast. */
  private silentDisabledReason_(): string {
    if (this.isRequireSensorSelected && !ServiceLocator.getSensorManager()?.isSensorSelected()) {
      return t7e('pluginDrawer.reasonSelectSensor' as TranslationKey);
    }
    if (this.isRequireSatelliteSelected && !this.verifySatelliteSelected(false)) {
      return t7e('pluginDrawer.reasonSelectSatellite' as TranslationKey);
    }

    return this.getDisabledReason() ?? '';
  }

  /**
   * Returns the translated string if the key exists in locale data,
   * or null if t7e returned the raw key (meaning no translation found).
   */
  /**
   * Default bottom icon id: a slug of the plugin's ENGLISH label, so the id (telemetry
   * content_id, drawer favorites) is the same in every language. Falls back to `label` when the
   * plugin has no `plugins.<id>.bottomIconLabel` key. Ids saved under the old localized slug are
   * mapped by `migrateLegacyBottomIconId`.
   */
  static defaultBottomIconElementName(id: string, label: string): string {
    const key = `plugins.${id}.bottomIconLabel`;
    const english = t7e(key as TranslationKey, { lng: 'en' });

    return bottomIconSlug(english && english !== key ? english : label);
  }

  private t7eIfFound_(key: string): string | null {
    const result = t7e(key as TranslationKey);

    return result === key ? null : result;
  }

  private registerConnectivityHandlers_(): void {
    // Check initial state after icons are in the DOM
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, (): void => {
      if (!navigator.onLine || settingsManager.offlineMode) {
        this.setBottomIconToDisabledForOffline_();
      }
    });

    // React to runtime connectivity changes
    EventBus.getInstance().on(EventBusEvent.connectivityChange, (isOnline: boolean): void => {
      if (isOnline) {
        this.setBottomIconToEnabledForOnline_();
      } else {
        this.setBottomIconToDisabledForOffline_();
      }
    });
  }

  private setBottomIconToDisabledForOffline_(): void {
    this.isOfflineDisabled_ = true;

    if (settingsManager.offlineIconBehavior === OfflineIconBehavior.HIDE) {
      if (this.isMenuButtonActive) {
        this.hideSideMenus();
      }
      this.hideBottomIcon();
    } else {
      this.setBottomIconToDisabled();
    }
  }

  /**
   * Re-enables the bottom icon when the plugin comes back online.
   *
   * Checks various conditions before re-enabling:
   * - If a sensor selection is required, verifies that a sensor is currently selected
   * - If a satellite selection is required, verifies that a satellite is currently selected
   *
   * Once prerequisites are met, the icon visibility depends on the offline icon behavior setting:
   * - If set to HIDE: Only shows the icon if it's relevant to the current menu mode
   * - Otherwise: Fully enables the icon
   *
   * @private
   */
  private setBottomIconToEnabledForOnline_(): void {
    this.isOfflineDisabled_ = false;

    // Don't re-enable if other conditions still block this icon
    if (this.isRequireSensorSelected && !ServiceLocator.getSensorManager().isSensorSelected()) {
      return;
    }
    if (this.isRequireSatelliteSelected && this.isSatelliteSelectionBlocking_()) {
      return;
    }

    if (settingsManager.offlineIconBehavior === OfflineIconBehavior.HIDE) {
      // Only show if this icon should be visible in the current menu mode
      if (this.menuMode.includes(settingsManager.activeMenuMode)) {
        this.showBottomIcon();
      }
    } else {
      this.setBottomIconToEnabled();
    }
  }

  /**
   * True when no satellite is selected, or the selection is unsupported by this plugin.
   */
  private isSatelliteSelectionBlocking_(): boolean {
    if (FocusTarget.getInstance().primaryId === -1) {
      return true;
    }

    // An unsupported selection (e.g. an OEM object for a TLE-only plugin) keeps the icon disabled
    const selectedObj = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);

    return !!selectedObj && !this.isSelectionSupported_(selectedObj);
  }

  /**
   * Requires the user to select a sensor before opening their bottom menu.
   */
  isRequireSensorSelected = false;

  verifySensorSelected(isMakeToast = true): boolean {
    if (!ServiceLocator.getSensorManager().isSensorSelected()) {
      if (isMakeToast) {
        errorManagerInstance.warnToast(t7e('errorMsgs.SelectSensorFirst'));
        this.shakeBottomIcon();
      }

      return false;
    }

    return true;
  }

  /**
   * Requires the user to select a satellite before opening their bottom menu.
   */
  isRequireSatelliteSelected = false;

  verifySatelliteSelected(isMakeToast = true): boolean {
    /*
     * const searchDom = getEl('search', true);
     * if (!selectSatManagerInstance || (selectSatManagerInstance?.selectedSat === -1 && (!searchDom || (<HTMLInputElement>searchDom).value === ''))) {
     */
    if (FocusTarget.getInstance().primaryId === -1) {
      if (isMakeToast) {
        errorManagerInstance.warnToast(t7e('errorMsgs.SelectSatelliteFirst'));
        this.shakeBottomIcon();
      }

      return false;
    }

    return true;
  }

  addSideMenu(sideMenuHtml: string): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      getEl(KeepTrackPlugin.sideMenuContainerId)?.insertAdjacentHTML('beforeend', sideMenuHtml);
    });
  }

  /**
   * Registers a callback function to show the side menu and select the bottom icon element.
   * @param callback The callback function to run when the bottom icon is clicked. This is run
   * even if the bottom icon is disabled.
   */
  registerBottomMenuClicked(
    callback: () => void = () => {
      // Do Nothing
    }
  ) {
    this.registerSelectionRequirementHandlers_();

    EventBus.getInstance().on(EventBusEvent.bottomMenuClick, (iconName: string): void => {
      if (iconName === this.bottomIconElementName) {
        this.handleOwnBottomIconClick_(callback);
      }
    });
  }

  /**
   * Disable or enable the bottom icon as the sensor/satellite selection changes, for plugins that need one.
   */
  private registerSelectionRequirementHandlers_(): void {
    this.registerSensorAndSatelliteRequirementHandler_();
    this.registerSatelliteOnlyRequirementHandler_();
    this.registerSensorOnlyRequirementHandler_();
  }

  private registerSensorAndSatelliteRequirementHandler_(): void {
    if (this.isRequireSensorSelected && this.isRequireSatelliteSelected) {
      EventBus.getInstance().on(EventBusEvent.selectSatData, (obj: BaseObject): void => {
        if (!obj?.isSatellite() || !ServiceLocator.getSensorManager().isSensorSelected()) {
          this.disableForMissingSelection_();
        } else if (!this.isOfflineDisabled_) {
          this.setBottomIconToEnabled();
        }
      });
    }
  }

  private registerSatelliteOnlyRequirementHandler_(): void {
    if (this.isRequireSatelliteSelected && !this.isRequireSensorSelected) {
      EventBus.getInstance().on(EventBusEvent.selectSatData, (obj: BaseObject): void => {
        if (!obj || !this.isSelectionSupported_(obj)) {
          this.disableForMissingSelection_();
        } else if (!this.isOfflineDisabled_) {
          this.setBottomIconToEnabled();
        }
      });
    }
  }

  private registerSensorOnlyRequirementHandler_(): void {
    if (this.isRequireSensorSelected && !this.isRequireSatelliteSelected) {
      EventBus.getInstance().on(EventBusEvent.setSensor, (sensor, sensorId): void => {
        if (!sensor && !sensorId) {
          this.disableForMissingSelection_();
        } else if (!this.isOfflineDisabled_) {
          this.setBottomIconToEnabled();
        }
      });
    }
  }

  /**
   * Handle a bottomMenuClick event addressed to this plugin's icon.
   */
  private handleOwnBottomIconClick_(callback: () => void): void {
    if (this.isMenuButtonActive) {
      if (this.sideMenuElementName || this.isForceHideSideMenus) {
        this.hideSideMenus();
      }
      this.markMenuButtonInactive_();
      getEl(this.bottomIconElementName, true)?.classList.remove(KeepTrackPlugin.iconSelectedClassString);
      getEl(`${this.id}-utility-icon`, true)?.classList.remove(KeepTrackPlugin.iconSelectedClassString);
    } else if (!this.activateFromBottomIconClick_()) {
      return;
    }

    // If a callback is defined, call it even if the icon is disabled
    if (callback) {
      // eslint-disable-next-line callback-return
      callback();
    }
  }

  /**
   * Run the activation checks and select the icon. Returns false when a check rejects the click
   * (login gate or missing sensor/satellite), in which case the click callback must not run.
   */
  private activateFromBottomIconClick_(): boolean {
    // Check login gate before any other activation logic
    if (isPluginLoginRequired(this) && !this.isGateOpen()) {
      this.rejectLoginGate_();

      return false;
    }

    // Verify that the user has selected a sensor and/or satellite if required
    if (!this.verifyRequiredSelections_()) {
      return false;
    }

    // If the icon is disabled, skip automatically selecting it
    if (!this.isIconDisabled) {
      this.selectBottomIconAndOpenMenu_();
    }

    return true;
  }

  /**
   * Login gate check for entry points that bypass the bottom icon (keyboard shortcut redirects, palette commands of another plugin).
   * Returns true when the plugin may be used; otherwise warns, shakes the icon and opens the login modal, as a click on the icon does.
   */
  enforceLoginGate(): boolean {
    if (this.isLoginRequired && !this.isLoginGateValid_()) {
      this.rejectLoginGate_();

      return false;
    }

    return true;
  }

  private rejectLoginGate_(): void {
    errorManagerInstance.warn(t7e('errorMsgs.LoginRequired' as TranslationKey) ?? 'This feature requires login. Please sign in to continue.', true);
    this.shakeBottomIcon();
    KeepTrackPlugin.requestSignIn();
  }

  private verifyRequiredSelections_(): boolean {
    if (this.isRequireSensorSelected && !this.verifySensorSelected()) {
      return false;
    }

    return !(this.isRequireSatelliteSelected && !this.verifySatelliteSelected());
  }

  /**
   * Open the side menu (or close the others) and show the bottom icon as selected.
   */
  private selectBottomIconAndOpenMenu_(): void {
    // Show the side menu if it exists
    if (this.sideMenuElementName) {
      this.openSideMenu();
    } else if (this.isForceHideSideMenus) {
      // A plugin without its own side menu (e.g. one that opens a colorbox overlay) still closes
      // whatever side menu is open, before it marks itself active so it is not closed in turn.
      this.hideSideMenus();
    }

    // Show the bottom icon as selected
    this.isMenuButtonActive = true;
    getEl(this.bottomIconElementName, true)?.classList.add(KeepTrackPlugin.iconSelectedClassString);
    getEl(`${this.id}-utility-icon`, true)?.classList.add(KeepTrackPlugin.iconSelectedClassString);
  }

  bottomMenuClicked() {
    if (!this.isSettingsMenuEnabled_) {
      return;
    }
    ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
    EventBus.getInstance().emit(EventBusEvent.bottomMenuClick, this.bottomIconElementName);
  }

  protected static genH5Title_(title: string): string {
    return html`
      <div class="divider flow5out"></div>
        <h5 class="center-align side-menu-row-header">${title}</h5>
      <div class="divider flow5out"></div>
    `;
  }

  hideSideMenus(): void {
    if (settingsManager.isMobileModeEnabled) {
      ServiceLocator.getUiManager().searchManager.closeSearch();
    }
    ServiceLocator.getUiManager().hideSideMenus();
    this.markMenuButtonInactive_();
  }

  /**
   * Clears `isMenuButtonActive` and, on the active -> inactive transition, runs
   * `onBottomIconDeselect()`. This is the only caller of that hook, for legacy
   * (`bottomIcon*` field) and composition plugins alike, so it runs once per close
   * whichever path closed the menu: icon toggle, the close button or another plugin
   * opening (both via hideSideMenus), or setBottomIconToUnselected. The flag is
   * cleared before the hook runs, so a hook that hides menus again cannot re-enter.
   */
  private markMenuButtonInactive_(): void {
    const wasActive = this.isMenuButtonActive;

    this.isMenuButtonActive = false;

    if (wasActive && 'onBottomIconDeselect' in this && typeof this.onBottomIconDeselect === 'function') {
      this.onBottomIconDeselect();
    }
  }

  openSideMenu() {
    this.hideSideMenus();
    slideInRight(getEl(this.sideMenuElementName), 300);

    if (this.isRenderPausedOnOpen) {
      getActiveEngine()?.pause();
    }

    // Every open path (bottom icon, palette, shortcut, direct calls) ends here, legacy and
    // getSideMenuConfig plugins alike, so this is the one place onSideMenuOpen fires.
    if ('onSideMenuOpen' in this && typeof this.onSideMenuOpen === 'function') {
      this.onSideMenuOpen();
    }
  }

  openSecondaryMenu() {
    const secondaryMenuElement = getEl(`${this.sideMenuElementName}-secondary`);
    const sideMenuElement = getEl(this.sideMenuElementName);

    if (secondaryMenuElement) {
      this.isSideMenuSettingsOpen = true;
      let leftPos: number;

      if (this.sideMenuSecondaryOptions.leftOffset !== null && typeof this.sideMenuSecondaryOptions.leftOffset === 'number') {
        leftPos = this.sideMenuSecondaryOptions.leftOffset;
      } else {
        leftPos = sideMenuElement?.getBoundingClientRect().right ?? 0;
      }
      secondaryMenuElement.style.left = `${leftPos}px`;
      // Constrain width so the right edge doesn't exceed the viewport
      secondaryMenuElement.style.maxWidth = `${window.innerWidth - leftPos}px`;
      slideInRight(secondaryMenuElement, 300);
      // The gear opens this panel for legacy and getSecondaryMenuConfig plugins alike. Call the
      // hook here, or plugins that sync their form or layout in onSecondaryMenuOpen never see it open.
      if ('onSecondaryMenuOpen' in this && typeof this.onSecondaryMenuOpen === 'function') {
        this.onSecondaryMenuOpen();
      }
    }
  }

  closeSideMenu() {
    const settingsMenuElement = getEl(`${this.sideMenuElementName}`);

    slideOutLeft(settingsMenuElement, 300);
  }

  closeSecondaryMenu() {
    this.isSideMenuSettingsOpen = false;
    const secondaryButtonElement = getEl(`${this.sideMenuElementName}-secondary-btn`);

    if (secondaryButtonElement) {
      secondaryButtonElement.style.color = 'var(--color-dark-text-accent)';
    }
    /*
     * Match closeSideMenu's 300ms duration so the primary and secondary panels slide
     * out together. A longer duration here made the secondary lag and linger after the
     * primary had vanished, leaving an awkward gap. The -300 offset stays because the
     * secondary sits to the right of the primary and needs the extra travel to clear.
     */
    slideOutLeft(getEl(`${this.sideMenuElementName}-secondary`), 300, null, -300);
    if ('onSecondaryMenuClose' in this && typeof this.onSecondaryMenuClose === 'function') {
      this.onSecondaryMenuClose();
    }
  }

  registerSubmitButtonClicked(callback: (() => void) | null = null) {
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      const form = getEl(`${this.sideMenuElementName}-form`);

      if (form) {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (callback) {
            // eslint-disable-next-line callback-return
            callback();
          }
          // Usage signal for telemetry: a form submit means the tool was actually
          // run, not just opened (bottomMenuClick only covers the open).
          this.scope_.reportFormSubmitted();
        });
      } else {
        throw new Error(`Form not found for ${this.sideMenuElementName}`);
      }
    });
  }

  registerClickAndDragOptions(opts: ClickDragOptions = {} as ClickDragOptions): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      // Skip drag-to-resize on mobile — side menus are forced to full-screen width
      if (settingsManager.isMobileModeEnabled) {
        return;
      }

      if (this.sideMenuSecondaryHtml) {
        opts.attachedElement = getEl(`${this.sideMenuElementName}-secondary`);
      }
      if (this.sideMenuSecondaryOptions.leftOffset) {
        opts.leftOffset = this.sideMenuSecondaryOptions.leftOffset;
      }
      clickAndDragWidth(getEl(this.sideMenuElementName), opts);
    });
  }

  registerClickAndDragOptionsSecondary(opts: ClickDragOptions = {} as ClickDragOptions): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      // Skip drag-to-resize on mobile — side menus are forced to full-screen width
      if (settingsManager.isMobileModeEnabled) {
        return;
      }

      const edgeEl = clickAndDragWidth(getEl(`${this.sideMenuElementName}-secondary`), opts);

      if (edgeEl) {
        edgeEl.style.top = '0px';
        edgeEl.style.position = 'absolute';
      }
    });
  }

  /**
   * Whether this plugin should answer a help request (Shift+F1). Exactly one plugin (or none)
   * answers; see the help resolution (the single plugin whose menu or view is active).
   */
  protected isHelpTarget_(): boolean {
    return resolveHelpTarget_() === this;
  }

  /**
   * Registers a callback function to show help text when the help menu button is clicked.
   * @param helpTitle The title of the help text to show.
   * @param helpText The help text to show.
   */
  registerHelp(helpTitle: string, helpText: string) {
    this.hasHelp_ = true;
    this.helpPayload_ = { title: helpTitle, text: helpText };
    EventBus.getInstance().on(EventBusEvent.onHelpMenuClick, (): boolean => {
      if (this.isHelpTarget_()) {
        adviceManagerInstance.showAdvice(helpTitle, helpText);
        EventBus.getInstance().emit(EventBusEvent.helpMenuShown, this.id);

        return true;
      }

      return false;
    });
  }

  /**
   * Registers a callback function to hide the side menu and deselect the bottom icon element.
   * @param bottomIconElementName The name of the bottom icon element to deselect.
   * @param slideCb The callback function to run when the side menu is hidden.
   */
  registerHideSideMenu(bottomIconElementName: string, slideCb: () => void): void {
    EventBus.getInstance().on(EventBusEvent.hideSideMenus, (): void => {
      if (this.isRenderPausedOnOpen && this.isMenuButtonActive) {
        getActiveEngine()?.resume();
      }
      slideCb();
      getEl(bottomIconElementName)?.classList.remove(KeepTrackPlugin.iconSelectedClassString);
      this.markMenuButtonInactive_();
    });
  }
}
