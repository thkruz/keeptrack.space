import {
  addSecondarySensor,
  type ClickDragOptions,
  clearSecondarySensors,
  clearSelectedSensors,
  DetailedSensor,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  getCapability,
  getEl,
  hideEl,
  holdCameraOrientation,
  html,
  type IContextMenuConfig,
  type IHelpConfig,
  initMaterialSelects,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  type RmbMenuContext,
  removeSelectedSensor,
  type SideMenuSettingsOptions,
  SoundNames,
  setCameraZoom,
  setInnerHtml,
  settingsManager,
  slideInRight,
  syncMaterialSelect,
  ToastMsgType,
  t7e,
  triggerSubmit,
} from '@keeptrack/plugin-api';
import type { PositionCruncherOutgoingMsg } from '@keeptrack/plugin-api/analysis';
import { waitForCruncher } from '@keeptrack/plugin-api/analysis';
import {
  buildCustomSensorParams,
  buildCustomSensorStore,
  CustomSensorFormValues,
  customSensorFormFromSensor,
  customSensorParamsFromRecord,
  customSensorSubmitKey,
  DUPLICATE_SUBMIT_WINDOW_MS,
  formatCustomSensorLocation,
  getCustomSensorDefaultDisplayName,
  isCustomSensor,
  isStepBinMask,
  notifySavedSitesReloaded,
  parseCustomSensorStore,
  parseMask,
  resolveCustomSensorName,
  saveSites,
  UiGeolocation,
  validateCustomSensor,
  windowCenter,
} from '@keeptrack/plugin-api/catalog';
import { PersistenceManager, registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';
import bookmarkRemovePng from '@public/img/icons/bookmark-remove.png';
import sensorAddPng from '@public/img/icons/sensor-add.png';
import viewListPng from '@public/img/icons/view-list.png';
import { renderCustomSensorList } from './custom-sensor-list-renderer';
import { getSavedSiteRows, makeSavedSiteCurrent, type SavedSiteRow } from './saved-site-activation';
import './custom-sensor.css';
import { getInput, getSensors, sendSunlightViewToggle } from '@keeptrack/plugin-api';

export class CustomSensorPlugin extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = ['rmb-group-more-menu'];

  readonly id = 'CustomSensorPlugin';
  /** Offers the `customSensors` capability to other plugins; absent while this plugin is not loaded. */
  protected readonly customSensorsCapability_ = this.scope_.provideCapability('customSensors', {
    listSavedSites: () => this.listSavedSites(),
    makeSavedSiteCurrent: (id: string) => void this.makeSavedSiteCurrent(id),
    holdSavesForRemote: (changed: readonly string[]) => this.holdSavesForRemote(changed as readonly StorageKey[]),
  });

  dependencies_ = [];

  private static t_(key: string): string {
    return t7e(`plugins.CustomSensorPlugin.${key}` as Parameters<typeof t7e>[0]);
  }

  bottomIconCallback: () => void = () => {
    if (this.isMenuButtonActive) {
      const sensorManagerInstance = getSensors();

      if (sensorManagerInstance.isSensorSelected()) {
        (<HTMLInputElement>getEl('cs-replace')).style.display = '';
        getEl('cs-add-replace-note')!.style.display = '';
        CustomSensorPlugin.prefillFromSensor_(sensorManagerInstance.currentSensors[0]);
      } else {
        (<HTMLInputElement>getEl('cs-replace')).style.display = 'none';
        // The note explains Replace, so it is only shown while the Replace button is.
        getEl('cs-add-replace-note')!.style.display = 'none';
        CustomSensorPlugin.setPrefillNote_(null);
      }
    }
  };

  menuMode: MenuMode[] = [MenuMode.CREATE, MenuMode.ALL];

  bottomIconImg = sensorAddPng;

  sideMenuElementName: string = 'custom-sensor-menu';
  sideMenuElementHtml: string = CustomSensorPlugin.buildSideMenuHtml_();
  // A list of active sensors, not a settings panel, so use a list icon over the default gear.
  secondaryMenuIcon = viewListPng;
  sideMenuSecondaryHtml: string = html`
    <div class="cs-secondary-body">
      <section class="kt-section">
        <div class="kt-section-label">${CustomSensorPlugin.t_('sensorList.activeSensors')}</div>
        <div id="custom-sensors-sensor-list"></div>
      </section>
    </div>`;
  sideMenuSecondaryOptions: SideMenuSettingsOptions = {
    width: 400,
    leftOffset: null,
    zIndex: 3,
  };

  getContextMenuConfig(): IContextMenuConfig {
    return {
      level1ElementName: 'create-rmb',
      group: 'more',
      level1Html: CustomSensorPlugin.buildRmbL1Html_(),
      level2ElementName: 'create-rmb-menu',
      level2Html: CustomSensorPlugin.buildRmbL2Html_(),
      order: 10,
      // Creating a sensor requires a ground location under the cursor
      isVisible: (ctx: RmbMenuContext) => ctx.surface === 'earth',
    };
  }

  private static buildSideMenuHtml_(): string {
    const l = (key: string) => CustomSensorPlugin.t_(`labels.${key}`);
    const s = (key: string) => CustomSensorPlugin.t_(`sections.${key}`);

    return html`
    <form id="custom-sensor-menu-form" class="kt-menu-body">
      <section class="kt-section">
        <div class="kt-section-label">${s('identity')}</div>
        <div class="kt-field-row">
          <div class="input-field col s12" kt-tooltip="${l('tooltipSensorName')}">
            <input id="cs-uiName" type="text" value="${getCustomSensorDefaultDisplayName()}" />
            <label for="cs-uiName" class="active">${l('sensorName')}</label>
          </div>
        </div>
        <div class="kt-field-row">
          <div class="input-field col s12">
            <select id="cs-type">
              <option value="Observer">${l('typeObserver')}</option>
              <option value="Optical">${l('typeOptical')}</option>
              <option value="Phased Array Radar">${l('typePhasedArray')}</option>
              <option value="Mechanical">${l('typeMechanical')}</option>
            </select>
            <label>${l('sensorType')}</label>
          </div>
        </div>
      </section>

      <section class="kt-section">
        <div class="kt-section-label">${s('location')}</div>
        <div class="kt-field-row">
          <div class="input-field col s6" kt-tooltip="${l('tooltipLatitude')}">
            <input id="cs-lat" type="text" value="0" placeholder="${l('latPlaceholder')}" />
            <label for="cs-lat" class="active">${l('latitude')}</label>
          </div>
          <div class="input-field col s6" kt-tooltip="${l('tooltipLongitude')}">
            <input id="cs-lon" type="text" value="0" placeholder="${l('lonPlaceholder')}" />
            <label for="cs-lon" class="active">${l('longitude')}</label>
          </div>
        </div>
        <div class="kt-field-row">
          <div class="input-field col s12" kt-tooltip="${l('tooltipElevation')}">
            <input id="cs-hei" type="text" value="0" />
            <label for="cs-hei" class="active">${l('elevation')}</label>
          </div>
        </div>
      </section>

      <section class="kt-section">
        <div class="kt-section-label">${s('fieldOfView')}</div>
        <div id="cs-prefill-note" class="cs-prefill-note" style="display: none"></div>
        <div class="switch row" kt-tooltip="${l('tooltipTelescope')}">
          <label>
            <input id="cs-telescope" type="checkbox" />
            <span class="lever"></span>
            ${l('telescope')}
          </label>
        </div>
        <div id="cs-telescope-hint" class="kt-note" style="margin-top: 8px;">${l('telescopeHint')}</div>
        <div class="kt-field-row">
          <div id="cs-minaz-div" class="input-field col s6" kt-tooltip="${l('tooltipMinAz')}">
            <input id="cs-minaz" type="text" value="0" />
            <label for="cs-minaz" class="active">${l('minAzimuth')}</label>
          </div>
          <div id="cs-maxaz-div" class="input-field col s6" kt-tooltip="${l('tooltipMaxAz')}">
            <input id="cs-maxaz" type="text" value="360" />
            <label for="cs-maxaz" class="active">${l('maxAzimuth')}</label>
          </div>
        </div>
        <div class="kt-field-row">
          <div id="cs-minel-div" class="input-field col s6" kt-tooltip="${l('tooltipMinEl')}">
            <input id="cs-minel" type="text" value="10" />
            <label for="cs-minel" class="active">${l('minElevation')}</label>
          </div>
          <div id="cs-maxel-div" class="input-field col s6" kt-tooltip="${l('tooltipMaxEl')}">
            <input id="cs-maxel" type="text" value="90" />
            <label for="cs-maxel" class="active">${l('maxElevation')}</label>
          </div>
        </div>
        <div class="kt-field-row">
          <div id="cs-minrange-div" class="input-field col s6" kt-tooltip="${l('tooltipMinRange')}">
            <input id="cs-minrange" type="text" value="100" />
            <label for="cs-minrange" class="active">${l('minRange')}</label>
          </div>
          <div id="cs-maxrange-div" class="input-field col s6" kt-tooltip="${l('tooltipMaxRange')}">
            <input id="cs-maxrange" type="text" value="50000" />
            <label for="cs-maxrange" class="active">${l('maxRange')}</label>
          </div>
        </div>
        <div class="kt-field-row">
          <div class="input-field col s12" kt-tooltip="${l('tooltipHorizonMask')}">
            <textarea id="cs-mask" class="materialize-textarea cs-mask" rows="3" spellcheck="false" placeholder="${l('maskPlaceholder')}"></textarea>
            <label for="cs-mask" class="active">${l('horizonMask')}</label>
          </div>
        </div>
        <div class="switch row" kt-tooltip="${l('tooltipMaskStep')}">
          <label>
            <input id="cs-mask-step" type="checkbox" />
            <span class="lever"></span>
            ${l('maskStep')}
          </label>
        </div>
        <div class="kt-field-row">
          <div class="input-field col s12" kt-tooltip="${l('tooltipTimeZone')}">
            <input id="cs-timezone" type="text" spellcheck="false" autocomplete="off" placeholder="${l('timeZonePlaceholder')}" />
            <label for="cs-timezone" class="active">${l('timeZone')}</label>
          </div>
        </div>
      </section>

      <button id="cs-submit" type="submit" name="action" class="kt-action waves-effect">
        <span class="kt-action-label">${l('addCustomSensor')}</span>
      </button>
      <button id="cs-replace" type="button" name="action" class="kt-action waves-effect">
        <span class="kt-action-label">${l('replaceSensor')}</span>
      </button>
      <div id="cs-add-replace-note" class="cs-prefill-note">${l('addReplaceNote')}</div>
      <button id="cs-geolocation" type="button" name="search" class="kt-action waves-effect">
        <span class="kt-action-label">${l('useGeolocation')}</span>
      </button>
      <button id="cs-clear" type="button" name="action" class="kt-action kt-action-danger cs-clear waves-effect">
        <span class="kt-action-label">${l('clearCustomSensors')}</span>
      </button>
    </form>
    `;
  }

  private static buildRmbL1Html_(): string {
    return html`
    <li class="rmb-menu-item" id="create-rmb"><a href="#">${CustomSensorPlugin.t_('rmbMenu.title')} &#x27A4;</a></li>`;
  }

  private static buildRmbL2Html_(): string {
    const m = (key: string) => CustomSensorPlugin.t_(`rmbMenu.${key}`);

    return html`
    <ul class='dropdown-contents'>
      <li id="create-observer-rmb"><a href="#">${m('createObserver')}</a></li>
      <li id="create-sensor-rmb"><a href="#">${m('createSensor')}</a></li>
    </ul>`;
  }

  onContextMenuAction(targetId: string): void {
    const colorSchemeManagerInstance = keepTrackApi.getColorSchemeManager();
    const mouseInputInstance = getInput().mouse;

    switch (targetId) {
      case 'create-observer-rmb':
        keepTrackApi.getUiManager().hideSideMenus();
        slideInRight(getEl('custom-sensor-menu'), 300);
        this.setBottomIconToSelected();
        if (!(<HTMLInputElement>getEl('cs-telescope')).checked) {
          getEl('cs-telescope')?.click();
        }
        CustomSensorPlugin.setFields_({
          'cs-uiName': CustomSensorPlugin.t_('labels.typeObserver'),
          'cs-lat': mouseInputInstance.latLon.lat.toString(),
          'cs-lon': mouseInputInstance.latLon.lon.toString(),
          'cs-hei': '0',
          'cs-type': 'Observer',
        });
        triggerSubmit(<HTMLFormElement>getEl('custom-sensor-menu-form'));
        sendSunlightViewToggle(true);
        waitForCruncher({
          cb: () => {
            colorSchemeManagerInstance.setColorScheme(colorSchemeManagerInstance.colorSchemeInstances.SunlightColorScheme, true);
          },
          validationFunc: (data: PositionCruncherOutgoingMsg) => data.satInSun,
        });
        break;
      case 'create-sensor-rmb':
        {
          keepTrackApi.getUiManager().hideSideMenus();
          slideInRight(getEl('custom-sensor-menu'), 300);
          this.setBottomIconToSelected();
          if ((<HTMLInputElement>getEl('cs-telescope')).checked) {
            getEl('cs-telescope')!.click();
          }
          CustomSensorPlugin.setFields_({
            'cs-uiName': getCustomSensorDefaultDisplayName(),
            'cs-lat': mouseInputInstance.latLon.lat.toString(),
            'cs-lon': mouseInputInstance.latLon.lon.toString(),
            'cs-hei': '0',
            'cs-type': 'Phased Array Radar',
            'cs-minaz': '0',
            'cs-maxaz': '360',
            'cs-minel': '10',
            'cs-maxel': '90',
            'cs-minrange': '0',
            'cs-maxrange': '5556',
          });
          triggerSubmit(<HTMLFormElement>getEl('custom-sensor-menu-form'));
          const defaultColorScheme =
            colorSchemeManagerInstance.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(colorSchemeManagerInstance.colorSchemeInstances)[0];

          colorSchemeManagerInstance.setColorScheme(defaultColorScheme, true);
          sendSunlightViewToggle(false);
        }
        break;
      default:
        break;
    }
  }

  dragOptions: ClickDragOptions = {
    minWidth: 350,
    isDraggable: true,
  };

  getHelpConfig(): IHelpConfig {
    const t = (key: string): string => CustomSensorPlugin.t_(key);

    return {
      title: CustomSensorPlugin.t_('title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t('help.overview'),
          image: {
            src: 'img/help/custom-sensor/custom-sensor-menu.png',
            alt: t('help.imgAlt'),
            caption: t('help.imgCaption'),
          },
        },
        {
          heading: t('help.fieldsHeading'),
          content: t('help.fields'),
        },
        {
          heading: t7e('help.howToUse'),
          content: t('help.howToUse'),
        },
      ],
      tips: [t('help.tip1'), t('help.tip2')],
    };
  }

  /**
   * The submit path for the form. Wired by the base plugin (it sets
   * `submitCallback = () => onFormSubmit()` and registers it against
   * `custom-sensor-menu-form`), so both the Add button (type=submit) and the
   * Enter key reach this single handler.
   */
  onFormSubmit(): void {
    const result = CustomSensorPlugin.processCustomSensorSubmit_();

    if (result === 'duplicate') {
      return;
    }
    keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
    if (result === 'added') {
      // Usage signal for telemetry: only a sensor that was actually created counts
      this.scope_.reportFormSubmitted();
      this.scope_.reportAction({ sensorId: CustomSensorPlugin.lastCreatedSensorId_ });
    }
  }

  /**
   * Replaces the base wiring, which emits `pluginFormSubmitted` on EVERY submit (rejected and
   * double-click resubmits included). {@link onFormSubmit} emits it only for a created sensor.
   */
  registerSubmitButtonClicked(): void {
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      const form = getEl(`${this.sideMenuElementName}-form`);

      if (!form) {
        throw new Error(`Form not found for ${this.sideMenuElementName}`);
      }
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.onFormSubmit();
      });
    });
  }

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      CustomSensorPlugin.uiManagerFinal_();
    });
  }

  addJs(): void {
    super.addJs();

    // Until the boot restore has run, sensor events come from the boot sequence itself
    // (loadSensorJson clearing an unknown custom objName), and saving them would wipe the store.
    CustomSensorPlugin.isStoreRestored_ = false;
    CustomSensorPlugin.lastSubmit_ = null;

    const eventBus = EventBus.getInstance();

    eventBus.on(EventBusEvent.onCruncherReady, () => {
      /*
       * SensorListPlugin restores StorageKey.CURRENT_SENSOR on this same event, and for a custom
       * primary it resolves the unknown objName to "no sensor". Defer one task so the custom
       * sensors are restored after it, whatever order the listeners were registered in.
       */
      setTimeout(() => CustomSensorPlugin.restoreCustomSensors(), 0);
    });
    // A profile switch or account sync replaced the saved sites or custom sensors: rebuild them after the catalog-sensor restore
    registerAccountKeyApplier(StorageKey.CUSTOM_SITE_REGISTRY, () => notifySavedSitesReloaded());
    registerAccountKeyApplier(StorageKey.CUSTOM_SENSORS, (raw) => {
      CustomSensorPlugin.isStoreRestored_ = false;
      CustomSensorPlugin.removeCustomSensorsFromManager_();
      CustomSensorPlugin.pendingStoreRaw_ = raw;

      return CustomSensorPlugin.restoreAfterBatch_;
    });
    // A new current sensor can name a custom sensor the catalog restore does not know: re-add it once the batch is applied
    registerAccountKeyApplier(
      StorageKey.CURRENT_SENSOR,
      () => {
        CustomSensorPlugin.isStoreRestored_ = false;

        return CustomSensorPlugin.restoreAfterBatch_;
      },
      'custom-sensors'
    );
    // A site made current from the Sensor List or palette changes the active list too
    eventBus.on(EventBusEvent.setSensor, () => {
      CustomSensorPlugin.saveCustomSensors();
      CustomSensorPlugin.updateCustomSensorListDom();
    });
    eventBus.on(EventBusEvent.resetSensor, () => {
      CustomSensorPlugin.saveCustomSensors();
      CustomSensorPlugin.updateCustomSensorListDom();
    });
  }

  /**
   * Call before emitting remoteSettingsApplied. The sensor-list listener re-applies CURRENT_SENSOR
   * synchronously; a custom primary is unknown to it, so it resets the sensor, and the resulting save
   * would delete the freshly synced custom store (and push that deletion back to the account).
   * Saves stay off until the deferred {@link restoreCustomSensors} has rebuilt the sensors.
   */
  /** The saved custom sites, as rows for pickers (the Pro command palette reads this through `getPlugin`). */
  listSavedSites(): SavedSiteRow[] {
    return getSavedSiteRows();
  }

  /** Make saved site `id` the current sensor; returns null for an unknown id. */
  makeSavedSiteCurrent(id: string): ReturnType<typeof makeSavedSiteCurrent> {
    return makeSavedSiteCurrent(id);
  }

  /** Instance form of {@link CustomSensorPlugin.holdSavesForRemoteRestore} for callers that reach this plugin by id. */
  holdSavesForRemote(changedKeys: readonly StorageKey[]): void {
    CustomSensorPlugin.holdSavesForRemoteRestore(changedKeys);
  }

  static holdSavesForRemoteRestore(changedKeys: readonly StorageKey[]): void {
    if (changedKeys.includes(StorageKey.CUSTOM_SENSORS) || changedKeys.includes(StorageKey.CURRENT_SENSOR)) {
      CustomSensorPlugin.isStoreRestored_ = false;
    }
  }

  /** The custom-sensor store a batch applied (null: none stored); undefined means read the persisted value. */
  private static pendingStoreRaw_: string | null | undefined;

  /** Once per batch: rebuild the custom sensors from the store the applied keys left. */
  private static readonly restoreAfterBatch_ = (): void => {
    const raw = CustomSensorPlugin.pendingStoreRaw_;

    CustomSensorPlugin.pendingStoreRaw_ = undefined;
    CustomSensorPlugin.restoreCustomSensors(raw);
  };

  /** The custom sites in use on their own. A selected network is stored by its name with the sensor selection instead. */
  private static buildStore_(): ReturnType<typeof buildCustomSensorStore> {
    const sm = getSensors();

    return buildCustomSensorStore(sm.selectedNetworkId === null ? sm.currentSensors[0] : null, [...sm.secondarySensors]);
  }

  /** Take every custom sensor out of the sensor manager (the previous profile's), leaving catalog sensors alone. */
  private static removeCustomSensorsFromManager_(): void {
    const sensorManagerInstance = getSensors();
    const store = CustomSensorPlugin.buildStore_();
    const customNames = new Set(store.sensors.map((record) => record.objName));
    const active = [...sensorManagerInstance.secondarySensors, ...sensorManagerInstance.currentSensors];

    for (const sensor of active) {
      if (customNames.has(sensor.objName)) {
        removeSelectedSensor(sensor);
      }
    }
  }

  /** True once {@link restoreCustomSensors} has run; saves are skipped before that. */
  private static isStoreRestored_ = false;

  /**
   * Persist every custom sensor currently in the sensor manager (primary and secondaries)
   * under StorageKey.CUSTOM_SENSORS, or remove the key when there are none.
   */
  static saveCustomSensors(): void {
    if (!CustomSensorPlugin.isStoreRestored_) {
      return;
    }
    const persistence = PersistenceManager.getInstance();
    const store = CustomSensorPlugin.buildStore_();

    // Every active custom site is also kept in the saved registry; Clear / Reset leave the registry alone
    saveSites(store.sensors);

    if (store.sensors.length === 0) {
      persistence.removeItem(StorageKey.CUSTOM_SENSORS);
    } else {
      persistence.saveItem(StorageKey.CUSTOM_SENSORS, JSON.stringify(store));
    }
  }

  /**
   * Rebuild the saved custom sensors on boot. The saved primary becomes the primary sensor again
   * (when the last-sensor restore is enabled); the rest come back as secondary sensors. The camera
   * is left where the boot put it, matching how a restored catalog sensor behaves.
   */
  static restoreCustomSensors(raw?: string | null): void {
    const sensorManagerInstance = getSensors();
    const store = parseCustomSensorStore(raw === undefined ? PersistenceManager.getInstance().getItem(StorageKey.CUSTOM_SENSORS) : raw);

    CustomSensorPlugin.isStoreRestored_ = true;

    if (!store || store.sensors.length === 0 || settingsManager.disableUI || !settingsManager.isLoadLastSensor) {
      return;
    }

    const restored = store.sensors
      .filter((record) => !sensorManagerInstance.getSensorByObjName(record.objName))
      .map((record) => new DetailedSensor(customSensorParamsFromRecord(record)));
    const primary = restored.find((sensor) => sensor.objName === store.primaryObjName) ?? null;
    const secondaries = restored.filter((sensor) => sensor !== primary);

    try {
      CustomSensorPlugin.withCameraPreserved_(() => {
        if (primary) {
          // Replaces whatever the boot restored: the saved primary was this custom sensor
          addSecondarySensor(primary, true);
        }
        for (const sensor of secondaries) {
          addSecondarySensor(sensor);
        }
      }, true);
    } catch (error) {
      /*
       * A throw while framing the camera or priming the cruncher must not skip the list refresh
       * below: the sensors are already in the manager and the panel would show none of them.
       */
      errorManagerInstance.warn(`Custom sensor restore did not finish: ${String(error)}`);
    }

    CustomSensorPlugin.updateCustomSensorListDom();
    CustomSensorPlugin.saveCustomSensors();
  }

  /**
   * Run `fn` and then put the camera's zoom back (and, with `isKeepPan`, its pitch/yaw too).
   * SensorManager.addSecondarySensor frames every new sensor at LEO or GEO zoom from its max
   * range; a telescope's 1,000,000 km default (or the 50,000 km radar default) always picks GEO,
   * which shrank the Earth to a small disc after Add Custom Sensor.
   */
  private static withCameraPreserved_(fn: () => void, isKeepPan = false): void {
    const camera = keepTrackApi.getMainCamera();
    const state = camera?.state;

    if (!state) {
      fn();

      return;
    }

    const zoomTarget = state.zoomTarget;
    if (isKeepPan) {
      holdCameraOrientation(fn);
    } else {
      fn();
    }
    if (zoomTarget >= 0 && zoomTarget <= 1) {
      setCameraZoom(zoomTarget);
    }
  }

  private static uiManagerFinal_(): void {
    const menuRoot = getEl('custom-sensor-menu');

    menuRoot?.classList.add('kt-ui-v13');
    getEl('custom-sensor-menu-secondary', true)?.classList.add('kt-ui-v13');
    initMaterialSelects(menuRoot ?? document.body);

    CustomSensorPlugin.httpsCheck_();
    CustomSensorPlugin.addTelescopeClickListener_();
    CustomSensorPlugin.addReplaceCustomSensorListener_();
    CustomSensorPlugin.addClearCustomSensorListener_();
    CustomSensorPlugin.addSensorListRemoveListener_();
    // Render the (likely empty-state) list once so the panel is never blank.
    CustomSensorPlugin.updateCustomSensorListDom();
  }

  private static httpsCheck_() {
    if (location.protocol !== 'https:') {
      hideEl('cs-geolocation');
    } else {
      CustomSensorPlugin.addUseGeolocationListener_();
    }
  }

  private static addUseGeolocationListener_() {
    getEl('cs-geolocation')!.addEventListener('click', () => {
      UiGeolocation.useCurrentGeolocationAsSensor();
      keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
    });
  }

  private static addClearCustomSensorListener_() {
    getEl('cs-clear')!.addEventListener('click', () => {
      // Destructive and unrecoverable: ask first
      if (!confirm(CustomSensorPlugin.t_('labels.confirmClear'))) {
        return;
      }
      const sensorManagerInstance = getSensors();

      // A re-add right after Clear is a real add, not a double-click; never swallow it silently
      CustomSensorPlugin.lastSubmit_ = null;
      clearSecondarySensors();
      // clearSecondarySensors keeps a catalog primary; Clear resets every sensor
      if (sensorManagerInstance.isSensorSelected()) {
        clearSelectedSensors();
      }
      keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
      CustomSensorPlugin.updateCustomSensorListDom();
      CustomSensorPlugin.saveCustomSensors();
      keepTrackApi.getUiManager().toast(CustomSensorPlugin.t_('toasts.cleared'), ToastMsgType.normal);
    });
  }

  private static addReplaceCustomSensorListener_() {
    getEl('cs-replace')!.addEventListener('click', () => {
      if (CustomSensorPlugin.processCustomSensorSubmit_(true) !== 'duplicate') {
        keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
      }
    });
  }

  /** Reads every form field into the DOM-free shape consumed by the core. */
  private static readForm_(): CustomSensorFormValues {
    const value = (id: string) => (<HTMLInputElement>getEl(id)).value;

    return {
      uiName: value('cs-uiName'),
      type: value('cs-type'),
      lat: parseFloat(value('cs-lat')),
      lon: parseFloat(value('cs-lon')),
      alt: parseFloat(value('cs-hei')),
      minAz: parseFloat(value('cs-minaz')),
      maxAz: parseFloat(value('cs-maxaz')),
      minEl: parseFloat(value('cs-minel')),
      maxEl: parseFloat(value('cs-maxel')),
      minRng: parseFloat(value('cs-minrange')),
      maxRng: parseFloat(value('cs-maxrange')),
      mask: (getEl('cs-mask', true) as HTMLTextAreaElement | null)?.value ?? '',
      maskStep: (getEl('cs-mask-step', true) as HTMLInputElement | null)?.checked ?? false,
      timeZone: (getEl('cs-timezone', true) as HTMLInputElement | null)?.value ?? '',
    };
  }

  /**
   * Sets the value of any form fields named in the map (missing ones are skipped). A `<select>`
   * also has its Material dropdown synced so the visible text matches the new value.
   */
  private static setFields_(fields: Record<string, string>) {
    for (const [id, value] of Object.entries(fields)) {
      const el = getEl(id, true) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;

      if (el) {
        el.value = value;
        if (el instanceof HTMLSelectElement) {
          syncMaterialSelect(el);
        }
      }
    }
  }

  /**
   * Pre-fill the whole form from an existing sensor (name, type, location, field of view and
   * horizon mask), so Replace Sensor starts from a full copy. Telescope is switched off first so
   * the copied field-of-view limits are visible and editable.
   */
  private static prefillFromSensor_(sensor: DetailedSensor): void {
    const telescope = getEl('cs-telescope', true) as HTMLInputElement | null;

    if (telescope?.checked) {
      telescope.click();
    }
    CustomSensorPlugin.setFields_(customSensorFormFromSensor(sensor));
    CustomSensorPlugin.setPrefillNote_(sensor.uiName ?? sensor.name);
    const maskStep = getEl('cs-mask-step', true) as HTMLInputElement | null;

    if (maskStep) {
      maskStep.checked = isStepBinMask(sensor.elevationMasks, sensor.interpolateMask);
    }
  }

  /** Shows (name given) or hides the line saying the field values were copied from the current sensor. */
  private static setPrefillNote_(sensorName: string | null): void {
    const note = getEl('cs-prefill-note', true);

    if (!note) {
      return;
    }
    note.textContent = sensorName === null ? '' : t7e('plugins.CustomSensorPlugin.labels.prefillNote' as Parameters<typeof t7e>[0], { name: sensorName });
    note.style.display = sensorName === null ? 'none' : '';
  }

  /** Submit key and time of the last sensor created, to swallow a double-click's second submit. */
  private static lastSubmit_: { key: string; at: number } | null = null;

  /**
   * Validate the form and create the sensor. Returns `added` when a sensor was created (or
   * replaced the primary), `rejected` when validation failed, and `duplicate` when the same
   * values were just submitted (a double-click), in which case nothing happens.
   */
  /** Identity (objName) of the sensor the last successful submit created; the action subject. */
  private static lastCreatedSensorId_: string | undefined;

  /** An active sensor (primary or secondary) with the same display name, latitude and longitude. */
  private static findActiveTwin_(values: { uiName: string; lat: number; lon: number }): DetailedSensor | undefined {
    const sm = getSensors();
    const name = resolveCustomSensorName(values.uiName);

    return [...(sm.currentSensors ?? []), ...(sm.secondarySensors ?? [])].find(
      (s) => s?.isSensor?.() && (s.uiName ?? s.name) === name && s.lat === values.lat && s.lon === values.lon
    );
  }

  private static isRepeatSubmit_(last: { key: string; at: number } | null | undefined, submitKey: string, now: number): boolean {
    return !!last && last.key === submitKey && now - last.at < DUPLICATE_SUBMIT_WINDOW_MS;
  }

  private static addedToastKey_(isReplaceSensor: boolean, isPrimary: boolean): string {
    if (isReplaceSensor) {
      return 'replaced';
    }

    return isPrimary ? 'addedPrimary' : 'addedSecondary';
  }

  private static warnInvalid_(values: ReturnType<typeof CustomSensorPlugin.readForm_>, errorKey: string): void {
    // Mask errors name the offending pair; other messages have no placeholders
    const pair = parseMask(values.mask, values.maskStep === true).badPair ?? '';

    errorManagerInstance.warn(t7e(`plugins.CustomSensorPlugin.errorMsgs.${errorKey}` as Parameters<typeof t7e>[0], { pair }));
  }

  private static toastDuplicate_(values: ReturnType<typeof CustomSensorPlugin.readForm_>): void {
    // Never a silent no-op: say why nothing was added
    keepTrackApi
      .getUiManager()
      .toast(t7e('plugins.CustomSensorPlugin.toasts.duplicate' as Parameters<typeof t7e>[0], { name: resolveCustomSensorName(values.uiName) }), ToastMsgType.caution);
  }

  private static processCustomSensorSubmit_(isReplaceSensor = false): 'added' | 'rejected' | 'duplicate' {
    const sensorManagerInstance = getSensors();
    const values = CustomSensorPlugin.readForm_();
    const submitKey = customSensorSubmitKey(values, isReplaceSensor);
    const now = Date.now();
    const last = CustomSensorPlugin.lastSubmit_;

    if (CustomSensorPlugin.isRepeatSubmit_(last, submitKey, now)) {
      return 'duplicate';
    }

    const errorKey = validateCustomSensor(values);

    if (errorKey) {
      CustomSensorPlugin.warnInvalid_(values, errorKey);

      return 'rejected';
    }

    // Same name and position as a sensor already active: adding it again would list it twice
    if (!isReplaceSensor && CustomSensorPlugin.findActiveTwin_(values)) {
      CustomSensorPlugin.toastDuplicate_(values);

      return 'duplicate';
    }

    CustomSensorPlugin.lastSubmit_ = { key: submitKey, at: now };
    const isPrimary = !sensorManagerInstance.isSensorSelected() || isReplaceSensor;

    const randomUUID = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);

    // Only update the (SensorInfo) primary-sensor info DOM if this will become the
    // primary sensor. addSecondarySensor -> setSensor handles it for real primaries.
    if (isPrimary) {
      CustomSensorPlugin.updatePrimarySensorInfoDom_(resolveCustomSensorName(values.uiName), formatCustomSensorLocation(values.lat, values.lon));
    }

    const sensor = new DetailedSensor(buildCustomSensorParams(values, randomUUID));

    CustomSensorPlugin.lastCreatedSensorId_ = sensor.objName ?? sensor.name;

    // Pan to the new sensor like the sensor list does, but keep the user's zoom
    CustomSensorPlugin.withCameraPreserved_(() => addSecondarySensor(sensor, isReplaceSensor));

    CustomSensorPlugin.updateCustomSensorListDom();
    CustomSensorPlugin.saveCustomSensors();
    const hint = CustomSensorPlugin.windowHint_(values, CustomSensorPlugin.showFovLayerForLimitedSensor_(values));

    const toastKey = CustomSensorPlugin.addedToastKey_(isReplaceSensor, isPrimary);
    keepTrackApi
      .getUiManager()
      .toast(`${t7e(`plugins.CustomSensorPlugin.toasts.${toastKey}` as Parameters<typeof t7e>[0], { name: sensor.uiName ?? sensor.name })}${hint}`, ToastMsgType.normal);

    return 'added';
  }

  /**
   * A sensor with a narrow az/el window (a camera frame) is only checkable by eye when the
   * Sensor FOV layer is on, and nothing told the user to switch it on. Turn it on for those
   * sensors; a full-sky sensor keeps the layer as the user left it. Returns whether the globe shows the window.
   */
  private static showFovLayerForLimitedSensor_(values: { minAz: number; maxAz: number; minEl: number; maxEl: number }): boolean {
    const isFullSky = values.maxAz - values.minAz >= 360 && values.minEl <= 0 && values.maxEl >= 90;

    if (isFullSky) {
      return false;
    }

    const fovMenu = getCapability('menu', 'SensorFov');

    if (!fovMenu || fovMenu.isIconDisabled) {
      return false;
    }
    if (!fovMenu.isOpen) {
      getCapability('sensorFov')?.enableFovView();
    }

    return true;
  }

  /** What to say after the "added" message when the globe shows the sensor's window: where its middle is. */
  private static windowHint_(values: { minAz: number; maxAz: number; minEl: number; maxEl: number }, isShown: boolean): string {
    const center = isShown ? windowCenter(values) : null;

    if (!center) {
      return '';
    }

    return ` ${t7e('plugins.CustomSensorPlugin.toasts.windowShown' as Parameters<typeof t7e>[0], { az: center.az.toFixed(1), el: center.el.toFixed(1) })}`;
  }

  /**
   * Reflects the new custom sensor into the SensorInfo menu's read-only fields.
   * Those IDs belong to SensorInfoPlugin, which may not be loaded, so every write
   * is guarded (`getEl(id, true)`) instead of assuming the element exists.
   */
  private static updatePrimarySensorInfoDom_(uiName: string, location: string) {
    const sensorTypeDom = getEl('sensor-type', true) as HTMLInputElement | null;

    if (sensorTypeDom) {
      sensorTypeDom.value = (<HTMLInputElement>getEl('cs-type')).value.replace(/</gu, '&lt;').replace(/>/gu, '&gt;');
    }

    const sensorInfoTitleDom = getEl('sensor-info-title', true);

    if (sensorInfoTitleDom) {
      sensorInfoTitleDom.textContent = uiName;
    }

    const sensorCountryDom = getEl('sensor-country', true);

    if (sensorCountryDom) {
      sensorCountryDom.textContent = location;
    }
  }

  static updateCustomSensorListDom() {
    const l = (key: string) => CustomSensorPlugin.t_(`sensorList.${key}`);
    const sensorManagerInstance = getSensors();
    const sensors = sensorManagerInstance.currentSensors.filter((sensor) => isCustomSensor(sensor)).concat(sensorManagerInstance.secondarySensors);

    setInnerHtml('custom-sensors-sensor-list', renderCustomSensorList(sensors, l, bookmarkRemovePng));
  }

  /**
   * One delegated listener for the secondary list's remove icons, wired once.
   * The list HTML is rebuilt on every change, so per-row listeners would either
   * leak or need re-binding; delegation against the stable container avoids both.
   */
  private static addSensorListRemoveListener_() {
    getEl('custom-sensors-sensor-list', true)?.addEventListener('click', (e) => {
      const removeBtn = (e.target as HTMLElement).closest('.remove-sensor') as HTMLElement | null;

      if (!removeBtn) {
        return;
      }
      e.preventDefault();
      keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
      CustomSensorPlugin.lastSubmit_ = null;
      const sensorManagerInstance = getSensors();
      const sensor = sensorManagerInstance.getSensorByObjName(removeBtn.dataset.id);

      removeSelectedSensor(sensor);
      CustomSensorPlugin.updateCustomSensorListDom();
      CustomSensorPlugin.saveCustomSensors();
    });
  }

  private static addTelescopeClickListener_() {
    getEl('cs-telescope')!.addEventListener('click', () => {
      // If it is checked
      if ((<HTMLInputElement>getEl('cs-telescope')).checked) {
        getEl('cs-minaz-div')!.style.display = 'none';
        getEl('cs-maxaz-div')!.style.display = 'none';
        getEl('cs-minel-div')!.style.display = 'none';
        getEl('cs-maxel-div')!.style.display = 'none';
        getEl('cs-minrange-div')!.style.display = 'none';
        getEl('cs-maxrange-div')!.style.display = 'none';
        CustomSensorPlugin.setFields_({
          'cs-minaz': '0',
          'cs-maxaz': '360',
          'cs-minel': '10',
          'cs-maxel': '90',
          'cs-minrange': '100',
          'cs-maxrange': '1000000',
        });
      } else {
        getEl('cs-minaz-div')!.style.display = 'block';
        getEl('cs-maxaz-div')!.style.display = 'block';
        getEl('cs-minel-div')!.style.display = 'block';
        getEl('cs-maxel-div')!.style.display = 'block';
        getEl('cs-minrange-div')!.style.display = 'block';
        getEl('cs-maxrange-div')!.style.display = 'block';

        const sensorManagerInstance = getSensors();

        if (sensorManagerInstance.isSensorSelected()) {
          CustomSensorPlugin.setPrefillNote_(sensorManagerInstance.currentSensors[0].uiName ?? sensorManagerInstance.currentSensors[0].name);
          CustomSensorPlugin.setFields_({
            'cs-minaz': sensorManagerInstance.currentSensors[0].minAz.toString(),
            'cs-maxaz': sensorManagerInstance.currentSensors[0].maxAz.toString(),
            'cs-minel': sensorManagerInstance.currentSensors[0].minEl.toString(),
            'cs-maxel': sensorManagerInstance.currentSensors[0].maxEl.toString(),
            'cs-minrange': sensorManagerInstance.currentSensors[0].minRng.toString(),
            'cs-maxrange': sensorManagerInstance.currentSensors[0].maxRng.toString(),
          });
        }
      }
    });
  }
}

declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    CustomSensorPlugin: CustomSensorPlugin;
  }
}
