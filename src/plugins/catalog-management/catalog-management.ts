/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * catalog-management.ts provides catalog import (drag-and-drop / file picker)
 * and satellite data export functionality in a two-tab side menu.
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

import {
  buildSideMenuTabsHtml,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  exportCatalog,
  FocusTarget,
  GetSatType,
  getEl,
  gpAgeHours,
  gpEpochMs,
  html,
  type IBottomIconConfig,
  type IDragOptions,
  type IHelpConfig,
  type ISideMenuConfig,
  initMaterialSelects,
  initSideMenuTabs,
  isGpStale,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  settingsManager,
  showLoading,
  ToastMsgType,
  t7e,
  updateSideMenuTabIndicator,
} from '@keeptrack/plugin-api';
import { SatMath } from '@keeptrack/plugin-api/analysis';
import {
  type AsciiTleSat,
  canonicalSccKey,
  isSyntheticVimpel,
  type JsSat,
  type KeepTrackTLEFile,
  parseTleText,
  replaceCatalog,
  tryParseTleText,
} from '@keeptrack/plugin-api/catalog';

import folderCodePng from '@public/img/icons/folder-code.png';
import { BaseObject, CatalogSource, Satellite } from 'ootk';
import { downloadText, exportFileName, formatStkEphemeris, parseEphemerisParams, StkEphemerisRow } from './catalog-management-export';
import './catalog-management.css';
import { ANALYST_START_ID, getCatalog, getSensors } from '@keeptrack/plugin-api';

type T7eKey = Parameters<typeof t7e>[0];

/** Shorthand for this plugin's locale keys. */
const l = (key: string): string => t7e(`plugins.CatalogManagementPlugin.${key}` as T7eKey);

export class CatalogManagementPlugin extends KeepTrackPlugin {
  readonly id = 'CatalogManagementPlugin';
  dependencies_ = [];
  optionalDependencies_ = [];

  private isLoading_ = false;
  private docDragEnterCount_ = 0;
  private keepSatInfo_ = false;
  private importNewOnly_ = false;

  // =========================================================================
  // Composition-based configuration methods
  // =========================================================================

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'catalog-management-icon',
      label: t7e('plugins.CatalogManagementPlugin.bottomIconLabel' as T7eKey),
      image: folderCodePng,
      menuMode: [MenuMode.TOOLS, MenuMode.ALL],
    };
  }

  onBottomIconClick(): void {
    updateSideMenuTabIndicator('catalog-mgmt-tabs');
  }

  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'catalog-management-menu',
      title: t7e('plugins.CatalogManagementPlugin.title' as T7eKey),
      html: this.buildSideMenuHtml_(),
      dragOptions: this.getDragOptions_(),
    };
  }

  private getDragOptions_(): IDragOptions {
    return {
      isDraggable: true,
      minWidth: 400,
      maxWidth: 550,
    };
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: l('title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: l('help.overview'),
          image: {
            src: 'img/help/catalog-management/catalog-management-menu.png',
            alt: l('help.imgAlt'),
            caption: l('help.imgCaption'),
          },
        },
        {
          heading: l('help.importHeading'),
          content: l('help.import'),
        },
        {
          heading: l('help.exportHeading'),
          content: l('help.export'),
        },
        {
          heading: t7e('help.howToUse'),
          content: l('help.howToUse'),
        },
      ],
      tips: [l('help.tip1'), l('help.tip2')],
    };
  }

  // =========================================================================
  // Side menu HTML
  // =========================================================================

  protected buildSideMenuHtml_(): string {
    const importTabContent = this.buildImportTabHtml_();
    const exportTabContent = this.buildExportTabHtml_();

    const tabsHtml = buildSideMenuTabsHtml('catalog-mgmt-tabs', [
      { id: 'catalog-mgmt-import-tab', label: t7e('plugins.CatalogManagementPlugin.tabs.import' as T7eKey), content: importTabContent },
      { id: 'catalog-mgmt-export-tab', label: t7e('plugins.CatalogManagementPlugin.tabs.export' as T7eKey), content: exportTabContent },
    ]);

    return html`
      <div id="catalog-management-menu" class="side-menu-parent start-hidden kt-ui-v13">
        <div class="side-menu" style="scrollbar-gutter: stable;">
          <div id="cm-dropzone" class="cm-dropzone">
            ${l('labels.dropzone')}
          </div>
          <div class="row">
            ${tabsHtml}
          </div>
        </div>
      </div>
    `;
  }

  protected buildImportTabHtml_(): string {
    return html`
      <div class="switch row cm-toggle-row">
        <label for="cm-keep-sat-info" kt-tooltip="${l('labels.keepSatInfoTooltip')}">
          <input id="cm-keep-sat-info" type="checkbox" />
          <span class="lever"></span>
          ${l('labels.keepSatInfo')}
        </label>
        <div class="cm-hint">${l('labels.keepSatInfoHint')}</div>
      </div>
      <div class="switch row cm-toggle-row">
        <label for="cm-import-new-only" kt-tooltip="${l('labels.importNewOnlyTooltip')}">
          <input id="cm-import-new-only" type="checkbox" />
          <span class="lever"></span>
          ${l('labels.importNewOnly')}
        </label>
        <div class="cm-hint">${l('labels.importNewOnlyHint')}</div>
      </div>
      <div class="row">
        <center>
          <input type="file" id="cm-import-file" accept=".tce,.tle,.txt" style="display:none" />
          <button id="cm-import-btn" class="btn btn-ui waves-effect waves-light" kt-tooltip="${l('labels.replaceCatalogTooltip')}">
            ${l('buttons.importCatalog')} &#9658;
          </button>
        </center>
        <div class="cm-hint cm-import-hint">${l('labels.importHint')}</div>
      </div>
    `;
  }

  protected buildExportTabHtml_(): string {
    return html`
      <div class="kt-menu-body">
        ${this.wrapSection_(l('labels.orbitalElements'), this.orbitalElementsBody_())}
        ${this.wrapSection_(l('labels.tabularStk'), this.buildTabularStkBody_())}
        ${this.wrapSection_(l('labels.selectedSatellite'), this.buildSelectedSatBody_())}
      </div>
    `;
  }

  /**
   * Wrap a section's controls in a titled v13 card. Centralizes the section
   * chrome so every group reads consistently (uppercase label + bordered card).
   */
  protected wrapSection_(title: string, body: string): string {
    return html`
      <section class="kt-section">
        <div class="kt-section-label">${title}</div>
        ${body}
      </section>
    `;
  }

  /** A full-width v13 action row (label + trailing chevron via CSS). */
  protected static actionButton_(id: string, label: string, opts: { submit?: boolean; disabled?: boolean } = {}): string {
    const type = opts.submit ? 'submit' : 'button';
    const disabled = opts.disabled ? ' disabled' : '';

    return html`
      <button id="${id}" type="${type}" class="kt-action waves-effect"${disabled}>
        <span class="kt-action-label">${label}</span>
      </button>
    `;
  }

  /**
   * "Orbital Elements" body: TLE/3LE text export. The historical 2x2 matrix of
   * buttons (Official/KeepTrack x 2-line/3-line) is collapsed into a Source and
   * a Format dropdown plus one download button. Pro extends this body with the
   * OMM catalog export.
   */
  protected orbitalElementsBody_(): string {
    return html`
      <div class="kt-field-row">
        <div class="input-field col s6">
          <select id="de-tle-source">
            <option value="official" selected>${l('options.sourceOfficial')}</option>
            <option value="keeptrack">${l('options.sourceKeepTrack')}</option>
          </select>
          <label for="de-tle-source">${l('labels.tleSource')}</label>
        </div>
        <div class="input-field col s6">
          <select id="de-tle-format">
            <option value="3" selected>${l('options.format3')}</option>
            <option value="2">${l('options.format2')}</option>
          </select>
          <label for="de-tle-format">${l('labels.tleFormat')}</label>
        </div>
      </div>
      <div class="cm-hint">${l('labels.sourceHint')}</div>
      ${CatalogManagementPlugin.actionButton_('de-export-tle', l('buttons.downloadTle'))}
    `;
  }

  /** "Tabular & STK" body: spreadsheet, STK database, and FOV CSV exports. */
  protected buildTabularStkBody_(): string {
    return html`
      ${CatalogManagementPlugin.actionButton_('de-export-csv', l('buttons.exportCatalogXlsx'))}
      ${CatalogManagementPlugin.actionButton_('de-export-tce', l('buttons.exportStkTce'))}
      ${CatalogManagementPlugin.actionButton_('de-export-fov', l('buttons.exportSatsInFov'))}
    `;
  }

  /**
   * "Selected Satellite" body: per-satellite exports that require a selection.
   * Holds the shared time-span/step inputs and the STK .e ephemeris export. Pro
   * extends this body with the OPM/OEM/OMM single-object exports.
   */
  protected buildSelectedSatBody_(): string {
    return html`
      <div id="de-selected-sat-reason" class="cm-hint cm-reason" role="status">${l('labels.selectedSatReason')}</div>
      <form id="de-ephemeris-form">
        <div class="kt-field-row">
          <div class="input-field col s6">
            <input value="24" id="de-ephem-span" type="text" />
            <label for="de-ephem-span" class="active">${l('labels.timeSpanHrs')}</label>
          </div>
          <div class="input-field col s6">
            <input value="60" id="de-ephem-step" type="text" />
            <label for="de-ephem-step" class="active">${l('labels.stepSizeSec')}</label>
          </div>
        </div>
        ${CatalogManagementPlugin.actionButton_('de-export-ephem', l('buttons.exportEphemeris'), { submit: true, disabled: true })}
      </form>
    `;
  }

  // =========================================================================
  // Lifecycle
  // =========================================================================

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.uiManagerFinal_.bind(this));

    EventBus.getInstance().on(EventBusEvent.selectSatData, (obj: BaseObject) => {
      this.updateEphemerisButton_(obj);
    });
  }

  protected uiManagerFinal_() {
    initSideMenuTabs('catalog-mgmt-tabs');

    // --- Import tab ---
    this.initImportHandlers_();

    // --- Export tab ---
    this.initExportHandlers_();

    // Style the Source/Format (and Pro scope) dropdowns. Scoped to this menu so
    // we don't re-wrap every select on the page.
    initMaterialSelects(getEl('catalog-management-menu') ?? document.body);
  }

  private initImportHandlers_(): void {
    const importBtn = getEl('cm-import-btn');
    const fileInput = getEl('cm-import-file') as HTMLInputElement | null;
    const keepSatToggle = getEl('cm-keep-sat-info') as HTMLInputElement | null;
    const importNewOnlyToggle = getEl('cm-import-new-only') as HTMLInputElement | null;

    keepSatToggle?.addEventListener('change', () => {
      this.keepSatInfo_ = keepSatToggle.checked;
    });

    importNewOnlyToggle?.addEventListener('change', () => {
      this.importNewOnly_ = importNewOnlyToggle.checked;
    });

    importBtn?.addEventListener('click', () => {
      fileInput?.click();
    });

    fileInput?.addEventListener('change', () => {
      if (fileInput.files && fileInput.files.length > 0) {
        this.handleImportFile_(fileInput.files[0]);
        fileInput.value = '';
      }
    });

    this.initDragAndDrop_();
  }

  private hideDropzone_(): void {
    const dropzone = getEl('cm-dropzone', true);

    if (dropzone) {
      dropzone.classList.remove('visible');
    }
  }

  private initDragAndDrop_(): void {
    const dropzone = getEl('cm-dropzone', true);

    if (!dropzone) {
      return;
    }

    this.scope_.listen(document, 'dragenter', (e: DragEvent) => {
      this.onDocDragEnter_(dropzone, e);
    });

    this.scope_.listen(document, 'dragleave', (e: DragEvent) => {
      this.onDocDragLeave_(e);
    });

    this.scope_.listen(document, 'dragover', (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
      }
    });

    this.scope_.listen(document, 'drop', () => {
      this.docDragEnterCount_ = 0;
      this.hideDropzone_();
    });

    dropzone.addEventListener('dragover', (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    });

    dropzone.addEventListener('drop', (e: Event) => {
      this.onDropzoneDrop_(e);
    });
  }

  private onDocDragEnter_(dropzone: HTMLElement, e: DragEvent): void {
    if (!e.dataTransfer?.types.includes('Files')) {
      return;
    }
    e.preventDefault();
    this.docDragEnterCount_++;
    if (this.isMenuButtonActive) {
      dropzone.classList.add('visible');
    }
  }

  private onDocDragLeave_(e: DragEvent): void {
    e.preventDefault();
    if (e.clientX <= 0 && e.clientY <= 0) {
      this.docDragEnterCount_ = 0;
      this.hideDropzone_();
    } else {
      this.docDragEnterCount_--;
      if (this.docDragEnterCount_ <= 0) {
        this.docDragEnterCount_ = 0;
        this.hideDropzone_();
      }
    }
  }

  private onDropzoneDrop_(e: Event): void {
    e.preventDefault();
    e.stopPropagation();
    this.docDragEnterCount_ = 0;
    this.hideDropzone_();

    const files = (e as DragEvent).dataTransfer?.files;

    if (!files || files.length === 0) {
      return;
    }

    const validFile = Array.from(files).find((f) => f.name.endsWith('.tce') || f.name.endsWith('.txt') || f.name.endsWith('.tle'));

    if (!validFile) {
      keepTrackApi.getUiManager().toast(l('toasts.noValidFileInDrop'), ToastMsgType.caution);

      return;
    }

    this.handleImportFile_(validFile);
  }

  private initExportHandlers_(): void {
    getEl('de-export-tle')?.addEventListener('click', () => {
      this.exportTle_();
    });

    getEl('de-export-csv')?.addEventListener('click', () => {
      CatalogManagementPlugin.runExport_(exportCatalog('tle-csv'));
    });

    getEl('de-export-tce')?.addEventListener('click', () => {
      CatalogManagementPlugin.runExport_(exportCatalog('tce'));
    });

    getEl('de-export-fov')?.addEventListener('click', () => {
      // Without a sensor there is no field of view: say so instead of writing an empty file.
      if (!getSensors().isSensorSelected()) {
        keepTrackApi.getUiManager().toast(l('toasts.noSensorSelected'), ToastMsgType.critical);

        return;
      }
      CatalogManagementPlugin.runExport_(exportCatalog('fov-csv'));
    });

    getEl('de-ephemeris-form')?.addEventListener('submit', (e: Event) => {
      e.preventDefault();
      showLoading(() => this.exportEphemeris_());
    });
  }

  /**
   * Export TLE/3LE text using the Source and Format dropdowns.
   * Source: "official" drops analyst satellites, "keeptrack" keeps everything.
   * Format: "3" prepends the satellite name line, "2" is the bare element set.
   */
  /** Report an export that failed after the click (the exporter loads on first use). */
  private static runExport_(pending: Promise<void>): void {
    pending.catch((error: unknown) => errorManagerInstance.warn(`Catalog export failed: ${error instanceof Error ? error.message : String(error)}`));
  }

  private exportTle_(): void {
    const source = (getEl('de-tle-source') as HTMLSelectElement | null)?.value ?? 'official';
    const format = (getEl('de-tle-format') as HTMLSelectElement | null)?.value ?? '3';
    const numberOfLines = format === '2' ? 2 : 3;

    CatalogManagementPlugin.runExport_(exportCatalog('tle-txt', undefined, { linesPerObject: numberOfLines, includeAnalysts: source === 'keeptrack' }));
  }

  // =========================================================================
  // Import
  // =========================================================================

  /**
   * Parses the TLE content and adds only satellites whose SCC numbers are not
   * already in the current catalog. Existing satellites are untouched.
   * Returns the count of newly added satellites (0 means none were new).
   */
  private async importNewSatsOnly_(content: string): Promise<number> {
    const asciiCatalog = parseTleText(content);

    if (asciiCatalog.length === 0) {
      throw new Error(l('toasts.noValidTleData'));
    }

    const catalogManager = getCatalog();
    const sccIndex = catalogManager.sccIndex;

    const newEntries = asciiCatalog.filter((entry) => {
      const key = canonicalSccKey(entry.SCC);

      return key !== null && typeof sccIndex[key] === 'undefined';
    });

    if (newEntries.length === 0) {
      return 0;
    }

    // Snapshot every existing satellite so it survives the reload. JSC Vimpel objects without a NORAD
    // number go through the Vimpel pipeline: their TLEs all carry catalog number 00000, so in the
    // keepTrackTle list they would collapse onto one sccIndex slot and all but one would be dropped.
    const { merged, vimpelCatalog } = CatalogManagementPlugin.snapshotCatalog(catalogManager.objectCache);

    for (const entry of newEntries) {
      merged.push({
        tle1: entry.TLE1,
        tle2: entry.TLE2,
        name: entry.ON ?? 'Unknown',
        type: entry.OT,
      });
    }

    await replaceCatalog(this.scope_, { kind: 'records', records: merged, vimpel: vimpelCatalog });

    return newEntries.length;
  }

  /**
   * Split the current catalog's satellites for a metadata-preserving reload: objects with a NORAD
   * number become KeepTrackTLEFile rows (name, country, mission... kept), and JSC Vimpel objects
   * without one become JsSat rows for the Vimpel pipeline, which keys them by their Vimpel id
   * exactly as at boot.
   */
  static snapshotCatalog(objects: readonly BaseObject[]): { merged: KeepTrackTLEFile[]; vimpelCatalog: JsSat[] } {
    const merged: KeepTrackTLEFile[] = [];
    const vimpelCatalog: JsSat[] = [];

    for (const obj of objects) {
      if (!obj?.isSatellite()) {
        continue;
      }
      const sat = obj as Satellite;

      // The analyst slot block is rebuilt by every catalog load: copying it would add each slot twice.
      if (CatalogManagementPlugin.isAnalystSlot_(sat)) {
        continue;
      }

      if (isSyntheticVimpel(sat)) {
        vimpelCatalog.push(typeof sat.vmag === 'number' ? { TLE1: sat.tle1, TLE2: sat.tle2, vmag: sat.vmag } : { TLE1: sat.tle1, TLE2: sat.tle2 });
        continue;
      }

      merged.push({
        tle1: sat.tle1,
        tle2: sat.tle2,
        name: sat.name,
        altName: sat.altName,
        country: sat.country,
        owner: sat.owner,
        mission: sat.mission,
        purpose: sat.purpose,
        type: sat.type,
        bus: sat.bus,
        configuration: sat.configuration,
        dryMass: sat.dryMass,
        equipment: sat.equipment,
        lifetime: sat.lifetime,
        manufacturer: sat.manufacturer,
        motor: sat.motor,
        payload: sat.payload,
        power: sat.power,
        shape: sat.shape,
        span: sat.span,
        launchDate: sat.launchDate,
        launchMass: sat.launchMass,
        launchSite: sat.launchSite,
        launchPad: sat.launchPad,
        launchVehicle: sat.launchVehicle,
        length: sat.length,
        diameter: sat.diameter,
        rcs: typeof sat.rcs === 'number' ? sat.rcs.toString() : null,
        vmag: sat.vmag ?? null,
        status: sat.status,
        altId: sat.altId,
        source: sat.source as CatalogSource,
      });
    }

    return { merged, vimpelCatalog };
  }

  /** An analyst slot: inside the analyst NORAD block and marked ANALSAT. Real catalog objects can share the number range. */
  private static isAnalystSlot_(sat: Satellite): boolean {
    const scc = Number(sat.sccNum);

    return sat.country === 'ANALSAT' && scc >= ANALYST_START_ID && scc < ANALYST_START_ID + settingsManager.maxAnalystSats;
  }

  /**
   * Toast a caution when the newest element set in an imported file is older than the stale-GP
   * threshold (the same `staleGpThresholdHours` setting the stale marker uses). The file is
   * still loaded; the warning only says how old it is.
   */
  private warnIfStale_(parsed: AsciiTleSat[], fileName: string): void {
    const epochs = parsed
      .map((entry) => gpEpochMs(Number.parseInt(entry.TLE1.slice(18, 20), 10), Number.parseFloat(entry.TLE1.slice(20, 32))))
      .filter((ms): ms is number => ms !== null);

    if (epochs.length === 0) {
      return;
    }

    const ageHours = gpAgeHours(Math.max(...epochs), Date.now());

    if (ageHours === null || !isGpStale(ageHours)) {
      return;
    }

    const days = Math.floor(ageHours / 24).toString();

    keepTrackApi.getUiManager().toast(l('toasts.staleCatalog').replace('{file}', fileName).replace('{days}', days), ToastMsgType.caution);
  }

  protected handleImportFile_(file: File): void {
    if (this.isLoading_) {
      return;
    }

    const validExts = ['.tce', '.tle', '.txt'];

    if (!validExts.some((ext) => file.name.endsWith(ext))) {
      keepTrackApi.getUiManager().toast(l('toasts.unsupportedFileType'), ToastMsgType.caution);

      return;
    }

    this.isLoading_ = true;

    const reader = new FileReader();

    reader.onload = async (loadEvent) => {
      const content = loadEvent.target?.result;

      if (typeof content !== 'string') {
        this.isLoading_ = false;

        return;
      }

      /*
       * Parse first, before anything is torn down: a file that is not a TLE catalog must leave the
       * loaded catalog alone and say so in plain words, not surface the parser's raw message.
       */
      const parsed = tryParseTleText(content);

      if (parsed === null) {
        keepTrackApi.getUiManager().toast(l('toasts.invalidCatalogFile').replace('{file}', file.name), ToastMsgType.caution);
        this.isLoading_ = false;

        return;
      }

      try {
        if (this.importNewOnly_) {
          const addedCount = await this.importNewSatsOnly_(content);

          if (addedCount === 0) {
            keepTrackApi.getUiManager().toast(l('toasts.noNewSats'), ToastMsgType.caution);
          } else {
            keepTrackApi.getUiManager().toast(l('toasts.addedNewSats').replace('{count}', addedCount.toString()).replace('{file}', file.name), ToastMsgType.normal);
          }
        } else if (this.keepSatInfo_) {
          await replaceCatalog(this.scope_, { kind: 'tle', text: content, merge: true });
          keepTrackApi.getUiManager().toast(l('toasts.loadedCatalog').replace('{file}', file.name), ToastMsgType.normal);
        } else {
          await replaceCatalog(this.scope_, { kind: 'tle', text: content });
          keepTrackApi.getUiManager().toast(l('toasts.loadedCatalog').replace('{file}', file.name), ToastMsgType.normal);
        }

        this.warnIfStale_(parsed, file.name);
      } catch (error) {
        errorManagerInstance.error(error, 'CatalogManagementPlugin');
        keepTrackApi.getUiManager().toast(l('toasts.failedToLoad').replace('{file}', file.name), ToastMsgType.critical);
      } finally {
        this.isLoading_ = false;
      }
    };

    reader.readAsText(file);
  }

  // =========================================================================
  // Ephemeris export (.e file)
  // =========================================================================

  /**
   * Set the label text on a `.kt-action` button without clobbering the trailing
   * chevron (which is a CSS pseudo-element on the button, not in the label span).
   */
  protected static setActionLabel_(id: string, label: string): void {
    const btn = getEl(id) as HTMLButtonElement | null;
    const labelEl = btn?.querySelector('.kt-action-label');

    if (labelEl) {
      labelEl.textContent = label;
    }
  }

  protected updateEphemerisButton_(obj: BaseObject) {
    const btn = getEl('de-export-ephem') as HTMLButtonElement | null;

    if (!btn) {
      return;
    }

    const isSat = obj?.isSatellite() ?? false;

    // The button keeps its real name; the reason it is disabled is shown in a separate line.
    btn.disabled = !isSat;
    const reasonEl = getEl('de-selected-sat-reason', true);

    if (reasonEl) {
      reasonEl.hidden = isSat;
    }
  }

  /**
   * Resolve the currently selected object as a Satellite, or toast and return
   * null. Shared by the base ephemeris export and the Pro ODM exports.
   * @param noSelectionMsg - Message shown when no satellite is selected.
   */
  protected getSelectedSatellite_(noSelectionMsg = l('toasts.noSatelliteSelected')): Satellite | null {
    const sat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);

    if (!sat || !sat.isSatellite()) {
      keepTrackApi.getUiManager().toast(noSelectionMsg, ToastMsgType.critical);

      return null;
    }

    return sat as Satellite;
  }

  private buildEphemerisRows_(satellite: Satellite, startTime: Date, numPoints: number, stepSec: number): StkEphemerisRow[] {
    const rows: StkEphemerisRow[] = [];

    for (let i = 0; i < numPoints; i++) {
      const offsetSec = i * stepSec;
      const time = new Date(startTime.getTime() + offsetSec * 1000);
      const eci = SatMath.getEci(satellite, time);

      if (!eci.position || typeof eci.position === 'boolean') {
        continue;
      }
      if (!eci.velocity || typeof eci.velocity === 'boolean') {
        continue;
      }

      const p = eci.position;
      const v = eci.velocity;

      rows.push({
        offsetSec,
        position: { x: p.x, y: p.y, z: p.z },
        velocity: { x: v.x, y: v.y, z: v.z },
      });
    }

    return rows;
  }

  private exportEphemeris_() {
    const satellite = this.getSelectedSatellite_();

    if (!satellite) {
      return;
    }

    const spanEl = getEl('de-ephem-span') as HTMLInputElement | null;
    const stepEl = getEl('de-ephem-step') as HTMLInputElement | null;
    const parsed = parseEphemerisParams(spanEl?.value, stepEl?.value);

    if (!parsed.ok) {
      keepTrackApi.getUiManager().toast(l('toasts.exportTooLarge'), ToastMsgType.critical);

      return;
    }

    const { stepSec, numPoints } = parsed.params;
    const startTime = keepTrackApi.getTimeManager().getOffsetTimeObj(0);
    const rows = this.buildEphemerisRows_(satellite, startTime, numPoints, stepSec);

    if (rows.length === 0) {
      keepTrackApi.getUiManager().toast(l('toasts.failedToPropagate'), ToastMsgType.critical);

      return;
    }

    const content = formatStkEphemeris(rows, { scenarioEpoch: startTime });

    downloadText(content, exportFileName(satellite, 'e'));
  }
}
