import {
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  FocusTarget,
  GetSatType,
  getEl,
  html,
  type IBottomIconConfig,
  type ICommandPaletteCapable,
  type ICommandPaletteCommand,
  type IDragOptions,
  type IHelpConfig,
  type IKeyboardShortcut,
  type IScenarioCapable,
  type ISideMenuConfig,
  initMaterialSelects,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  refreshMaterialSelect,
  settingsManager,
  showLoading,
  stopCameraAutoPan,
  ToastMsgType,
  t7e,
  updateSearchSettings,
} from '@keeptrack/plugin-api';
import { CatalogManager } from '@keeptrack/plugin-api/catalog';
import { PersistenceManager, StorageKey } from '@keeptrack/plugin-api/storage';
import streamPng from '@public/img/icons/stream.png';
import { BaseObject, Satellite } from 'ootk';
import {
  BREAKUP_PRESETS,
  type BreakupPreset,
  BreakupRawForm,
  BreakupVariationParams,
  computeDispersionStats,
  DEFAULT_BREAKUP_PRESET,
  DEFAULT_DELTA_V_FRAME,
  DEFAULT_DISPERSION_MODEL,
  DELTA_V_FRAMES,
  DeltaVFrame,
  DISPERSION_MODELS,
  DispersionModel,
  dispersionFromParams,
  gaussianSigmas,
  getBreakupPreset,
  parseBreakupParams,
  type SerializedBreakup,
} from './breakup-core';
import { type BreakupRunOptions, type BreakupRunResult, clearBreakupPieces, DEFAULT_IMPACT_TRANSFER_FRACTION, type KineticImpact, runBreakup } from './breakup-runner';
import './breakup.css';

/** The slice of a saved scenario Breakup owns. */
export interface BreakupScenarioState {
  breakups?: SerializedBreakup[];
}

export interface BreakupParams {
  satId: number | null;
  breakupCount: number;
  /** Slot-1 delta-V value (m/s): radial (RTN), N (NTW) or X (ECI). */
  radialDeltaV: number;
  /** Slot-2 delta-V value (m/s): in-track (RTN), T (NTW) or Y (ECI). */
  inTrackDeltaV: number;
  /** Slot-3 delta-V value (m/s): cross-track (RTN), W (NTW) or Z (ECI). */
  crossTrackDeltaV: number;
  startNum: number;
  frame?: DeltaVFrame;
  model?: DispersionModel;
  /** Target mean resultant speed (m/s), maxwellian only. */
  meanSpeed?: number;
  /** Resultant speed cap (m/s); 0 means no cap. */
  maxTotalSpeed?: number;
}

/** State captured on a successful breakup so it can be fully undone (Clear Breakup). */
interface BreakupUndoState {
  pieceIds: number[];
  priorSearchLimit: number;
}

export class Breakup extends KeepTrackPlugin implements ICommandPaletteCapable, IScenarioCapable<BreakupScenarioState> {
  readonly id = 'Breakup';
  dependencies_ = [];
  private static readonly DEFAULT_START_NUM = 90000;

  lastBreakupParams: BreakupParams | null = null;

  /** Public API (read-only): the breakup presets offered in the menu. */
  readonly breakupPresets: readonly BreakupPreset[] = BREAKUP_PRESETS;
  /** Public API (read-only): the preset selected by default. */
  readonly defaultBreakupPresetId: string = DEFAULT_BREAKUP_PRESET;
  /** Public API (read-only): the share of an impactor's momentum given to the debris cloud by default. */
  readonly defaultImpactTransferFraction: number = DEFAULT_IMPACT_TRANSFER_FRACTION;

  /** Public API (read-only): one preset by id, or null. */
  getBreakupPreset(id: string): BreakupPreset | null {
    return getBreakupPreset(id);
  }

  /** Public API (read-only): validate raw form values into breakup parameters. */
  parseBreakupParams(raw: BreakupRawForm, defaultStartNum: number): { params: BreakupVariationParams; startNumWasInvalid: boolean } {
    return parseBreakupParams(raw, defaultStartNum);
  }

  /**
   * Public API (command): break `sat` up at `epoch` into analyst-slot debris, optionally biased by a kinetic
   * impact. Remove the pieces later with `releaseAnalystSlots(result.createdIds)`.
   */
  runBreakup(sat: Satellite, params: BreakupVariationParams, epoch: Date, impact?: KineticImpact, options?: BreakupRunOptions): BreakupRunResult {
    return runBreakup(sat, params, epoch, impact, options);
  }

  readonly scenarioKeys = ['breakups'] as const;

  captureScenario(): BreakupScenarioState {
    const params = this.lastBreakupParams;

    if (!params) {
      return {};
    }
    const parentSat = keepTrackApi.getCatalogManager().getSat(params.satId ?? -1, GetSatType.EXTRA_ONLY);

    if (!parentSat?.sccNum) {
      return {};
    }

    return {
      breakups: [
        {
          parentSccNum: parentSat.sccNum,
          breakupCount: params.breakupCount,
          radialDeltaV: params.radialDeltaV,
          inTrackDeltaV: params.inTrackDeltaV,
          crossTrackDeltaV: params.crossTrackDeltaV,
          startNum: params.startNum,
          frame: params.frame,
          model: params.model,
          meanSpeed: params.meanSpeed,
          maxTotalSpeed: params.maxTotalSpeed,
        },
      ],
    };
  }

  /** Store the saved parameters for re-generation; the breakup itself runs only when the user asks. */
  restoreScenario(state: BreakupScenarioState, warnings: string[]): void {
    const catalogManager = keepTrackApi.getCatalogManager();

    for (const b of state.breakups ?? []) {
      const satId = catalogManager.sccNum2Id(b.parentSccNum);

      if (satId === null) {
        warnings.push(t7e('plugins.Breakup.restoreMsgs.parentNotFound').replace('{sccNum}', b.parentSccNum));
        continue;
      }

      this.lastBreakupParams = {
        satId,
        breakupCount: b.breakupCount,
        // Newer scenarios carry delta-V spreads; legacy ones only had element
        // variations, which the deltaV model no longer uses (default to 0).
        radialDeltaV: b.radialDeltaV ?? 0,
        inTrackDeltaV: b.inTrackDeltaV ?? 0,
        crossTrackDeltaV: b.crossTrackDeltaV ?? 0,
        startNum: b.startNum,
        // Frame / dispersion model arrived later; older scenarios fall back to RTN Gaussian, no cap.
        frame: b.frame ?? DEFAULT_DELTA_V_FRAME,
        model: b.model ?? DEFAULT_DISPERSION_MODEL,
        meanSpeed: b.meanSpeed ?? 0,
        maxTotalSpeed: b.maxTotalSpeed ?? 0,
      };
      warnings.push(t7e('plugins.Breakup.restoreMsgs.restored'));
    }
  }
  /** State needed to undo the most recent breakup; null when nothing to clear. */
  private lastBreakup_: BreakupUndoState | null = null;

  isRequireSatelliteSelected = true;
  isIconDisabledOnLoad = true;
  isIconDisabled = true;

  // =========================================================================
  // Composition-based configuration methods
  // =========================================================================

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'breakup-bottom-icon',
      label: t7e('plugins.Breakup.bottomIconLabel'),
      image: streamPng,
      menuMode: [MenuMode.CREATE, MenuMode.ALL],
      isDisabledOnLoad: true,
    };
  }

  /**
   * Called when the bottom icon is clicked.
   */
  onBottomIconClick(): void {
    const obj = FocusTarget.getInstance().getPrimaryObject(GetSatType.EXTRA_ONLY);

    // Reject anything that isn't a true TLE-backed Satellite (e.g. OemSatellite returns
    // true from isSatellite() but has no tle1/tle2/satrec, which would blow up the
    // state-vector propagation). Any orbital regime of a real Satellite is supported.
    if (!(obj instanceof Satellite)) {
      return;
    }

    this.updateSccNumInMenu_();
  }

  // Bridge for legacy event system (per CLAUDE.md)
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    // Bare 'B' is owned by BestPassPlugin; use Shift+B (no conflict per the registry).
    return [
      {
        key: 'B',
        shift: true,
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    const category = t7e('plugins.Breakup.title');

    return [
      {
        id: 'Breakup.create',
        label: t7e('plugins.Breakup.commands.create' as Parameters<typeof t7e>[0]),
        category,
        callback: () => this.bottomMenuClicked(),
      },
      {
        id: 'Breakup.clear',
        label: t7e('plugins.Breakup.commands.clear' as Parameters<typeof t7e>[0]),
        category,
        callback: () => this.clearBreakup_(),
        isAvailable: () => this.lastBreakup_ !== null,
      },
    ];
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'breakup-menu',
      title: t7e('plugins.Breakup.sideMenuTitle' as Parameters<typeof t7e>[0]),
      html: this.buildSideMenuHtml_(),
      dragOptions: this.getDragOptions_(),
    };
  }

  private getDragOptions_(): IDragOptions {
    return {
      isDraggable: true,
    };
  }

  private buildSideMenuHtml_(): string {
    const l = (key: string) => t7e(`plugins.Breakup.labels.${key}` as Parameters<typeof t7e>[0]);

    return html`
      <div id="breakup-menu" class="side-menu-parent start-hidden kt-ui-v13">
        <div id="breakup-content" class="side-menu">
          <form id="breakup" class="col s12">
            <section class="kt-section">
              <div class="kt-section-label">${l('sourceSection')}</div>
              <div class="input-field col s12">
                <input disabled value="00005" id="hc-scc" type="text" />
                <label for="hc-scc" class="active">${l('satelliteScc')}</label>
              </div>
            </section>
            <section class="kt-section">
              <div class="kt-section-label">${l('catalogSlotsSection')}</div>
              <div class="input-field col s12">
                <input id="hc-startNum" type="text" value="90000" />
                <label for="hc-startNum" class="active">${l('initialSatelliteNumber')}</label>
              </div>
            </section>
            <section class="kt-section">
              <div class="kt-section-label">${l('dispersionSection')}</div>
              <div class="input-field col s12">
                <select id="hc-event-preset">
                  ${BREAKUP_PRESETS.map((p) => `<option value="${p.id}"${p.id === DEFAULT_BREAKUP_PRESET ? ' selected' : ''}>${l(`preset_${p.id}`)}</option>`).join('')}
                  <option value="custom">${l('preset_custom')}</option>
                </select>
                <label>${l('eventTypeLabel')}</label>
              </div>
              <!--
                Defaults are isotropic ~40 m/s per axis, an explosion-class event
                (rocket-body / battery / propellant breakups, which dominate the real
                catalog). Real breakup ΔV is spherically symmetric (NASA Standard
                Breakup Model, EVOLVE 4.0), so the three axes share one value; the
                cloud's in-track elongation emerges from orbital dynamics, not from
                anisotropic input. With a per-axis 1σ Gaussian the median total ΔV is
                ≈1.54σ, so 40 m/s → ~60 m/s median (explosion fragments are ~10-100 m/s;
                catastrophic collisions run ~100-300 m/s, small fragments to ~1 km/s).
              -->
              <div class="input-field col s12">
                <select id="hc-dv-frame">
                  ${DELTA_V_FRAMES.map((f) => `<option value="${f}"${f === DEFAULT_DELTA_V_FRAME ? ' selected' : ''}>${l(`frame_${f}`)}</option>`).join('')}
                </select>
                <label>${l('frameLabel')}</label>
              </div>
              <div class="input-field col s12">
                <select id="hc-dv-model">
                  ${DISPERSION_MODELS.map((m) => `<option value="${m}"${m === DEFAULT_DISPERSION_MODEL ? ' selected' : ''}>${l(`model_${m}`)}</option>`).join('')}
                </select>
                <label>${l('modelLabel')}</label>
              </div>
              <!-- Labels, the unit caption and tooltips are filled per frame/model by updateDispersionUi_(). -->
              <div id="hc-dv-axes">
                <div id="hc-dv-axes-unit" class="kt-note breakup-dv-unit"></div>
                <div class="kt-field-row">
                  <div class="input-field col s4">
                    <input id="hc-dv-radial" type="number" min="0" step="any" value="40" kt-tooltip="" />
                    <label id="hc-dv-radial-label" for="hc-dv-radial" class="active"></label>
                  </div>
                  <div class="input-field col s4">
                    <input id="hc-dv-intrack" type="number" min="0" step="any" value="40" kt-tooltip="" />
                    <label id="hc-dv-intrack-label" for="hc-dv-intrack" class="active"></label>
                  </div>
                  <div class="input-field col s4">
                    <input id="hc-dv-crosstrack" type="number" min="0" step="any" value="40" kt-tooltip="" />
                    <label id="hc-dv-crosstrack-label" for="hc-dv-crosstrack" class="active"></label>
                  </div>
                </div>
              </div>
              <div id="hc-dv-mean-row" class="input-field col s12" style="display:none;">
                <input id="hc-dv-mean" type="number" min="0" step="any" value="86.5" kt-tooltip="${l('meanSpeedTooltip')}" />
                <label for="hc-dv-mean" class="active">${l('meanSpeed')}</label>
              </div>
              <div class="input-field col s12">
                <input id="hc-dv-cap" type="number" min="0" step="any" value="" placeholder="${l('maxTotalSpeedOff')}" kt-tooltip="${l('maxTotalSpeedTooltip')}" />
                <label for="hc-dv-cap" class="active">${l('maxTotalSpeed')}</label>
              </div>
              <div id="hc-dv-stats" class="kt-note breakup-dv-stats" aria-live="polite"></div>
              <div class="kt-note">${l('dispersionHint')}</div>
            </section>
            <section class="kt-section">
              <div class="kt-section-label">${l('piecesSection')}</div>
              <div class="input-field col s12">
                <select id="hc-count">
                  <option value="5">5</option>
                  <option value="10">10</option>
                  <option value="25" selected>25</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                  <option value="250">250</option>
                  <option value="500">500</option>
                  <option value="750">750</option>
                  <option value="1000">1000</option>
                </select>
                <label>${l('pieces')}</label>
              </div>
            </section>
            <button id="breakup-create-btn" class="kt-action waves-effect" type="submit" name="action">
              <span class="kt-action-label">${t7e('plugins.Breakup.buttons.createBreakup' as Parameters<typeof t7e>[0])}</span>
            </button>
            <button id="breakup-clear-btn" class="kt-action kt-action-danger waves-effect" type="button" style="display:none;">
              <span class="kt-action-label">${t7e('plugins.Breakup.buttons.clearBreakup' as Parameters<typeof t7e>[0])}</span>
            </button>
          </form>
        </div>
      </div>
    `;
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.Breakup.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.Breakup.help.overview'),
          image: {
            src: 'img/help/breakup/breakup-menu.png',
            alt: t7e('plugins.Breakup.help.imgAlt'),
            caption: t7e('plugins.Breakup.help.imgCaption'),
          },
        },
        {
          heading: t7e('plugins.Breakup.help.parametersHeading'),
          content: t7e('plugins.Breakup.help.parameters'),
        },
        {
          heading: t7e('plugins.Breakup.help.dispersionModelsHeading' as Parameters<typeof t7e>[0]),
          content: t7e('plugins.Breakup.help.dispersionModels' as Parameters<typeof t7e>[0]),
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.Breakup.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.Breakup.help.tip1'), t7e('plugins.Breakup.help.tip2'), t7e('plugins.Breakup.help.tip3')],
    };
  }

  // =========================================================================
  // Lifecycle methods
  // =========================================================================

  protected override isSelectionSupported_(obj: BaseObject): boolean {
    return obj instanceof Satellite;
  }

  /** Disabled with a selection that has no TLE (OEM object, sensor, launch site...): say what to select. */
  getDisabledReason(): string | null {
    const obj = FocusTarget.getInstance().getPrimaryObject(GetSatType.EXTRA_ONLY);

    if (obj && !(obj instanceof Satellite)) {
      return t7e('pluginDrawer.reasonSelectTleSatellite');
    }

    return null;
  }

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => this.uiManagerFinal_());

    // Custom satellite selection handling - KEEP: Custom plugin logic
    EventBus.getInstance().on(EventBusEvent.selectSatData, (sat: BaseObject) => {
      // Restrict to true TLE-backed Satellite - OemSatellite passes isSatellite() but
      // has no satrec to propagate. Any orbital regime of a real Satellite is supported.
      if (!(sat instanceof Satellite)) {
        if (this.isMenuButtonActive) {
          this.closeSideMenu();
        }
        this.setBottomIconToUnselected();
        this.setBottomIconToDisabled();
      } else {
        this.setBottomIconToEnabled();
        if (this.isMenuButtonActive) {
          this.updateSccNumInMenu_();
        }
      }
    });
  }

  private uiManagerFinal_(): void {
    getEl('breakup')?.addEventListener('submit', (e: Event) => {
      e.preventDefault();
      showLoading(() => this.onSubmit_());
    });

    getEl('breakup-clear-btn')?.addEventListener('click', () => {
      showLoading(() => this.clearBreakup_());
    });

    // Selecting an event-type preset fills the per-axis delta-V fields.
    getEl('hc-event-preset')?.addEventListener('change', (e) => {
      this.applyPreset_((e.target as HTMLSelectElement).value);
    });

    // Frame/model change the meaning of the inputs; any edit moves off a preset.
    for (const id of ['hc-dv-frame', 'hc-dv-model']) {
      getEl(id)?.addEventListener('change', () => this.onDispersionEdited_());
    }
    for (const id of ['hc-dv-radial', 'hc-dv-intrack', 'hc-dv-crosstrack', 'hc-dv-mean', 'hc-dv-cap']) {
      getEl(id)?.addEventListener('input', () => this.onDispersionEdited_());
    }

    this.restoreInputs_();
    initMaterialSelects(getEl('breakup-menu') ?? document.body);
    this.updateDispersionUi_();
    this.updateClearButton_();
  }

  // =========================================================================
  // Private methods
  // =========================================================================

  private updateSccNumInMenu_() {
    if (!this.isMenuButtonActive) {
      return;
    }
    const obj = FocusTarget.getInstance().getPrimaryObject(GetSatType.EXTRA_ONLY);

    if (!obj?.isSatellite()) {
      return;
    }
    (<HTMLInputElement>getEl('hc-scc')).value = (obj as Satellite).sccNum;
  }

  /** Warns about a failed run; returns true when onSubmit_ must stop. */
  private static reportRunFailure_(result: BreakupRunResult, breakupCount: number): boolean {
    if (result.error === 'noFreeSlots') {
      errorManagerInstance.warn(t7e('plugins.Breakup.errorMsgs.NoFreeSlots' as Parameters<typeof t7e>[0]).replace('{count}', breakupCount.toString()));

      return true;
    }

    if (result.error === 'invalidSlotRange') {
      errorManagerInstance.warn(
        t7e('plugins.Breakup.errorMsgs.InvalidSlotRange')
          .replace('{start}', CatalogManager.ANALYST_START_ID.toString())
          .replace('{end}', (CatalogManager.ANALYST_START_ID + settingsManager.maxAnalystSats - 1).toString())
      );

      return true;
    }

    if (result.createdIds.length === 0) {
      errorManagerInstance.warn(t7e('plugins.Breakup.errorMsgs.ErrorCreatingBreakup'));

      return true;
    }

    return false;
  }

  /** No silent caps: tell the user when fragments were dropped because they reentered or failed. */
  private static toastDroppedFragments_(result: BreakupRunResult): void {
    if (result.reenteredCount > 0) {
      keepTrackApi
        .getUiManager()
        .toast(t7e('plugins.Breakup.toasts.fragmentsReentered' as Parameters<typeof t7e>[0]).replace('{count}', result.reenteredCount.toString()), ToastMsgType.caution);
    }
    if (result.failedCount > 0) {
      keepTrackApi
        .getUiManager()
        .toast(t7e('plugins.Breakup.toasts.fragmentsFailed' as Parameters<typeof t7e>[0]).replace('{count}', result.failedCount.toString()), ToastMsgType.caution);
    }
  }

  /** Raises the search limit so every piece is listed, and remembers the pieces so Clear can undo them. */
  private recordBreakup_(result: BreakupRunResult, breakupCount: number): void {
    const priorSearchLimit = settingsManager.searchLimit;

    if (breakupCount > settingsManager.searchLimit) {
      updateSearchSettings({ searchLimit: breakupCount });
    }

    this.lastBreakup_ = {
      pieceIds: result.createdIds,
      priorSearchLimit,
    };
    this.updateClearButton_();
  }

  private onSubmit_(): void {
    const timeManager = keepTrackApi.getTimeManager();
    const catalogManagerInstance = keepTrackApi.getCatalogManager();
    const { simulationTimeObj } = timeManager;

    const { satId, startNumWasInvalid, ...variation } = Breakup.getFormData_(catalogManagerInstance);
    const { breakupCount } = variation;

    if (startNumWasInvalid) {
      errorManagerInstance.warn(t7e('plugins.Breakup.errorMsgs.InvalidStartNum'));
    }

    this.lastBreakupParams = { satId, ...variation };
    this.persistInputs_();

    const mainsat = catalogManagerInstance.getSat(satId ?? -1);

    // getSat's return type is Satellite, but at runtime it only checks isSatellite() -
    // OemSatellite slips through that check and lacks a propagatable satrec.
    if (!mainsat || satId === null || !(mainsat instanceof Satellite)) {
      errorManagerInstance.warn(t7e('plugins.Breakup.errorMsgs.SatelliteNotFound'));

      return;
    }

    stopCameraAutoPan();

    // The breakup happens at the parent's exact position/velocity at the current sim
    // time. The catalog-facing orchestration lives in runBreakup so other plugins
    // (e.g. the interceptor) can trigger a breakup at an arbitrary epoch too.
    // The previous breakup's pieces may be overwritten (a re-run replaces them); any other
    // active analyst object, or an id another tool reserved, is skipped.
    const result = runBreakup(mainsat, variation, simulationTimeObj, undefined, { reusableIds: this.lastBreakup_?.pieceIds });

    if (Breakup.reportRunFailure_(result, breakupCount)) {
      return;
    }

    Breakup.toastDroppedFragments_(result);

    this.recordBreakup_(result, breakupCount);

    /*
     * Pieces changed type (PAYLOAD analyst slot → DEBRIS) and active flag in
     * objectCache, but in worker-mode the color worker only sees the typed-array
     * snapshot taken at init. Without this nudge they'd keep rendering as
     * orange "inactive payloads" in the Celestrak scheme.
     */
    keepTrackApi.getColorSchemeManager().notifyObjectsChanged();

    /*
     * Search immediately. Each piece's render-buffer position was seeded
     * synchronously above (seedDotPosition), so the search no longer reads the
     * placeholder 0,0,0 position and filter the pieces as "Decayed" - no need to
     * wait on the async position cruncher (the old waitForCruncher approach was
     * racy and showed nothing until a manual re-search). Same pattern as create-sat.
     */
    keepTrackApi.getUiManager().doSearch(`${mainsat.sccNum},Breakup Piece`);
    EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id, { satId: mainsat.id });
  }

  /**
   * Undo the most recent breakup: return every generated piece to its reserved
   * (inactive) analyst slot and restore the prior search limit. The parent
   * satellite is never modified by a breakup, so nothing to restore there.
   */
  private clearBreakup_(): void {
    if (!this.lastBreakup_) {
      return;
    }

    const { pieceIds, priorSearchLimit } = this.lastBreakup_;

    clearBreakupPieces(pieceIds);

    updateSearchSettings({ searchLimit: priorSearchLimit });
    this.lastBreakup_ = null;
    this.updateClearButton_();

    keepTrackApi.getColorSchemeManager().notifyObjectsChanged();
    keepTrackApi.getUiManager().doSearch('');
    keepTrackApi.getUiManager().toast(t7e('plugins.Breakup.toasts.cleared' as Parameters<typeof t7e>[0]), ToastMsgType.normal);
  }

  /**
   * Fill the per-axis delta-V fields from an event-type preset ("custom" is a
   * no-op). Presets are RTN 1-sigma values, so the frame and model reset too.
   */
  private applyPreset_(presetId: string): void {
    const preset = getBreakupPreset(presetId);

    if (!preset) {
      return;
    }

    const set = (id: string, value: number) => {
      const el = getEl(id, true) as HTMLInputElement | null;

      if (el) {
        el.value = value.toString();
      }
    };

    set('hc-dv-radial', preset.radial);
    set('hc-dv-intrack', preset.inTrack);
    set('hc-dv-crosstrack', preset.crossTrack);
    Breakup.setSelectValue_('hc-dv-frame', DEFAULT_DELTA_V_FRAME);
    Breakup.setSelectValue_('hc-dv-model', DEFAULT_DISPERSION_MODEL);
    this.updateDispersionUi_();
  }

  /** A frame/model/value edit: re-label, refresh the readout, and drop to "custom" once off-preset. */
  private onDispersionEdited_(): void {
    const presetSelect = getEl('hc-event-preset', true) as HTMLSelectElement | null;
    const preset = presetSelect ? getBreakupPreset(presetSelect.value) : null;

    if (preset) {
      const { params } = parseBreakupParams(Breakup.readRawForm_(), Breakup.DEFAULT_START_NUM);
      const matches =
        params.frame === DEFAULT_DELTA_V_FRAME &&
        params.model === DEFAULT_DISPERSION_MODEL &&
        params.radialDeltaV === preset.radial &&
        params.inTrackDeltaV === preset.inTrack &&
        params.crossTrackDeltaV === preset.crossTrack;

      if (!matches) {
        Breakup.setSelectValue_('hc-event-preset', 'custom');
      }
    }

    this.updateDispersionUi_();
  }

  /** Set a styled select's value and re-render its Materialize trigger. */
  private static setSelectValue_(id: string, value: string): void {
    const select = getEl(id, true) as HTMLSelectElement | null;

    if (select && select.value !== value) {
      select.value = value;
      refreshMaterialSelect(select);
    }
  }

  /** Show the three axis inputs or the single mean-speed input, and set the shared unit caption. */
  private static applyAxisLayout_(model: string, l: (key: string) => string): void {
    const isMaxwellian = model === 'maxwellian';
    const axes = getEl('hc-dv-axes', true);
    const meanRow = getEl('hc-dv-mean-row', true);
    const unitCaption = getEl('hc-dv-axes-unit', true);

    if (axes) {
      axes.style.display = isMaxwellian ? 'none' : '';
    }
    if (meanRow) {
      meanRow.style.display = isMaxwellian ? '' : 'none';
    }
    // One shared unit caption: "Radial (1σ m/s)" wraps in the three narrow columns.
    if (unitCaption) {
      unitCaption.textContent = l('axesCaption').replace('{unit}', l(model === 'uniform' ? 'unitMax' : 'unitSigma'));
    }
  }

  /** Label the three axis inputs and set their tooltips for the frame and model. */
  private static labelAxisInputs_(frame: string, model: string, l: (key: string) => string): void {
    const slots: [string, string][] = [
      ['hc-dv-radial', 'axis1'],
      ['hc-dv-intrack', 'axis2'],
      ['hc-dv-crosstrack', 'axis3'],
    ];

    for (const [inputId, slot] of slots) {
      const label = getEl(`${inputId}-label`, true);

      if (label) {
        label.textContent = l(`${slot}_${frame}`);
      }
      getEl(inputId, true)?.setAttribute('kt-tooltip', `${l(`${slot}_${frame}_tooltip`)}<br />${l(`unitTooltip_${model}`)}`);
    }
  }

  /**
   * Label the three axis inputs for the current frame and model (or swap them
   * for the single mean-speed input), and refresh the live statistics readout.
   */
  private updateDispersionUi_(): void {
    const l = (key: string) => t7e(`plugins.Breakup.labels.${key}` as Parameters<typeof t7e>[0]);
    const { params } = parseBreakupParams(Breakup.readRawForm_(), Breakup.DEFAULT_START_NUM);
    const frame = params.frame ?? DEFAULT_DELTA_V_FRAME;
    const model = params.model ?? DEFAULT_DISPERSION_MODEL;
    Breakup.applyAxisLayout_(model, l);
    Breakup.labelAxisInputs_(frame, model, l);

    this.updateStatsReadout_(params);
  }

  /** Show the theoretical mean / RMS / P99 resultant speed for the current inputs. */
  private updateStatsReadout_(params: BreakupVariationParams): void {
    const el = getEl('hc-dv-stats', true);

    if (!el) {
      return;
    }

    const s = (key: string) => t7e(`plugins.Breakup.stats.${key}` as Parameters<typeof t7e>[0]);
    const dispersion = dispersionFromParams(params);
    const stats = computeDispersionStats(dispersion);
    const fmt = (v: number) => v.toFixed(1);
    const lines = [
      `${s('meanSpeed')}: <strong>${fmt(stats.meanSpeed)} m/s</strong>`,
      `${s('rmsSpeed')}: ${fmt(stats.rmsSpeed)} m/s &middot; ${s('p99Speed')}: ${fmt(stats.p99Speed)} m/s`,
    ];

    if (dispersion.model === 'maxwellian') {
      lines.push(s('derivedSigma').replace('{sigma}', fmt(gaussianSigmas(dispersion)?.[0] ?? 0)));
    }
    if (dispersion.maxTotalSpeed > 0) {
      lines.push(s('capRejects').replace('{percent}', ((1 - stats.acceptance) * 100).toFixed(1)));
      if (stats.acceptance < Breakup.LOW_CAP_ACCEPTANCE) {
        lines.push(`<span class="breakup-dv-warning">${s('capTooLow')}</span>`);
      }
    }

    el.innerHTML = lines.join('<br />');
  }

  /** Below this fraction of draws inside the cap, many fragments pile up on the cap sphere. */
  private static readonly LOW_CAP_ACCEPTANCE = 0.005;

  /** Show the Clear Breakup action only when there is a breakup to undo. */
  private updateClearButton_(): void {
    const btn = getEl('breakup-clear-btn', true);

    if (btn) {
      btn.style.display = this.lastBreakup_ ? 'flex' : 'none';
    }
  }

  /** Persist the current inputs so they are restored next session. */
  private persistInputs_(): void {
    const settings: Record<string, string> = {};

    for (const id of Breakup.PERSISTED_INPUT_IDS) {
      const el = getEl(id, true) as HTMLInputElement | null;

      if (el) {
        settings[id] = el.value;
      }
    }

    PersistenceManager.getInstance().saveItem(StorageKey.BREAKUP_SETTINGS, JSON.stringify(settings));
  }

  /** Restore the last-used inputs (call before initMaterialSelects). */
  private restoreInputs_(): void {
    const raw = PersistenceManager.getInstance().getItem(StorageKey.BREAKUP_SETTINGS);

    if (!raw) {
      return;
    }

    let settings: Record<string, string>;

    try {
      settings = JSON.parse(raw) as Record<string, string>;
    } catch {
      return;
    }

    for (const id of Breakup.PERSISTED_INPUT_IDS) {
      const value = settings[id];
      const el = getEl(id, true) as HTMLInputElement | null;

      if (el && typeof value === 'string') {
        el.value = value;
      }
    }
  }

  private static readonly PERSISTED_INPUT_IDS = [
    'hc-startNum',
    'hc-event-preset',
    'hc-dv-frame',
    'hc-dv-model',
    'hc-dv-radial',
    'hc-dv-intrack',
    'hc-dv-crosstrack',
    'hc-dv-mean',
    'hc-dv-cap',
    'hc-count',
  ];

  /** Read the raw form strings; missing optional fields fall back to the parser defaults. */
  private static readRawForm_(): BreakupRawForm {
    const value = (id: string) => (getEl(id, true) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';

    return {
      radialDv: value('hc-dv-radial'),
      inTrackDv: value('hc-dv-intrack'),
      crossTrackDv: value('hc-dv-crosstrack'),
      count: value('hc-count'),
      startNum: value('hc-startNum'),
      frame: value('hc-dv-frame'),
      model: value('hc-dv-model'),
      meanSpeed: value('hc-dv-mean'),
      maxTotalSpeed: value('hc-dv-cap'),
    };
  }

  private static getFormData_(catalogManagerInstance: CatalogManager) {
    const satId = catalogManagerInstance.sccNum2Id((<HTMLInputElement>getEl('hc-scc')).value);
    const { params, startNumWasInvalid } = parseBreakupParams(Breakup.readRawForm_(), Breakup.DEFAULT_START_NUM);

    return { satId, ...params, startNumWasInvalid };
  }
}

declare module '@keeptrack/plugin-api' {
  interface PluginApiMap {
    Breakup: Breakup;
  }
}
