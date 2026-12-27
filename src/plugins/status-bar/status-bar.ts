import {
  CameraType,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  getCapabilityEntries,
  type ICommandPaletteCommand,
  type IStatusBarItem,
  type IStatusBarItemHandle,
  KeepTrackPlugin,
  keepTrackApi,
  type StatusBarTone,
  settingsManager,
  t7e,
} from '@keeptrack/plugin-api';
import { PersistenceManager, registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';
import { eci2lla } from 'ootk';
import './status-bar.css';
import { getCatalog, getEarthScreenPoint } from '@keeptrack/plugin-api';

/** Shorthand for this plugin's locale keys. */
const l = (key: string): string => t7e(`plugins.StatusBar.${key}` as Parameters<typeof t7e>[0]);

/** Camera types whose view is the 3D globe, where the pick ray through the cursor meets the Earth. */
const GLOBE_CAMERA_TYPES: ReadonlySet<CameraType> = new Set([CameraType.FIXED_TO_EARTH, CameraType.FIXED_TO_SAT_ECI, CameraType.FIXED_TO_SAT_LVLH]);

/** Body class while the bar is shown; CSS uses it to lift bottom-anchored UI above the bar. */
export const STATUS_BAR_BODY_CLASS = 'kt-status-bar-on';
const PHONE_QUERY = '(max-width: 639px)';

interface RegisteredItem_ {
  config: IStatusBarItem;
  handle: StatusBarItemHandle_;
}

/** One rendered item. Setters write the DOM only when the value changes. */
class StatusBarItemHandle_ implements IStatusBarItemHandle {
  readonly id: string;
  readonly el: HTMLElement;
  private text_ = '';
  private tooltip_ = '';
  private tone_: StatusBarTone = 'default';
  private isUserHidden_ = false;

  constructor(config: IStatusBarItem) {
    this.id = config.id;
    const el = document.createElement(config.onClick ? 'button' : 'span');

    el.className = 'kt-status-bar-item';
    el.dataset.itemId = config.id;
    if (config.onClick) {
      (el as HTMLButtonElement).type = 'button';
      const onClick = config.onClick;

      el.addEventListener('click', () => onClick());
    }
    this.el = el;
    this.setText(config.text ?? '');
    this.setTooltip(config.tooltip ?? '');
    this.setTone(config.tone ?? 'default');
  }

  get text(): string {
    return this.text_;
  }

  setText(text: string): void {
    if (text === this.text_ && this.el.textContent === text) {
      return;
    }
    this.text_ = text;
    this.el.textContent = text;
    this.syncHidden_();
  }

  setTooltip(tooltip: string): void {
    if (tooltip === this.tooltip_) {
      return;
    }
    this.tooltip_ = tooltip;
    if (tooltip) {
      this.el.title = tooltip;
    } else {
      this.el.removeAttribute('title');
    }
  }

  setTone(tone: StatusBarTone): void {
    if (tone === this.tone_ && this.el.dataset.tone === tone) {
      return;
    }
    this.tone_ = tone;
    this.el.dataset.tone = tone;
  }

  setUserHidden(isHidden: boolean): void {
    this.isUserHidden_ = isHidden;
    this.syncHidden_();
  }

  private syncHidden_(): void {
    this.el.hidden = this.isUserHidden_ || this.text_ === '';
  }
}

/**
 * A thin bar along the bottom of the screen for facts that are not shown anywhere else, in the
 * spirit of VS Code's status bar. Plugins add items through {@link IStatusBarCapable} or
 * {@link StatusBar.addItem}. The user hides single items or the whole bar from its right-click
 * menu or the command palette; both choices are saved. Phones do not show the bar (CSS).
 */
export class StatusBar extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = ['status-bar'];

  readonly id = 'StatusBar';
  /** Offers the `statusBar` capability to other plugins; absent while this plugin is not loaded. */
  protected readonly statusBarCapability_ = this.scope_.provideCapability(
    'statusBar',
    ((p) => ({
      get isVisible(): boolean {
        return p.isVisible;
      },
      get hiddenItemIds(): readonly string[] {
        return p.hiddenItemIds;
      },
      setVisible: (visible: boolean) => p.setVisible(visible),
      setItemHidden: (id: string, hidden: boolean) => p.setItemHidden(id, hidden),
    }))(this)
  );

  dependencies_: string[] = [];

  /** Items registered through {@link StatusBar.addItem} before the bar was built, or by any route after. */
  private static readonly items_ = new Map<string, RegisteredItem_>();
  private static instance_: StatusBar | null = null;

  private barEl_: HTMLElement | null = null;
  private leftEl_: HTMLElement | null = null;
  private rightEl_: HTMLElement | null = null;
  private menuEl_: HTMLElement | null = null;
  private isVisible_ = true;
  /** True from the first draw until the user starts the app; the bar stays hidden over the loading screen. */
  private isSplashUp_ = false;
  private hiddenItemIds_ = new Set<string>();
  private updateTimer_: ReturnType<typeof setInterval> | null = null;

  protected override onDestroy(): void {
    if (this.updateTimer_ !== null) {
      clearInterval(this.updateTimer_);
      this.updateTimer_ = null;
    }
  }
  private framesThisSecond_ = 0;
  private lastFpsSampleMs_ = 0;
  private fps_ = 0;
  private objectCount_ = 0;
  private lastObjectCountMs_ = -Infinity;
  private lastCursorUpdateMs_ = 0;
  private cursorText_ = '';

  /**
   * Add an item from code that is not a plugin, or from a plugin that prefers to register
   * imperatively. Safe to call before the bar exists: the item is shown once it does.
   * Re-adding an id replaces the earlier item.
   */
  static addItem(config: IStatusBarItem): IStatusBarItemHandle {
    StatusBar.removeItem(config.id);
    const handle = new StatusBarItemHandle_(config);

    StatusBar.items_.set(config.id, { config, handle });
    StatusBar.instance_?.mountItem_(handle, config);

    return handle;
  }

  /** Remove an item added earlier. Unknown ids are ignored. */
  static removeItem(id: string): void {
    const existing = StatusBar.items_.get(id);

    if (existing) {
      existing.handle.el.remove();
      StatusBar.items_.delete(id);
    }
  }

  /** Test hook: forget every item and the live instance. */
  static resetForTests(): void {
    StatusBar.items_.clear();
    StatusBar.instance_ = null;
  }

  get isVisible(): boolean {
    return this.isVisible_;
  }

  /** Ids of the items the user hid (a copy). */
  get hiddenItemIds(): string[] {
    return [...this.hiddenItemIds_];
  }

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      this.build_();
    });
  }

  addJs(): void {
    super.addJs();

    // A profile switch or account sync replaced the saved bar or item visibility (null: visible, nothing hidden)
    registerAccountKeyApplier(StorageKey.STATUS_BAR_VISIBLE, (raw) => {
      this.isVisible_ = this.parseVisible_(raw);

      return this.refreshBar_;
    });
    registerAccountKeyApplier(StorageKey.STATUS_BAR_HIDDEN_ITEMS, (raw) => {
      this.hiddenItemIds_ = this.parseHidden_(raw);

      return this.refreshBar_;
    });
    // Count frames for the frame-rate item: an increment per frame, no DOM work.
    EventBus.getInstance().on(EventBusEvent.updateLoop, () => {
      this.framesThisSecond_++;
    });
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'StatusBar.hide',
        label: l('commandPalette.hide'),
        category: 'View',
        keywords: ['status bar', 'footer'],
        callback: () => this.setVisible(false),
        isAvailable: () => this.isVisible_,
      },
      {
        id: 'StatusBar.show',
        label: l('commandPalette.show'),
        category: 'View',
        keywords: ['status bar', 'footer'],
        callback: () => this.setVisible(true),
        isAvailable: () => !this.isVisible_,
      },
    ];
  }

  /** Show or hide the whole bar and save the choice. */
  setVisible(isVisible: boolean): void {
    this.isVisible_ = isVisible;
    PersistenceManager.getInstance().saveItem(StorageKey.STATUS_BAR_VISIBLE, String(isVisible));
    this.applyVisibility_();
  }

  /** Hide or show one item and save the choice. */
  setItemHidden(id: string, isHidden: boolean): void {
    if (isHidden) {
      this.hiddenItemIds_.add(id);
    } else {
      this.hiddenItemIds_.delete(id);
    }
    PersistenceManager.getInstance().saveItem(StorageKey.STATUS_BAR_HIDDEN_ITEMS, JSON.stringify([...this.hiddenItemIds_]));
    StatusBar.items_.get(id)?.handle.setUserHidden(isHidden);
  }

  // ---------------------------------------------------------------------------
  // Build
  // ---------------------------------------------------------------------------

  private build_(): void {
    if (this.barEl_ || settingsManager.isEmbedMode || settingsManager.disableUI) {
      return;
    }
    this.loadSavedState_();

    const bar = document.createElement('footer');

    bar.id = 'status-bar';
    bar.className = 'kt-status-bar';
    bar.setAttribute('aria-label', l('ariaLabel'));
    this.leftEl_ = document.createElement('div');
    this.leftEl_.className = 'kt-status-bar-side kt-status-bar-left';
    this.rightEl_ = document.createElement('div');
    this.rightEl_.className = 'kt-status-bar-side kt-status-bar-right';
    bar.append(this.leftEl_, this.rightEl_);
    bar.addEventListener('contextmenu', (evt: MouseEvent) => {
      evt.preventDefault();
      this.openMenu_(evt.clientX, evt.clientY);
    });
    document.body.appendChild(bar);
    this.barEl_ = bar;
    StatusBar.instance_ = this;

    this.addCoreItems_();
    for (const { provider } of getCapabilityEntries('statusBarItems')) {
      for (const config of provider.getItems() as IStatusBarItem[]) {
        StatusBar.addItem(config);
      }
    }
    for (const { handle, config } of StatusBar.items_.values()) {
      this.mountItem_(handle, config);
    }

    this.waitForSplash_();
    this.applyVisibility_();
  }

  /** Keep the bar off the loading screen: it would cover the image and push the copyright notice up. */
  private waitForSplash_(): void {
    const loadingScreen = document.getElementById('loading-screen');

    this.isSplashUp_ = loadingScreen !== null && globalThis.getComputedStyle(loadingScreen).display !== 'none';
    if (this.isSplashUp_) {
      EventBus.getInstance().once(EventBusEvent.splashScreenHidden, () => {
        this.isSplashUp_ = false;
        this.applyVisibility_();
      });
    }
  }

  /** Show the visibility the applied keys set. Before the bar is built nothing is shown; build_ reads the stored values itself. */
  private readonly refreshBar_ = (): void => {
    if (!this.barEl_) {
      return;
    }
    for (const { handle, config } of StatusBar.items_.values()) {
      handle.setUserHidden(this.hiddenItemIds_.has(config.id));
    }
    this.applyVisibility_();
  };

  private loadSavedState_(): void {
    const persistence = PersistenceManager.getInstance();

    this.isVisible_ = this.parseVisible_(persistence.getItem(StorageKey.STATUS_BAR_VISIBLE));
    this.hiddenItemIds_ = this.parseHidden_(persistence.getItem(StorageKey.STATUS_BAR_HIDDEN_ITEMS));
  }

  private parseVisible_(raw: string | null): boolean {
    return raw === null ? settingsManager.isShowStatusBar !== false : raw === 'true';
  }

  private parseHidden_(raw: string | null): Set<string> {
    try {
      const saved = JSON.parse(raw ?? '[]') as unknown;

      return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  }

  /** Place an item on its side, ordered by priority (higher sits further left). */
  private mountItem_(handle: StatusBarItemHandle_, config: IStatusBarItem): void {
    const side = (config.alignment ?? 'right') === 'left' ? this.leftEl_ : this.rightEl_;

    if (!side) {
      return;
    }
    const priority = config.priority ?? 0;

    handle.el.dataset.priority = String(priority);
    handle.setUserHidden(this.hiddenItemIds_.has(config.id));
    const before = Array.from(side.children).find((child) => Number((child as HTMLElement).dataset.priority ?? 0) < priority);

    side.insertBefore(handle.el, before ?? null);
  }

  private applyVisibility_(): void {
    if (!this.barEl_) {
      return;
    }
    const isShown = this.isVisible_ && !this.isSplashUp_;

    this.barEl_.hidden = !isShown;
    document.body.classList.toggle(STATUS_BAR_BODY_CLASS, isShown);

    this.watchPhoneQuery_();

    // On phones the bar is display:none by CSS, so its 1 s polling and cursor work would be wasted.
    if (isShown && !this.isPhone_()) {
      this.runUpdates_();
      this.updateTimer_ ??= setInterval(() => this.runUpdates_(), 1000);
    } else if (this.updateTimer_ !== null) {
      clearInterval(this.updateTimer_);
      this.updateTimer_ = null;
    }
  }

  private phoneQuery_: MediaQueryList | undefined;

  /** True while the viewport is phone-sized (the CSS hides the bar there). */
  private isPhone_(): boolean {
    if (!this.phoneQuery_ && typeof window.matchMedia === 'function') {
      this.phoneQuery_ = window.matchMedia(PHONE_QUERY);
    }

    return this.phoneQuery_?.matches === true;
  }

  /** Re-evaluate the timers when the viewport crosses the phone breakpoint. */
  private watchPhoneQuery_(): void {
    this.isPhone_();
    if (this.isPhoneWatched_ || !this.phoneQuery_ || typeof this.phoneQuery_.addEventListener !== 'function') {
      return;
    }
    this.isPhoneWatched_ = true;
    this.phoneQuery_.addEventListener('change', () => this.applyVisibility_());
  }

  private isPhoneWatched_ = false;

  private runUpdates_(): void {
    for (const { config, handle } of StatusBar.items_.values()) {
      if (!config.update) {
        continue;
      }
      try {
        config.update(handle);
      } catch (error) {
        // One broken item must not stop the others from refreshing.
        errorManagerInstance.debug(`StatusBar item ${config.id} update failed: ${String(error)}`);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Core items: facts the app knows but shows nowhere else
  // ---------------------------------------------------------------------------

  private addCoreItems_(): void {
    const cursor = StatusBar.addItem({
      id: 'StatusBar.cursor',
      name: l('items.cursor.name'),
      priority: 300,
      tooltip: l('items.cursor.tooltip'),
      onClick: () => this.copyCursor_(),
    });

    this.watchCursor_(cursor);

    StatusBar.addItem({
      id: 'StatusBar.objects',
      name: l('items.objects.name'),
      priority: 100,
      tooltip: l('items.objects.tooltip'),
      update: (item) => {
        // Counting walks the catalog: refresh it every ten seconds, not every tick.
        const now = performance.now();

        if (now - this.lastObjectCountMs_ >= 10_000) {
          this.lastObjectCountMs_ = now;
          this.objectCount_ = StatusBar.countActiveObjects_();
        }
        item.setText(this.objectCount_ > 0 ? l('items.objects.text').replace('{count}', this.objectCount_.toLocaleString()) : '');
      },
    });

    StatusBar.addItem({
      id: 'StatusBar.fps',
      name: l('items.fps.name'),
      priority: 0,
      tooltip: l('items.fps.tooltip'),
      update: (item) => {
        const now = performance.now();

        if (this.lastFpsSampleMs_ > 0) {
          this.fps_ = Math.round((this.framesThisSecond_ * 1000) / (now - this.lastFpsSampleMs_));
        }
        this.lastFpsSampleMs_ = now;
        this.framesThisSecond_ = 0;
        item.setText(this.fps_ > 0 ? l('items.fps.text').replace('{fps}', String(this.fps_)) : '');
        item.setTone(this.fps_ > 0 && this.fps_ < 20 ? 'warn' : 'default');
      },
    });
  }

  /** Satellites, debris and other catalog objects that are active, leaving out reserved empty slots. */
  private static countActiveObjects_(): number {
    const catalogManager = getCatalog();
    const cache = catalogManager?.objectCache;

    if (!cache) {
      return 0;
    }
    const end = Math.min(catalogManager.numSatellites, cache.length);
    let count = 0;

    for (let i = 0; i < end; i++) {
      if (cache[i]?.active) {
        count++;
      }
    }

    return count;
  }

  /**
   * Latitude and longitude under the cursor on the 3D globe. Pointer moves are throttled to ten
   * updates a second and only write one text node; nothing here reads layout or the GPU.
   */
  private watchCursor_(item: IStatusBarItemHandle): void {
    const canvas = document.getElementById('keeptrack-canvas');

    if (!canvas) {
      return;
    }
    this.scope_.listen(
      canvas,
      'pointermove',
      () => {
        if (!this.isVisible_ || this.isSplashUp_ || this.isPhone_()) {
          return;
        }
        const now = performance.now();

        if (now - this.lastCursorUpdateMs_ < 100) {
          return;
        }
        this.lastCursorUpdateMs_ = now;
        this.cursorText_ = StatusBar.cursorLatLonText_();
        item.setText(this.cursorText_);
      },
      { passive: true }
    );
    this.scope_.listen(canvas, 'pointerleave', () => {
      this.cursorText_ = '';
      item.setText('');
    });
  }

  private static cursorLatLonText_(): string {
    const camera = keepTrackApi.getMainCamera();

    if (!camera || !GLOBE_CAMERA_TYPES.has(camera.cameraType)) {
      return '';
    }
    const point = getEarthScreenPoint(camera.state.mouseX, camera.state.mouseY);

    if (!point || Number.isNaN(point[0])) {
      return '';
    }
    const lla = eci2lla({ x: point[0], y: point[1], z: point[2] }, keepTrackApi.getTimeManager().gmst);

    return StatusBar.formatLatLon(lla.lat, lla.lon);
  }

  /** '38.21°N 71.03°W'. Longitude is wrapped to -180..180. */
  static formatLatLon(lat: number, lon: number): string {
    const wrappedLon = ((((lon + 180) % 360) + 360) % 360) - 180;
    const latText = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
    const lonText = `${Math.abs(wrappedLon).toFixed(2)}°${wrappedLon >= 0 ? 'E' : 'W'}`;

    return `${latText} ${lonText}`;
  }

  private copyCursor_(): void {
    const text = this.cursorText_;

    if (!text) {
      return;
    }
    navigator.clipboard?.writeText(text).then(
      () => errorManagerInstance.info(l('items.cursor.copied').replace('{coords}', text)),
      () => {
        // Clipboard refused (no permission): nothing to undo.
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Right-click menu: hide single items or the bar
  // ---------------------------------------------------------------------------

  private openMenu_(x: number, y: number): void {
    this.closeMenu_();
    const menu = document.createElement('div');

    menu.className = 'kt-status-bar-menu';
    menu.setAttribute('role', 'menu');

    for (const { config } of StatusBar.items_.values()) {
      const row = document.createElement('button');

      row.type = 'button';
      row.className = 'kt-status-bar-menu-row';
      row.setAttribute('role', 'menuitemcheckbox');
      const isShown = !this.hiddenItemIds_.has(config.id);

      row.setAttribute('aria-checked', String(isShown));
      row.textContent = config.name;
      row.addEventListener('click', () => {
        this.setItemHidden(config.id, isShown);
        this.closeMenu_();
      });
      menu.appendChild(row);
    }

    const divider = document.createElement('div');

    divider.className = 'kt-status-bar-menu-divider';
    menu.appendChild(divider);

    const hideBar = document.createElement('button');

    hideBar.type = 'button';
    hideBar.className = 'kt-status-bar-menu-row';
    hideBar.setAttribute('role', 'menuitem');
    hideBar.textContent = l('menu.hideBar');
    hideBar.addEventListener('click', () => {
      this.setVisible(false);
      this.closeMenu_();
    });
    menu.appendChild(hideBar);

    document.body.appendChild(menu);
    this.menuEl_ = menu;

    // Open upward from the pointer, kept inside the window.
    const rect = menu.getBoundingClientRect();

    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 4))}px`;
    menu.style.top = `${Math.max(4, y - rect.height)}px`;
    (menu.querySelector('button') as HTMLButtonElement | null)?.focus();

    const onPointerDown = (evt: PointerEvent): void => {
      if (!menu.contains(evt.target as Node)) {
        this.closeMenu_();
      }
    };
    const onKeyDown = (evt: KeyboardEvent): void => {
      if (evt.key === 'Escape') {
        this.closeMenu_();
      }
    };

    // Next tick, so the right-click that opened the menu does not close it.
    const listenTimer = setTimeout(() => {
      document.addEventListener('pointerdown', onPointerDown, true);
      document.addEventListener('keydown', onKeyDown, true);
    }, 0);

    this.menuCleanup_ = () => {
      clearTimeout(listenTimer);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }

  private menuCleanup_: (() => void) | null = null;

  private closeMenu_(): void {
    this.menuCleanup_?.();
    this.menuCleanup_ = null;
    this.menuEl_?.remove();
    this.menuEl_ = null;
  }
}

declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    StatusBar: StatusBar;
  }
}
