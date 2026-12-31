/* eslint-disable max-depth */
/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * sensorManager.ts is the primary interface between the user interface and the
 * ground based sensors.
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

import { sensors } from '@app/app/data/catalogs/sensors';
import { isCustomSensor } from '@app/app/sensors/custom-sensor-identity';
import type { TearrData } from '@app/app/sensors/sensor-math';
import { SatSelection } from '@app/app/ui/sat-selection';
import { FocusTarget } from '@app/engine/core/focus-target';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { SatMath, SunStatus } from '@app/engine/math/sat-math';
import { sunTeme } from '@app/engine/math/sun-teme';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { openColorbox } from '@app/engine/utils/colorbox';
import { PLANETARIUM_DIST } from '@app/engine/utils/constants';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { escapeHtml } from '@app/engine/utils/escape-html';
import { getEl, setInnerHtml } from '@app/engine/utils/get-el';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { waitForCruncher } from '@app/engine/utils/waitForCruncher';
import { PositionCruncherOutgoingMsg } from '@app/webworker/constants';
import { calcGmst, DEG2RAD, GreenwichMeanSiderealTime, Kilometers, llaRad2eci, Radians, SpaceObjectType, spaceObjType2Str, ZoomValue } from '@ootk/src/main';
import { sensorGroups } from '../data/catalogs/sensor-groups';
import { isSensorNetworkSelection, resolveSensorNetwork } from './sensor-network-registry';

type BottomIconPlugin_ = { setBottomIconToUnselected: () => void; setBottomIconToDisabled: () => void } | null | undefined;

/** Plugin ids whose bottom icons need a selected sensor. */
const SENSOR_DEPENDENT_PLUGIN_IDS_ = ['SensorInfoPlugin', 'SensorFov', 'SensorSurvFence', 'LookAnglesPlugin', 'Planetarium', 'Astronomy'] as const;

const iconUnselected_ = (plugin: BottomIconPlugin_): void => {
  plugin?.setBottomIconToUnselected();
};

const iconDisabled_ = (plugin: BottomIconPlugin_): void => {
  plugin?.setBottomIconToDisabled();
};

export class SensorManager {
  private resetTimeoutId_: ReturnType<typeof setTimeout> | null = null;

  // TODO: There is a better way to handle this.
  currentTEARR = <TearrData>{
    az: 0,
    el: 0,
    rng: 0,
    objName: '',
    lat: 0,
    lon: 0,
    alt: 0,
    inView: false,
  };

  getSensor(): DetailedSensor | null {
    return this.currentSensors[0] ?? null;
  }

  getSensorList(list: string) {
    if (isSensorNetworkSelection(list)) {
      return resolveSensorNetwork(list)?.sensors ?? [];
    }

    for (const sensorGroup in sensorGroups) {
      if (sensorGroups[sensorGroup].name === list) {
        return sensorGroups[sensorGroup].list.map((sensor) => sensors[sensor]);
      }
    }

    return [];
  }

  getSensorById(sensorId: number): DetailedSensor | null {
    // Look through all current, secondary, and stf sensors
    const sensors = this.currentSensors.concat(this.secondarySensors).concat(this.stfSensors);

    for (const sensor of sensors) {
      if (sensor.sensorId === sensorId) {
        return sensor;
      }
    }

    return null;
  }

  getSensorByObjName(objName: string | undefined): DetailedSensor | null {
    if (!objName) {
      return null;
    }

    // Look through all current, secondary, and stf sensors
    const sensors = this.currentSensors.concat(this.secondarySensors).concat(this.stfSensors);

    for (const sensor of sensors) {
      if (sensor.objName === objName) {
        return sensor;
      }
    }

    return null;
  }

  addSecondarySensor(sensor: DetailedSensor, isReplaceSensor = false): void {
    const primarySensor = this.currentSensors[0];

    if (!primarySensor?.isSensor() || isReplaceSensor) {
      // No primary sensor or replacing — make this the primary
      this.currentSensors = [sensor];
      this.setSensor(sensor);
      // setSensor already handles updatePositionCruncher_, FOV meshes, and waitForCruncher
      this.cameraToCurrentSensor_();
    } else {
      // Primary exists — add as secondary
      this.secondarySensors.push(sensor);
      this.updatePositionCruncher_();
      EventBus.getInstance().emit(EventBusEvent.activeSensorsChanged);
      // Camera to the newly added sensor, not the existing primary
      this.cameraToCurrentSensor_(sensor);

      // Wait for position cruncher to process new sensor data, then force full recolor
      waitForCruncher({
        cruncher: ServiceLocator.getCatalogManager().satCruncherThread?.worker as Worker,
        cb: () => {
          ServiceLocator.getColorSchemeManager().calculateColorBuffers(true);
        },
        validationFunc: (m: PositionCruncherOutgoingMsg) => !!(m.satInView?.length && m.satInView.length > 0),
        skipNumber: 2,
        isRunCbOnFailure: true,
        maxRetries: 5,
      });
    }
  }

  /** Sensors that are currently selected/active */
  currentSensors: DetailedSensor[] = [];
  // UI Stuff
  isLookanglesMenuOpen = false;
  /**
   * List of secondary sensors
   * This is used for STFs and other "sensors" that are not actually sensors
   * and still require a primary sensor to be selected
   */
  secondarySensors = <DetailedSensor[]>[];

  sensorTitle = '';
  /** Id of the user's own network that is selected (its sites are then `currentSensors`), or null. */
  selectedNetworkId: string | null = null;
  /**
   * List of STF sensors
   * This is used for STFs and other "sensors" that are not actually sensors
   * and still require a primary sensor to be selected
   */
  stfSensors = <DetailedSensor[]>[];
  whichRadar = '';

  constructor() {
    this.currentSensors = [];
  }

  static drawFov(sensor: DetailedSensor) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const sensorId = catalogManagerInstance.getSensorFromSensorName(sensor.name);

    if (!sensorId) {
      errorManagerInstance.warn(t7e('errorMsgs.SensorNotFound'));

      return;
    }

    switch (sensor.objName) {
      case 'CODSFS':
      case 'BLEAFB':
      case 'CLRSFS':
      case 'THLSFB':
        lineManagerInstance.createSensorScanHorizon(ServiceLocator.getSensorManager().getSensorById(sensorId), 1, 2);
        lineManagerInstance.createSensorScanHorizon(ServiceLocator.getSensorManager().getSensorById(sensorId), 2, 2);
        break;
      case 'RAFFYL':
        lineManagerInstance.createSensorScanHorizon(ServiceLocator.getSensorManager().getSensorById(sensorId), 1, 3);
        lineManagerInstance.createSensorScanHorizon(ServiceLocator.getSensorManager().getSensorById(sensorId), 2, 3);
        lineManagerInstance.createSensorScanHorizon(ServiceLocator.getSensorManager().getSensorById(sensorId), 3, 3);
        break;
      case 'COBRADANE':
        lineManagerInstance.createSensorScanHorizon(ServiceLocator.getSensorManager().getSensorById(sensorId), 1, 1);
        break;
      default:
        errorManagerInstance.warn(t7e('errorMsgs.SensorNotFound'));
        break;
    }
  }

  addStf(sensor: DetailedSensor) {
    this.stfSensors.push(sensor);
    this.updatePositionCruncher_();
  }

  clearSecondarySensors() {
    this.secondarySensors = [];
    if (isCustomSensor(this.currentSensors[0])) {
      this.resetSensorSelected();
    }
    this.updatePositionCruncher_();
    EventBus.getInstance().emit(EventBusEvent.activeSensorsChanged);
  }

  clearStf() {
    this.stfSensors = [];
    this.updatePositionCruncher_();
  }

  isSensorSelected(): boolean {
    return this.currentSensors?.length > 0 && this.currentSensors[0]?.isSensor();
  }

  removeSensor(sensor: DetailedSensor | null) {
    if (this.selectedNetworkId !== null && this.currentSensors.some((s) => s === sensor)) {
      this.removeNetworkMember_(sensor);

      return;
    }
    this.currentSensors = this.currentSensors.filter((s) => s !== sensor);

    if (this.currentSensors.length === 0) {
      if (this.secondarySensors.length > 0) {
        const nextSecondarySensor = this.secondarySensors.pop();

        if (nextSecondarySensor) {
          this.currentSensors = [nextSecondarySensor];
        } else {
          this.resetSensorSelected();
        }
      } else {
        this.resetSensorSelected();
      }
    }

    this.secondarySensors = this.secondarySensors.filter((s) => s !== sensor);
    this.stfSensors = this.stfSensors.filter((s) => s !== sensor);
    this.updatePositionCruncher_();
    if (this.currentSensors.length > 0) {
      EventBus.getInstance().emit(EventBusEvent.activeSensorsChanged);
    }
  }

  /**
   * Takes one site out of the selected network. The saved network keeps the site, so the network is no longer what is
   * selected: the sites that are left stay in use on their own, and that is also what is stored for the next start.
   */
  private removeNetworkMember_(sensor: DetailedSensor | null): void {
    const [primary, ...others] = this.getAllActiveSensors().filter((s) => s !== sensor);

    if (!primary) {
      this.resetSensorSelected();

      return;
    }
    // Before the sensor change is announced, so listeners and the stored sites already include them
    this.secondarySensors = others.filter((s) => !this.stfSensors.includes(s));
    this.setSensor(primary);
  }

  removePrimarySensor(sensor?: DetailedSensor) {
    if (sensor) {
      this.currentSensors = this.currentSensors.filter((s) => s !== sensor);
    } else {
      this.currentSensors.pop();
    }

    if (this.currentSensors.length === 0) {
      if (this.secondarySensors.length > 0) {
        const nextSecondarySensor = this.secondarySensors.pop();

        if (nextSecondarySensor) {
          this.currentSensors = [nextSecondarySensor];
        } else {
          this.resetSensorSelected();
        }
      } else {
        this.resetSensorSelected();
      }
    }

    this.updatePositionCruncher_();
  }

  removeSecondarySensor(sensor?: DetailedSensor) {
    if (sensor) {
      this.secondarySensors = this.secondarySensors.filter((s) => s !== sensor);
    } else {
      this.secondarySensors.pop();
    }
    this.updatePositionCruncher_();
  }

  removeStf(sensor?: DetailedSensor) {
    if (sensor) {
      this.stfSensors = this.stfSensors.filter((s) => s !== sensor);
    } else {
      this.stfSensors.pop();
    }
    this.updatePositionCruncher_();
  }

  resetSensorSelected() {
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();

    // Clear GPU satellite labels
    ServiceLocator.getSatLabelManager()?.updateLabels([], []);

    // Return to default settings with nothing 'inview'
    SensorManager.updateSensorUiStyling(null);
    this.setSensor(null); // Pass sensorId to identify which sensor the user clicked
    // Secondary and STF sensors keep their FOV meshes drawing otherwise.
    this.secondarySensors = [];
    this.stfSensors = [];
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    catalogManagerInstance.satCruncherThread.sendSensorUpdate([]);

    // Lines anchored to the old sensor outlive it unless dropped here.
    lineManagerInstance.removeLinesByKind('sensorToSat');
    lineManagerInstance.removeLinesByKind('sensorScanHorizon');

    this.resetSensorPlugins_();

    this.resetTimeoutId_ = setTimeout(() => {
      this.resetTimeoutId_ = null;
      // Guard: if a new sensor was selected before this fired, skip the reset
      if (this.isSensorSelected()) {
        return;
      }
      const dotsManagerInstance = ServiceLocator.getDotsManager();

      dotsManagerInstance.resetSatInView();
      colorSchemeManagerInstance.calculateColorBuffers(true);
    }, 2000);

    EventBus.getInstance().emit(EventBusEvent.resetSensor);
  }

  /**
   * Unselects and disables the bottom icons of the plugins that need a sensor. Found by plugin id so this app code
   * names no plugin class; absent plugins are skipped. Sensor FOV and Sensor Fence also switch their layers off on
   * the resetSensor event that resetSensorSelected emits.
   */
  private resetSensorPlugins_(): void {
    for (const id of SENSOR_DEPENDENT_PLUGIN_IDS_) {
      const plugin = PluginRegistry.getPluginByName(id);

      iconUnselected_(plugin);
      iconDisabled_(plugin);
    }
  }

  setCurrentSensor(sensor: DetailedSensor[] | null): void {
    /*
     * TODO: This function is totally redundant to setSensor. There should be
     * ONE selectedSensor/currentSensor and it should be an array of selected sensors.
     */
    if (sensor === null) {
      this.currentSensors = [];
    } else if (sensor[0] !== null) {
      this.currentSensors = sensor;
    } else if (sensor !== null) {
      throw new Error('SensorManager.setCurrentSensor: sensor is not an array');
    }
  }

  static getSensorFromsensorId(sensorId: number | null | undefined): DetailedSensor | null {
    if (sensorId && sensorId >= 0) {
      for (const sensor in sensors) {
        if (sensors[sensor].sensorId === sensorId) {
          return sensors[sensor];
        }
      }
    }

    return null;
  }

  setSensor(selectedSensor: DetailedSensor | string | null, sensorId: number | null = null): void {
    // Cancel any pending reset timeout from resetSensorSelected to prevent stale resets
    if (this.resetTimeoutId_) {
      clearTimeout(this.resetTimeoutId_);
      this.resetTimeoutId_ = null;
    }

    this.selectedNetworkId = null;
    if (isSensorNetworkSelection(selectedSensor) && !resolveSensorNetwork(selectedSensor)) {
      // The network, or every site in it, was removed: nothing is selected, and nothing unknown is stored
      selectedSensor = null;
    }
    selectedSensor ??= SensorManager.getSensorFromsensorId(sensorId);

    if (selectedSensor === null && sensorId === null) {
      // No sensor selected
      this.sensorTitle = '';
      this.currentSensors = [];
    } else if (typeof selectedSensor !== 'string' && isCustomSensor(selectedSensor)) {
      this.selectCustomSensor_(selectedSensor);
    } else {
      this.selectSensorByGroupOrName_(selectedSensor, sensorId);
    }

    this.persistAndAnnounceSensor_(selectedSensor, sensorId);

    for (const sensor of this.getAllActiveSensors()) {
      ServiceLocator.getScene().sensorFovFactory.generateSensorFovMesh(sensor);
    }

    // Update Satellite Math with new sensor - TODO: SatMath should reference the sensorManagerInstance
    SensorManager.updateSensorUiStyling(this.currentSensors);
    // Update position cruncher with new sensor
    this.updatePositionCruncher_();

    waitForCruncher({
      cruncher: ServiceLocator.getCatalogManager().satCruncherThread?.worker as Worker,
      cb: () => {
        ServiceLocator.getColorSchemeManager().calculateColorBuffers(true);
      },
      validationFunc: (m: PositionCruncherOutgoingMsg) => SensorManager.isSensorCruncherMessageReady_(selectedSensor, m),
      skipNumber: 2,
      isRunCbOnFailure: true,
      maxRetries: 5,
    });
  }

  private static isSensorCruncherMessageReady_(selectedSensor: DetailedSensor | string | null, m: PositionCruncherOutgoingMsg): boolean {
    if (selectedSensor && (m.sensorMarkerArray?.length ?? -1) > 0) {
      return true;
    }

    if (!selectedSensor && (m.satInView?.length ?? -1) > 0) {
      return true;
    }

    return false;
  }

  private selectCustomSensor_(selectedSensor: DetailedSensor | null): void {
    this.currentSensors = [<DetailedSensor>selectedSensor];

    // TODO: This should all be in the sensor plugin instead
    const sensorInfoTitleDom = getEl('sensor-info-title', true);

    if (sensorInfoTitleDom) {
      // User-typed name: build the link with textContent so markup in the name is never parsed
      const titleLink = document.createElement('a');

      titleLink.href = '';
      titleLink.textContent = this.currentSensors[0].name;
      sensorInfoTitleDom.replaceChildren(titleLink);
      const url = this.currentSensors[0]?.url;

      if (url && url.length > 0) {
        sensorInfoTitleDom.addEventListener('click', () => {
          openColorbox(url);
        });
      }

      if (this.currentSensors[0].type) {
        setInnerHtml('sensor-type', escapeHtml(this.currentSensors[0].getTypeString()));
      } else {
        setInnerHtml('sensor-type', 'Unknown Sensor');
      }

      setInnerHtml('sensor-country', escapeHtml(this.currentSensors[0]?.country ?? ''));
    }

    this.sensorTitle = this.currentSensors[0].name;
  }

  private selectSensorByGroupOrName_(selectedSensor: DetailedSensor | string | null, sensorId: number | null): void {
    const isSensorFound = this.selectSensorNetwork_(selectedSensor) || this.selectSensorGroup_(selectedSensor);

    // Look through all known sensors
    if (!isSensorFound) {
      this.selectMatchingSensors_(selectedSensor, sensorId);
    }
  }

  /** Select one of the user's own networks: its sites become the current sensors, as with a built-in network. */
  private selectSensorNetwork_(selectedSensor: DetailedSensor | string | null): boolean {
    const resolved = isSensorNetworkSelection(selectedSensor) ? resolveSensorNetwork(selectedSensor) : null;

    if (!resolved) {
      return false;
    }
    const siteIds = new Set(resolved.sensors.map((sensor) => sensor.objName));

    this.selectedNetworkId = resolved.network.id;
    this.sensorTitle = resolved.network.name;
    this.currentSensors = [...resolved.sensors];
    // A site that was also used on its own must not be counted twice
    this.secondarySensors = this.secondarySensors.filter((sensor) => !siteIds.has(sensor.objName));

    return true;
  }

  private selectSensorGroup_(selectedSensor: DetailedSensor | string | null): boolean {
    for (const sensorGroup of sensorGroups) {
      if (sensorGroup.name === selectedSensor) {
        this.sensorTitle = sensorGroup.header;
        this.currentSensors = sensorGroup.list
          .map((sensor) => {
            if (sensors[sensor] instanceof DetailedSensor) {
              return sensors[sensor];
            }

            return null;
          })
          .filter((sensor) => sensor !== null) as DetailedSensor[];

        return true;
      }
    }

    return false;
  }

  private selectMatchingSensors_(selectedSensor: DetailedSensor | string | null, sensorId: number | null): void {
    for (const sensor in sensors) {
      if (!(sensors[sensor] instanceof DetailedSensor)) {
        continue;
      }
      /*
       * TODO: Require explicit sensor selection!
       * If this is the sensor we selected
       */
      const isMatchString = typeof selectedSensor === 'string' && sensors[sensor].objName === selectedSensor;
      const isMatchObj = typeof selectedSensor !== 'string' && sensors[sensor] === selectedSensor;
      const isMatchsensorId = typeof sensorId !== 'undefined' && sensors[sensor].sensorId === sensorId;

      if (isMatchString || isMatchObj || isMatchsensorId) {
        this.currentSensors = [sensors[sensor]];
        this.updateMatchedSensorInfo_();
        this.sensorTitle = this.currentSensors[0].name;
      }
    }
  }

  private updateMatchedSensorInfo_(): void {
    // TODO: This should all be in the sensor plugin instead
    const sensorInfoTitleDom = getEl('sensor-info-title', true);

    if (sensorInfoTitleDom) {
      sensorInfoTitleDom.innerHTML = `<a href=''>${escapeHtml(this.currentSensors[0].name)}</a>`;
      const url = this.currentSensors[0].url;

      if (url && url.length > 0) {
        sensorInfoTitleDom.addEventListener('click', () => {
          openColorbox(url);
        });
      }

      if (this.currentSensors[0].type) {
        setInnerHtml('sensor-type', spaceObjType2Str(this.currentSensors[0].type));
      } else {
        setInnerHtml('sensor-type', 'Unknown Sensor');
      }
      setInnerHtml('sensor-country', escapeHtml(this.currentSensors[0].country ?? ''));
    }
  }

  private persistAndAnnounceSensor_(selectedSensor: DetailedSensor | string | null, sensorId: number | null): void {
    let sensorData: string | { objName: string } | null = null;

    if (typeof selectedSensor === 'string') {
      sensorData = selectedSensor;
    } else if (selectedSensor) {
      sensorData = { objName: selectedSensor.objName };
    }

    PersistenceManager.getInstance().saveItem(StorageKey.CURRENT_SENSOR, JSON.stringify([sensorData, sensorId]));

    EventBus.getInstance().emit(EventBusEvent.setSensor, selectedSensor, sensorId ?? null);

    // Re-fire satellite selection so plugins that need both sensor + satellite can reevaluate
    if (FocusTarget.getInstance().primaryId >= 0) {
      EventBus.getInstance().emit(EventBusEvent.selectSatData, SatSelection.getInstance().primarySatObj, FocusTarget.getInstance().primaryId);
    }
  }

  private static setResetButtonDisabled_(disabled: boolean): void {
    if (getEl('reset-sensor-button', true)) {
      (getEl('reset-sensor-button') as HTMLButtonElement).disabled = disabled;
    }
  }

  static updateSensorUiStyling(sensors: DetailedSensor[] | null) {
    try {
      if (sensors?.[0]?.objName) {
        PluginRegistry.getPluginByName('SensorInfoPlugin')?.setBottomIconToUnselected();
        /*
         * Sensor FOV / Sensor Fence stay on across a switch to another sensor: the user asked for
         * the layer. If the new sensor cannot be drawn, SensorFovMeshFactory.drawAll toasts and
         * switches the layer off. Reset Sensor (resetSensorSelected) still turns both off.
         */
        PluginRegistry.getPluginByName('Planetarium')?.setBottomIconToUnselected();
        PluginRegistry.getPluginByName('Astronomy')?.setBottomIconToUnselected();

        SensorManager.setResetButtonDisabled_(false);
      } else {
        SensorManager.setResetButtonDisabled_(true);
      }
    } catch {
      errorManagerInstance.warn(t7e('errorMsgs.SensorManager.errorUpdatingUi'));
    }
  }

  verifySensors(sensors: DetailedSensor[] | undefined): DetailedSensor[] {
    // If no sensor passed to function then try to use the 'currentSensor'
    if (typeof sensors === 'undefined' || sensors === null) {
      if (typeof this.currentSensors === 'undefined') {
        throw new Error('getTEARR requires a sensor or for a sensor to be currently selected.');
      } else {
        sensors = this.currentSensors;
      }
    }

    return sensors;
  }

  getAllActiveSensors(): DetailedSensor[] {
    return this.currentSensors.concat(this.secondarySensors).concat(this.stfSensors);
  }

  getAllSensors(): DetailedSensor[] {
    return Object.values(sensors);
  }

  /** Stored shape: `[sensor, sensorId]` where sensor is null, a collection name or `{ objName }`, and sensorId is null or an integer. */
  private static isStoredSensor_(value: unknown): value is [unknown, unknown] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 2) {
      return false;
    }
    const [sensor, sensorId] = value as [unknown, unknown];
    const isSensorOk = sensor === null || typeof sensor === 'string' || (typeof sensor === 'object' && typeof (sensor as { objName?: unknown }).objName === 'string');
    const isIdOk = sensorId === undefined || sensorId === null || Number.isInteger(sensorId);

    return isSensorOk && isIdOk;
  }

  /**
   * Load JSON either by input or through PersistenceManager
   */
  loadSensorJson(json?: string | null): void {
    json ??= PersistenceManager.getInstance().getItem(StorageKey.CURRENT_SENSOR);

    if (!json) {
      return;
    }
    let currentSensor: unknown;

    try {
      currentSensor = JSON.parse(json);
    } catch {
      currentSensor = undefined;
    }

    if (currentSensor === null) {
      return;
    }

    if (!SensorManager.isStoredSensor_(currentSensor)) {
      // Wrong type (hand-edited, other app version, damaged): start with no sensor and drop it
      // rather than pass it on, which would write it back as a made-up selection.
      PersistenceManager.getInstance().removeItem(StorageKey.CURRENT_SENSOR);

      return;
    }

    const [stored, storedId] = currentSensor as [string | { objName: string } | null, number | null | undefined];
    const sensorId = storedId ?? null;

    try {
      if (stored === null) {
        // Only a sensorId is stored: use that
        this.setSensor(null, sensorId);
      } else if (typeof stored === 'string') {
        // A string names a collection of sensors
        this.setSensor(stored, sensorId);
      } else {
        // A single sensor, looked up by name in the catalog
        this.setSensor(sensors[stored.objName], sensorId);
      }
    } catch {
      PersistenceManager.getInstance().removeItem(StorageKey.CURRENT_SENSOR);
    }
  }

  private sensorSunStatus_(now: Date, sensor?: DetailedSensor): { sunStatus: SunStatus } {
    if (!sensor) {
      throw new Error(t7e('errorMsgs.SensorNotFound'));
    }

    // Station geodetic position (radians) for the ECI transformation
    const geodetic = {
      lat: (sensor.lat * DEG2RAD) as Radians,
      lon: (sensor.lon * DEG2RAD) as Radians,
      alt: sensor.alt,
    };
    const { gmst } = calcGmst(now);
    const sunPos = sunTeme(now);
    const sensorPos = llaRad2eci(geodetic, gmst);

    sensor.position = sensorPos;

    const sunStatus = SatMath.calculateGroundSiteSunStatus(sensorPos, sunPos);

    return { sunStatus };
  }

  private canStationObserve_(now: Date, sensor: DetailedSensor): boolean {
    if (sensor.type !== SpaceObjectType.OPTICAL) {
      return true;
    }

    // Dark means the Sun is fully below the site's horizon, the same test Sensor Timeline and Look Angles use
    return this.sensorSunStatus_(now, sensor).sunStatus === SunStatus.UMBRAL;
  }

  canStationsObserve(now: Date, sensors: DetailedSensor[]): boolean {
    return sensors.some((sensor) => this.canStationObserve_(now, sensor));
  }

  calculateSensorPos(now: Date, sensors?: DetailedSensor[]): { x: number; y: number; z: number; lat: number; lon: number; gmst: GreenwichMeanSiderealTime } {
    sensors = this.verifySensors(sensors);
    const sensor = sensors[0];

    if (!sensor) {
      throw new Error(t7e('errorMsgs.SensorNotFound'));
    }

    const { gmst } = SatMath.calculateTimeVariables(now);

    const { x, y, z } = SensorManager.planetariumCameraEci_(sensor, gmst);

    return {
      x,
      y,
      z,
      gmst,
      lat: sensor.lat,
      lon: sensor.lon,
    };
  }

  /**
   * Planetarium / ground-view camera: the WGS84 site lifted (sensor altitude + PLANETARIUM_DIST)
   * along the geodetic normal, in ECI. Geodetic altitude is measured along that normal.
   */
  private static planetariumCameraEci_(sensor: { lat: number; lon: number; alt: number }, gmst: number) {
    return llaRad2eci(
      {
        lat: (sensor.lat * DEG2RAD) as Radians,
        lon: (sensor.lon * DEG2RAD) as Radians,
        alt: (sensor.alt + PLANETARIUM_DIST) as Kilometers,
      },
      gmst
    );
  }

  private cameraToCurrentSensor_(sensor?: DetailedSensor) {
    const timeManagerInstance = ServiceLocator.getTimeManager();
    const targetSensor = sensor ?? this.currentSensors[0];

    if (!targetSensor) {
      return;
    }

    if (targetSensor.maxRng > 6000) {
      ServiceLocator.getMainCamera().changeZoom(ZoomValue.GEO);
    } else {
      ServiceLocator.getMainCamera().changeZoom(ZoomValue.LEO);
    }
    ServiceLocator.getMainCamera().snapToGroundPoint(targetSensor.lat, targetSensor.lon, timeManagerInstance.selectedDate);
  }

  private updatePositionCruncher_(): void {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    const combinedSensors = this.currentSensors.concat(this.secondarySensors).concat(this.stfSensors);

    for (const sensor of combinedSensors) {
      ServiceLocator.getScene().sensorFovFactory.generateSensorFovMesh(sensor);
    }

    catalogManagerInstance.satCruncherThread.sendSensorUpdate(combinedSensors);
  }
}
