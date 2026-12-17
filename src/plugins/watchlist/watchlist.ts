import { WatchlistStore } from '@keeptrack/plugin-api/internal';
/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * watchlist.ts is a plugin for creating a list of satellites to actively monitor
 * and display on the globe.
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

import type { CatalogView } from '@keeptrack/plugin-api';
import {
  clearSearch,
  clickAndDragWidth,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  escapeHtml,
  FeatureProviders,
  FocusTarget,
  formatGpAge,
  GetSatType,
  getCapability,
  getEl,
  getStaleGpThresholdHours,
  gpAgeHours,
  gpEpochMs,
  hideEl,
  highlightSearchGroup,
  html,
  type ICommandPaletteCapable,
  type ICommandPaletteCommand,
  type IContextMenuConfig,
  type IHelpConfig,
  type IKeyboardShortcut,
  type ISettingsContribution,
  type ISettingsContributor,
  isGpStale,
  isThisNode,
  KeepTrackPlugin,
  keepTrackApi,
  MAX_STALE_GP_HOURS,
  MenuMode,
  MIN_STALE_GP_HOURS,
  type RmbMenuContext,
  runSearch,
  SatLabelMode,
  SatSelection,
  SoundNames,
  setStaleGpThresholdHours,
  settingsManager,
  showEl,
  TOP_RIGHT_NAV_ID,
  ToastMsgType,
  t7e,
  updateDisplaySettings,
  writeAttrIfChanged,
} from '@keeptrack/plugin-api';
import { type WatchlistDelegate, type WatchlistEntry } from '@keeptrack/plugin-api/catalog';
import { SensorToSatLine } from '@keeptrack/plugin-api/rendering';
import { PersistenceManager, StorageKey } from '@keeptrack/plugin-api/storage';
import bookmarkAddPng from '@public/img/icons/bookmark-add.png';
import bookmarkRemovePng from '@public/img/icons/bookmark-remove.png';
import bookmarksPng from '@public/img/icons/bookmarks.png';
import saveAs from 'file-saver';
import { BaseObject, CatalogSource, Satellite } from 'ootk';
import './watchlist.css';
import { getCatalog } from '@keeptrack/plugin-api';

/** Element id of the sat info box title name (owned by the sat-info-box plugin). */
const SAT_INFO_TITLE_NAME_ID = 'sat-info-title-name';

export interface UpdateWatchlistParams {
  updateWatchlistList?: { id: number; inView: boolean }[];
  isSkipSearch?: boolean;
}

export class WatchlistPlugin extends KeepTrackPlugin implements ISettingsContributor, ICommandPaletteCapable, WatchlistDelegate {
  protected override readonly ownedElementIds_ = ['top-menu-watchlist-li', 'top-menu-watchlist-btn', 'top-menu-watchlist-btn-icon'];

  readonly id = 'WatchlistPlugin';
  /** Offers the `watchlist` capability to other plugins; absent while this plugin is not loaded. */
  protected readonly watchlistCapability_ = this.scope_.provideCapability('watchlist', {
    addSat: (id: number) => this.addSat(WatchlistPlugin.requireSatId_('addSat', id)),
    removeSat: (id: number) => this.removeSat(WatchlistPlugin.requireSatId_('removeSat', id)),
    hasSat: (id: number) => this.isOnWatchlist(id),
    getSatelliteIds: () => Object.freeze([...this.getSatellites()]),
  });

  private static requireSatId_(fn: string, id: unknown): number {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) {
      throw new RangeError(`watchlist.${fn}: id must be a non-negative integer catalog id (got ${String(id)})`);
    }

    return id;
  }

  /** The list was re-rendered: tell listeners. Pro subclasses call this after they swap the active list. */
  protected emitWatchlistUpdated_(): void {
    WatchlistStore.getInstance().emitUpdated();
  }

  dependencies_ = [];
  optionalDependencies_ = ['SatInfoBox'];

  private static tRmb_(key: string): string {
    return t7e(`plugins.WatchlistPlugin.rmbMenu.${key}` as Parameters<typeof t7e>[0]);
  }

  private static tInfoBox_(key: 'addLabel' | 'removeLabel'): string {
    return t7e(`plugins.WatchlistPlugin.infoBox.${key}` as Parameters<typeof t7e>[0]);
  }

  getContextMenuConfig(): IContextMenuConfig {
    return {
      level1ElementName: 'watchlist-rmb',
      group: 'object',
      level1Html: html`<li class="rmb-menu-item" id="watchlist-rmb"><a href="#">${WatchlistPlugin.tRmb_('addToWatchlist')}</a></li>`,
      order: 4,
      isVisible: (ctx: RmbMenuContext) => ctx.target instanceof Satellite,
    };
  }

  /** Relabel the entry to add/remove depending on the clicked satellite. */
  onContextMenuOpen(ctx: RmbMenuContext): void {
    const label = ctx.target instanceof Satellite ? getEl('watchlist-rmb', true)?.querySelector('a') : null;

    if (label) {
      label.textContent = WatchlistPlugin.tRmb_(this.isOnWatchlist(ctx.targetId) ? 'removeFromWatchlist' : 'addToWatchlist');
    }
  }

  onContextMenuAction(targetId: string, clickedSatId?: number): void {
    if (targetId !== 'watchlist-rmb' || clickedSatId === undefined || clickedSatId < 0) {
      return;
    }

    keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
    if (this.isOnWatchlist(clickedSatId)) {
      this.removeSat(clickedSatId);
    } else {
      this.addSat(clickedSatId);
    }
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.WatchlistPlugin.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.WatchlistPlugin.help.overview'),
          image: {
            src: 'img/help/watchlist/watchlist-menu.png',
            alt: t7e('plugins.WatchlistPlugin.help.imgAlt'),
            caption: t7e('plugins.WatchlistPlugin.help.imgCaption'),
          },
        },
        {
          heading: t7e('plugins.WatchlistPlugin.help.managingHeading'),
          content: t7e('plugins.WatchlistPlugin.help.managing'),
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.WatchlistPlugin.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.WatchlistPlugin.help.tip1'), t7e('plugins.WatchlistPlugin.help.tip2'), t7e('plugins.WatchlistPlugin.help.tip3')],
      shortcuts: [{ keys: ['W'], description: t7e('plugins.WatchlistPlugin.help.shortcutToggle') }],
    };
  }

  getSettingsContribution(): ISettingsContribution {
    const l = (key: string) => t7e(`plugins.WatchlistPlugin.settings.satLabelMode.${key}` as Parameters<typeof t7e>[0]);

    return {
      runsSignedOut: true,
      sectionId: this.id,
      sectionLabel: this.bottomIconLabel,
      controls: [
        {
          type: 'select',
          id: 'satLabelMode',
          label: l('label'),
          helpText: l('helpText'),
          options: [
            { value: String(SatLabelMode.OFF), label: l('options.off') },
            { value: String(SatLabelMode.FOV_ONLY), label: l('options.fovOnly') },
            { value: String(SatLabelMode.ALL), label: l('options.all') },
          ],
          get: () => String(settingsManager.satLabelMode),
          set: (next) => {
            const parsed = parseInt(next, 10) as SatLabelMode;

            updateDisplaySettings({ satLabelMode: parsed });
            PersistenceManager.getInstance().saveItem(StorageKey.SETTINGS_SAT_LABEL_MODE_V2, parsed.toString());
          },
        },
        {
          type: 'toggle',
          id: 'showSensorLabels',
          label: t7e('plugins.WatchlistPlugin.settings.showSensorLabels.label'),
          helpText: t7e('plugins.WatchlistPlugin.settings.showSensorLabels.helpText'),
          get: () => settingsManager.isShowSensorLabels,
          set: (next: boolean) => {
            updateDisplaySettings({ isShowSensorLabels: next });
            PersistenceManager.getInstance().saveItem(StorageKey.SETTINGS_SHOW_SENSOR_LABELS, next.toString());
          },
        },
        {
          type: 'toggle',
          id: 'showObjectLabels',
          label: t7e('plugins.WatchlistPlugin.settings.showObjectLabels.label'),
          helpText: t7e('plugins.WatchlistPlugin.settings.showObjectLabels.helpText'),
          get: () => settingsManager.isShowObjectLabels,
          set: (next: boolean) => {
            updateDisplaySettings({ isShowObjectLabels: next });
            PersistenceManager.getInstance().saveItem(StorageKey.SETTINGS_SHOW_OBJECT_LABELS, next.toString());
          },
        },
        {
          type: 'number',
          id: 'staleGpThreshold',
          label: t7e('plugins.WatchlistPlugin.stale.label'),
          helpText: t7e('plugins.WatchlistPlugin.stale.helpText'),
          min: MIN_STALE_GP_HOURS,
          max: MAX_STALE_GP_HOURS,
          step: 1,
          unit: 'h',
          get: () => getStaleGpThresholdHours(),
          set: (next: number) => {
            setStaleGpThresholdHours(next);
          },
        },
      ],
    };
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    const label = (key: string) => t7e(`plugins.WatchlistPlugin.labels.${key}` as Parameters<typeof t7e>[0]);
    const category = t7e('plugins.WatchlistPlugin.title' as Parameters<typeof t7e>[0]);
    const selectedSat = () => FocusTarget.getInstance().primaryId;

    return [
      {
        id: 'WatchlistPlugin.addSelected',
        label: label('addSelectedCmd'),
        category,
        keywords: ['watch', 'bookmark', 'track'],
        isAvailable: () => selectedSat() !== -1,
        callback: () => this.addSat(selectedSat()),
      },
      {
        id: 'WatchlistPlugin.clear',
        label: label('clearList'),
        category,
        keywords: ['watch', 'remove', 'empty'],
        isAvailable: () => this.watchlistList.length > 0,
        callback: () => this.onClearClicked_(),
      },
    ];
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'W',
        callback: () => {
          this.bottomMenuClicked();
        },
      },
    ];
  }

  bottomIconCallback = () => {
    // The accounts for clicking the button again before the animation is done
    if (!this.isMenuButtonActive) {
      return;
    }

    this.updateWatchlist();
  };

  EL = {
    WATCHLIST_TOGGLE: 'sat-watchlist-toggle',
  };

  bottomIconElementName: string = 'menu-watchlist';
  bottomIconImg = bookmarksPng;

  menuMode: MenuMode[] = [MenuMode.CATALOG, MenuMode.ALL];

  isWatchlistChanged: boolean | null = null;
  // v13+ "FAANG card" layout. The root carries the kt-ui-v13 marker directly
  // (this HTML is self-authored, not generated, so no JS opt-in is needed here).
  sideMenuElementHtml = html`
    <div id="watchlist-menu" class="side-menu-parent start-hidden kt-ui-v13">
      <div id="watchlist-content" class="side-menu">
        <section class="kt-section">
          <div class="kt-section-label">${t7e('plugins.WatchlistPlugin.labels.satellitesHeader' as Parameters<typeof t7e>[0])}</div>
          <div id="watchlist-list"></div>
          <form id="watchlist-submit" class="watchlist-add-row">
            <div class="input-field">
              <input placeholder="xxxxx,xxxxx,xxxxx..." id="watchlist-new" type="text" />
              <label for="watchlist-new">${t7e('plugins.WatchlistPlugin.labels.newSatellites' as Parameters<typeof t7e>[0])}</label>
            </div>
            <img id="watchlist-add" class="watchlist-add" src="" delayedsrc="${bookmarkAddPng}" style="cursor: pointer;"/>
          </form>
        </section>
        <section class="kt-section">
          <div class="kt-section-label">${t7e('plugins.WatchlistPlugin.labels.actionsHeader' as Parameters<typeof t7e>[0])}</div>
          <button id="watchlist-save" type="button" class="kt-action waves-effect">
            <span class="kt-action-label">${t7e('plugins.WatchlistPlugin.labels.saveList' as Parameters<typeof t7e>[0])}</span>
          </button>
          <input id="watchlist-file" type="file" name="files[]" style="display: none;" />
          <button id="watchlist-open" type="button" class="kt-action waves-effect">
            <span class="kt-action-label">${t7e('plugins.WatchlistPlugin.labels.loadList' as Parameters<typeof t7e>[0])}</span>
          </button>
          <button id="watchlist-report" type="button" class="kt-action waves-effect">
            <span class="kt-action-label">${t7e('plugins.WatchlistPlugin.labels.reportList' as Parameters<typeof t7e>[0])}</span>
          </button>
          <button id="watchlist-clear" type="button" class="kt-action waves-effect">
            <span class="kt-action-label">${t7e('plugins.WatchlistPlugin.labels.clearList' as Parameters<typeof t7e>[0])}</span>
          </button>
        </section>
      </div>
    </div>`;

  sideMenuElementName: string = 'watchlist-menu';
  sideMenuTitle = 'Watchlist';

  sideMenuSecondaryHtml = html`
    <section class="kt-section">
      <div class="kt-section-label">${t7e('plugins.WatchlistPlugin.labels.displayHeader' as Parameters<typeof t7e>[0])}</div>
      <div class="switch row">
        <label>
          <input id="watchlist-hide-others" type="checkbox" />
          <span class="lever"></span>
          ${t7e('plugins.WatchlistPlugin.labels.hideOtherObjects' as Parameters<typeof t7e>[0])}
        </label>
      </div>
    </section>
    <section class="kt-section">
      <div class="kt-section-label">${t7e('plugins.WatchlistPlugin.labels.labelsHeader' as Parameters<typeof t7e>[0])}</div>
      <div class="row" style="margin-top: 5px;">
        <label>
          <input id="watchlist-label-always" name="watchlist-label-mode" type="radio" value="2" />
          <span>${t7e('plugins.WatchlistPlugin.labels.labelAlways' as Parameters<typeof t7e>[0])}</span>
        </label>
      </div>
      <div class="row">
        <label>
          <input id="watchlist-label-fov" name="watchlist-label-mode" type="radio" value="1" checked />
          <span>${t7e('plugins.WatchlistPlugin.labels.labelFovOnly' as Parameters<typeof t7e>[0])}</span>
        </label>
      </div>
      <div class="row">
        <label>
          <input id="watchlist-label-off" name="watchlist-label-mode" type="radio" value="0" />
          <span>${t7e('plugins.WatchlistPlugin.labels.labelOff' as Parameters<typeof t7e>[0])}</span>
        </label>
      </div>
    </section>
  `;

  sideMenuSecondaryOptions = {
    width: 280,
    leftOffset: null,
    zIndex: 3,
  };

  isFilterActive = false;
  /** The active list lives in WatchlistStore; this accessor forwards for the code that still reads it here. */
  get watchlistList(): WatchlistEntry[] {
    return WatchlistStore.getInstance().entries;
  }

  set watchlistList(entries: WatchlistEntry[]) {
    WatchlistStore.getInstance().setEntries(entries);
  }

  constructor() {
    super();
    // A new plugin instance is a fresh boot: start with an empty list and become the store's editor.
    WatchlistStore.getInstance().setEntries([]);
    WatchlistStore.getInstance().attach(this);
  }

  /**
   * Centralized filter state management. Syncs the secondary menu checkbox,
   * the utility panel button, and applies or clears the search filter.
   */
  setFilterActive(active: boolean): void {
    this.isFilterActive = active;

    // Sync secondary menu checkbox
    const hideOthersEl = getEl('watchlist-hide-others') as HTMLInputElement | null;

    if (hideOthersEl) {
      hideOthersEl.checked = active;
    }

    // Sync utility panel button (by element ID to avoid circular imports)
    const filterIconEl = getEl('watchlist-filter-icon');

    if (filterIconEl) {
      if (active) {
        filterIconEl.classList.add('bmenu-item-selected');
      } else {
        filterIconEl.classList.remove('bmenu-item-selected');
      }
    }

    // Apply or clear filter
    if (active && this.watchlistList.length > 0) {
      this.applyWatchlistFilter_();
    } else if (!active) {
      clearSearch();
      keepTrackApi.getColorSchemeManager().calculateColorBuffers(true);
    }
  }

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.uiManagerFinal_.bind(this));
    EventBus.getInstance().on(EventBusEvent.onCruncherReady, this.onCruncherReady_.bind(this));
    EventBus.getInstance().on(EventBusEvent.satInfoBoxFinal, this.satInfoBoxFinal_.bind(this));

    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      if (!settingsManager.isWatchlistTopMenuNotification) {
        return;
      }

      // Optional if top-menu is enabled
      getEl(TOP_RIGHT_NAV_ID, true)?.insertAdjacentHTML(
        'afterbegin',
        html`
                <li id="top-menu-watchlist-li" class="hidden">
                  <a id="top-menu-watchlist-btn" class="top-menu-icons">
                    <div class="top-menu-icons bmenu-item-selected">
                      <img id="top-menu-watchlist-btn-icon"
                      src="" delayedsrc="${bookmarksPng}" alt="" />
                    </div>
                  </a>
                </li>
              `
      );
    });

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      if (!settingsManager.isWatchlistTopMenuNotification) {
        return;
      }

      // Optional if top-menu is enabled
      getEl('top-menu-watchlist-btn', true)?.addEventListener('click', () => {
        keepTrackApi.getSoundManager()?.play(SoundNames.MENU_BUTTON);

        if (!this.isMenuButtonActive) {
          this.openSideMenu();
          this.setBottomIconToSelected();
          this.bottomIconCallback();
        } else {
          this.setBottomIconToUnselected();
          this.closeSideMenu();
        }
      });
    });
  }

  addJs(): void {
    super.addJs();

    // The engine labels watched objects and draws orbits above the sensor for them. The getter stays live
    // because setEntries (including the Pro subclass's list switch) replaces the array.
    const plugin = this;

    FeatureProviders.setWatchedObjects({
      get entries() {
        return plugin.watchlistList;
      },
      hasAnyInView: () => this.hasAnyInView(),
    });

    const satInfoBoxPlugin = this.optionalPlugin_('SatInfoBox')!;

    EventBus.getInstance().on(EventBusEvent.satInfoBoxAddListeners, () => {
      const toggleEl = getEl(this.EL.WATCHLIST_TOGGLE);

      toggleEl?.addEventListener('click', satInfoBoxPlugin.withClickSound(this.addRemoveWatchlist_.bind(this)));
      // The toggle is an <img role="button">: make Enter/Space activate it like a button.
      toggleEl?.addEventListener('keydown', WatchlistPlugin.activateOnEnterOrSpace);
    });

    EventBus.getInstance().on(EventBusEvent.selectSatData, this.selectSatData_.bind(this));

    // Account sync applied a cloud-newer watchlist: reload it from persistence
    EventBus.getInstance().on(EventBusEvent.remoteSettingsApplied, (changedKeys) => {
      if (changedKeys.includes(StorageKey.WATCHLIST_LIST)) {
        this.reloadFromPersistence_();
      }
    });
  }

  /** Re-apply the persisted watchlist (used when cloud sync updates it post-boot). */
  protected reloadFromPersistence_(): void {
    const watchlistString = PersistenceManager.getInstance().getItem(StorageKey.WATCHLIST_LIST) ?? '[]';
    const newWatchlist = this.createNewWatchlist(watchlistString);

    this.updateWatchlist({ updateWatchlistList: newWatchlist, isSkipSearch: true });
  }

  protected satInfoBoxFinal_() {
    getEl(SAT_INFO_TITLE_NAME_ID)?.insertAdjacentHTML(
      'beforebegin',
      html`
      <img id="${this.EL.WATCHLIST_TOGGLE}" src="${bookmarkAddPng}" class="sat-watchlist-icon off-watchlist" role="button" tabindex="0"
        alt="${WatchlistPlugin.tInfoBox_('addLabel')}" aria-label="${WatchlistPlugin.tInfoBox_('addLabel')}" kt-tooltip="${WatchlistPlugin.tInfoBox_('addLabel')}"/>
    `
    );
  }

  /** Enter/Space on a focused role="button" icon acts like a click. */
  static activateOnEnterOrSpace(evt: KeyboardEvent): void {
    if (evt.key !== 'Enter' && evt.key !== ' ') {
      return;
    }
    evt.preventDefault();
    (evt.currentTarget as HTMLElement).click();
  }

  /** Icon, class and accessible name of the info-box bookmark toggle. */
  protected applyToggleState_(toggleEl: HTMLImageElement, isOnWatchlist: boolean): void {
    const label = WatchlistPlugin.tInfoBox_(isOnWatchlist ? 'removeLabel' : 'addLabel');

    // Runs on every selection. Re-assigning an identical src restarts the image update steps and every attribute write
    // dirties style, so each write is skipped when the value is already there.
    writeAttrIfChanged(toggleEl, 'src', isOnWatchlist ? bookmarkRemovePng : bookmarkAddPng);
    const cls = toggleEl.classList;
    const onClass = isOnWatchlist ? 'on-watchlist' : 'off-watchlist';

    if (!cls.contains(onClass)) {
      cls.replace(isOnWatchlist ? 'off-watchlist' : 'on-watchlist', onClass);
    }
    writeAttrIfChanged(toggleEl, 'alt', label);
    writeAttrIfChanged(toggleEl, 'aria-label', label);
    writeAttrIfChanged(toggleEl, 'kt-tooltip', label);
  }

  protected selectSatData_(obj?: BaseObject) {
    if (!obj) {
      return;
    }

    const toggleEl = getEl(this.EL.WATCHLIST_TOGGLE) as HTMLImageElement | null;

    if (!toggleEl) {
      return;
    }

    this.applyToggleState_(toggleEl, this.isOnWatchlist(obj.id));
  }

  protected addRemoveWatchlist_() {
    const id = FocusTarget.getInstance().primaryId;

    keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
    if (this.isOnWatchlist(id)) {
      this.removeSat(id);
    } else {
      this.addSat(id);
    }

    const toggleEl = getEl(this.EL.WATCHLIST_TOGGLE, true) as HTMLImageElement | null;

    if (toggleEl) {
      this.applyToggleState_(toggleEl, this.isOnWatchlist(id));
    }
  }

  /**
   * Handles the logic when the Cruncher is ready.
   * @returns A promise that resolves to void.
   */
  protected async onCruncherReady_(): Promise<void> {
    let watchlistString = PersistenceManager.getInstance().getItem(StorageKey.WATCHLIST_LIST);

    // Offline builds bootstrap a default watchlist from disk; web builds start empty
    if ((!watchlistString || watchlistString === '[]') && settingsManager.offlineMode) {
      try {
        watchlistString = await fetch(`${settingsManager.installDirectory}tle/watchlist.json`).then((response) => response.text());
      } catch {
        watchlistString = null;
      }
    }

    if (watchlistString !== null && watchlistString !== '[]' && watchlistString.length > 0) {
      const newWatchlist = this.createNewWatchlist(watchlistString);

      this.updateWatchlist({ updateWatchlistList: newWatchlist, isSkipSearch: true });
    }
  }

  createNewWatchlist(watchlistString: string): { id: number; inView: boolean }[] {
    let newWatchlist: { id: number; inView: boolean }[];
    // We save it as an array of sccNums
    const savedSatList: string[] = this.unserialize(watchlistString);
    const catalogManagerInstance = getCatalog();

    if (savedSatList.length > 0) {
      // We need to convert it to an array of objects
      // sccNum2Id accepts the string directly; parseInt would drop alpha-5 / extended IDs.
      newWatchlist = savedSatList.map((sccNum: string) => ({ id: catalogManagerInstance.sccNum2Id(sccNum) ?? -1, inView: false }));
    } else {
      newWatchlist = [];
    }

    for (const obj of newWatchlist) {
      const sat = catalogManagerInstance.getObject(obj.id, GetSatType.EXTRA_ONLY);

      if (sat !== null) {
        obj.id = sat.id;
        obj.inView = false;
      } else {
        errorManagerInstance.warn(t7e('plugins.WatchlistPlugin.errorMsgs.ListFileFormatIncorrect'));

        return [];
      }
    }
    if (newWatchlist.length > 0) {
      keepTrackApi
        .getUiManager()
        .toast(t7e('plugins.WatchlistPlugin.msgs.watchlistLoaded' as Parameters<typeof t7e>[0]).replace('{count}', newWatchlist.length.toString()), ToastMsgType.normal);
    }

    return newWatchlist;
  }

  /**
   * Handles the event when a file is changed.
   * @param evt - The event object.
   * @throws {Error} If `evt` is null.
   */
  private onFileChanged_(evt: Event) {
    if (evt === null) {
      throw new Error('evt is null');
    }
    if (!window.FileReader) {
      return;
    } // Browser is not compatible

    const reader = new FileReader();

    reader.onload = (e) => {
      this.onReaderLoad_(e);
    };

    const inputFiles = (<HTMLInputElement>evt.target).files ?? [];

    if (inputFiles[0]) {
      reader.readAsText(inputFiles[0]);
    }
    evt.preventDefault();
  }

  /**
   * Initializes the UI manager for the watchlist feature.
   * Attaches event listeners to various elements in the watchlist menu.
   */
  protected uiManagerFinal_(): void {
    clickAndDragWidth(getEl('watchlist-menu'));

    // Opt the generated secondary menu into the v13 UI (its content is authored
    // in sideMenuSecondaryHtml as kt-section cards; the wrapper is generated).
    getEl('watchlist-menu-secondary')?.classList.add('kt-ui-v13');

    this.bindSecondaryMenu_();

    // Add button selected on watchlist menu
    getEl('watchlist-add')?.addEventListener('click', () => {
      this.onAddEvent_();
    });
    // Enter pressed/selected on watchlist menu
    getEl('watchlist-content')?.addEventListener('submit', (evt: Event) => {
      evt.preventDefault();
      this.onAddEvent_();
    });

    this.bindListClick_();

    if (this.watchlistList.length > 0) {
      showEl('top-menu-watchlist-li');
    } else {
      hideEl('top-menu-watchlist-li');
    }

    this.bindFileActions_();
  }

  private bindSecondaryMenu_(): void {
    // Secondary menu: Hide non-watchlist objects toggle
    getEl('watchlist-hide-others')?.addEventListener('change', () => {
      const isChecked = (<HTMLInputElement>getEl('watchlist-hide-others')).checked;

      this.setFilterActive(isChecked);
    });

    // Secondary menu: Label mode radio buttons
    this.syncLabelRadios_();

    getEl('watchlist-label-always')?.addEventListener('change', () => {
      updateDisplaySettings({ satLabelMode: SatLabelMode.ALL });
    });
    getEl('watchlist-label-fov')?.addEventListener('change', () => {
      updateDisplaySettings({ satLabelMode: SatLabelMode.FOV_ONLY });
    });
    getEl('watchlist-label-off')?.addEventListener('change', () => {
      updateDisplaySettings({ satLabelMode: SatLabelMode.OFF });
    });
  }

  private bindListClick_(): void {
    // Remove button selected on watchlist menu
    getEl('watchlist-list')?.addEventListener('click', (evt: Event) => {
      this.onListClick_(evt);
    });
  }

  private onListClick_(evt: Event): void {
    keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
    const target = <HTMLElement>evt.target;

    if (target.classList.contains('sat-name')) {
      const satName = target.dataset.satName;

      if (satName) {
        this.selectSat(parseInt(satName, 10));
      } else {
        errorManagerInstance.debug('sat-name is null');
      }
    } else if (target.classList.contains('watchlist-remove')) {
      const satId = target.dataset.satId;

      if (satId) {
        this.removeSat(parseInt(satId, 10));
      } else {
        errorManagerInstance.debug('sat-id is null');
      }
    }
  }

  private bindFileActions_(): void {
    getEl('watchlist-save')?.addEventListener('click', (evt: Event) => {
      this.onSaveClicked_(evt);
    });

    getEl('watchlist-report')?.addEventListener('click', () => {
      keepTrackApi.getSoundManager()?.play(SoundNames.MENU_BUTTON);
      getCapability('batchReports')?.openForBatch('watchlist');
    });

    getEl('watchlist-clear')?.addEventListener('click', () => {
      this.onClearClicked_();
    });

    this.bindFileOpen_();
  }

  private bindFileOpen_(): void {
    getEl('watchlist-open')?.addEventListener('click', () => {
      keepTrackApi.getSoundManager()?.play(SoundNames.MENU_BUTTON);
      getEl('watchlist-file')?.click();
    });

    getEl('watchlist-file')?.addEventListener('change', (evt: Event) => {
      this.onFileChanged_(evt);

      // Reset file input
      (<HTMLInputElement>getEl('watchlist-file')).value = '';
    });
  }

  /**
   * Updates the watchlist with the provided parameters.
   * @param updateWatchlistList - An optional array of numbers representing the updated watchlist.
   * @param updateWatchlistInViewList - An optional array of booleans indicating whether each item in the watchlist should be displayed.
   * @param isSkipSearch - A boolean indicating whether to skip the search operation.
   */
  updateWatchlist({ updateWatchlistList, isSkipSearch = false }: UpdateWatchlistParams = {}) {
    if (typeof updateWatchlistList !== 'undefined') {
      this.watchlistList = updateWatchlistList;
    }

    if (!this.watchlistList) {
      return;
    }
    this.markWatchlistChanged_();
    const catalogManagerInstance = getCatalog();

    // Drop entries whose satellite is no longer in the catalog. Filtering up
    // front avoids splicing the array during the render loop, which skipped the
    // entry immediately after every removed one.
    this.watchlistList = this.watchlistList.filter(({ id }) => catalogManagerInstance.getSat(id, GetSatType.EXTRA_ONLY) !== null);

    const watchlistListHTML = this.renderWatchlistRows_(catalogManagerInstance);

    const watchlistElement = getEl('watchlist-list');

    if (watchlistElement) {
      watchlistElement.innerHTML = watchlistListHTML;
    }

    this.emitWatchlistUpdated_();

    const watchlistString = this.watchlistList.map(({ id }) => catalogManagerInstance.getSat(id, GetSatType.EXTRA_ONLY)?.sccNum ?? '').join(',');

    this.updateTopMenuEntry_();

    if (!isSkipSearch || this.isFilterActive) {
      runSearch(watchlistString, { showResults: false });
    }
    const colorSchemeManager = keepTrackApi.getColorSchemeManager();

    colorSchemeManager.calculateColorBuffers(true); // force color recalc

    WatchlistStore.getInstance().persist();
  }

  private markWatchlistChanged_(): void {
    // A null flag means "never touched"; any earlier value counts as a change
    if (this.isWatchlistChanged === null) {
      this.isWatchlistChanged = false;
    } else {
      this.isWatchlistChanged = true;
    }
  }

  private renderWatchlistRows_(catalogManagerInstance: CatalogView): string {
    let watchlistListHTML = '';

    const referenceMs = keepTrackApi.getTimeManager()?.simulationTimeObj?.getTime() ?? Date.now();
    const staleHours = getStaleGpThresholdHours();

    for (const { id } of this.watchlistList) {
      const sat = catalogManagerInstance.getSat(id, GetSatType.EXTRA_ONLY)!;

      watchlistListHTML += WatchlistPlugin.renderWatchlistRow_(sat, referenceMs, staleHours);
    }

    return watchlistListHTML;
  }

  private static renderWatchlistRow_(sat: Satellite, referenceMs: number, staleHours: number): string {
    const age = gpAgeHours(gpEpochMs(sat.epochYear, sat.epochDay), referenceMs);
    const staleClass = isGpStale(age, staleHours) ? ' watchlist-age-stale' : '';
    const ageText = age === null ? '' : `${formatGpAge(age, staleHours).replace('STALE', t7e('plugins.WatchlistPlugin.stale.marker'))}`;
    const ageTip = staleClass ? ` kt-tooltip="${t7e('plugins.WatchlistPlugin.stale.tooltip').replace('{hours}', String(staleHours))}"` : '';

    return `
        <div class="row">
          <div class="col s3 m3 l3">
            <span class="sat-sccnum" data-sat-sccnum="${sat.id}" style="cursor: pointer;">${escapeHtml(String(sat.sccNum ?? ''))}</span>
          </div>
          <div class="col s5 m5 l5">
             <span class="sat-name" data-sat-name="${sat.id}" style="cursor: pointer;">${sat.name ? escapeHtml(sat.name) : t7e('Common.unknown')}</span>
          </div>
          <div class="col s2 m2 l2">
            <span class="watchlist-age${staleClass}" data-sat-age="${sat.id}"${ageTip}>${ageText}</span>
          </div>
          <div class="col s2 m2 l2 center-align remove-icon">
            <img class="watchlist-remove" data-sat-id="${sat.id}" src="${bookmarkRemovePng}" style="cursor: pointer;"></img>
          </div>
        </div>`;
  }

  private updateTopMenuEntry_(): void {
    if (this.watchlistList.length > 0) {
      showEl('top-menu-watchlist-li');
    } else {
      hideEl('top-menu-watchlist-li');
    }
  }

  /** Selects a satellite on the globe by catalog id. */
  selectSat(id: number) {
    SatSelection.getInstance().select(id);
  }

  /**
   * Removes the satellite with the specified id from the watchlist.
   */
  removeSat(id: number) {
    const idxMatch = this.watchlistList.findIndex(({ id: id_ }) => id === id_);

    if (idxMatch === -1) {
      return;
    }

    keepTrackApi.getOrbitManager().removeInViewOrbit(this.watchlistList[idxMatch].id);
    this.watchlistList.splice(idxMatch, 1);

    keepTrackApi.getLineManager().lines.forEach((line) => {
      if (line instanceof SensorToSatLine && line.sat.id === id) {
        line.remove();
      }
    });

    this.updateWatchlist();
    WatchlistStore.getInstance().emitRemoved();

    const colorSchemeManagerInstance = keepTrackApi.getColorSchemeManager();

    if (this.watchlistList.length <= 0) {
      if (this.isFilterActive) {
        this.setFilterActive(false);
      } else {
        clearSearch();
        colorSchemeManagerInstance.calculateColorBuffers(true);
      }
    }
  }

  private static warnAlreadyInList_(id: number): void {
    const sat = getCatalog().getSat(id);

    if (sat?.sccNum) {
      errorManagerInstance.warnToast(t7e('plugins.WatchlistPlugin.errorMsgs.NoradAlreadyInList' as Parameters<typeof t7e>[0]).replace('{sccNum}', `${sat.sccNum}`));
    } else if (sat) {
      const jscString = sat.source === CatalogSource.VIMPEL ? ` (JSC Vimpel ${sat.altId})` : '';

      errorManagerInstance.warnToast(t7e('plugins.WatchlistPlugin.errorMsgs.ObjectAlreadyInList' as Parameters<typeof t7e>[0]).replace('{id}', `${id}${jscString}`));
    }
  }

  addSat(id: number, isMultiAdd = false) {
    const isDuplicate = this.watchlistList.some(({ id: id_ }) => id_ === id);

    if (!isDuplicate) {
      this.watchlistList.push({ id, inView: false });
    } else {
      WatchlistPlugin.warnAlreadyInList_(id);
    }

    if (!isMultiAdd) {
      this.watchlistList.sort(({ id: a }, { id: b }) => {
        const satA = getCatalog().getSat(a);
        const satB = getCatalog().getSat(b);

        if (satA === null || satB === null) {
          return 0;
        }

        return satA.sccNum.localeCompare(satB.sccNum, 'en', { numeric: true });
      });
      this.updateWatchlist();
      WatchlistStore.getInstance().emitAdded();
      if (!isDuplicate) {
        this.scope_.reportAction({ satId: id });
      }
    }
  }

  isOnWatchlist(id: number) {
    if (typeof id !== 'number') {
      return false;
    }

    return WatchlistStore.getInstance().has(id);
  }

  /**
   * The display color (#rrggbb) of the active watchlist, or null when the
   * default styling should be used. The OSS plugin has a single, uncolored
   * list; the pro plugin overrides this with the current list's color so the
   * overlay rows and in-view orbit lines can reflect it.
   */
  getListColor(): string | null {
    return null;
  }

  getSatellites() {
    return WatchlistStore.getInstance().ids();
  }

  hasAnyInView() {
    return WatchlistStore.getInstance().hasAnyInView();
  }

  protected syncLabelRadios_(): void {
    const mode = settingsManager.satLabelMode.toString();
    const always = getEl('watchlist-label-always') as HTMLInputElement | null;
    const fov = getEl('watchlist-label-fov') as HTMLInputElement | null;
    const off = getEl('watchlist-label-off') as HTMLInputElement | null;

    if (always) {
      always.checked = mode === '2';
    }
    if (fov) {
      fov.checked = mode === '1';
    }
    if (off) {
      off.checked = mode === '0';
    }
  }

  private applyWatchlistFilter_(): void {
    if (this.watchlistList.length === 0) {
      return;
    }

    const catalogManagerInstance = getCatalog();
    const searchString = this.watchlistList
      .map(({ id }) => catalogManagerInstance.getSat(id, GetSatType.EXTRA_ONLY)?.sccNum)
      .filter(Boolean)
      .join(',');

    // Highlights the list as a held group (results marked open, colours recomputed) without opening the list.
    highlightSearchGroup(searchString);
  }

  /**
   * Handles the event when a new satellite is added to the watchlist.
   */
  private onAddEvent_() {
    keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
    const sats = (<HTMLInputElement>getEl('watchlist-new')).value.split(/[\s,]+/u);

    sats.forEach((satNum: string) => {
      if (!satNum.trim()) {
        return;
      }

      // Pass the raw string to sccNum2Id, which handles every sccNum form
      // (numeric, alpha-5 "T0001", 6-digit, extended) plus leading-zero
      // normalization. parseInt would turn "T0001" into NaN and silently
      // drop alpha-5 / extended watchlist entries.
      const id = getCatalog().sccNum2Id(satNum.trim()) ?? -1;

      if (id === -1) {
        errorManagerInstance.warnToast(t7e('plugins.WatchlistPlugin.errorMsgs.SatNotFound' as Parameters<typeof t7e>[0]).replace('{id}', `${satNum}`));

        return;
      }
      this.addSat(id, true);
    });

    this.watchlistList.sort(({ id: a }, { id: b }) => {
      const satA = getCatalog().getSat(a);
      const satB = getCatalog().getSat(b);

      if (satA === null || satB === null) {
        return 0;
      }

      return satA.sccNum.localeCompare(satB.sccNum, 'en', { numeric: true });
    });
    this.updateWatchlist();
    (<HTMLInputElement>getEl('watchlist-new')).value = ''; // Clear the search box after enter pressed/selected
  }

  /**
   * Handles the click event when the "Clear" button is clicked.
   * Removes the satellites from the watchlist and clears the lines from sensors to satellites.
   */
  private onClearClicked_() {
    keepTrackApi.getSoundManager()?.play(SoundNames.MENU_BUTTON);
    this.clear();
  }

  clear() {
    const wasFilterActive = this.isFilterActive;

    // Reset filter state and sync UI before clearing list
    if (wasFilterActive) {
      this.setFilterActive(false);
    }

    const orbitManagerInstance = keepTrackApi.getOrbitManager();

    for (const obj of this.watchlistList) {
      orbitManagerInstance.removeInViewOrbit(obj.id);
    }

    keepTrackApi.getLineManager().lines.forEach((line) => {
      if (line instanceof SensorToSatLine) {
        line.remove();
      }
    });

    this.updateWatchlist({ updateWatchlistList: [], isSkipSearch: true });
  }

  /** Parses a saved list into entries to resolve, or warns and returns null when the file is empty or malformed. */
  private parseWatchlistFile_(text: string): { id: string; inView: boolean }[] | null {
    let newWatchlist: { id: string; inView: boolean }[];

    try {
      // We save it as an array of sccNums
      const savedSatList: string[] = this.unserialize(text);

      if (savedSatList.length > 0) {
        // We need to convert it to an array of objects
        const catalogManagerInstance = getCatalog();

        newWatchlist = savedSatList.map((sccNum: string) => ({ id: String(catalogManagerInstance.sccNum2Id(sccNum) ?? '-1'), inView: false }));
      } else {
        newWatchlist = [];
      }
    } catch {
      errorManagerInstance.warn(t7e('plugins.WatchlistPlugin.errorMsgs.ListFileFormatIncorrect'));

      return null;
    }

    if (newWatchlist.length === 0) {
      errorManagerInstance.warn(t7e('plugins.WatchlistPlugin.errorMsgs.ListFileFormatIncorrect'));

      return null;
    }

    return newWatchlist;
  }

  /**
   * Handles the event when the FileReader finishes loading a file.
   * @param evt - The ProgressEvent<FileReader> object.
   */
  private onReaderLoad_(evt: ProgressEvent<FileReader>) {
    const target = evt.target;

    if (!target) {
      errorManagerInstance.error(new Error('target is null'), 'watchlist.ts', t7e('plugins.WatchlistPlugin.errorMsgs.ErrorReadingList'));

      return;
    }

    if (target.readyState !== 2) {
      return;
    }

    if (evt.target.error) {
      errorManagerInstance.error(evt.target.error, 'watchlist.ts', t7e('plugins.WatchlistPlugin.errorMsgs.ErrorReadingList'));

      return;
    }

    const newWatchlist = this.parseWatchlistFile_(<string>evt.target.result);

    if (!newWatchlist) {
      return;
    }

    this.watchlistList = [];
    const catalogManagerInstance = getCatalog();

    for (const obj of newWatchlist) {
      const sat = catalogManagerInstance.getObject(obj.id, GetSatType.EXTRA_ONLY);

      if (sat !== null && sat.id !== -1) {
        this.watchlistList.push({ id: sat.id, inView: false });
      } else {
        errorManagerInstance.warnToast(t7e('plugins.WatchlistPlugin.errorMsgs.SatNotFound' as Parameters<typeof t7e>[0]).replace('{id}', `${obj.id}`));
      }
    }
    this.updateWatchlist();
  }

  /**
   * Handles the click event when the save button is clicked.
   * Serializes the watchlist and saves it as a JSON file.
   * @param evt - The click event object.
   */
  private onSaveClicked_(evt: Event) {
    keepTrackApi.getSoundManager()?.play(SoundNames.MENU_BUTTON);
    const watchlistString = this.serialize();
    const blob = new Blob([watchlistString], {
      type: 'text/plain;charset=utf-8',
    });

    try {
      saveAs(blob, 'watchlist.json');
    } catch (e) {
      if (!isThisNode()) {
        errorManagerInstance.error(e, 'watchlist.ts', t7e('plugins.WatchlistPlugin.errorMsgs.ErrorSavingList'));
      }
    }
    evt.preventDefault();
  }

  serialize() {
    return WatchlistStore.getInstance().serializeEntries();
  }

  /** WatchlistDelegate: replace the active list and refresh the UI. */
  replace(entries: WatchlistEntry[], isSkipSearch: boolean): void {
    this.updateWatchlist({ updateWatchlistList: entries, isSkipSearch });
  }

  /** WatchlistDelegate: apply a serialized payload. */
  restore(serialized: string): void {
    this.updateWatchlist({ updateWatchlistList: this.createNewWatchlist(serialized), isSkipSearch: false });
  }

  unserialize(watchlistString: string): string[] {
    try {
      const savedSatList: string[] = JSON.parse(watchlistString);

      return savedSatList;
    } catch {
      errorManagerInstance.warn(t7e('plugins.WatchlistPlugin.errorMsgs.ListFileFormatIncorrect'));

      return [];
    }
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    WatchlistPlugin: WatchlistPlugin;
  }
}
