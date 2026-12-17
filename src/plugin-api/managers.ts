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
 * The view objects are frozen. Each member is either a frozen copy (small values: the sensor lists, the group list,
 * the mouse position) or a live reference typed read-only (large or per-frame values: `objectCache`, `sccIndex`,
 * `launchSites`, `sensorMarkerArray`, a group's `ids`). A live reference must not be written: the compiler rejects
 * it, and the catalog commands are the way to change the catalog. docs/plugin-api.md lists the choice per member.
 *
 * Stability: stable from Plugin API 2.0.
 */

import { CatalogManager } from '@app/app/data/catalog-manager';
import type { GroupData, GroupType, ObjectGroup } from '@app/app/data/object-group';
import { UrlManager } from '@app/app/input/url-manager';
import { SensorManager } from '@app/app/sensors/sensorManager';
import type { Disposable } from '@app/engine/core/disposable';
import type { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { InputManager } from '@app/engine/input/input-manager';
import type { MissileObject } from '@app/engine/objects/MissileObject';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { adviceManagerInstance } from '@app/engine/utils/adviceManager';
import type { BaseObject, Degrees, GreenwichMeanSiderealTime, Kilometers, Satellite, SatelliteRecord } from '@ootk/src/main';
import { PluginApiUnavailableError } from './catalog-commands';
import { requireFinite } from './validate';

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

/** A launch site of the catalog (`getCatalog().launchSites`). */
export interface LaunchSiteInfo {
  readonly name: string;
  readonly lat: Degrees;
  readonly lon: Degrees;
}

/** Constellations whose members the catalog computes from orbital data rather than a name pattern. */
export type LinkConstellation = 'aehf' | 'dscs' | 'wgs' | 'iridium' | 'galileo' | 'sbirs' | 'dsp' | 'starlink';

/** Read-only view of the catalog. Live: each read reflects the catalog at that moment. */
export interface CatalogView {
  /**
   * Every catalog object by index. A LIVE reference typed read-only (it is large and read per frame): do not cast it
   * to a mutable array; change the catalog with the catalog commands.
   */
  readonly objectCache: readonly BaseObject[];
  readonly numSatellites: number;
  readonly numObjects: number;
  /** Count of orbital satellites at the head of the catalog. */
  readonly orbitalSats: number;
  readonly missileSats: number;
  /** Catalog index by catalog (NORAD) number string. A live reference typed read-only. */
  readonly sccIndex: Readonly<Record<string, number>>;
  /** Launch sites by key (`CC`, `VAFB`, ...). A live reference typed read-only. */
  readonly launchSites: Readonly<Record<string, LaunchSiteInfo>>;
  readonly isLaunchSiteManagerLoaded: boolean;
  readonly isSensorManagerLoaded: boolean;
  /** Catalog indices of the sensor marker objects. A live reference typed read-only. */
  readonly sensorMarkerArray: readonly number[];
  /** Catalog index of a catalog (NORAD) number, or null. `isExtensiveSearch` (default true) also scans the cache. */
  sccNum2Id(sccNum: string | number, isExtensiveSearch?: boolean): number | null;
  /** Catalog (NORAD) number strings of the objects at these catalog indices (unknown indices are skipped). */
  id2satnum(ids: readonly number[]): string[];
  getObject(id: string | number | null | undefined, type?: GetSatType): BaseObject | null;
  getSat(id: string | number, type?: GetSatType): Satellite | null;
  sccNum2Sat(sccNum: number | string): Satellite | null;
  /** Every TLE satellite of the catalog, as a new array. */
  getSats(): Satellite[];
  getMissile(missileId: string | number): MissileObject | null;
  calcSatrec(sat: Satellite): SatelliteRecord;
  /**
   * Catalog indices of a computed constellation (replaces `catalog.satLinkManager.aehf` and its siblings), as a frozen
   * copy. Empty before the constellation data is loaded.
   */
  getLinkConstellationIds(name: LinkConstellation): readonly number[];
}

const LINK_CONSTELLATIONS_: readonly LinkConstellation[] = Object.freeze(['aehf', 'dscs', 'wgs', 'iridium', 'galileo', 'sbirs', 'dsp', 'starlink']);

const catalogView_: CatalogView = Object.freeze({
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
  sccNum2Id: (...args: Parameters<CatalogView['sccNum2Id']>) => catalog_().sccNum2Id(...args),
  id2satnum: (ids: readonly number[]) => catalog_().id2satnum([...ids]),
  getObject: (...args: Parameters<CatalogView['getObject']>) => catalog_().getObject(...args),
  getSat: (...args: Parameters<CatalogView['getSat']>) => catalog_().getSat(...args),
  sccNum2Sat: (sccNum: number | string) => catalog_().sccNum2Sat(sccNum),
  getSats: () => [...catalog_().getSats()],
  getMissile: (missileId: string | number) => catalog_().getMissile(missileId),
  calcSatrec: (sat: Satellite) => catalog_().calcSatrec(sat),
  getLinkConstellationIds: (name: LinkConstellation): readonly number[] => {
    if (!LINK_CONSTELLATIONS_.includes(name)) {
      throw new RangeError(`getLinkConstellationIds: unknown constellation "${String(name)}" (expected one of ${LINK_CONSTELLATIONS_.join(', ')})`);
    }

    return Object.freeze([...(catalog_().satLinkManager?.[name] ?? [])]);
  },
});

/** The catalog, read-only. Replaces `keepTrackApi.getCatalogManager()`. */
export function getCatalog(): CatalogView {
  return catalogView_;
}

/** Arguments of the propagation worker commands, written out so the public declarations do not name the catalog manager. */
interface CruncherCommands {
  sendSatEdit: [id: number, tle1: string, tle2: string, active?: boolean];
  sendNewMissile: [data: { id: number; active: boolean; type?: number; latList: Degrees[]; lonList: Degrees[]; altList: Kilometers[]; startTime: number }];
  sendSunlightViewToggle: [enabled: boolean];
}
type CruncherArgs<K extends keyof CruncherCommands> = CruncherCommands[K];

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

/** Read-only view of the selected sensors. Live: each read reflects the selection at that moment. */
export interface SensorView {
  /** The selected primary sensors (and the sensors of a multi-sensor network), as a frozen copy of the list. */
  readonly currentSensors: readonly DetailedSensor[];
  /** The secondary sensors, as a frozen copy of the list. */
  readonly secondarySensors: readonly DetailedSensor[];
  /** Sensors with a space-tracking-fence flag, as a frozen copy of the list. */
  readonly stfSensors: readonly DetailedSensor[];
  readonly sensorTitle: string;
  readonly whichRadar: string;
  isSensorSelected(): boolean;
  /** The primary selected sensor, or null. */
  getSensor(): DetailedSensor | null;
  /** The sensors of a named built-in sensor group (`'ssn'`, `'mw'`, ...), or undefined for an unknown name. */
  getSensorList(list: string): DetailedSensor[] | undefined;
  getSensorByObjName(objName: string | undefined): DetailedSensor | null;
  getAllActiveSensors(): DetailedSensor[];
  getAllSensors(): DetailedSensor[];
  /** ECI position, latitude, longitude and GMST of the selected (or given) sensors at `now`. */
  calculateSensorPos(now: Date, sensors?: readonly DetailedSensor[]): { x: number; y: number; z: number; lat: number; lon: number; gmst: GreenwichMeanSiderealTime };
}

const frozenList_ = <T>(list: readonly T[] | null | undefined): readonly T[] => Object.freeze([...(list ?? [])]);

const sensorView_: SensorView = Object.freeze({
  get currentSensors() {
    return frozenList_(sensors_().currentSensors);
  },
  get secondarySensors() {
    return frozenList_(sensors_().secondarySensors);
  },
  get stfSensors() {
    return frozenList_(sensors_().stfSensors);
  },
  get sensorTitle() {
    return sensors_().sensorTitle;
  },
  get whichRadar() {
    return sensors_().whichRadar;
  },
  isSensorSelected: () => sensors_().isSensorSelected(),
  getSensor: () => sensors_().getSensor(),
  getSensorList: (list: string) => sensors_().getSensorList(list) as DetailedSensor[] | undefined,
  getSensorByObjName: (objName: string | undefined) => sensors_().getSensorByObjName(objName),
  getAllActiveSensors: () => [...sensors_().getAllActiveSensors()],
  getAllSensors: () => [...sensors_().getAllSensors()],
  calculateSensorPos: (now: Date, ...sensors: [] | [readonly DetailedSensor[] | undefined]) =>
    sensors.length === 0 ? sensors_().calculateSensorPos(now) : sensors_().calculateSensorPos(now, sensors[0] ? [...sensors[0]] : undefined),
});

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

/**
 * A group of catalog objects, as plugins see it. The object is the app's own group (pass it back to
 * {@link selectGroup}); `ids` is a LIVE reference typed read-only (groups can hold thousands of ids).
 */
export interface ObjectGroupView {
  /** Catalog indices of the members. */
  readonly ids: readonly number[];
  /** True when the group's member orbit lines are hidden ({@link setGroupOverlayHidden}). */
  readonly isOverlayHidden: boolean;
  /** True when the catalog index is a member. */
  hasObject(id: number): boolean;
}

/** Read-only view of the object groups. */
export interface GroupsView {
  /** Every created group by name, as a frozen copy of the name table (the groups themselves are live, see {@link ObjectGroupView}). */
  readonly groupList: Readonly<Record<string, ObjectGroupView>>;
  /** The group selected in the app, or null. */
  readonly selectedGroup: ObjectGroupView | null;
}

const groupsView_: GroupsView = Object.freeze({
  get groupList() {
    return Object.freeze({ ...groups_().groupList });
  },
  get selectedGroup() {
    return groups_().selectedGroup;
  },
});

const asGroup_ = (fn: string, group: ObjectGroupView): ObjectGroup<GroupType> => {
  if (typeof group !== 'object' || group === null || !Array.isArray(group.ids)) {
    throw new TypeError(`${fn}: group must be a group from createGroup() or getGroups()`);
  }

  return group as ObjectGroup<GroupType>;
};

/** The object groups, read-only. Replaces `keepTrackApi.getGroupsManager()`. */
export function getGroups(): GroupsView {
  return groupsView_;
}

/** Create a group (and store it by `name`). Replaces `GroupsManager.createGroup`. */
export function createGroup<T extends GroupType>(type: GroupType, data?: GroupData[T] | null, name?: string | null): ObjectGroupView {
  if (name === undefined) {
    return data === undefined ? groups_().createGroup<T>(type) : groups_().createGroup<T>(type, data);
  }

  return groups_().createGroup<T>(type, data, name);
}

/** Select a group: only its objects stay visible. Replaces `GroupsManager.selectGroup`. */
export function selectGroup(group: ObjectGroupView): void {
  groups_().selectGroup(asGroup_('selectGroup', group));
}

/**
 * Keep only the members for which `keep` returns true (for example, drop placeholder objects from a year group before
 * selecting it). Replaces assigning `group.ids`. Select the group afterwards to redraw its orbits.
 */
export function filterGroupIds(group: ObjectGroupView, keep: (id: number) => boolean): void {
  if (typeof keep !== 'function') {
    throw new TypeError('filterGroupIds: keep must be a function');
  }
  const target = asGroup_('filterGroupIds', group);

  target.ids = target.ids.filter((id) => keep(id));
}

/** Hide (or show again) the member orbit lines of one group while it is selected. Replaces writing `group.isOverlayHidden`. */
export function setGroupOverlayHidden(group: ObjectGroupView, isHidden: boolean): void {
  if (typeof isHidden !== 'boolean') {
    throw new TypeError('setGroupOverlayHidden: isHidden must be a boolean');
  }
  asGroup_('setGroupOverlayHidden', group).isOverlayHidden = isHidden;
}

/** Clear the group selection. Replaces `GroupsManager.clearSelect`. */
export function clearGroupSelection(): void {
  groups_().clearSelect();
}

// ---------------------------------------------------------------------------------------------------- input

/** Where the pointer is over the Earth. */
export interface MouseView {
  /** Latitude and longitude under the pointer (the last point that hit the Earth). */
  readonly latLon: Readonly<{ lat: Degrees; lon: Degrees }>;
  /** ECI position (km) under the pointer, all zero when the pointer is off the Earth. */
  readonly dragPosition: readonly Kilometers[];
}

/** Read-only view of the pointer state. */
export interface InputView {
  /** Mouse state as a frozen copy taken at the read. */
  readonly mouse: MouseView;
}

const inputView_: InputView = Object.freeze({
  get mouse(): MouseView {
    const mouse = input_().mouse;

    // latLon stays undefined until the pointer first hits the Earth, as on the input manager.
    const latLon = mouse.latLon ? Object.freeze({ ...mouse.latLon }) : (undefined as unknown as MouseView['latLon']);

    return Object.freeze({ latLon, dragPosition: Object.freeze([...(mouse.dragPosition ?? [])]) });
  },
});

/** The pointer state, read-only. Replaces `keepTrackApi.getInputManager()`. */
export function getInput(): InputView {
  return inputView_;
}

/** Project a canvas point onto the Earth (ECI km, empty when the ray misses). Replaces `InputManager.getEarthScreenPoint`. */
export function getEarthScreenPoint(x: number, y: number): Kilometers[] {
  requireFinite('getEarthScreenPoint', 'x', x);
  requireFinite('getEarthScreenPoint', 'y', y);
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
