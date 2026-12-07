import { MissileObject } from '@app/app/data/catalog-manager/MissileObject';
import { OemSatellite } from '@app/app/objects/oem-satellite';
import { SatSelection } from '@app/app/ui/sat-selection';
import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { IKeyboardShortcut, ISettingsContribution, ISettingsContributor } from '@app/engine/plugins/core/plugin-capabilities';
import { getEl } from '@app/engine/utils/get-el';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { t7e } from '@app/locales/keys';
import { Satellite } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';
import { TopMenu } from '../top-menu/top-menu';

/**
 * UI shell for object selection: keyboard shortcuts, the focus-on-select setting and the
 * search-box sizing. The selection logic lives in SatSelection (src/app/ui/sat-selection.ts)
 * and the ids in the engine FocusTarget; the public members here forward to them so
 * plugin-API callers (getPluginByName('SelectSatManager')) keep working.
 */
export class SelectSatManager extends KeepTrackPlugin implements ISettingsContributor {
  readonly id = 'SelectSatManager';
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
            settingsManager.isFocusOnSatelliteWhenSelected = next;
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
    window.addEventListener('resize', () => {
      this.viewportWidth_ = window.innerWidth;
    });
  }

  checkIfSelectSatVisible() {
    if (this.optionalPlugin_('TopMenu')) {
      const searchManager = ServiceLocator.getUiManager().searchManager;
      // Dropdown visibility, not the retained query: a folded list must not leave an empty box showing
      const currentSearch = searchManager.isResultsOpen ? searchManager.getCurrentSearch() : '';

      // Base CSS Style based on if the search box is open or not
      let cssStyle = currentSearch.length > 0 ? 'display: block; max-height:auto;' : 'display: none; max-height:auto;';

      // If a satellite is selected on a desktop computer then shrink the search box
      if (this.viewportWidth_ > 1000 && this.selectedSat !== -1) {
        cssStyle = cssStyle.replace('max-height:auto', 'max-height:27%');
      }

      // Avoid unnecessary dom updates
      if (cssStyle !== this.lastCssStyle && getEl(TopMenu.SEARCH_RESULT_ID, true)) {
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

declare module '@app/engine/plugins/plugin-api-map' {
  interface PluginApiMap {
    SelectSatManager: SelectSatManager;
  }
}
