/**
 * Plugin API 2.0 catalog, sensor, group and input views, with the commands that replace the raw manager classes
 * (v14 decision 2, owner decision on raw managers).
 *
 * `CatalogManager`, `SensorManager`, `GroupsManager`, `InputManager`, `UrlManager`, `adviceManagerInstance`, the
 * thread managers and their `keepTrackApi.get*Manager()` getters are first-party only (`@keeptrack/plugin-api/internal`).
 * A plugin reads through a view and changes state with a command function:
 *
 * - {@link getCatalog} reads the catalog (`getObject`, `getSat`, `sccNum2Id`, `objectCache`, ...). Writes go through
 *   `catalog-commands` (`addAnalystObject`, `replaceCatalogObject`, ...).
 * - {@link getSensors} reads the selected sensors; {@link selectSensor}, {@link clearSelectedSensors} and the other
 *   sensor commands change the selection.
 * - {@link getGroups} reads the object groups; {@link createGroup}, {@link selectGroup} and {@link clearGroupSelection}
 *   change them.
 * - {@link getInput} reads the mouse state; {@link getEarthScreenPoint} projects a screen point onto the Earth.
 * - {@link getShareUrl}, {@link registerShareParamProvider} and {@link getUrlParams} cover the URL manager.
 * - {@link showContextHelp} opens the contextual advice.
 *
 * Views delegate to the live service on every read, so a value read later reflects the app at that moment. Call them
 * from event handlers, `init()` hooks and menu actions, never at module load: before the service exists they throw
 * {@link PluginApiUnavailableError}.
 *
 * Stability: stable from Plugin API 2.0.
 */

import { CatalogManager } from '@app/app/data/catalog-manager';
import type { GroupData, GroupType, ObjectGroup } from '@app/app/data/object-group';
import { UrlManager } from '@app/app/input/url-manager';
import { SensorManager } from '@app/app/sensors/sensorManager';
import type { Disposable } from '@app/engine/core/disposable';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { InputManager } from '@app/engine/input/input-manager';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { adviceManagerInstance } from '@app/engine/utils/adviceManager';
import type { Kilometers } from '@ootk/src/main';
import { PluginApiUnavailableError } from './catalog-commands';

const need_ = <T>(fn: string, service: T | null | undefined, name: string): T => {
  if (!service) {
    throw new PluginApiUnavailableError(`${fn}: the ${name} is not available yet; call it from init() hooks or later.`);
  }

  return service;
};

const catalog_ = (): CatalogManager => need_('getCatalog', ServiceLocator.getCatalogManager(), 'catalog');
const sensors_ = (): SensorManager => need_('getSensors', ServiceLocator.getSensorManager(), 'sensor manager');
const groups_ = () => need_('getGroups', ServiceLocator.getGroupsManager(), 'groups manager');
const input_ = (): InputManager => need_('getInput', ServiceLocator.getInputManager(), 'input manager');

// ---------------------------------------------------------------------------------------------------- catalog

/** First catalog index reserved for analyst objects (created satellites, breakup pieces, imported orbits). */
export const ANALYST_START_ID: number = CatalogManager.ANALYST_START_ID;

type Cm = CatalogManager;

/** Read-only view of the catalog. Live: each read reflects the catalog at that moment. */
export interface CatalogView {
  /** Every catalog object by index. The array is live and must not be written (use the catalog commands). */
  readonly objectCache: Cm['objectCache'];
  readonly numSatellites: number;
  readonly numObjects: number;
  /** Count of orbital satellites at the head of the catalog. */
  readonly orbitalSats: number;
  readonly missileSats: number;
  /** Catalog index by catalog (NORAD) number string. */
  readonly sccIndex: Readonly<Cm['sccIndex']>;
  /** Launch sites by key (`CC`, `VAFB`, ...). */
  readonly launchSites: Cm['launchSites'];
  readonly isLaunchSiteManagerLoaded: boolean;
  readonly isSensorManagerLoaded: boolean;
  /** Catalog indices of the sensor marker objects. */
  readonly sensorMarkerArray: readonly number[];
  /** Satellite link (constellation line) service. */
  readonly satLinkManager: Cm['satLinkManager'];
  readonly sccNum2Id: Cm['sccNum2Id'];
  readonly id2satnum: Cm['id2satnum'];
  readonly getObject: Cm['getObject'];
  readonly getSat: Cm['getSat'];
  readonly sccNum2Sat: Cm['sccNum2Sat'];
  readonly getSats: Cm['getSats'];
  readonly getMissile: Cm['getMissile'];
  readonly calcSatrec: Cm['calcSatrec'];
}

const catalogView_: CatalogView = {
  get objectCache() {
    return catalog_().objectCache;
  },
  get numSatellites() {
    return catalog_().numSatellites;
  },
  get numObjects() {
    return catalog_().numObjects;
  },
  get orbitalSats() {
    return catalog_().orbitalSats;
  },
  get missileSats() {
    return catalog_().missileSats;
  },
  get sccIndex() {
    return catalog_().sccIndex;
  },
  get launchSites() {
    return catalog_().launchSites;
  },
  get isLaunchSiteManagerLoaded() {
    return catalog_().isLaunchSiteManagerLoaded;
  },
  get isSensorManagerLoaded() {
    return catalog_().isSensorManagerLoaded;
  },
  get sensorMarkerArray() {
    return catalog_().sensorMarkerArray;
  },
  get satLinkManager() {
    return catalog_().satLinkManager;
  },
  sccNum2Id: (...a) => catalog_().sccNum2Id(...a),
  id2satnum: (...a) => catalog_().id2satnum(...a),
  getObject: (...a) => catalog_().getObject(...a),
  getSat: (...a) => catalog_().getSat(...a),
  sccNum2Sat: (...a) => catalog_().sccNum2Sat(...a),
  getSats: (...a) => catalog_().getSats(...a),
  getMissile: (...a) => catalog_().getMissile(...a),
  calcSatrec: (...a) => catalog_().calcSatrec(...a),
} as CatalogView;

/** The catalog, read-only. Replaces `keepTrackApi.getCatalogManager()`. */
export function getCatalog(): CatalogView {
  return catalogView_;
}

type CruncherArgs<K extends 'sendSatEdit' | 'sendNewMissile' | 'sendSunlightViewToggle'> = Parameters<Cm['satCruncherThread'][K]>;

/** Send a TLE edit for catalog index `id` to the propagation worker. Replaces `satCruncherThread.sendSatEdit`. */
export function sendSatEdit(...args: CruncherArgs<'sendSatEdit'>): void {
  catalog_().satCruncherThread.sendSatEdit(...args);
}

/** Send a new missile to the propagation worker. Replaces `satCruncherThread.sendNewMissile`. */
export function sendNewMissile(...args: CruncherArgs<'sendNewMissile'>): void {
  catalog_().satCruncherThread.sendNewMissile(...args);
}

/** Turn the worker's sunlight view on or off. Replaces `satCruncherThread.sendSunlightViewToggle`. */
export function sendSunlightViewToggle(...args: CruncherArgs<'sendSunlightViewToggle'>): void {
  catalog_().satCruncherThread.sendSunlightViewToggle(...args);
}

/** The position propagation worker, or undefined when workers are disabled. Replaces `satCruncherThread.worker`. */
export function getPropagationWorker(): Worker | undefined {
  return ServiceLocator.getCatalogManager()?.satCruncherThread?.worker as Worker | undefined;
}

// ---------------------------------------------------------------------------------------------------- sensors

type Sm = SensorManager;

/** Read-only view of the selected sensors. Live: each read reflects the selection at that moment. */
export interface SensorView {
  /** The selected primary sensors (and the sensors of a multi-sensor network). */
  readonly currentSensors: DetailedSensor[];
  readonly secondarySensors: DetailedSensor[];
  /** Sensors with a space-tracking-fence flag. */
  readonly stfSensors: DetailedSensor[];
  /** Current look angles of the selected sensor. */
  readonly currentTEARR: Sm['currentTEARR'];
  readonly sensorTitle: string;
  readonly whichRadar: string;
  readonly isSensorSelected: Sm['isSensorSelected'];
  readonly getSensor: Sm['getSensor'];
  readonly getSensorList: Sm['getSensorList'];
  readonly getSensorByObjName: Sm['getSensorByObjName'];
  readonly getAllActiveSensors: Sm['getAllActiveSensors'];
  readonly getAllSensors: Sm['getAllSensors'];
  readonly calculateSensorPos: Sm['calculateSensorPos'];
}

const sensorView_: SensorView = {
  get currentSensors() {
    return sensors_().currentSensors;
  },
  get secondarySensors() {
    return sensors_().secondarySensors;
  },
  get stfSensors() {
    return sensors_().stfSensors;
  },
  get currentTEARR() {
    return sensors_().currentTEARR;
  },
  get sensorTitle() {
    return sensors_().sensorTitle;
  },
  get whichRadar() {
    return sensors_().whichRadar;
  },
  isSensorSelected: () => sensors_().isSensorSelected(),
  getSensor: () => sensors_().getSensor(),
  getSensorList: (...a) => sensors_().getSensorList(...a),
  getSensorByObjName: (...a) => sensors_().getSensorByObjName(...a),
  getAllActiveSensors: () => sensors_().getAllActiveSensors(),
  getAllSensors: () => sensors_().getAllSensors(),
  calculateSensorPos: (...a) => sensors_().calculateSensorPos(...a),
} as SensorView;

/** The selected sensors, read-only. Replaces `keepTrackApi.getSensorManager()`. */
export function getSensors(): SensorView {
  return sensorView_;
}

/** Select a sensor (object, or the name of a built-in sensor). Replaces `SensorManager.setSensor`. */
export function selectSensor(sensor: DetailedSensor | string | null, sensorId?: number | null): void {
  if (sensorId === undefined) {
    sensors_().setSensor(sensor);
  } else {
    sensors_().setSensor(sensor, sensorId);
  }
}

/** Replace the selected sensors with a list (null clears). Replaces `SensorManager.setCurrentSensor`. */
export function setSelectedSensors(sensors: DetailedSensor[] | null): void {
  sensors_().setCurrentSensor(sensors);
}

/** Deselect every sensor. Replaces `SensorManager.resetSensorSelected`. */
export function clearSelectedSensors(): void {
  sensors_().resetSensorSelected();
}

/** Add a secondary sensor; `replace` swaps the existing secondary list. Replaces `addSecondarySensor`. */
export function addSecondarySensor(sensor: DetailedSensor, replace = false): void {
  sensors_().addSecondarySensor(sensor, replace);
}

/** Remove every secondary sensor. Replaces `clearSecondarySensors`. */
export function clearSecondarySensors(): void {
  sensors_().clearSecondarySensors();
}

/** Remove one sensor from the selection. Replaces `SensorManager.removeSensor`. */
export function removeSelectedSensor(sensor: DetailedSensor | null): void {
  sensors_().removeSensor(sensor);
}

/** Add a sensor to the space-tracking-fence list. Replaces `addStf`. */
export function addStfSensor(sensor: DetailedSensor): void {
  sensors_().addStf(sensor);
}

/** Remove a sensor (or all, with no argument) from the space-tracking-fence list. Replaces `removeStf`. */
export function removeStfSensor(sensor?: DetailedSensor): void {
  sensors_().removeStf(sensor);
}

/** Empty the space-tracking-fence list. Replaces `clearStf`. */
export function clearStfSensors(): void {
  sensors_().clearStf();
}

/** Load sensors from a JSON string (or the stored sensor JSON). Replaces `loadSensorJson`. */
export function loadSensorJson(json?: string | null): void {
  sensors_().loadSensorJson(json);
}

/** Restyle the sensor menus for a sensor list. Replaces the static `SensorManager.updateSensorUiStyling`. */
export function updateSensorUiStyling(sensors: DetailedSensor[] | null): void {
  SensorManager.updateSensorUiStyling(sensors);
}

// ---------------------------------------------------------------------------------------------------- groups

type Gm = ReturnType<typeof groups_>;

/** Read-only view of the object groups. */
export interface GroupsView {
  /** Every created group by name. */
  readonly groupList: Readonly<Gm['groupList']>;
  /** The group selected in the app, or null. */
  readonly selectedGroup: Gm['selectedGroup'];
}

const groupsView_: GroupsView = {
  get groupList() {
    return groups_().groupList;
  },
  get selectedGroup() {
    return groups_().selectedGroup;
  },
};

/** The object groups, read-only. Replaces `keepTrackApi.getGroupsManager()`. */
export function getGroups(): GroupsView {
  return groupsView_;
}

/** Create a group (and store it by `name`). Replaces `GroupsManager.createGroup`. */
export function createGroup<T extends GroupType>(type: GroupType, data?: GroupData[T] | null, name?: string | null): ObjectGroup<T> {
  if (name === undefined) {
    return data === undefined ? groups_().createGroup<T>(type) : groups_().createGroup<T>(type, data);
  }

  return groups_().createGroup<T>(type, data, name);
}

/** Select a group: only its objects stay visible. Replaces `GroupsManager.selectGroup`. */
export function selectGroup(group: ObjectGroup<GroupType>): void {
  groups_().selectGroup(group);
}

/** Clear the group selection. Replaces `GroupsManager.clearSelect`. */
export function clearGroupSelection(): void {
  groups_().clearSelect();
}

// ---------------------------------------------------------------------------------------------------- input

/** Read-only view of the pointer state. */
export interface InputView {
  /** Mouse state: `latLon`, `dragPosition`, ... Read it, do not write it. */
  readonly mouse: Readonly<InputManager['mouse']>;
}

const inputView_: InputView = {
  get mouse() {
    return input_().mouse;
  },
};

/** The pointer state, read-only. Replaces `keepTrackApi.getInputManager()`. */
export function getInput(): InputView {
  return inputView_;
}

/** Project a canvas point onto the Earth (ECI km, empty when the ray misses). Replaces `InputManager.getEarthScreenPoint`. */
export function getEarthScreenPoint(x: number, y: number): Kilometers[] {
  return InputManager.getEarthScreenPoint(x, y);
}

// ---------------------------------------------------------------------------------------------------- url, advice

/** The share link for the current view. Replaces `UrlManager.getShareUrl`. */
export function getShareUrl(isMaxData = true, isIncludeTime = false): string {
  return UrlManager.getShareUrl(isMaxData, isIncludeTime);
}

/** Add a plugin's `key=value` slice to the share link; dispose to remove it. Replaces `UrlManager.registerShareParamProvider`. */
export function registerShareParamProvider(provider: () => string | null): Disposable {
  return UrlManager.registerShareParamProvider(provider);
}

/** The query parameters of the page URL as a new object. Replaces `UrlManager.getKeyValuePairs`. */
export function getUrlParams(): Record<string, string> {
  return { ...UrlManager.getKeyValuePairs() };
}

/** Open the contextual help for the current screen. Replaces `adviceManagerInstance.showContextHelp`. */
export function showContextHelp(): void {
  adviceManagerInstance.showContextHelp();
}
