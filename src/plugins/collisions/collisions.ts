import {
  type CloseApproach,
  DataFeed,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  getEl,
  hideEl,
  html,
  type IBottomIconConfig,
  type IDragOptions,
  type IHelpConfig,
  type ISideMenuConfig,
  jumpToTime,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  SatSelection,
  settingsManager,
  showEl,
  showLoading,
  stopCameraAutoPan,
  t7e,
} from '@keeptrack/plugin-api';
import { apiFetch } from '@keeptrack/plugin-api/catalog';
import CollisionsPng from '@public/img/icons/collisions.png';
import './collisions.css';
import { getCatalog } from '@keeptrack/plugin-api';
import { approachUrl, bindScreen, passId, screenSection } from './near-miss-panel';

//  Updated to match KeepTrack API v2
export interface CollisionEvent {
  ID: number;
  SAT1: number;
  SAT1_NAME: string;
  SAT1_STATUS: string;
  SAT2: number;
  SAT2_NAME: string;
  SAT2_STATUS: string;
  SAT1_AGE_OF_TLE: number;
  SAT2_AGE_OF_TLE: number;
  TOCA: string;
  MIN_RNG: number;
  DILUTION_THRESHOLD: number;
  REL_SPEED: number;
  MAX_PROB: number;
}

const toCloseApproach = (event: CollisionEvent): CloseApproach => ({
  id: String(event.ID),
  first: { noradId: event.SAT1, name: event.SAT1_NAME },
  second: { noradId: event.SAT2, name: event.SAT2_NAME },
  utc: event.TOCA,
  timeMs: Date.parse(event.TOCA),
  missDistanceKm: event.MIN_RNG,
  maxProbability: event.MAX_PROB ?? null,
});

export class Collisions extends KeepTrackPlugin {
  readonly id = 'Collisions';
  dependencies_ = [];
  optionalDependencies_ = [];
  requiresInternet = false;
  private screen_?: ReturnType<typeof bindScreen>;
  private selectSatIdOnCruncher_: number | null = null;
  protected collisionList_: CollisionEvent[] = [];
  private isLoggedIn_ = false;
  private readonly feed_ = new DataFeed(() => this.requestCollisions_());
  /** Offers the compact list to other plugins; absent while this plugin is not loaded. */
  protected readonly closeApproachFeedCapability_ = this.scope_.provideCapability('closeApproachFeed', this.feed_.capability);

  // =========================================================================
  // Composition-based configuration methods
  // =========================================================================

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'conjunction-feed-icon',
      label: t7e('plugins.Collisions.bottomIconLabel'),
      image: CollisionsPng,
      menuMode: [MenuMode.CONJUNCTIONS, MenuMode.ALL],
    };
  }

  /**
   * Called when the bottom icon is clicked.
   */
  onBottomIconClick(): void {
    if (!this.isMenuButtonActive) {
      return;
    }

    this.screen_?.onOpen();
    if (this.screen_?.active()) {
      return;
    }
    this.updateToolbarForLoginState_();

    if (this.isLoggedIn_ && this.collisionList_.length === 0) {
      this.fetchCollisionData_();
    }
  }

  // Bridge for legacy event system (per CLAUDE.md)
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'Collisions-menu',
      title: t7e('plugins.Collisions.title'),
      html: this.buildSideMenuHtml_(),
      dragOptions: this.getDragOptions_(),
    };
  }

  protected getDragOptions_(): IDragOptions {
    return {
      isDraggable: true,
      minWidth: 650,
      maxWidth: 900,
    };
  }

  protected buildSideMenuHtml_(): string {
    const tb = (key: string) => t7e(`plugins.Collisions.toolbar.${key}` as Parameters<typeof t7e>[0]);
    const lbl = (key: string) => t7e(`plugins.Collisions.labels.${key}` as Parameters<typeof t7e>[0]);
    const attribution = t7e('plugins.Collisions.dataSource' as Parameters<typeof t7e>[0]).replace(
      '{link}',
      '<a href="https://www.space-track.org/documentation" target="_blank" rel="noreferrer">USSPACECOM / Space-Track.org</a>'
    );

    return html`
      <div id="Collisions-menu" class="side-menu-parent start-hidden kt-ui-v13">
        <div id="Collisions-content" class="side-menu">
          ${this.buildToolbarSection_(tb, lbl)}
          <section class="kt-section">
            <div class="kt-section-label">${lbl('results')}</div>
            <div id="Collisions-past" role="status" hidden>${lbl('pastOnly')}</div>
            <table id="Collisions-table" class="collision-table"></table>
            <sub class="collision-attribution">*${attribution}</sub>
          </section>
        </div>
      </div>
    `;
  }

  /**
   * The Fetch / Refresh toolbar as v13 action rows. Only one is visible at a
   * time (fetch before data is loaded, refresh afterwards); the visibility
   * toggling lives in {@link updateToolbarForLoginState_}. Pro reuses these same
   * button IDs, so the wiring in {@link uiManagerFinal_} is shared.
   */
  protected buildToolbarSection_(tb: (key: string) => string, lbl: (key: string) => string): string {
    return html`
      ${screenSection()}
      <section class="kt-section">
        <div class="kt-section-label">${lbl('dataActions')}</div>
        <button id="Collisions-fetch-btn" class="kt-action waves-effect" type="button">
          <span class="kt-action-label">${tb('fetchData')}</span>
        </button>
        <button id="Collisions-refresh-btn" class="kt-action waves-effect" type="button" style="display:none;">
          <span class="kt-action-label">${tb('refresh')}</span>
        </button>
      </section>
    `;
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.Collisions.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.Collisions.help.overview'),
          image: {
            src: 'img/help/collisions/collisions-menu.png',
            alt: t7e('plugins.Collisions.help.imgAlt'),
            caption: t7e('plugins.Collisions.help.imgCaption'),
          },
        },
        {
          heading: t7e('plugins.Collisions.help.columnsHeading'),
          content: t7e('plugins.Collisions.help.columns'),
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.Collisions.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.Collisions.help.tip1'), t7e('plugins.Collisions.help.tip2'), t7e('plugins.Collisions.help.tip3')],
    };
  }

  // =========================================================================
  // Lifecycle methods
  // =========================================================================

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.uiManagerFinal_.bind(this));
    EventBus.getInstance().on(EventBusEvent.userLogin, this.onUserLogin_.bind(this));
    EventBus.getInstance().on(EventBusEvent.userLogout, this.onUserLogout_.bind(this));

    EventBus.getInstance().on(EventBusEvent.onCruncherMessage, () => {
      if (this.selectSatIdOnCruncher_ !== null) {
        // If selectedSatManager is loaded, set the selected sat to the one that was just added
        SatSelection.getInstance().select(this.selectSatIdOnCruncher_);

        this.selectSatIdOnCruncher_ = null;
      }
    });
  }

  private usesHostedScreen_(): boolean {
    return (settingsManager.plugins?.[this.id] as { keepTrackScreen?: boolean } | undefined)?.keepTrackScreen !== false;
  }

  protected uiManagerFinal_() {
    const root = getEl('kt-near', true);

    if (root && !this.screen_) {
      this.screen_ = bindScreen(
        root,
        this.usesHostedScreen_(),
        (pass) => {
          this.openPass_(pass.utc, pass.a, pass.b, passId(pass));
        },
        () => {
          this.updateToolbarForLoginState_();
          this.fetchCollisionData_();
        },
        (approach) => this.createPassAction_(approach)
      );
      if (this.isMenuButtonActive) {
        this.screen_.onOpen();
      }
    }

    getEl('Collisions-fetch-btn', true)?.addEventListener('click', () => {
      hideEl('Collisions-fetch-btn');
      showEl('Collisions-refresh-btn', 'flex');
      this.refreshEmptyState_();
      this.fetchCollisionData_();
    });

    getEl('Collisions-refresh-btn', true)?.addEventListener('click', () => {
      this.collisionList_ = [];
      this.fetchCollisionData_();
    });

    getEl('Collisions-menu', true)?.addEventListener('click', (evt: MouseEvent) => {
      // Walk up from the click target so nested markup (table cells or card
      // internals) still resolves to its `.Collisions-object` row/card.
      const el = (<HTMLElement>evt.target).closest('.Collisions-object') as HTMLElement | null;

      if (!el) {
        return;
      }

      const hiddenRow = el.dataset?.row;

      if (hiddenRow !== undefined) {
        showLoading(() => {
          this.eventClicked_(parseInt(hiddenRow));
        });
      }
    });
  }

  private fetchCollisionData_(): void {
    if (settingsManager.offlineMode || (this.screen_?.active() ?? this.usesHostedScreen_())) {
      return;
    }
    this.feed_.load();
  }

  private async requestCollisions_(): Promise<CloseApproach[]> {
    if (settingsManager.offlineMode) {
      throw new Error('Offline');
    }
    try {
      const response = await apiFetch(approachUrl('compact'), { credentials: 'omit', redirect: 'error' });

      if (response.ok === false) {
        throw new Error('Compact screening download failed');
      }
      const list = (await response.json()) as CollisionEvent[];

      if (!Array.isArray(list)) {
        throw new Error('The answer has no list of close approaches');
      }
      this.collisionList_ = list;
      this.createTable_();

      if (this.collisionList_.length === 0 && !this.feed_.isQuiet) {
        errorManagerInstance.warn(t7e('plugins.Collisions.errorMsgs.noCollisionsData'));
      }

      hideEl('Collisions-fetch-btn');
      showEl('Collisions-refresh-btn', 'flex');

      return list.map(toCloseApproach);
    } catch (e) {
      if (!this.feed_.isQuiet) {
        errorManagerInstance.warn(t7e('plugins.Collisions.errorMsgs.noCollisionsData'));
      }
      this.refreshEmptyState_();
      throw e;
    }
  }

  private onUserLogin_(): void {
    this.isLoggedIn_ = true;

    if (this.isMenuButtonActive) {
      if (this.screen_?.active()) {
        this.screen_.onLogin();

        return;
      }
      this.updateToolbarForLoginState_();
      if (this.collisionList_.length === 0) {
        this.fetchCollisionData_();
      }
    }
  }

  private onUserLogout_(): void {
    this.isLoggedIn_ = false;

    if (this.isMenuButtonActive) {
      this.updateToolbarForLoginState_();
    }
  }

  private updateToolbarForLoginState_(): void {
    const fetchBtn = getEl('Collisions-fetch-btn', true);
    const refreshBtn = getEl('Collisions-refresh-btn', true);

    if (this.isLoggedIn_) {
      if (fetchBtn) {
        hideEl(fetchBtn);
      }
      if (refreshBtn) {
        showEl(refreshBtn, 'flex');
      }
    } else {
      if (fetchBtn) {
        if (this.collisionList_.length === 0) {
          showEl(fetchBtn, 'flex');
        } else {
          hideEl(fetchBtn);
        }
      }
      if (refreshBtn) {
        if (this.collisionList_.length > 0) {
          showEl(refreshBtn, 'flex');
        } else {
          hideEl(refreshBtn);
        }
      }
    }

    this.refreshEmptyState_();
  }

  /**
   * True while the Fetch Data button is on screen. Empty-state copy keys off this so it never points
   * at a button the user cannot see (signed in, or after the first fetch, only Refresh is shown).
   */
  protected isFetchButtonShown_(): boolean {
    const fetchBtn = getEl('Collisions-fetch-btn', true);

    return !!fetchBtn && fetchBtn.style.display !== 'none';
  }

  /**
   * Hook run whenever the Fetch/Refresh toolbar changes or a fetch fails, so a view with an empty
   * state can re-render its copy. The OSS table has no empty state, so this is a no-op here.
   */
  protected refreshEmptyState_(): void {
    // Overridden by Pro.
  }

  /**
   * An extra control for one row of the daily screen, placed after the row. Its clicks do not open the row. The OSS menu
   * has none.
   */
  protected createPassAction_(_approach: CloseApproach): HTMLElement | null {
    // Overridden by Pro.
    return null;
  }

  private eventClicked_(row: number) {
    const event = this.collisionList_[row];

    this.openPass_(event.TOCA, event.SAT1, event.SAT2, String(event.ID));
  }

  private openPass_(utc: string, first: number, second: number, eventId: string) {
    jumpToTime(new Date(utc).getTime() - 1000 * 30);
    stopCameraAutoPan();

    const sat1 = first.toString().padStart(5, '0');
    const sat2 = second.toString().padStart(5, '0');

    keepTrackApi.getUiManager().doSearch(`${sat1},${sat2}`);
    const catalogManagerInstance = getCatalog();

    this.selectSatIdOnCruncher_ = catalogManagerInstance.sccNum2Id(parseInt(sat1));

    // Achievement signal: a conjunction event was opened (primary = SAT1, secondary = SAT2)
    const satId = this.selectSatIdOnCruncher_;
    const secondaryId = catalogManagerInstance.sccNum2Id(parseInt(sat2));

    this.scope_.reportAction({
      ...(typeof satId === 'number' ? { satId } : {}),
      ...(typeof secondaryId === 'number' ? { secondaryId } : {}),
      eventId,
    });
  }

  protected updateFeedNotice_(): void {
    const past = getEl('Collisions-past', true);

    if (past) {
      const now = Date.now();

      past.hidden = !this.collisionList_.length || !this.collisionList_.every((event) => Date.parse(event.TOCA) < now);
    }
  }

  protected createTable_(): void {
    try {
      const tbl = <HTMLTableElement>getEl('Collisions-table');

      tbl.innerHTML = ''; // Clear the table from old object data

      this.updateFeedNotice_();
      Collisions.createHeaders_(tbl);

      this.createBody_(tbl);
    } catch {
      errorManagerInstance.warn(t7e('plugins.Collisions.errorMsgs.errorProcessingCollisions'));
    }
  }

  private createBody_(tbl: HTMLTableElement) {
    for (let i = 0; i < this.collisionList_.length; i++) {
      this.createRow_(tbl, i);
    }
  }

  protected static createHeaders_(tbl: HTMLTableElement) {
    const th = (key: string) => t7e(`plugins.Collisions.table.${key}` as Parameters<typeof t7e>[0]);
    const tr = tbl.insertRow();
    const names = [th('toca'), th('sat1'), th('sat2'), th('maxProb'), th('minRange'), th('relSpeed')];

    for (const name of names) {
      const column = tr.insertCell();

      column.appendChild(document.createTextNode(name));
    }
  }

  protected createRow_(tbl: HTMLTableElement, i: number): HTMLTableRowElement {
    // Create a new row
    const tr = tbl.insertRow();

    tr.setAttribute('class', `${this.id}-object link`);
    tr.dataset.row = i.toString();

    // Populate the table with the data
    Collisions.createCell_(tr, this.collisionList_[i].TOCA.slice(0, 19).replace('T', ' '));
    Collisions.createCell_(tr, this.collisionList_[i].SAT1.toString());
    Collisions.createCell_(tr, this.collisionList_[i].SAT2.toString());
    Collisions.createCell_(tr, this.collisionList_[i].MAX_PROB.toFixed(3));
    Collisions.createCell_(tr, this.collisionList_[i].MIN_RNG.toString());
    Collisions.createCell_(tr, this.collisionList_[i].REL_SPEED.toFixed(2));

    return tr;
  }

  protected static createCell_(tr: HTMLTableRowElement, text: string): void {
    const cell = tr.insertCell();

    cell.appendChild(document.createTextNode(text));
  }
}
