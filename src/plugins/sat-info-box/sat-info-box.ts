/* eslint-disable max-lines */

import {
  burnStartNote,
  DraggableBox,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  escapeHtml,
  FocusTarget,
  formatCatalogSourceName,
  getContainerRoot,
  getEl,
  hideEl,
  html,
  type IKeyboardShortcut,
  INFO_CIRCLE_CLASS,
  isCurrentSelection,
  KeepTrackPlugin,
  keepTrackApi,
  NO_FOCUS_ID,
  plainValueText,
  SatSelection,
  SoundNames,
  settingsManager,
  showEl,
  ToastMsgType,
  t7e,
  withDraggabilly,
  writeAttrIfChanged,
  writeHtmlIfChanged,
} from '@keeptrack/plugin-api';
import { isPlaceholderIntlDes } from '@keeptrack/plugin-api/analysis';
import {
  CONFIDENCE_BAND_CSS_COLOR,
  country2flagIcon,
  formatPositionErrorKm,
  getElsetReceivedAt,
  getPositionError,
  isSyntheticVimpel,
  OemSatellite,
} from '@keeptrack/plugin-api/catalog';
import { attachSatInfoBoxHost, HostEventBus } from '@keeptrack/plugin-api/internal';
import bookmarkAddPng from '@public/img/icons/bookmark-add.png';
import bookmarkRemovePng from '@public/img/icons/bookmark-remove.png';
import contentCopyPng from '@public/img/icons/content-copy.png';
import type Draggabilly from 'draggabilly';
// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
import { BaseObject, CatalogSource, Satellite } from 'ootk';
import { watchPhoneHelpIcons } from './phone-help-icons';
import { CONTAINER_ID, EL, SECTIONS } from './sat-info-box-html';
import './sat-info-box.css';

// Selection fields form one identity snapshot. Idle DOM writes can outlive the
// selected OEM slot and mix their old header with a newly rendered orbit.
const setInnerHtml = (id: string, value: string): void => {
  const element = getEl(id, true);

  if (element) {
    element.innerHTML = value;
  }
};

/** True for a row that is hidden with display none (it must not appear in the copy output). */
const isHiddenInfoRow_ = (row: Element): boolean => row instanceof HTMLElement && row.offsetParent === null && row.style.display === 'none';

/**
 * This class controls all the functionality of the satellite info box.
 * There are select events and update events that are registered to the Event Bus.
 */
/** Plain-text dump of the info box rows ("Key: value" per line) headed by the object name and UTC time. */
export const buildInfoBoxText = (box: HTMLElement | null, time: Date): string => {
  if (!box) {
    return '';
  }
  const name = box.querySelector(`#${EL.NAME}`)?.textContent?.trim() ?? '';
  const lines = [`${name} (${time.toISOString()} UTC)`];

  box.querySelectorAll('.sat-info-row').forEach((row) => {
    if (isHiddenInfoRow_(row)) {
      return;
    }
    const key = plainValueText(row.querySelector('.sat-info-key'));
    const value = plainValueText(row.querySelector('.sat-info-value'));

    if (key && value) {
      lines.push(`${key}: ${value}`);
    }
  });

  return lines.join('\n');
};

/**
 * Plain-text summary of the secondary object for the combined copy output: name, identifiers and, for satellites,
 * the main orbit values. Pure so it can be unit tested without the DOM.
 */
export const buildSecondaryText = (obj: BaseObject | null | undefined, heading: string): string => {
  if (!obj) {
    return '';
  }
  const sat = obj as Partial<Satellite>;
  const lines = [`--- ${heading} ---`, obj.name];
  const add = (key: string, value: string | number | undefined, unit = ''): void => {
    if (value !== undefined && value !== '' && !(typeof value === 'number' && !Number.isFinite(value))) {
      lines.push(`${key}: ${typeof value === 'number' ? value.toFixed(2) : value}${unit}`);
    }
  };

  add('NORAD', sat.sccNum);
  add('COSPAR', sat.intlDes);
  add('Inclination', sat.inclination, ' deg');
  add('Period', sat.period, ' min');
  add('Apogee', sat.apogee, ' km');
  add('Perigee', sat.perigee, ' km');

  return lines.join('\n');
};

export class SatInfoBox extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = [
    'sat-info-header',
    'sat-info-title',
    'sat-info-title-name',
    'sat-infobox-fi',
    'sat-infobox',
    'sat-identifier-data',
    'sat-identifier-data-collapse',
    'sat-intl-des',
    'sat-objnum',
    'sat-alt-name',
  ];

  readonly id = 'SatInfoBox';
  dependencies_: string[] = [];

  /** Maximum number of 500 ms retries while waiting for the info box HTML to be ready. */
  private static readonly MAX_HTML_READY_RETRIES_ = 20;

  static readonly containerId_ = 'sat-infobox';
  /** Info box height from the last ResizeObserver callback (layout is clean there); null until the observer has reported. */
  private static observedBoxHeight_: number | null = null;
  private static boxResizeObserver_: ResizeObserver | null = null;

  protected override onDestroy(): void {
    SatInfoBox.boxResizeObserver_?.disconnect();
    SatInfoBox.boxResizeObserver_ = null;
  }
  private readonly infoBoxElements_: {
    html: string | null;
    order: number;
  }[] = [];
  private isVisible_ = false;
  private isHtmlReady_ = false;
  private selectionRevision_ = 0;

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'i',
        callback: () => this.toggle(),
      },
    ];
  }

  /** DOM ids of the title row and the name element, for plugins that add rows beside them (read through `getPlugin('SatInfoBox')`). */
  getTitleElementIds(): { readonly title: string; readonly name: string } {
    return { title: EL.TITLE, name: EL.NAME };
  }

  addHtml(): void {
    super.addHtml();

    // App and facade code reach this box through the host slot, never through the class.
    this.scope_.track(
      attachSatInfoBoxHost({
        addSection: (section) => this.addElement(section),
        wireCollapsibleSection: (section) => this.addListenerToCollapseElement(section),
        repositionForSearchResults: () => this.initPosition(getEl(SatInfoBox.containerId_, true), false),
      })
    );

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.uiManagerFinal_.bind(this));
  }

  addJs(): void {
    super.addJs();
    EventBus.getInstance().on(EventBusEvent.onWatchlistUpdated, (watchlistList: { id: number; inView: boolean }[]) => {
      const isOnList = watchlistList.some(({ id }) => id === FocusTarget.getInstance().primaryId);
      const toggleEl = getEl('sat-watchlist-toggle', true) as HTMLImageElement | null;

      if (toggleEl) {
        if (isOnList) {
          writeAttrIfChanged(toggleEl, 'src', bookmarkRemovePng);
          toggleEl.classList.replace('off-watchlist', 'on-watchlist');
        } else {
          writeAttrIfChanged(toggleEl, 'src', bookmarkAddPng);
          toggleEl.classList.replace('on-watchlist', 'off-watchlist');
        }
      }
    });

    // Deselecting an object resets the search box offset and hides the box.
    EventBus.getInstance().on(EventBusEvent.selectionCleared, () => {
      SatInfoBox.setSearchBoxBottom('0px');
      this.hide();
    });

    EventBus.getInstance().on(EventBusEvent.selectSatData, (obj?: BaseObject) => {
      if (!SatInfoBox.isCurrentSelection(obj)) {
        return;
      }
      const revision = ++this.selectionRevision_;

      this.renderSelection_(obj, revision);
    });

    // The error grows with the age of the orbit data, so it follows the simulation clock like the age row.
    EventBus.getInstance().on(EventBusEvent.updateSelectBox, (obj?: BaseObject) => {
      if (this.isHtmlReady_ && obj instanceof Satellite && SatInfoBox.isCurrentSelection(obj)) {
        this.updateConfidenceDom_(obj);
      }
    });
  }

  static isCurrentSelection(obj?: BaseObject): boolean {
    return isCurrentSelection(obj);
  }

  addElement(element: { html: string | null; order: number }): void {
    this.infoBoxElements_.push(element);
  }

  getElements(): { html: string | null; order: number }[] {
    return this.infoBoxElements_.sort((a, b) => a.order - b.order);
  }

  withClickSound<T extends unknown[]>(handler: (...args: T) => unknown): (...args: T) => unknown {
    return (...args: T) => {
      // This code will run before the handler
      keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);

      return handler.apply(this, args);
    };
  }

  initPosition(satInfoboxDom: HTMLElement | null, isShow = true) {
    if (!satInfoboxDom) {
      return;
    }

    satInfoboxDom.classList.remove('satinfo-fixed');
    satInfoboxDom.removeAttribute('style');

    if (isShow) {
      satInfoboxDom.style.display = 'block';
    }
    if (satInfoboxDom.id === SatInfoBox.containerId_) {
      document.body?.classList.toggle('kt-satinfo-open', isShow);
    }

    const searchBoxHeight = satInfoboxDom?.getBoundingClientRect().height ?? 0;
    const bottomMenuTop = parseFloat(document.documentElement.style.getPropertyValue('--bottom-menu-top')) || 0;

    SatInfoBox.setSearchBoxBottom(`${searchBoxHeight + bottomMenuTop}px`);
  }

  addListenerToCollapseElement(section: HTMLElement | null, isCollapsedRef?: { value: boolean }): void {
    const collapseEl = getEl(`${section?.id}-collapse`);
    const collapseElParent = getEl(`${section?.id}-collapse`)?.parentElement;

    if (!collapseEl || !collapseElParent || !section) {
      return;
    }

    collapseElParent.addEventListener('click', () => {
      section.classList.toggle('collapsed');
      collapseEl.classList.toggle('collapse-closed');

      // Optional legacy ref support for callers that still track collapse state externally
      if (isCollapsedRef) {
        isCollapsedRef.value = !isCollapsedRef.value;
      }

      if (collapseEl.classList.contains('collapse-closed')) {
        collapseEl.textContent = 'expand_more';
      } else {
        collapseEl.textContent = 'expand_less';
      }
    });
  }

  /**
   * The docked box is anchored by `bottom` with `top: auto`, which Draggabilly reads as y = 0, so the first
   * drag from the dock jumped the box to the top edge (#49). Pin the box at its current on-screen position
   * with explicit top/left and tell Draggabilly the same numbers, so the box stays under the pointer.
   */
  static freezeFloatingGeometry_(
    draggie: { position: { x: number; y: number }; startPosition?: { x: number; y: number } },
    el: HTMLElement,
    container: HTMLElement,
    topInset = 0
  ): void {
    const rect = el.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    const x = Math.max(0, Math.round(rect.left - containerRect.left));
    const y = Math.max(topInset, Math.round(rect.top - containerRect.top));

    el.style.bottom = 'auto';
    el.style.right = 'auto';
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    draggie.position.x = x;
    draggie.position.y = y;
    if (draggie.startPosition) {
      draggie.startPosition.x = x;
      draggie.startPosition.y = y;
    }
  }

  /** Pulls a just-enlarged floating box back inside its container and refreshes Draggabilly's containment. */
  static clampAfterResize_(
    draggie: { position: { x: number; y: number }; startPosition?: { x: number; y: number }; relativeStartPosition?: { x: number; y: number }; measureContainment?: () => void },
    el: HTMLElement,
    container: HTMLElement,
    topInset = 0
  ): void {
    const overflow = el.getBoundingClientRect().bottom - container.getBoundingClientRect().bottom;

    if (overflow > 0) {
      const newTop = Math.max(topInset, draggie.position.y - overflow);

      draggie.position.y = newTop;
      if (draggie.startPosition) {
        draggie.startPosition.y = newTop;
      }
      el.style.top = `${newTop}px`;
    }
    draggie.measureContainment?.();
    SatInfoBox.applyTopInset_(draggie, topInset);
  }

  /** Pixel height of the top bar (nav, classification bar and time slider) the floating box must stay below (#49). */
  static getTopInsetPx_(container: HTMLElement): number {
    const probe = document.createElement('div');

    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:1px;height:var(--top-menu-height, 50px)';
    container.appendChild(probe);
    const inset = probe.getBoundingClientRect().height;

    probe.remove();

    return Number.isFinite(inset) ? Math.round(inset) : 0;
  }

  /**
   * Draggabilly contains the drag inside the container; shrink that containment from the top so the header can
   * never be dragged under the top bar, where it could not be grabbed again (#49). Call after measureContainment.
   */
  static applyTopInset_(draggie: { relativeStartPosition?: { x: number; y: number } }, topInset: number): void {
    if (topInset > 0 && draggie.relativeStartPosition) {
      draggie.relativeStartPosition.y -= topInset;
    }
  }

  /**
   * Draggabilly only starts a drag while `isPointerDown` is false, and only clears it when a matching
   * pointerup or pointercancel reaches the window. A release that never arrives (the box hidden or the
   * window blurred mid-press, a handler swallowing the event) leaves it true, and the next press from the
   * docked box is ignored or drags on hover (#49). Clear that state by hand.
   */
  static releaseStalePointer_(draggie: { isPointerDown?: boolean; isDragging?: boolean; pointerDone?: () => void; element?: HTMLElement }): boolean {
    if (!draggie.isPointerDown && !draggie.isDragging) {
      return false;
    }
    if (draggie.isPointerDown) {
      draggie.pointerDone?.();
    }
    draggie.isDragging = false;
    if (draggie.element) {
      draggie.element.classList.remove('is-dragging', 'is-pointer-down');
      draggie.element.style.transform = '';
    }

    return true;
  }

  private draggie_: Draggabilly | null = null;

  private initDraggabilly() {
    if (!settingsManager.isMobileModeEnabled) {
      withDraggabilly((Ctor) =>
        this.attachDraggie_(
          new Ctor(getEl(SatInfoBox.containerId_)!, {
            containment: getContainerRoot(),
          })
        )
      );
    }

    this.initDraggieEvents_();
  }

  private attachDraggie_(draggie: Draggabilly) {
    this.draggie_ = draggie;
    draggie.on('dragStart', () => {
      const satInfoBoxElement = getEl(SatInfoBox.containerId_)!;

      // Only write what changes: a repeat drag finds the floating geometry already in place.
      if (satInfoBoxElement.style.height !== 'fit-content') {
        satInfoBoxElement.style.height = 'fit-content';
      }
      if (satInfoBoxElement.style.maxHeight !== '80%') {
        satInfoBoxElement.style.maxHeight = '80%';
      }
      SatInfoBox.setSearchBoxBottom('0px');
      satInfoBoxElement.classList.remove('satinfo-fixed');

      const searchResults = getEl('search-results')!;

      if (searchResults.style.maxHeight !== '85%') {
        searchResults.style.maxHeight = '85%';
      }

      // Draggabilly measured position and containment before this handler grew the box (45% to 80% max
      // height) and undocked it, so pin the final floating geometry now, then re-clamp and re-measure.
      const containerRoot = getContainerRoot();
      const topInset = SatInfoBox.getTopInsetPx_(containerRoot);

      SatInfoBox.freezeFloatingGeometry_(draggie, satInfoBoxElement, containerRoot, topInset);
      SatInfoBox.clampAfterResize_(draggie, satInfoBoxElement, containerRoot, topInset);
    });

    draggie.on('pointerDown', () => {
      getEl(SatInfoBox.containerId_)!.style.zIndex = DraggableBox.increaseMaxZIndex().toString();
    });
  }

  private initDraggieEvents_() {
    // If right click kill and reinit
    const satInfobox = getEl(SatInfoBox.containerId_)!;

    // Capture phase, so it runs before Draggabilly's own pointerdown handler: a fresh press means any
    // recorded press is stale.
    this.scope_.listen(
      satInfobox,
      'pointerdown',
      () => {
        if (this.draggie_) {
          SatInfoBox.releaseStalePointer_(this.draggie_ as unknown as Parameters<typeof SatInfoBox.releaseStalePointer_>[0]);
        }
      },
      true
    );

    this.scope_.listen(satInfobox, 'mousedown', (e) => {
      if ((e as MouseEvent).button === 2) {
        this.initPosition(satInfobox);
        getEl('search-results')!.style.maxHeight = '';
        getEl(SatInfoBox.containerId_)!.style.zIndex = DraggableBox.increaseMaxZIndex().toString();
      }
    });
  }

  private uiManagerFinal_(): void {
    this.createContainer(); // This is run during the uiManagerFinal event to ensure the rest of the DOM is ready

    // Now that is is loaded, reset the sizing and location
    this.initPosition(getEl(SatInfoBox.containerId_), false);
    SatInfoBox.observeBoxHeight_();

    this.addListenerToCollapseElement(getEl(`${SECTIONS.IDENTIFIERS}`));
    this.addCopyListeners_();
    getEl(EL.COPY_VALUES, true)?.addEventListener('click', () => this.copyAllValues_());

    HostEventBus.getInstance().emit(EventBusEvent.satInfoBoxAddListeners);
  }

  /** Wires the click-to-copy behavior on the NORAD and COSPAR identifier values. */
  private addCopyListeners_(): void {
    [EL.OBJNUM, EL.INTL_DES].forEach((elementId) => {
      getEl(elementId, true)?.addEventListener(
        'click',
        this.withClickSound(() => this.copyIdentifier_(elementId))
      );
    });
  }

  /**
   * Copies the displayed identifier value to the clipboard and confirms with a toast.
   * Skips empty or "not available" values and degrades gracefully when the
   * Clipboard API is unavailable (e.g. insecure contexts or older browsers).
   */
  /** Copies every visible key/value row of the info box, with the object name and UTC time, as plain text. A secondary object, when chosen, is appended as its own block. */
  private copyAllValues_(): void {
    let text = buildInfoBoxText(getEl(SatInfoBox.containerId_, true), keepTrackApi.getTimeManager().simulationTimeObj);
    const secondary = SatSelection.getInstance().secondarySatObj;

    if (secondary) {
      text += `\n\n${buildSecondaryText(secondary, t7e('satInfoBox.export.secondary' as Parameters<typeof t7e>[0]))}`;
    }

    navigator.clipboard
      .writeText(text)
      .then(() => keepTrackApi.getUiManager().toast(t7e('satInfoBox.export.copied' as Parameters<typeof t7e>[0]), ToastMsgType.normal))
      .catch(() => {
        // Clipboard write was rejected (e.g. permissions); nothing to clean up
      });
  }

  private copyIdentifier_(elementId: string): void {
    const value = plainValueText(getEl(elementId, true));
    const notAvailable = t7e('satInfoBox.notAvailable' as Parameters<typeof t7e>[0]);
    const notAvailableJsc = t7e('satInfoBox.notAvailableJscVimpel' as Parameters<typeof t7e>[0]);

    if (!value || value === notAvailable || value === notAvailableJsc) {
      return;
    }

    // Feature-detect: jsdom and insecure contexts do not provide navigator.clipboard
    if (!navigator.clipboard?.writeText) {
      return;
    }

    navigator.clipboard
      .writeText(value)
      .then(() => {
        const message = t7e('satInfoBox.copy.copied' as Parameters<typeof t7e>[0]);

        keepTrackApi.getUiManager().toast(message, ToastMsgType.normal);
      })
      .catch(() => {
        // Clipboard write was rejected (e.g. permissions); nothing to clean up
      });
  }

  private createContainer(): void {
    this.addElement({ html: this.createHeader(), order: 0 });
    this.addElement({ html: this.createIdentifiersSection(), order: 2 });
    // Make sure we have all the dynamic html elements before getting the order
    HostEventBus.getInstance().emit(EventBusEvent.satInfoBoxInit);

    const elements = this.getElements();

    getEl('canvas-holder')?.insertAdjacentHTML(
      'beforeend',
      html`
        <div id="${CONTAINER_ID}" class="text-select satinfo-fixed start-hidden keyboard-priority" tabindex="0" role="region"
          aria-label="${t7e('satInfoBox.export.region' as Parameters<typeof t7e>[0])}">
          ${elements
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map((el) => el.html ?? '')
            .join('')}
        </div>
      `
    );

    HostEventBus.getInstance().emit(EventBusEvent.satInfoBoxFinal);

    // Create a Sat Info Box Initializing Script
    this.initDraggabilly();

    this.isHtmlReady_ = true;

    const box = getEl(CONTAINER_ID, true);

    if (box) {
      this.scope_.track(watchPhoneHelpIcons(box));
    }
  }

  private createHeader(): string {
    return html`
      <div id="${EL.CONTAINER}">
        <div id="${EL.TITLE}" class="center-text">
          <span id="${EL.NAME}">This is a title</span>
          <span id="${EL.FLAG}" class="fi"></span>
          <button id="${EL.COPY_VALUES}" type="button" class="sat-info-copy-values"
            aria-label="${t7e('satInfoBox.export.copyValues' as Parameters<typeof t7e>[0])}"
            kt-tooltip="${t7e('satInfoBox.export.copyValues' as Parameters<typeof t7e>[0])}"><img class="sat-watchlist-icon off-watchlist" src="${contentCopyPng}" alt="" /></button>
        </div>
      </div>
    `;
  }

  private createIdentifiersSection(): string {
    return html`
      <div id="${SECTIONS.IDENTIFIERS}">
        <div class="sat-info-section-header">
          <span>${t7e('satInfoBox.title')}</span>
          <span id="${SECTIONS.IDENTIFIERS}-collapse" class="section-collapse material-icons">expand_less</span>
        </div>
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.Cospar.tooltip')}">${t7e('satInfoBox.Cospar.label')}</div>
          <div class="sat-info-value sat-info-copyable" id="${EL.INTL_DES}"
            kt-tooltip="${t7e('satInfoBox.copy.tooltip' as Parameters<typeof t7e>[0])}">xxxx-xxxA</div>
        </div>
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.Norad.tooltip')}">${t7e('satInfoBox.Norad.label')}</div>
          <div class="sat-info-value sat-info-copyable" id="${EL.OBJNUM}"
            kt-tooltip="${t7e('satInfoBox.copy.tooltip' as Parameters<typeof t7e>[0])}">99999</div>
        </div>
        ${
          settingsManager.plugins.SatInfoBoxObject?.isShowAltName !== false
            ? html`
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.AltName.tooltip')}">${t7e('satInfoBox.AltName.label')}</div>
          <div class="sat-info-value" id="${EL.ALT_NAME}">${t7e('satInfoBox.AltName.label')}</div>
        </div>`
            : ''
        }
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.AltId.tooltip')}">${t7e('satInfoBox.AltId.label')}</div>
          <div class="sat-info-value" id="${EL.ALT_ID}">99999</div>
        </div>
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.Source.tooltip')}">${t7e('satInfoBox.Source.label')}</div>
          <div class="sat-info-value" id="${EL.SOURCE}">USSF</div>
        </div>
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.Received.tooltip')}">${t7e('satInfoBox.Received.label')}</div>
          <div class="sat-info-value" id="${EL.RECEIVED}">2026-01-01 00:00 UTC</div>
        </div>
        <p class="sat-info-note" id="${EL.VALID_FROM}" style="display: none;"></p>
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.Confidence.tooltip')}">${t7e('satInfoBox.Confidence.label')}</div>
          <div class="sat-info-value" id="${EL.CONFIDENCE}">${t7e('satInfoBox.Confidence.high' as Parameters<typeof t7e>[0])}</div>
        </div>
        <div class="sat-info-row sat-only-info">
          <div class="sat-info-key" kt-tooltip="${t7e('satInfoBox.PositionError.tooltip')}">${t7e('satInfoBox.PositionError.label')}</div>
          <div class="sat-info-value" id="${EL.POSITION_ERROR}">0.5 km</div>
        </div>
      </div>
    `;
  }

  /**
   * Show or hide an optional alternate-identity field (alt name / alt id) and,
   * when shown, set its value. No-op if the element or its parent is missing.
   */
  private static updateAltField_(elId: string, isVisible: boolean, value: string): void {
    const el = getEl(elId, true);

    if (!el?.parentElement) {
      return;
    }

    if (isVisible) {
      showEl(el.parentElement, 'flex');
      writeHtmlIfChanged(el, escapeHtml(value ?? ''));
    } else {
      hideEl(el.parentElement);
    }
  }

  /** Blanks one info value in place, keeping form controls, nested identity fields and info circle glyphs. */
  private static blankInfoValue_(element: Element): void {
    // Rows holding a form control (Doppler Ref Preset select, Ref Frequency input + unit) are settings, not
    // per-object values: blanking them emptied the select's option labels and the " MHz" unit (#350).
    if (element.querySelector('select, input, textarea')) {
      return;
    }
    // Preserve nested identity fields (for example launch site/pad IDs).
    const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = textNodes.nextNode();

    while (node) {
      // The "i" glyph of an info circle must survive a deselect, or every circle renders empty after the next selection (#277)
      if (!node.parentElement?.closest(`.${INFO_CIRCLE_CLASS}`)) {
        node.textContent = '';
      }
      node = textNodes.nextNode();
    }
    element.removeAttribute('kt-tooltip');
  }

  /** Resets the box to its empty state when the selection is cleared. */
  private clearSelectionDisplay_(): void {
    this.hide();
    const container = getEl(SatInfoBox.containerId_, true);

    container?.querySelectorAll('.sat-info-value').forEach((element) => {
      SatInfoBox.blankInfoValue_(element);
    });
    setInnerHtml(EL.NAME, '');
    setInnerHtml(EL.ALT_NAME, '');
    setInnerHtml(EL.ALT_ID, '');
    getEl(EL.FLAG, true)?.setAttribute('class', '');
  }

  private renderSelection_(obj: BaseObject | undefined, revision: number, retries = 0): void {
    if (revision !== this.selectionRevision_ || !SatInfoBox.isCurrentSelection(obj)) {
      return;
    }
    if (!obj) {
      this.clearSelectionDisplay_();

      return;
    }
    if (!this.isHtmlReady_) {
      if (retries < SatInfoBox.MAX_HTML_READY_RETRIES_) {
        setTimeout(() => this.renderSelection_(obj, revision, retries + 1), 500);
      }

      return;
    }
    this.updateHeaderData_(obj);
    this.selectSat_(this, obj);
  }

  private updateHeaderData_(obj: BaseObject, retries = 0): void {
    if (!obj || obj.isStatic() || obj.isSensor()) {
      return;
    }

    if (!this.isHtmlReady_) {
      if (retries >= SatInfoBox.MAX_HTML_READY_RETRIES_) {
        console.warn('SatInfoBox HTML never became ready; giving up on header update');
        errorManagerInstance.warn(t7e('satInfoBox.errorMsgs.htmlNotReady'));

        return;
      }
      setTimeout(() => this.updateHeaderData_(obj, retries + 1), 500);

      return;
    }

    // Catalog strings can come from an external catalog (?tle=, OEM files): escape before they reach innerHTML.
    setInnerHtml(EL.NAME, escapeHtml(obj.name ?? ''));

    SatInfoBox.restoreSatOnlyRows_(obj);
    SatInfoBox.updateFlag_(obj);
    SatInfoBox.updateAltFields_(obj);

    /*
     * TODO:
     * getEl('edit-satinfo-link').innerHTML = "<a class='iframe' href='editor.htm?scc=" + sat.sccNum + "&popup=true'>Edit Satellite Info</a>";
     */

    const notAvailable = t7e('satInfoBox.notAvailable' as Parameters<typeof t7e>[0]);

    SatInfoBox.resetConfidenceForNonSatellite_(obj, notAvailable);
    this.updateIdentifierRows_(obj, notAvailable);
  }

  private static restoreSatOnlyRows_(obj: BaseObject): void {
    if (obj instanceof Satellite || obj instanceof OemSatellite) {
      /*
       * Restore only the rows the mission plugin hid for a non-satellite. Rows that decide their own
       * visibility per selection (apparent magnitude, sun) are skipped: forcing them to flex here and
       * letting their owner hide them again later changed the box height twice on every selection.
       */
      getContainerRoot()
        .querySelectorAll<HTMLElement>('.sat-only-info:not([data-kt-self-managed])')
        .forEach((el) => {
          showEl(el, 'flex');
        });
    }
  }

  private static updateFlag_(obj: BaseObject): void {
    const flagEl = getEl(EL.FLAG, true);

    if (flagEl) {
      const countryCode = obj instanceof OemSatellite ? obj.country : (obj as Satellite).country;
      const sccNum5 = obj instanceof OemSatellite ? obj.sccNum5 : (obj as Satellite).sccNum5;

      const flagClasses = obj.isSatellite() && sccNum5 === '25544' ? 'fi fi-iss' : `fi ${country2flagIcon(countryCode)}`;

      if (flagEl.classList.value !== flagClasses) {
        flagEl.classList.value = flagClasses;
      }
    }
  }

  private static updateAltFields_(obj: BaseObject): void {
    const isShowAltName = settingsManager.plugins.SatInfoBoxObject?.isShowAltName !== false;
    const isHasAltName: boolean = isShowAltName && !!((obj as Satellite)?.altName && (obj as Satellite).altName !== '');
    const isHasAltId: boolean = !!((obj as Satellite)?.altId && (obj as Satellite).altId !== '');

    SatInfoBox.updateAltField_(EL.ALT_NAME, isHasAltName, (obj as Satellite).altName);
    SatInfoBox.updateAltField_(EL.ALT_ID, isHasAltId, (obj as Satellite).altId);
  }

  private static resetConfidenceForNonSatellite_(obj: BaseObject, notAvailable: string): void {
    if (!(obj instanceof Satellite)) {
      setInnerHtml(EL.CONFIDENCE, notAvailable);
      setInnerHtml(EL.POSITION_ERROR, notAvailable);
      const confidence = getEl(EL.CONFIDENCE, true);

      if (confidence) {
        confidence.style.color = '';
      }
    }
  }

  private updateIdentifierRows_(obj: BaseObject, notAvailable: string): void {
    if (obj.isMissile()) {
      setInnerHtml(EL.INTL_DES, notAvailable);
      setInnerHtml(EL.OBJNUM, notAvailable);
      setInnerHtml(EL.SOURCE, notAvailable);
      setInnerHtml(EL.RECEIVED, notAvailable);
    } else if (obj instanceof OemSatellite) {
      SatInfoBox.updateOemIdentifierRows_(obj, notAvailable);
    } else {
      this.updateCatalogIdentifierRows_(obj as Satellite, notAvailable);
    }
    SatInfoBox.updateValidFrom_((obj as Satellite).sccNum ?? '');
  }

  private static updateOemIdentifierRows_(obj: OemSatellite, notAvailable: string): void {
    const oemSat = obj as OemSatellite;

    setInnerHtml(EL.INTL_DES, oemSat.intlDes ? escapeHtml(oemSat.intlDes) : notAvailable);
    setInnerHtml(EL.OBJNUM, oemSat.sccNum ? escapeHtml(oemSat.sccNum) : notAvailable);
    setInnerHtml(EL.SOURCE, oemSat.source ? escapeHtml(oemSat.source) : t7e('satInfoBox.oemFile' as Parameters<typeof t7e>[0]));
    setInnerHtml(EL.RECEIVED, notAvailable);
  }

  /** Says from when the orbit of a maneuvered copy is valid; hidden for every other object. */
  private static updateValidFrom_(sccNum: string): void {
    const el = getEl(EL.VALID_FROM, true);

    if (el) {
      el.textContent = burnStartNote(sccNum, Number.NEGATIVE_INFINITY);
      el.style.display = el.textContent ? '' : 'none';
    }
  }

  private updateCatalogIdentifierRows_(sat: Satellite, notAvailable: string): void {
    setInnerHtml(EL.INTL_DES, !sat.intlDes || sat.intlDes === 'none' || isPlaceholderIntlDes(sat) ? notAvailable : escapeHtml(sat.intlDes));
    // Synthetic JSC objects have no NORAD number or COSPAR ID; real ones served
    // from a newer Vimpel elset keep theirs.
    if (isSyntheticVimpel(sat)) {
      const notAvailableJsc = t7e('satInfoBox.notAvailableJscVimpel' as Parameters<typeof t7e>[0]);

      setInnerHtml(EL.OBJNUM, notAvailableJsc);
      setInnerHtml(EL.INTL_DES, notAvailableJsc);
    } else {
      setInnerHtml(EL.OBJNUM, escapeHtml(sat.sccNum ?? ''));
      // satObjNumDom.setAttribute('data-tooltip', `${FormatTle.convert6DigitToA5(sat.sccNum)}`);
    }

    setInnerHtml(EL.SOURCE, escapeHtml(SatInfoBox.formatSourceName(sat.source ?? CatalogSource.CELESTRAK)));

    const receivedAt = getElsetReceivedAt(sat);

    setInnerHtml(EL.RECEIVED, receivedAt ? `${receivedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC` : notAvailable);

    this.updateConfidenceDom_(sat);
  }

  static formatSourceName(source: string): string {
    return formatCatalogSourceName(source);
  }

  private updateConfidenceDom_(sat: Satellite) {
    if (!sat || sat.isStatic() || sat.isSensor()) {
      return;
    }

    const error = getPositionError(sat, keepTrackApi.getTimeManager().simulationTimeObj);
    let color = '';
    let text = t7e('satInfoBox.notAvailable' as Parameters<typeof t7e>[0]);

    if (settingsManager.dataSources.externalTLEsOnly) {
      text = t7e('satInfoBox.Confidence.external' as Parameters<typeof t7e>[0]);
      color = 'gray';
    } else if (error) {
      text = t7e(`satInfoBox.Confidence.${error.band}` as Parameters<typeof t7e>[0]);
      color = CONFIDENCE_BAND_CSS_COLOR[error.band];
    }

    setInnerHtml(EL.CONFIDENCE, text);
    const confidenceDom = getEl(EL.CONFIDENCE, true);

    if (confidenceDom && confidenceDom.style.color !== color) {
      confidenceDom.style.color = color;
    }

    setInnerHtml(
      EL.POSITION_ERROR,
      error
        ? `~${formatPositionErrorKm(error.km)}, ${t7e(`satInfoBox.PositionError.${error.basis}` as Parameters<typeof t7e>[0])}`
        : t7e('satInfoBox.notAvailable' as Parameters<typeof t7e>[0])
    );
  }

  /** Tracks the info box height without reading layout during selection; each size change re-syncs the search box offset. */
  private static observeBoxHeight_(): void {
    const box = getEl(SatInfoBox.containerId_, true);

    if (!box || typeof ResizeObserver === 'undefined') {
      return;
    }
    SatInfoBox.boxResizeObserver_?.disconnect();
    SatInfoBox.boxResizeObserver_ = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];

      // contentRect excludes padding and border (phone bottom border), so the fallback reads the full border box.
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height;

      SatInfoBox.observedBoxHeight_ = height;
      if (height <= 0) {
        // The box is hidden (e.g. after deselection): keep the reset offset instead of re-syncing over it with the bottom menu top.
        SatInfoBox.setSearchBoxBottom('0px');

        return;
      }
      SatInfoBox.syncSearchBoxBottom_();
    });
    SatInfoBox.boxResizeObserver_.observe(box);
  }

  /** Keeps the search box clear of the info box (and the bottom menu) by moving its bottom edge. */
  private static syncSearchBoxBottom_(): void {
    const satInfoBoxDom = getEl(SatInfoBox.containerId_);
    // Get the height of the DOM
    // Selection shows the box first, so a rect read here forced a layout. The observer reports the new height after layout.
    const isOpen = keepTrackApi.getUiManager().searchManager.isResultsOpen;
    const searchBoxHeight = (isOpen ? (SatInfoBox.observedBoxHeight_ ?? satInfoBoxDom?.getBoundingClientRect().height) : 0) ?? 0;
    const bottomMenuTop = parseFloat(document.documentElement.style.getPropertyValue('--bottom-menu-top')) || 0;

    SatInfoBox.setSearchBoxBottom(`${searchBoxHeight + bottomMenuTop}px`);
  }

  private selectSat_(satInfoBox: SatInfoBox, obj?: BaseObject, retries = 0): void {
    if (!obj) {
      return;
    }

    if (obj.isSensor()) {
      return;
    }

    if (!this.isHtmlReady_) {
      if (retries >= SatInfoBox.MAX_HTML_READY_RETRIES_) {
        console.warn('SatInfoBox HTML never became ready; giving up on select update');
        errorManagerInstance.warn(t7e('satInfoBox.errorMsgs.htmlNotReady'));

        return;
      }
      setTimeout(() => this.selectSat_(satInfoBox, obj, retries + 1), 500);

      return;
    }

    satInfoBox.show();

    SatInfoBox.syncSearchBoxBottom_();

    if (obj.isSatellite()) {
      this.setSatInfoBoxSatellite_();
    } else {
      this.setSatInfoBoxMissile_();
    }
  }

  private setSatInfoBoxMissile_() {
    // TODO: There is an interdependency with SatCoreInfoBox and SelectSatManager.
    ['sat-apogee', 'sat-perigee', 'sat-inclination', 'sat-eccentricity', 'sat-raan', 'sat-argPe', 'sat-stdmag', 'sat-configuration', 'sat-elset-age', 'sat-period'].forEach(
      (id) => {
        const el = getEl(id, true);

        if (!el?.parentElement) {
          return;
        }
        hideEl(el.parentElement);
      }
    );

    const satMissionData = getEl('sat-mission-data', true);

    if (satMissionData) {
      hideEl(satMissionData);
    }

    const satIdentifierData = getEl('sat-identifier-data', true);

    if (satIdentifierData) {
      hideEl(satIdentifierData);
    }
  }

  private setSatInfoBoxSatellite_() {
    // TODO: There is an interdependency with SatCoreInfoBox and SelectSatManager.
    ['sat-apogee', 'sat-perigee', 'sat-inclination', 'sat-eccentricity', 'sat-raan', 'sat-argPe', 'sat-stdmag', 'sat-configuration', 'sat-elset-age', 'sat-period'].forEach(
      (id) => {
        const el = getEl(id, true);

        if (!el?.parentElement) {
          return;
        }
        showEl(el.parentElement, 'flex');
      }
    );

    const satIdentifierData = getEl('sat-identifier-data', true);

    if (satIdentifierData) {
      showEl(satIdentifierData);
    }
  }

  /**
   * Set `--search-box-bottom`, which only `#search-results` reads (its max-height). The variable is written on that
   * element, not on the root: a custom property changed on the root restyles every element that inherits it
   * (measured at 686 elements for one write), while here it restyles the results list alone. The stylesheet's
   * `:root` default of 0px still applies until the first write.
   */
  static setSearchBoxBottom(value: string): void {
    const searchResults = getEl('search-results', true);

    if (searchResults && searchResults.style.getPropertyValue('--search-box-bottom') !== value) {
      searchResults.style.setProperty('--search-box-bottom', value);
    }
  }

  hide(): void {
    if (this.draggie_) {
      SatInfoBox.releaseStalePointer_(this.draggie_ as unknown as Parameters<typeof SatInfoBox.releaseStalePointer_>[0]);
    }
    hideEl(SatInfoBox.containerId_);
    // CSS keys off this class instead of body:has(#sat-infobox[style*=...]), which rescans the body on every DOM change.
    document.body?.classList.remove('kt-satinfo-open');
    this.isVisible_ = false;
  }

  show(): void {
    if (FocusTarget.getInstance().primaryId === NO_FOCUS_ID) {
      return;
    }
    showEl(SatInfoBox.containerId_);
    document.body?.classList.add('kt-satinfo-open');
    this.isVisible_ = true;
    HostEventBus.getInstance().emit(EventBusEvent.satInfoBoxShown);
  }

  toggle(): void {
    if (this.isVisible_) {
      this.hide();
    } else {
      this.show();
    }
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    SatInfoBox: SatInfoBox;
  }
}
