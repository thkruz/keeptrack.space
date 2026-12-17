/**
 * /////////////////////////////////////////////////////////////////////////////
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
  type ClickDragOptions,
  EventBus,
  EventBusEvent,
  escapeHtml,
  FocusTarget,
  type FovMeshView,
  findFovMesh,
  GetSatType,
  getEl,
  html,
  type IHelpConfig,
  type IKeyboardShortcut,
  initSideMenuTabs,
  KeepTrackPlugin,
  keepTrackApi,
  listFovMeshes,
  MenuMode,
  removeFovMesh,
  SatSelection,
  SoundNames,
  setDefaultFovConeOptions,
  setFovCone,
  setInnerHtml,
  ToastMsgType,
  t7e,
  updateSideMenuTabIndicator,
} from '@keeptrack/plugin-api';
import bookmarkRemovePng from '@public/img/icons/bookmark-remove.png';
import satelliteFovPng from '@public/img/icons/satellite-fov.png';
import { BaseObject, Degrees } from 'ootk';

/** Shorthand for this plugin's locale keys. */
const l = (key: string): string => t7e(`plugins.SatelliteFov.${key}` as Parameters<typeof t7e>[0]);

import './satellite-fov.css';
import { getCatalog } from '@keeptrack/plugin-api';

const SAT_FOV_TABS_ID = 'sat-fov-tabs';

export class SatelliteFov extends KeepTrackPlugin {
  readonly id = 'SatelliteFov';
  dependencies_ = [];
  isRequireSatelliteSelected = true;
  isIconDisabledOnLoad = true;
  bottomIconImg = satelliteFovPng;

  menuMode: MenuMode[] = [MenuMode.DISPLAY, MenuMode.ALL];

  dragOptions: ClickDragOptions = {
    isDraggable: false,
    minWidth: 350,
  };

  sideMenuElementName: string = 'satellite-fov-menu';
  sideMenuElementHtml: string = SatelliteFov.buildSideMenuHtml_();

  getHelpConfig(): IHelpConfig {
    return {
      title: l('title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: l('help.overview'),
          image: {
            src: 'img/help/satellite-fov/satellite-fov-menu.png',
            alt: l('help.imgAlt'),
            caption: l('help.imgCaption'),
          },
        },
        {
          heading: l('help.tabsHeading'),
          content: l('help.tabs'),
        },
        {
          heading: t7e('help.howToUse'),
          content: l('help.howToUse'),
        },
      ],
      tips: [l('help.tip1'), l('help.tip2')],
      shortcuts: [
        { keys: ['C'], description: l('help.shortcutToggleCone') },
        { keys: ['V'], description: l('help.shortcutToggleS2s') },
      ],
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'C',
        // ctrl:false so Ctrl+Shift+C stays free for other plugins.
        ctrl: false,
        description: l('help.shortcutToggleCone'),
        callback: () => this.toggleFovCone_(),
      },
      {
        key: 'V',
        // ctrl:false so Ctrl+Shift+V belongs to Video Director, not this toggle.
        ctrl: false,
        description: l('help.shortcutToggleS2s'),
        callback: () => this.toggleSatToSatCone_(),
      },
    ];
  }

  sideMenuSecondaryHtml = html`
  <form id="sat-fov-settings-form">
    <section class="kt-section">
      <div class="kt-section-label">${l('labels.sensorDesign')}</div>
      <div class="kt-field-row">
        <div class="input-field col s12">
            <input id="sat-fov-fov-angle" value="3" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.fovOfSensor')}"
              style="text-align: center;"
            />
            <label for="sat-fov-fov-angle" class="active">${l('labels.fovDegrees')}</label>
        </div>
      </div>
    </section>
    <section class="kt-section">
      <div class="kt-section-label">${l('labels.colorSettings')}</div>
      <div class="kt-field-row">
        <div class="input-field col s4">
          <input id="sat-fov-red" value="0.2" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.red')}"
            style="text-align: center;"
          />
          <label for="sat-fov-red" class="active">R</label>
        </div>
        <div class="input-field col s4">
          <input id="sat-fov-green" value="1.0" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.green')}"
            style="text-align: center;"
          />
          <label for="sat-fov-green" class="active">G</label>
        </div>
        <div class="input-field col s4">
          <input id="sat-fov-blue" value="1.0" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.blue')}"
            style="text-align: center;"
          />
          <label for="sat-fov-blue" class="active">B</label>
        </div>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input id="sat-fov-opacity" value="1.0" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.opacity')}"
            style="text-align: center;"
          />
          <label for="sat-fov-opacity" class="active">${l('labels.opacity')}</label>
        </div>
      </div>
    </section>
  </form>
  `;

  protected static buildSideMenuHtml_(): string {
    const earthCenterContent = html`
    <form id="sat-fov-settings-default-form">
      <section class="kt-section">
        <div class="kt-section-label">${l('labels.defaultSensorDesign')}</div>
        <div class="kt-field-row">
          <div class="input-field col s12">
              <input id="sat-fov-default-fov-angle" value="3" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.fovOfSensor')}"
                style="text-align: center;"
              />
              <label for="sat-fov-default-fov-angle" class="active">${l('labels.fovDegrees')}</label>
          </div>
        </div>
      </section>
      <section class="kt-section">
        <div class="kt-section-label">${l('labels.defaultColorSettings')}</div>
        <div class="kt-field-row">
          <div class="input-field col s4">
            <input id="sat-fov-default-red" value="0.2" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.red')}"
              style="text-align: center;"
            />
            <label for="sat-fov-default-red" class="active">R</label>
          </div>
          <div class="input-field col s4">
            <input id="sat-fov-default-green" value="1.0" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.green')}"
              style="text-align: center;"
            />
            <label for="sat-fov-default-green" class="active">G</label>
          </div>
          <div class="input-field col s4">
            <input id="sat-fov-default-blue" value="1.0" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.blue')}"
              style="text-align: center;"
            />
            <label for="sat-fov-default-blue" class="active">B</label>
          </div>
        </div>
        <div class="kt-field-row">
          <div class="input-field col s12">
            <input id="sat-fov-default-opacity" value="0.15" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.opacity')}"
              style="text-align: center;"
            />
            <label for="sat-fov-default-opacity" class="active">${l('labels.opacity')}</label>
          </div>
        </div>
      </section>
    </form>
    <section class="kt-section">
      <div class="kt-section-label">${l('labels.activeSensors')}</div>
      <button id="reset-sat-fov-cones-button" class="kt-action waves-effect" type="button">
        <span class="kt-action-label">${l('buttons.resetAllFovCones')}</span>
      </button>
      <div id="sat-fov-active-cones">
      </div>
    </section>`;

    const satToSatContent = html`
    <section class="kt-section">
      <div class="kt-section-label">${l('labels.targetSatellite')}</div>
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input id="sat-fov-s2s-target-scc" type="text" placeholder="${l('labels.targetCatalogPlaceholder')}"
            style="text-align: center;"
          />
          <label for="sat-fov-s2s-target-scc" class="active">${l('labels.targetCatalogNumber')}</label>
        </div>
      </div>
      <button id="sat-fov-s2s-use-secondary-btn" class="kt-action waves-effect" type="button">
        <span class="kt-action-label">${l('buttons.useSecondarySat')}</span>
      </button>
    </section>
    <form id="sat-fov-s2s-settings-form">
      <section class="kt-section">
        <div class="kt-section-label">${l('labels.fovSettings')}</div>
        <div class="kt-field-row">
          <div class="input-field col s12">
            <input id="sat-fov-s2s-fov-angle" value="3" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.fovOfSensor')}"
              style="text-align: center;"
            />
            <label for="sat-fov-s2s-fov-angle" class="active">${l('labels.fovDegrees')}</label>
          </div>
        </div>
      </section>
      <section class="kt-section">
        <div class="kt-section-label">${l('labels.colorSettings')}</div>
        <div class="kt-field-row">
          <div class="input-field col s4">
            <input id="sat-fov-s2s-red" value="1.0" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.red')}"
              style="text-align: center;"
            />
            <label for="sat-fov-s2s-red" class="active">R</label>
          </div>
          <div class="input-field col s4">
            <input id="sat-fov-s2s-green" value="0.5" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.green')}"
              style="text-align: center;"
            />
            <label for="sat-fov-s2s-green" class="active">G</label>
          </div>
          <div class="input-field col s4">
            <input id="sat-fov-s2s-blue" value="0.0" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.blue')}"
              style="text-align: center;"
            />
            <label for="sat-fov-s2s-blue" class="active">B</label>
          </div>
        </div>
        <div class="kt-field-row">
          <div class="input-field col s12">
            <input id="sat-fov-s2s-opacity" value="0.3" type="text" data-position="bottom" data-delay="50" data-tooltip="${l('tooltips.opacity')}"
              style="text-align: center;"
            />
            <label for="sat-fov-s2s-opacity" class="active">${l('labels.opacity')}</label>
          </div>
        </div>
      </section>
    </form>
    <section class="kt-section">
      <div class="kt-section-label">${l('labels.activeS2sCones')}</div>
      <button id="sat-fov-s2s-create-btn" class="kt-action waves-effect" type="button">
        <span class="kt-action-label">${l('buttons.createS2sCone')}</span>
      </button>
      <button id="reset-sat-fov-s2s-cones-button" class="kt-action waves-effect" type="button">
        <span class="kt-action-label">${l('buttons.resetS2sCones')}</span>
      </button>
      <div id="sat-fov-s2s-active-cones">
      </div>
    </section>`;

    return buildSideMenuTabsHtml(SAT_FOV_TABS_ID, [
      { id: 'sat-fov-earth-center-tab', label: l('tabs.earthCenter'), content: earthCenterContent },
      { id: 'sat-fov-s2s-tab', label: l('tabs.satToSat'), content: satToSatContent },
    ]);
  }

  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  onBottomIconClick(): void {
    updateSideMenuTabIndicator(SAT_FOV_TABS_ID);
  }

  addHtml(): void {
    super.addHtml();
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => this.uiManagerFinal_());
  }

  protected uiManagerFinal_(): void {
    // v13 marker: the wrappers are generated, not authored. (The Pro subclass
    // authors its own root with the marker and overrides this method.)
    getEl('satellite-fov-menu')?.classList.add('kt-ui-v13');
    getEl('satellite-fov-menu-secondary', true)?.classList.add('kt-ui-v13');

    initSideMenuTabs(SAT_FOV_TABS_ID);

    this.bindEarthCenterListeners_();
    this.bindSatToSatListeners_();
    this.bindConeListClicks_();
  }

  /**
   * One delegated click listener per cone list, bound once. The rows are rewritten by setInnerHtml, which defers the
   * DOM write, so listeners bound to the icons right after the call would miss the new icons (and stack on rows the
   * write left unchanged).
   */
  private bindConeListClicks_(): void {
    const earthCenterList = getEl('sat-fov-active-cones', true);
    const satToSatList = getEl('sat-fov-s2s-active-cones', true);

    if (earthCenterList) {
      this.scope_.listen(
        earthCenterList,
        'click',
        // A targetId of -1 matches the earth-center cone exactly, so a satellite with
        // both an earth-center and a sat-to-sat cone never loses the wrong one
        SatelliteFov.coneListClickHandler_('.remove-sensor', '.active-cone-sensor', (id) => removeFovMesh('cone', { sourceId: id, targetId: -1 }))
      );
    }
    if (satToSatList) {
      this.scope_.listen(
        satToSatList,
        'click',
        SatelliteFov.coneListClickHandler_('.remove-s2s-sensor', '.active-s2s-cone-sensor', (id, targetId) => removeFovMesh('cone', { sourceId: id, targetId }))
      );
    }
  }

  private bindEarthCenterListeners_(): void {
    // Earth Center tab listeners
    this.bindTabListeners_(
      [
        ['sat-fov-settings-form', this.handleFormChange_.bind(this), ['change', 'submit']],
        ['sat-fov-settings-default-form', this.handleDefaultFormChange_.bind(this), ['change', 'submit']],
      ],
      'reset-sat-fov-cones-button',
      () => this.resetEarthCenterCones_()
    );
  }

  private bindSatToSatListeners_(): void {
    // Sat-to-Sat tab listeners
    this.bindTabListeners_(
      [
        ['sat-fov-s2s-use-secondary-btn', this.handleUseSecondarySat_.bind(this), ['click']],
        ['sat-fov-s2s-create-btn', this.handleCreateSatToSat_.bind(this), ['click']],
      ],
      'reset-sat-fov-s2s-cones-button',
      () => this.resetSatToSatCones_()
    );
  }

  private bindTabListeners_(bindings: [string, EventListener, string[]][], resetId: string, onReset: () => void): void {
    for (const [id, handler, events] of bindings) {
      for (const evt of events) {
        getEl(id)?.addEventListener(evt, handler);
      }
    }

    getEl(resetId)?.addEventListener('click', onReset);
  }

  private resetEarthCenterCones_(): void {
    for (const mesh of SatelliteFov.earthCenterCones_()) {
      removeFovMesh('cone', { sourceId: mesh.sourceId, targetId: -1 });
    }
    keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
  }

  private resetSatToSatCones_(): void {
    for (const mesh of SatelliteFov.satToSatCones_()) {
      removeFovMesh('cone', { sourceId: mesh.sourceId, targetId: mesh.targetId });
    }
    keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
  }

  addJs(): void {
    super.addJs();

    this.addMeshEventListeners_();
  }

  /**
   * Registers the mesh-update and selection listeners.
   * Protected so subclasses (e.g. the pro plugin) can replace the wiring
   * without bypassing the KeepTrackPlugin lifecycle.
   */
  protected addMeshEventListeners_(): void {
    EventBus.getInstance().on(EventBusEvent.ConeMeshUpdate, this.updateListOfFovMeshes_.bind(this));

    EventBus.getInstance().on(EventBusEvent.selectSatData, (sat: BaseObject) => {
      if (this.isMenuButtonActive) {
        this.updateListOfFovMeshes_();
      }

      if (sat?.isSatellite()) {
        this.isSettingsMenuEnabled_ = true;
      } else {
        this.isSettingsMenuEnabled_ = false;
      }
    });
  }

  private toggleFovCone_() {
    const currentSat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);

    if (currentSat) {
      const cone = findFovMesh('cone', { sourceId: currentSat.id });

      if (cone) {
        keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
        // Remove by source (+ no target) rather than cone.id: the id is the array index at creation and goes
        // stale once an earlier cone is removed.
        removeFovMesh('cone', { sourceId: currentSat.id, targetId: -1 });
      } else {
        keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
        setFovCone(currentSat.id);
        EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id, { satId: currentSat.id });
      }
    }
  }

  private toggleSatToSatCone_() {
    const currentSat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);
    const secondarySat = SatSelection.getInstance().secondarySatObj;

    if (!currentSat || !secondarySat) {
      return;
    }

    const key = { sourceId: currentSat.id, targetId: secondarySat.id };

    if (findFovMesh('cone', key)) {
      removeFovMesh('cone', key);
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);
    } else {
      setFovCone(currentSat.id, {
        fieldOfView: this.readS2sFov_(),
        color: this.readS2sColor_(),
        targetId: secondarySat.id,
      });
      keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
      EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id, { satId: currentSat.id, secondaryId: secondarySat.id });
    }
  }

  /**
   * Reads the sat-to-sat field of view from the UI.
   * Protected so subclasses with different form layouts can override the source field.
   */
  protected readS2sFov_(): Degrees {
    return parseFloat((getEl('sat-fov-s2s-fov-angle') as HTMLInputElement)?.value || '3') as Degrees;
  }

  private handleUseSecondarySat_() {
    const secondarySat = SatSelection.getInstance().secondarySatObj;
    const toast = keepTrackApi.getUiManager().toast.bind(keepTrackApi.getUiManager());

    if (!secondarySat) {
      toast(l('errorMsgs.noSecondary'), ToastMsgType.caution);

      return;
    }

    // Display the canonical sccNum. sccNum5 is null for extended (7+ digit) IDs;
    // fall back to sccNum, NOT the internal numeric id which is meaningless to users.
    (getEl('sat-fov-s2s-target-scc') as HTMLInputElement).value = secondarySat.sccNum5 ?? secondarySat.sccNum;
  }

  /** Resolves the typed target number to a catalog object, toasting and returning null when it cannot be used. */
  private resolveS2sTarget_(toast: (msg: string, type: ToastMsgType) => void, currentSat: BaseObject): BaseObject | null {
    const sccInput = (getEl('sat-fov-s2s-target-scc') as HTMLInputElement).value.trim();

    if (!sccInput) {
      toast(l('errorMsgs.enterTargetNumber'), ToastMsgType.caution);

      return null;
    }

    const catalogManager = getCatalog();
    // sccNum2Id handles numeric / alpha-5 / extended; parseInt would drop alpha-5.
    const targetId = catalogManager.sccNum2Id(sccInput);

    if (targetId === null) {
      toast(l('errorMsgs.targetNotFound'), ToastMsgType.critical);

      return null;
    }

    const targetObj = catalogManager.getObject(targetId);

    if (!targetObj) {
      toast(l('errorMsgs.targetNotFound'), ToastMsgType.critical);

      return null;
    }

    if (targetObj.id === currentSat.id) {
      toast(l('errorMsgs.targetSameAsSource'), ToastMsgType.caution);

      return null;
    }

    return targetObj;
  }

  private handleCreateSatToSat_() {
    const toast = keepTrackApi.getUiManager().toast.bind(keepTrackApi.getUiManager());
    const currentSat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);

    if (!currentSat) {
      toast(l('errorMsgs.selectSourceFirst'), ToastMsgType.caution);

      return;
    }

    const targetObj = this.resolveS2sTarget_(toast, currentSat);

    if (!targetObj) {
      return;
    }

    const fovAngle = parseFloat((getEl('sat-fov-s2s-fov-angle') as HTMLInputElement).value);

    if (isNaN(fovAngle) || fovAngle <= 0 || fovAngle > 180) {
      toast(l('errorMsgs.fovRange'), ToastMsgType.critical);

      return;
    }

    setFovCone(currentSat.id, {
      fieldOfView: fovAngle,
      color: this.readS2sColor_(),
      targetId: targetObj.id,
    });

    keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_ON);
    EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id, { satId: currentSat.id, secondaryId: targetObj.id });
  }

  protected readS2sColor_(): [number, number, number, number] {
    return [
      parseFloat((getEl('sat-fov-s2s-red') as HTMLInputElement)?.value || '1.0'),
      parseFloat((getEl('sat-fov-s2s-green') as HTMLInputElement)?.value || '0.5'),
      parseFloat((getEl('sat-fov-s2s-blue') as HTMLInputElement)?.value || '0.0'),
      parseFloat((getEl('sat-fov-s2s-opacity') as HTMLInputElement)?.value || '0.3'),
    ];
  }

  private handleFormChange_() {
    const coneSettings = {
      fieldOfView: parseFloat((getEl('sat-fov-fov-angle') as HTMLInputElement).value) as Degrees,
      color: [
        parseFloat((getEl('sat-fov-red') as HTMLInputElement).value),
        parseFloat((getEl('sat-fov-green') as HTMLInputElement).value),
        parseFloat((getEl('sat-fov-blue') as HTMLInputElement).value),
        parseFloat((getEl('sat-fov-opacity') as HTMLInputElement).value),
      ] as [number, number, number, number],
    };

    const currentSat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);
    if (currentSat && findFovMesh('cone', { sourceId: currentSat.id })) {
      setFovCone(currentSat.id, coneSettings);
    }
  }

  /** Range checks for the default-cone form, in the order they are reported; a failing input is reset to its fallback. */
  private static readonly DEFAULT_FORM_RULES_: readonly { inputId: string; errKey: string; fallback: string; min: number; max: number; minExclusive: boolean }[] = [
    { inputId: 'sat-fov-default-fov-angle', errKey: 'errorMsgs.fovRange', fallback: '3', min: 0, max: 180, minExclusive: true },
    { inputId: 'sat-fov-default-red', errKey: 'errorMsgs.redRange', fallback: '0.5', min: 0, max: 1, minExclusive: false },
    { inputId: 'sat-fov-default-green', errKey: 'errorMsgs.greenRange', fallback: '0.5', min: 0, max: 1, minExclusive: false },
    { inputId: 'sat-fov-default-blue', errKey: 'errorMsgs.blueRange', fallback: '0.5', min: 0, max: 1, minExclusive: false },
    { inputId: 'sat-fov-default-opacity', errKey: 'errorMsgs.opacityRange', fallback: '0.15', min: 0, max: 1, minExclusive: false },
  ];

  private handleDefaultFormChange_() {
    const toast = keepTrackApi.getUiManager().toast.bind(keepTrackApi.getUiManager());
    const values: number[] = [];

    for (const rule of SatelliteFov.DEFAULT_FORM_RULES_) {
      values.push(parseFloat((getEl(rule.inputId) as HTMLInputElement).value));
    }

    for (let i = 0; i < SatelliteFov.DEFAULT_FORM_RULES_.length; i++) {
      const rule = SatelliteFov.DEFAULT_FORM_RULES_[i];
      const value = values[i];

      if (isNaN(value) || (rule.minExclusive ? value <= rule.min : value < rule.min) || value > rule.max) {
        toast(l(rule.errKey), ToastMsgType.critical);
        (getEl(rule.inputId) as HTMLInputElement).value = rule.fallback;

        return;
      }
    }
    const [fovAngle, red, green, blue, opacity] = values;

    const coneSettings = {
      fieldOfView: fovAngle as Degrees,
      color: [red, green, blue, opacity] as [number, number, number, number],
    };

    setDefaultFovConeOptions(coneSettings);
  }

  private updateListOfFovMeshes_() {
    this.updateEarthCenterConesList_();
    this.updateSatToSatConesList_();
  }

  private updateEarthCenterConesList_() {
    const meshes = SatelliteFov.earthCenterCones_();

    if (meshes.length === 0) {
      getEl('reset-sat-fov-cones-button')!.setAttribute('disabled', 'true');
    } else {
      getEl('reset-sat-fov-cones-button')!.removeAttribute('disabled');
    }

    setInnerHtml(
      'sat-fov-active-cones',
      meshes
        .sort((a, b) => a.sourceId - b.sourceId)
        .map((mesh) => SatelliteFov.renderEarthCenterConeRow_(mesh))
        .join('')
    );
  }

  private updateSatToSatConesList_() {
    const meshes = SatelliteFov.satToSatCones_();

    if (meshes.length === 0) {
      getEl('reset-sat-fov-s2s-cones-button')!.setAttribute('disabled', 'true');
    } else {
      getEl('reset-sat-fov-s2s-cones-button')!.removeAttribute('disabled');
    }

    setInnerHtml(
      'sat-fov-s2s-active-cones',
      meshes
        .sort((a, b) => a.sourceId - b.sourceId)
        .map((mesh) => SatelliteFov.renderSatToSatConeRow_(mesh))
        .join('')
    );
  }

  /** Cones from the Earth's center to a satellite, in the order the host keeps them. */
  private static earthCenterCones_(): FovMeshView[] {
    return listFovMeshes('cone').filter((mesh) => mesh.targetId === -1);
  }

  /** Cones from one satellite to another. */
  private static satToSatCones_(): FovMeshView[] {
    return listFovMeshes('cone').filter((mesh) => mesh.targetId !== -1);
  }

  private static renderEarthCenterConeRow_(mesh: FovMeshView): string {
    const currentSat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);
    const isSelected = currentSat && mesh.sourceId === currentSat.id;
    const nameSpan = isSelected
      ? html`<span style="color: var(--color-dark-text-accent);">${escapeHtml(mesh.sourceName)}</span>`
      : html`<span>${escapeHtml(mesh.sourceName)}</span>`;

    return html`
    <div class="link" style="display: flex; align-items: center;margin: 0rem 1rem;justify-content: space-around;">
        <div class="active-cone-sensor col s10 m10 l10" data-id="${mesh.sourceId.toString()}">
          ${nameSpan}
        </div>
        <div class="col s2 m2 l2 center-align remove-icon" style="display: flex; align-items: center; height: 100%;">
          <img class="remove-sensor" data-id="${mesh.sourceId.toString()}" src="${bookmarkRemovePng}" style="cursor: pointer;"></img>
        </div>
    </div>
    `;
  }

  private static renderSatToSatConeRow_(mesh: FovMeshView): string {
    const currentSat = FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT);
    const isSelected = currentSat && mesh.sourceId === currentSat.id;
    const sourceName = mesh.sourceName;
    const targetName = mesh.targetName ?? t7e('Common.unknown');
    const targetId = mesh.targetId.toString();
    const label = `${escapeHtml(sourceName)} → ${escapeHtml(targetName)}`;
    const nameSpan = isSelected ? html`<span style="color: var(--color-dark-text-accent);">${label}</span>` : html`<span>${label}</span>`;

    return html`
    <div class="link" style="display: flex; align-items: center;margin: 0rem 1rem;justify-content: space-around;">
        <div class="active-s2s-cone-sensor col s10 m10 l10"
          data-id="${mesh.sourceId.toString()}"
          data-target-id="${targetId}">
          ${nameSpan}
        </div>
        <div class="col s2 m2 l2 center-align remove-icon" style="display: flex; align-items: center; height: 100%;">
          <img class="remove-s2s-sensor" data-id="${mesh.sourceId.toString()}"
            data-target-id="${targetId}"
            src="${bookmarkRemovePng}" style="cursor: pointer;"></img>
        </div>
    </div>
    `;
  }

  /**
   * Click handler for a cone list container: a click on a remove icon removes that row's cone, a click elsewhere in a
   * row selects its satellite. Every icon is rendered from a scene FOV mesh, so it always carries the cone's source id
   * (an object id, 0 or more); an element without one is not a cone row and is ignored.
   */
  private static coneListClickHandler_(removeSelector: string, coneSelector: string, removeFn: (id: number, targetId: number) => void): (e: MouseEvent) => void {
    return (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null;
      const icon = target?.closest<HTMLElement>(removeSelector);

      if (icon) {
        const id = parseInt(icon.dataset.id ?? '', 10);
        const targetId = parseInt(icon.dataset.targetId ?? '-1', 10);

        if (isNaN(id) || id < 0) {
          return;
        }

        removeFn(id, isNaN(targetId) ? -1 : targetId);
        keepTrackApi.getSoundManager()?.play(SoundNames.TOGGLE_OFF);

        return;
      }

      // closest() so a click on any nested element (badge, label span) resolves to the row's satellite.
      const row = target?.closest<HTMLElement>(coneSelector);
      const id = parseInt(row?.dataset.id ?? '', 10);

      // id 0 is a valid object id, so check the parse explicitly instead of truthiness
      if (isNaN(id) || id < 0) {
        return;
      }

      SatSelection.getInstance().select(id);
    };
  }
}
