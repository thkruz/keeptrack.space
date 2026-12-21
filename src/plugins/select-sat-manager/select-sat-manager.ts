import {
  CameraType,
  EventBus,
  EventBusEvent,
  FocusTarget,
  GetSatType,
  getEl,
  type IKeyboardShortcut,
  type ISettingsContribution,
  type ISettingsContributor,
  KeepTrackPlugin,
  keepTrackApi,
  settingsManager,
  TOP_SEARCH_RESULT_ID,
  t7e,
  updateCameraSettings,
} from '@keeptrack/plugin-api';
import { MissileObject, OemSatellite } from '@keeptrack/plugin-api/catalog';
import { SatSelection } from '@keeptrack/plugin-api/internal';
import { PersistenceManager, StorageKey } from '@keeptrack/plugin-api/storage';
import { vec3 } from 'gl-matrix';
import { Satellite } from 'ootk';

/**
 * UI shell for object selection: keyboard shortcuts, the focus-on-select setting and the
 * search-box sizing. The selection logic lives in SatSelection (src/app/ui/sat-selection.ts)
 * and the ids in the engine FocusTarget; the public members here forward to them so
 * plugin-API callers (getPluginByName('SelectSatManager')) keep working.
 */
export class SelectSatManager extends KeepTrackPlugin implements ISettingsContributor {
  readonly id = 'SelectSatManager';
  /** Offers the `selection` capability to other plugins; absent while this plugin is not loaded. */
  protected readonly selectionCapability_ = this.scope_.provideCapability(
    'selection',
    ((p) => ({
      get selectedSat(): number {
        return p.selectedSat;
      },
      get secondarySat(): number {
        return p.secondarySat;
      },
    }))(this)
  );

  dependencies_ = [];
  optionalDependencies_ = ['TopMenu'];

  getSettingsContribution(): ISettingsContribution {
    return {
      sectionId: this.id,
      sectionLabel: t7e('plugins.SelectSatManager.sectionLabel'),
      controls: [
        {
          type: 'toggle',
          id: 'focusOnSatWhenSelected',
          label: t7e('plugins.SelectSatManager.settings.focusOnSatWhenSelected.label'),
          helpText: t7e('plugins.SelectSatManager.settings.focusOnSatWhenSelected.helpText'),
          get: () => settingsManager.isFocusOnSatelliteWhenSelected,
          set: (next) => {
            updateCameraSettings({ isFocusOnSatelliteWhenSelected: next });
            PersistenceManager.getInstance().saveItem(StorageKey.SETTINGS_FOCUS_ON_SAT_WHEN_SELECTED, next.toString());
          },
        },
      ],
    };
  }

  lastCssStyle = '';
  /**
   * Cached viewport width. `window.innerWidth` is a layout-reading property, so
   * reading it inside the per-frame updateLoop handler (checkIfSelectSatVisible)
   * forces a synchronous reflow every frame once anything has dirtied layout
   * (e.g. the clock's textContent write). It only changes on resize, so read it
   * once and refresh on the resize event instead.
   */
  private viewportWidth_ = window.innerWidth;

  /** Primary selection id. Forwards to the engine FocusTarget. */
  get selectedSat(): number {
    return SatSelection.getInstance().selectedSat;
  }

  set selectedSat(id: number) {
    SatSelection.getInstance().selectedSat = id;
  }

  /** Secondary selection id. Forwards to the engine FocusTarget. */
  get secondarySat(): number {
    return SatSelection.getInstance().secondarySat;
  }

  set secondarySat(id: number) {
    SatSelection.getInstance().secondarySat = id;
  }

  /** Forwards to SatSelection.primarySatObj (the no-selection placeholder has id -1). */
  get primarySatObj(): Satellite | MissileObject | OemSatellite {
    return SatSelection.getInstance().primarySatObj;
  }

  set primarySatObj(obj: Satellite | MissileObject | OemSatellite) {
    SatSelection.getInstance().primarySatObj = obj;
  }

  /** Ellipsoid radii for the primary satellite in RCI coordinates. Forwards to SatSelection. */
  get primarySatCovMatrix(): vec3 | null {
    return SatSelection.getInstance().primarySatCovMatrix;
  }

  set primarySatCovMatrix(radii: vec3 | null) {
    SatSelection.getInstance().primarySatCovMatrix = radii;
  }

  /** Forwards to SatSelection.secondarySatObj. */
  get secondarySatObj(): Satellite | null {
    return SatSelection.getInstance().secondarySatObj;
  }

  set secondarySatObj(obj: Satellite | null) {
    SatSelection.getInstance().secondarySatObj = obj;
  }

  /** Ellipsoid radii for the secondary satellite in RCI coordinates. Forwards to SatSelection. */
  get secondarySatCovMatrix(): vec3 {
    return SatSelection.getInstance().secondarySatCovMatrix;
  }

  set secondarySatCovMatrix(radii: vec3) {
    SatSelection.getInstance().secondarySatCovMatrix = radii;
  }

  /** Camera mode restored on the next selection. Lives on the engine FocusTarget; kept here as a forward. */
  get lastSatCameraType(): CameraType {
    return FocusTarget.getInstance().lastSatCameraType;
  }

  set lastSatCameraType(type: CameraType) {
    FocusTarget.getInstance().lastSatCameraType = type;
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: '[',
        description: t7e('keyboard.descriptions.swapPrimarySecondary' as Parameters<typeof t7e>[0]),
        callback: () => this.switchPrimarySecondary(),
      },
      {
        key: ']',
        description: t7e('keyboard.descriptions.swapPrimarySecondary' as Parameters<typeof t7e>[0]),
        callback: () => this.switchPrimarySecondary(),
      },
      {
        key: '{',
        description: t7e('keyboard.descriptions.prevSat' as Parameters<typeof t7e>[0]),
        callback: () => this.selectPrevSat(),
      },
      {
        key: '}',
        description: t7e('keyboard.descriptions.nextSat' as Parameters<typeof t7e>[0]),
        callback: () => this.selectNextSat(),
      },
    ];
  }

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.updateLoop, this.checkIfSelectSatVisible.bind(this));

    // SatSelection registers as FocusTarget's selection handler and handles draw/catalog events.
    SatSelection.getInstance().init();

    // Refresh the cached viewport width off the render loop so checkIfSelectSatVisible
    // never has to read window.innerWidth (a forced-reflow trigger) each frame.
    this.scope_.listen(window, 'resize', () => {
      this.viewportWidth_ = window.innerWidth;
    });
  }

  checkIfSelectSatVisible() {
    if (this.optionalPlugin_('TopMenu')) {
      const searchManager = keepTrackApi.getUiManager().searchManager;
      // Dropdown visibility, not the retained query: a folded list must not leave an empty box showing
      const currentSearch = searchManager.isResultsOpen ? searchManager.getCurrentSearch() : '';

      // Base CSS Style based on if the search box is open or not
      let cssStyle = currentSearch.length > 0 ? 'display: block; max-height:auto;' : 'display: none; max-height:auto;';

      // If a satellite is selected on a desktop computer then shrink the search box
      if (this.viewportWidth_ > 1000 && this.selectedSat !== -1) {
        cssStyle = cssStyle.replace('max-height:auto', 'max-height:27%');
      }

      // Avoid unnecessary dom updates
      if (cssStyle !== this.lastCssStyle && getEl(TOP_SEARCH_RESULT_ID, true)) {
        this.lastCssStyle = cssStyle;
      }
    }
  }

  /** Forwards to SatSelection.selectPrev. */
  selectPrevSat() {
    SatSelection.getInstance().selectPrev();
  }

  /** Forwards to SatSelection.selectNext. */
  selectNextSat() {
    SatSelection.getInstance().selectNext();
  }

  /** Forwards to SatSelection.select. */
  selectSat(satId: number) {
    SatSelection.getInstance().select(satId);
  }

  /** Forwards to SatSelection.recalculateCovarianceBubbles. */
  recalculateCovarianceBubbles(): void {
    SatSelection.getInstance().recalculateCovarianceBubbles();
  }

  /** Forwards to SatSelection.lastSelected. */
  lastSelectedSat(id?: number): number {
    return SatSelection.getInstance().lastSelected(id);
  }

  /** Forwards to SatSelection.getSelectedSat (FocusTarget.getPrimaryObject(GetSatType.DEFAULT) for reads). */
  getSelectedSat(type = GetSatType.DEFAULT): Satellite | MissileObject {
    return SatSelection.getInstance().getSelectedSat(type);
  }

  /** Forwards to SatSelection.setSecondary. */
  setSecondarySat(id: number, isPreventToast = false): void {
    SatSelection.getInstance().setSecondary(id, { silent: isPreventToast });
  }

  /** Forwards to SatSelection.switchPrimarySecondary. */
  switchPrimarySecondary(): void {
    SatSelection.getInstance().switchPrimarySecondary();
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    SelectSatManager: SelectSatManager;
  }
}
