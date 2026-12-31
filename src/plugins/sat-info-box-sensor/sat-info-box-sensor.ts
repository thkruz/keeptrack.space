/* eslint-disable max-lines */

import {
  DetailedSensor,
  type Disposable,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  escapeHtml,
  FocusTarget,
  formatLocaleNumber,
  getCurrentTearr,
  getEl,
  getSensors,
  hideEl,
  html,
  infoCircleHtml,
  isAppInitialized,
  isCurrentSelection,
  KeepTrackPlugin,
  keepTrackApi,
  requestIdleWrite,
  SatSelection,
  type SensorView,
  type SunView,
  setCurrentTearr,
  showEl,
  type TimeView,
  ToastMsgType,
  t7e,
  toDisposable,
  writeHtmlIfChanged,
  writeTitleIfChanged,
} from '@keeptrack/plugin-api';
import { estimateStdMag, SatMath, SensorMath, SunStatus, type TearrData } from '@keeptrack/plugin-api/analysis';
import { MissileObject, OemSatellite, RfSensor } from '@keeptrack/plugin-api/catalog';
import { BaseObject, cKmPerMs, DEG2RAD, Degrees, eci2lla, Kilometers, RadecTopocentric, Satellite, SpaceObjectType, Sun, SunTime } from 'ootk';
import { missileManager } from '../missile/public-api';

const SECTIONS = {
  SENSOR: 'sensor-sat-info',
};

const EL = {
  RANGE: 'sat-range',
  AZIMUTH: 'sat-azimuth',
  ELEVATION: 'sat-elevation',
  RA: 'sat-ra',
  DEC: 'sat-dec',
  BEAMWIDTH: 'sat-beamwidth',
  MAX_TMX: 'sat-maxTmx',
  SUN: 'sat-sun',
  VMAG: 'sat-vmag',
  NEXT_PASS: 'sat-nextpass',
  REASON: 'sat-fov-reason',
  OTHER_SENSORS: 'sat-other-sensors',
};

/** Rows whose jargon label gets a visible info circle (the key's hover tooltip alone is not discoverable). */
const INFO_CIRCLE_ROWS = new Set<string>(['sat-beamwidth', 'sat-maxTmx', 'sat-sun', 'sat-ra', 'sat-dec']);

const l = (key: string): string => t7e(`plugins.SatInfoBoxSensor.${key}` as Parameters<typeof t7e>[0]);

type RaeLike = Pick<TearrData, 'az' | 'el' | 'rng'>;

const ZERO_RAE = { az: 0, el: 0, rng: 0 } as RaeLike;

/** The sensor info rows an update writes to; a missing row is skipped. */
type SensorInfoElements = {
  az: HTMLElement | null;
  el: HTMLElement | null;
  rng: HTMLElement | null;
  vmag: HTMLElement | null;
  beamwidth: HTMLElement | null;
  maxTmx: HTMLElement | null;
  ra: HTMLElement | null;
  dec: HTMLElement | null;
};

/** FOV reasons that compare a value with a single limit: the locale key and whether the pair is shown in km or degrees. */
const FOV_LIMIT_REASONS = new Map<string, { key: string; unit: 'km' | 'deg' }>([
  ['minRange', { key: 'plugins.SatInfoBoxSensor.values.reasonMinRange', unit: 'km' }],
  ['maxRange', { key: 'plugins.SatInfoBoxSensor.values.reasonMaxRange', unit: 'km' }],
  ['minEl', { key: 'plugins.SatInfoBoxSensor.values.reasonMinEl', unit: 'deg' }],
  ['maxEl', { key: 'plugins.SatInfoBoxSensor.values.reasonMaxEl', unit: 'deg' }],
  ['mask', { key: 'plugins.SatInfoBoxSensor.values.reasonMask', unit: 'deg' }],
]);

/** Real-time floor between two Next Pass searches for the same object and sensor (the search is heavy). */
const NEXT_PASS_MIN_REAL_INTERVAL_MS = 1000;
/** Floor when the last search returned a pass that was already started at search time (not in view): searching again would give the same answer. */
const NEXT_PASS_STALE_RESULT_REAL_INTERVAL_MS = 30000;
/** The stale-result floor only applies while the sim clock stays this close to the search time; a bigger jump searches again at once. */
const NEXT_PASS_STALE_RESULT_MAX_SIM_ADVANCE_MS = 600e3;
/** A backwards sim-clock move larger than this invalidates the cached Next Pass. */
const NEXT_PASS_BACKWARD_TOLERANCE_MS = 1000;
/** With no pass found, search again once the sim clock has used up this much of the 2-day horizon. */
const NEXT_PASS_NO_RESULT_REFRESH_MS = 86400e3;
/** While in view, refresh once the shown pass start is this far behind the sim clock (catches jumps into a later pass). */
const NEXT_PASS_IN_VIEW_REFRESH_MS = 3600e3;
/** `SensorMath.nextpass` returns 'yyyy-mm-dd HH:MM:ss' in UTC. */
const NEXT_PASS_TIME_PATTERN = /^(?<y>\d{4})-(?<mo>\d{2})-(?<d>\d{2}) (?<h>\d{2}):(?<mi>\d{2}):(?<s>\d{2})$/u;

/** What the last Next Pass search was run for, all times in epoch milliseconds. */
export interface NextPassCache {
  satId: number;
  sensorName: string;
  /** Sim time the search started from. */
  calcSimMs: number;
  /** Wall-clock time of the search, for throttling. */
  calcRealMs: number;
  /** Start of the pass found, or null when the result is not a time ('No Passes in 2 Days', 'Beyond Max Range', ...). */
  resultMs: number | null;
}

/** One extra reason an object is not usable from the selected sensor, supplied by an add-on through {@link SatInfoBoxSensor.registerReasonProvider}. */
export interface FovReasonLine {
  /** Kinematic: look-angle geometry. Sensor: what the sensor itself needs (lighting, brightness, ...). */
  category: 'kinematic' | 'sensor';
  text: string;
}

export interface FovReasonContext {
  sensor: DetailedSensor;
  obj: BaseObject;
  time: Date;
}

export type FovReasonProvider = (ctx: FovReasonContext) => FovReasonLine[];

export class SatInfoBoxSensor extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = ['sensor-sat-info', 'sensor-sat-info-collapse', 'sat-range', 'sat-azimuth'];

  readonly id = 'SatInfoBoxSensor';
  dependencies_: string[] = ['SatInfoBox'];
  optionalDependencies_ = ['MissileSimulatorPlugin'];

  // Starting values of the collapsable sections
  private readonly isSensorSectionCollapsed_ = true;
  private nextPassCache_: NextPassCache | null = null;
  private nextPassText_ = '';
  private nextPassPending_: { satId: number; sensorName: string } | null = null;
  private static readonly reasonProviders_: FovReasonProvider[] = [];

  /** Lets an add-on contribute reasons to the Not in View row. Registering the same provider twice is a no-op. */
  static registerReasonProvider(provider: FovReasonProvider): void {
    if (!SatInfoBoxSensor.reasonProviders_.includes(provider)) {
      SatInfoBoxSensor.reasonProviders_.push(provider);
    }
  }

  /**
   * Add a provider of Not in View reasons (other plugins call this through `getPlugin('SatInfoBoxSensor')`). Track the
   * returned Disposable in the caller's scope; disposing it removes the provider. Throws TypeError for a non-function.
   */
  addReasonProvider(provider: FovReasonProvider): Disposable {
    if (typeof provider !== 'function') {
      throw new TypeError('addReasonProvider: provider must be a function');
    }
    SatInfoBoxSensor.registerReasonProvider(provider);

    return toDisposable(() => {
      const i = SatInfoBoxSensor.reasonProviders_.indexOf(provider);

      if (i >= 0) {
        SatInfoBoxSensor.reasonProviders_.splice(i, 1);
      }
    });
  }

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.satInfoBoxInit, () => {
      this.requirePlugin_('SatInfoBox').addElement({ html: this.createSensorSection_(), order: 6 });
    });
  }

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.satInfoBoxAddListeners, this.satInfoBoxAddListeners_.bind(this));
    EventBus.getInstance().on(EventBusEvent.selectSatData, (obj: BaseObject) => {
      if (isCurrentSelection(obj)) {
        this.updateSensorInfo_(obj);
      }
    });
    EventBus.getInstance().on(EventBusEvent.updateSelectBox, (obj: BaseObject) => {
      if (isCurrentSelection(obj)) {
        this.updateSelectBox_(obj);
      }
    });
    EventBus.getInstance().on(EventBusEvent.setSensor, this.updateSensorVisibility_.bind(this));
    EventBus.getInstance().on(EventBusEvent.resetSensor, this.updateSensorVisibility_.bind(this));
  }

  private satInfoBoxAddListeners_() {
    const satInfoBoxPlugin = this.requirePlugin_('SatInfoBox');

    satInfoBoxPlugin.addListenerToCollapseElement(getEl(`${SECTIONS.SENSOR}`), { value: this.isSensorSectionCollapsed_ });

    // Set correct initial visibility now that the DOM element exists
    this.updateSensorVisibility_();
  }

  private createSensorSection_(): string {
    // Similar structure for sensor section
    const rows = [
      { key: l('labels.range'), id: EL.RANGE, tooltip: l('tooltips.range'), value: 'xxxx km' },
      { key: l('labels.azimuth'), id: EL.AZIMUTH, tooltip: l('tooltips.azimuth'), value: 'XX deg' },
      { key: l('labels.elevation'), id: EL.ELEVATION, tooltip: l('tooltips.elevation'), value: 'XX deg' },
      { key: l('labels.reason'), id: EL.REASON, tooltip: l('tooltips.reason'), value: '-' },
      { key: l('labels.ra'), id: EL.RA, tooltip: l('tooltips.ra'), value: 'XX deg' },
      { key: l('labels.dec'), id: EL.DEC, tooltip: l('tooltips.dec'), value: 'XX deg' },
      { key: l('labels.beamWidth'), id: EL.BEAMWIDTH, tooltip: l('tooltips.beamWidth'), value: 'xxxx km' },
      { key: l('labels.maxTmxTime'), id: EL.MAX_TMX, tooltip: l('tooltips.maxTmxTime'), value: 'xxxx ms' },
      { key: l('labels.sun'), id: EL.SUN, tooltip: l('tooltips.sun'), value: '-' },
      { key: l('labels.visMag'), id: EL.VMAG, tooltip: l('tooltips.visMag'), value: 'xx.x' },
      { key: l('labels.nextPass'), id: EL.NEXT_PASS, tooltip: l('tooltips.nextPass'), value: '00:00:00z' },
    ];

    return html`
      <div id="${SECTIONS.SENSOR}">
      <div class="sat-info-section-header">
        ${l('sectionTitle')}
        <span id="${SECTIONS.SENSOR}-collapse" class="section-collapse material-icons">expand_less</span>
      </div>
      ${rows
        .map(
          (row) => html`
        <div
          class="sat-info-row${row.id === EL.SUN || row.id === EL.VMAG || row.id === EL.NEXT_PASS ? ' sat-only-info' : ''}"
          ${row.id === EL.SUN ? 'data-kt-self-managed="true"' : ''}
        >
        <div class="sat-info-key" data-position="top" data-delay="50"
          kt-tooltip="${row.tooltip}"
        >
          ${row.key}
        </div>
        ${
          INFO_CIRCLE_ROWS.has(row.id)
            ? `<div class="sat-info-value-wrap"><div class="sat-info-value" id="${row.id}">${row.value}</div>${infoCircleHtml(row.tooltip)}</div>`
            : `<div class="sat-info-value" id="${row.id}">${row.value}</div>`
        }
        </div>
      `
        )
        .join('')}
      <div id="${EL.OTHER_SENSORS}" class="sat-info-row" style="display: none; flex-direction: column;"></div>
      </div>
    `;
  }

  private updateSensorVisibility_(): void {
    const hasSatSelected = FocusTarget.getInstance().primaryId >= 0;
    const sensorManagerInstance = getSensors();

    if (hasSatSelected && sensorManagerInstance.isSensorSelected()) {
      showEl(SECTIONS.SENSOR);

      // Immediately update sun status so the placeholder is never visible
      const obj = SatSelection.getInstance().primarySatObj;

      if (obj) {
        this.calculateSunStatus_(obj);
      }
    } else {
      hideEl(SECTIONS.SENSOR);
    }
  }

  private updateSensorInfo_(obj: BaseObject) {
    if (obj === null || typeof obj === 'undefined') {
      return;
    }

    this.updateSensorVisibility_();

    const sensorManagerInstance = getSensors();

    if (!sensorManagerInstance.isSensorSelected()) {
      const satSunDom = getEl(EL.SUN);

      const sunRow = (satSunDom?.closest<HTMLElement>('.sat-info-row') ?? satSunDom?.parentElement) as HTMLElement | null | undefined;

      if (sunRow) {
        sunRow.style.display = 'none';
      }
    } else {
      this.calculateSunStatus_(obj);
    }
  }

  private calculateSunStatus_(obj: BaseObject) {
    const timeManagerInstance = keepTrackApi.getTimeManager();
    const sensorManagerInstance = getSensors();
    const { sunTime, satInSun } = SatInfoBoxSensor.readSunState_(obj, timeManagerInstance, sensorManagerInstance);

    // Reset the time to the current simulation time
    const now = new Date(timeManagerInstance.simulationTimeObj.getTime());

    // If No Sensor, then Ignore Sun Exclusion
    const satSunDom = getEl(EL.SUN);

    const sunRow = (satSunDom?.closest<HTMLElement>('.sat-info-row') ?? satSunDom?.parentElement) as HTMLElement | null | undefined;

    if (satSunDom && sunRow) {
      SatInfoBoxSensor.writeSunRow_(satSunDom, sunRow, sensorManagerInstance, sunTime, now, satInSun);
    }
  }

  /** The sun rise/set times at the first sensor and whether the object is lit; a failure reads as "unknown". */
  private static readSunState_(obj: BaseObject, timeManagerInstance: TimeView, sensorManagerInstance: SensorView): { sunTime: SunTime; satInSun: SunStatus } {
    const now = new Date(timeManagerInstance.simulationTimeObj.getTime());

    try {
      return {
        sunTime: Sun.getTimes(now, sensorManagerInstance.currentSensors[0].lat, sensorManagerInstance.currentSensors[0].lon),
        satInSun: SatMath.calculateIsInSun(obj, keepTrackApi.getScene().sun.eci),
      };
    } catch {
      return {
        sunTime: {
          sunriseStart: new Date(2050),
          sunsetEnd: new Date(1970),
        } as SunTime,
        satInSun: SunStatus.UNKNOWN,
      };
    }
  }

  private static writeSunRow_(satSunDom: HTMLElement, sunRow: HTMLElement, sensorManagerInstance: SensorView, sunTime: SunTime, now: Date, satInSun: SunStatus): void {
    // If No Sensor, then Ignore Sun Exclusion
    if (!sensorManagerInstance.isSensorSelected()) {
      sunRow.style.display = 'none';

      return;
    }
    sunRow.style.display = 'flex';

    // If Radar Selected, then Say the Sun Doesn't Matter
    if (sensorManagerInstance.currentSensors[0].type !== SpaceObjectType.OPTICAL && sensorManagerInstance.currentSensors[0].type !== SpaceObjectType.OBSERVER) {
      writeHtmlIfChanged(satSunDom, l('values.noEffect'));
      satSunDom.style.color = 'green';

      return;
    }

    // If we are in the sun exclusion zone, then say so
    if (sunTime?.sunriseStart.getTime() - now.getTime() < 0 && sunTime?.sunsetEnd.getTime() - now.getTime() > 0) {
      // Unless you are in sun exclusion
      writeHtmlIfChanged(satSunDom, l('values.sunExclusion'));
      satSunDom.style.color = 'red';

      return;
    }

    SatInfoBoxSensor.writeIlluminationStatus_(satSunDom, satInSun);
  }

  /** At night, tells the user whether the satellite is illuminated. */
  private static writeIlluminationStatus_(satSunDom: HTMLElement, satInSun: SunStatus): void {
    switch (satInSun) {
      case SunStatus.UMBRAL:
        writeHtmlIfChanged(satSunDom, l('values.noSunlight'));
        satSunDom.style.color = 'red';
        break;
      case SunStatus.PENUMBRAL:
        writeHtmlIfChanged(satSunDom, l('values.limitedSunlight'));
        satSunDom.style.color = 'orange';
        break;
      case SunStatus.SUN:
        writeHtmlIfChanged(satSunDom, l('values.directSunlight'));
        satSunDom.style.color = 'green';
        break;
      case SunStatus.UNKNOWN:
      default:
        writeHtmlIfChanged(satSunDom, l('values.unableToCalculate'));
        satSunDom.style.color = 'red';
        break;
    }
  }

  private updateSelectBox_(obj: BaseObject) {
    if (!SatInfoBoxSensor.isSelectBoxUpdatable_(obj)) {
      return;
    }

    try {
      const timeManagerInstance = keepTrackApi.getTimeManager();
      const sensorManagerInstance = getSensors();

      if (!SatInfoBoxSensor.updateCurrentTearr_(obj, timeManagerInstance)) {
        return;
      }

      this.updateSatelliteTearrData_(obj, sensorManagerInstance, timeManagerInstance);

      // Always update Sun status - hides the row when no sensor, computes when sensor active
      this.calculateSunStatus_(obj);

      this.updateNextPass_(obj, sensorManagerInstance, timeManagerInstance);
    } catch {
      errorManagerInstance.debug('Error updating satellite info!');
    }
  }

  private static isSelectBoxUpdatable_(obj: BaseObject): boolean {
    if (!isAppInitialized()) {
      return false;
    }

    if (!obj?.isSatellite() && !obj?.isMissile()) {
      return false;
    }

    // updateSelectBox can fire before SatInfoBox.uiManagerFinal_ injects the section.
    // EL.RANGE is created in createSensorSection_(), so its presence implies the section exists.
    return !!getEl(EL.RANGE, true);
  }

  /** Stores the TEARR for the object; false when a satellite is not in orbit (the user is told and the selection cleared). */
  private static updateCurrentTearr_(obj: BaseObject, timeManagerInstance: TimeView): boolean {
    if (obj instanceof Satellite) {
      if (SatInfoBoxSensor.rejectIfNotInOrbit_(obj, timeManagerInstance)) {
        return false;
      }

      const currentTearr = SatInfoBoxSensor.buildSatelliteTearr_(obj, timeManagerInstance);

      setCurrentTearr(currentTearr);
    } else if (obj instanceof OemSatellite) {
      const currentTearr = SatInfoBoxSensor.buildOemTearr_(obj, timeManagerInstance);

      setCurrentTearr(currentTearr);
    } else {
      // Is Missile
      // getMissileTEARR publishes the readout itself.
      missileManager.getMissileTEARR(obj as MissileObject);
    }

    return true;
  }

  /** True when a coordinate is absent, zero or NaN. */
  private static isUnusableCoordinate_(value: number | undefined): boolean {
    return !value || isNaN(value);
  }

  private static hasUnusablePosition_(obj: Satellite): boolean {
    return (
      SatInfoBoxSensor.isUnusableCoordinate_(obj.position?.x) || SatInfoBoxSensor.isUnusableCoordinate_(obj.position?.y) || SatInfoBoxSensor.isUnusableCoordinate_(obj.position?.z)
    );
  }

  /** Toasts and clears the selection when the satellite has no usable position and none can be computed. */
  private static rejectIfNotInOrbit_(obj: Satellite, timeManagerInstance: TimeView): boolean {
    if (!SatInfoBoxSensor.hasUnusablePosition_(obj)) {
      return false;
    }

    const newPosition = SatMath.getEci(obj, timeManagerInstance.simulationTimeObj).position as { x: number; y: number; z: number };

    if (!newPosition || (newPosition?.x === 0 && newPosition?.y === 0 && newPosition?.z === 0)) {
      keepTrackApi
        .getUiManager()
        .toast(l('values.notInOrbitToast').replace('{sccNum}', obj.sccNum).replace('{simTime}', timeManagerInstance.simulationTimeObj.toUTCString()), ToastMsgType.error, true);
      SatSelection.getInstance().select(-1);

      return true;
    }

    return false;
  }

  private static buildSatelliteTearr_(obj: Satellite, timeManagerInstance: TimeView): TearrData {
    const { rae, isInView, fovReason } = SatInfoBoxSensor.readSatelliteRae_(obj, timeManagerInstance);
    const lla = eci2lla(obj.position, keepTrackApi.getTimeManager().gmst);

    return SatInfoBoxSensor.toTearr_(obj, timeManagerInstance, rae, isInView, fovReason, lla);
  }

  private static buildOemTearr_(obj: OemSatellite, timeManagerInstance: TimeView): TearrData {
    const { rae, isInView, fovReason } = SatInfoBoxSensor.readOemRae_(obj, timeManagerInstance);
    const lla = obj.lla(timeManagerInstance.simulationTimeObj) ?? eci2lla(obj.position, keepTrackApi.getTimeManager().gmst);

    return SatInfoBoxSensor.toTearr_(obj, timeManagerInstance, rae, isInView, fovReason, lla);
  }

  private static toTearr_(
    obj: BaseObject,
    timeManagerInstance: TimeView,
    rae: RaeLike,
    isInView: boolean,
    fovReason: string | undefined,
    lla: Pick<TearrData, 'lat' | 'lon' | 'alt'>
  ): TearrData {
    return {
      time: timeManagerInstance.simulationTimeObj.toISOString(),
      az: rae.az,
      el: rae.el,
      rng: rae.rng,
      objName: obj.name,
      lat: lla.lat,
      lon: lla.lon,
      alt: lla.alt,
      inView: isInView,
      fovReason,
    };
  }

  private static readSatelliteRae_(obj: Satellite, timeManagerInstance: TimeView): { rae: RaeLike; isInView: boolean; fovReason: string | undefined } {
    if (getSensors().isSensorSelected()) {
      const sensor = getSensors().currentSensors[0];
      const rae = sensor.rae(obj, timeManagerInstance.simulationTimeObj);
      const isInView = sensor.isRaeInFov(rae.az, rae.el, rae.rng);

      return { rae, isInView, fovReason: isInView ? undefined : SatInfoBoxSensor.describeFovReason_(sensor, rae) };
    }

    return { rae: ZERO_RAE, isInView: false, fovReason: undefined };
  }

  private static readOemRae_(obj: OemSatellite, timeManagerInstance: TimeView): { rae: RaeLike; isInView: boolean; fovReason: string | undefined } {
    if (getSensors().isSensorSelected()) {
      const sensor = getSensors().currentSensors[0];

      // Use SpaceObject.rae() which properly interpolates the ephemeris at the exact time
      const raeResult = obj.rae(sensor, timeManagerInstance.simulationTimeObj);

      if (raeResult) {
        const isInView = sensor.isRaeInFov(raeResult.az, raeResult.el, raeResult.rng);

        return { rae: raeResult, isInView, fovReason: isInView ? undefined : SatInfoBoxSensor.describeFovReason_(sensor, raeResult) };
      }
    }

    return { rae: ZERO_RAE, isInView: false, fovReason: undefined };
  }

  /**
   * Next Pass is searched forward from the simulation clock. The search is heavy, so the result is
   * cached, but the cache must follow the sim clock: a time jump (backwards, or forwards past the
   * cached pass) has to trigger a new search or the row shows a pass computed for another time.
   */
  private updateNextPass_(obj: BaseObject, sensorManagerInstance: SensorView, timeManagerInstance: TimeView): void {
    const nextPassElement = getEl(EL.NEXT_PASS, true);

    if (!sensorManagerInstance.isSensorSelected()) {
      this.clearNextPassForNoSensor_(nextPassElement);

      return;
    }

    if (obj.isMissile()) {
      return;
    }

    const { satId, sensorName } = SatInfoBoxSensor.readNextPassKey_(obj, sensorManagerInstance);
    const simNowMs = timeManagerInstance.simulationTimeObj.getTime();
    const realNowMs = Date.now();
    const isInView = SatInfoBoxSensor.isInViewNow_(obj, sensorManagerInstance);

    if (SatInfoBoxSensor.shouldRecalcNextPass_(this.nextPassCache_, { satId, sensorName, simNowMs, realNowMs, isInView })) {
      this.scheduleNextPassSearch_(obj, satId, sensorName);
    }

    if (!nextPassElement) {
      return;
    }

    // While the first search for this object and sensor is still pending there is nothing correct to show yet.
    if (!this.isNextPassCacheFor_(satId, sensorName)) {
      writeHtmlIfChanged(nextPassElement, t7e('Common.loading'));

      return;
    }

    this.writeNextPassRow_(nextPassElement, isInView, simNowMs);
  }

  private clearNextPassForNoSensor_(nextPassElement: HTMLElement | null): void {
    this.nextPassCache_ = null;
    this.nextPassPending_ = null;
    if (nextPassElement) {
      writeHtmlIfChanged(nextPassElement, l('values.unavailable'));
    }
  }

  /** True while any selected sensor sees the object. The look angles on screen belong to the first sensor only. */
  private static isInViewNow_(obj: BaseObject, sensorManagerInstance: SensorView): boolean {
    if (getCurrentTearr()?.inView) {
      return true;
    }

    return sensorManagerInstance.currentSensors.length > 1 && keepTrackApi.getDotsManager().inViewData?.[Number(obj.id)] === 1;
  }

  /** The selected object id and the selected sensors a Next Pass result belongs to. */
  private static readNextPassKey_(obj: BaseObject, sensorManagerInstance: SensorView): { satId: number; sensorName: string } {
    return {
      satId: FocusTarget.getInstance().primaryId ?? obj.id,
      sensorName: SensorMath.selectionKey(sensorManagerInstance.currentSensors),
    };
  }

  /** True while a sensor is selected and the selected object and sensors still match the job. */
  private static isSelectionCurrent_(obj: BaseObject, sensorManagerInstance: SensorView, job: { satId: number; sensorName: string }): boolean {
    return (
      sensorManagerInstance.isSensorSelected() &&
      (FocusTarget.getInstance().primaryId ?? obj.id) === job.satId &&
      SensorMath.selectionKey(sensorManagerInstance.currentSensors) === job.sensorName
    );
  }

  private isNextPassCacheFor_(satId: number, sensorName: string): boolean {
    return this.nextPassCache_?.satId === satId && this.nextPassCache_.sensorName === sensorName;
  }

  /** Writes the cached Next Pass, or "in progress" when the cached rise time is already behind the clock and the object is in view. */
  private writeNextPassRow_(nextPassElement: HTMLElement, isInView: boolean, simNowMs: number): void {
    const cachedMs = this.nextPassCache_?.resultMs ?? null;

    writeHtmlIfChanged(nextPassElement, isInView && cachedMs !== null && cachedMs <= simNowMs ? t7e('plugins.LookAnglesPlugin.msgs.inProgress') : this.nextPassText_);
  }

  /**
   * The pass search takes tens of milliseconds, so it never runs inside the draw loop: it is queued for an idle period
   * and the row keeps its previous value (or "Loading…" for a new object) until it finishes.
   */
  private scheduleNextPassSearch_(obj: BaseObject, satId: number, sensorName: string): void {
    if (this.nextPassPending_?.satId === satId && this.nextPassPending_.sensorName === sensorName) {
      return;
    }

    const job = { satId, sensorName };

    this.nextPassPending_ = job;
    requestIdleWrite(() => this.runNextPassSearch_(job, obj));
  }

  /** The queued search: runs only while the job is the latest and the selection has not changed since. */
  private runNextPassSearch_(job: { satId: number; sensorName: string }, obj: BaseObject): void {
    if (this.nextPassPending_ !== job) {
      return;
    }
    this.nextPassPending_ = null;

    const { satId, sensorName } = job;
    const sensorManagerInstance = getSensors();

    if (!SatInfoBoxSensor.isSelectionCurrent_(obj, sensorManagerInstance, job)) {
      return;
    }

    const timeManagerInstance = keepTrackApi.getTimeManager();
    const nextPassText = this.calculateNextPassText_(obj, sensorManagerInstance);
    const parsedMs = SatInfoBoxSensor.parseNextPassTime_(nextPassText);
    const simNowMs = timeManagerInstance.simulationTimeObj.getTime();

    this.nextPassCache_ = { satId, sensorName, calcSimMs: simNowMs, calcRealMs: Date.now(), resultMs: parsedMs };
    this.nextPassText_ = parsedMs === null ? nextPassText : `${nextPassText} UTC`;

    const nextPassElement = getEl(EL.NEXT_PASS, true);

    if (nextPassElement) {
      this.writeNextPassRow_(nextPassElement, SatInfoBoxSensor.isInViewNow_(obj, sensorManagerInstance), simNowMs);
    }
  }

  /** Decides whether the cached Next Pass is stale for the current object, sensor and sim time. */
  static shouldRecalcNextPass_(cache: NextPassCache | null, now: { satId: number; sensorName: string; simNowMs: number; realNowMs: number; isInView: boolean }): boolean {
    if (cache?.satId !== now.satId || cache.sensorName !== now.sensorName) {
      return true;
    }

    if (now.realNowMs - cache.calcRealMs < NEXT_PASS_MIN_REAL_INTERVAL_MS) {
      return false;
    }

    if (SatInfoBoxSensor.isStaleResultThrottled_(cache, now)) {
      return false;
    }

    // The sim clock went backwards: an earlier pass may now be next.
    if (now.simNowMs < cache.calcSimMs - NEXT_PASS_BACKWARD_TOLERANCE_MS) {
      return true;
    }

    return SatInfoBoxSensor.isCachedPassExpired_(cache, now);
  }

  /**
   * The search itself answered with a start time at or before the clock it ran for; asking again every second
   * (the pass is "over" by the rule below) re-runs the same heavy search in the draw loop for the same answer.
   */
  private static isStaleResultThrottled_(cache: NextPassCache, now: { simNowMs: number; realNowMs: number }): boolean {
    const isResultAlreadyStale = cache.resultMs !== null && cache.resultMs <= cache.calcSimMs;

    return (
      isResultAlreadyStale &&
      now.simNowMs >= cache.calcSimMs - NEXT_PASS_BACKWARD_TOLERANCE_MS &&
      now.simNowMs - cache.calcSimMs < NEXT_PASS_STALE_RESULT_MAX_SIM_ADVANCE_MS &&
      now.realNowMs - cache.calcRealMs < NEXT_PASS_STALE_RESULT_REAL_INTERVAL_MS
    );
  }

  /** Whether the cached pass needs a new search because the clock moved on (no result, pass over, or long inside it). */
  private static isCachedPassExpired_(cache: NextPassCache, now: { simNowMs: number; isInView: boolean }): boolean {
    if (cache.resultMs === null) {
      return now.simNowMs - cache.calcSimMs > NEXT_PASS_NO_RESULT_REFRESH_MS;
    }

    if (now.simNowMs > cache.resultMs) {
      // Pass over (or jumped past it), or a long time inside one pass / a jump into a later pass.
      return !now.isInView || now.simNowMs - cache.resultMs > NEXT_PASS_IN_VIEW_REFRESH_MS;
    }

    return false;
  }

  /** Parses the UTC time `SensorMath.nextpass` returns; null for its non-time answers. */
  static parseNextPassTime_(text: string): number | null {
    const g = NEXT_PASS_TIME_PATTERN.exec(text)?.groups;

    if (!g) {
      return null;
    }

    return Date.UTC(Number(g.y), Number(g.mo) - 1, Number(g.d), Number(g.h), Number(g.mi), Number(g.s));
  }

  private calculateNextPassText_(obj: BaseObject, sensorManagerInstance: SensorView): string {
    if (obj instanceof OemSatellite) {
      return l('values.notApplicableOem');
    }

    const sat = obj as Satellite;

    if (sensorManagerInstance.currentSensors.every((s) => sat.perigee > Math.max(s.maxRng, s.maxRng2 ?? 0))) {
      return l('values.beyondMaxRange');
    }

    return SensorMath.nextpass(sat, [...sensorManagerInstance.currentSensors], 2, 5);
  }

  /** Fills the Reason row, or hides it when the object is in view. */
  private static setReasonRow_(text: string | null): void {
    const reasonEl = getEl(EL.REASON, true);

    if (!reasonEl?.parentElement) {
      return;
    }

    reasonEl.parentElement.style.display = text ? 'flex' : 'none';
    writeHtmlIfChanged(reasonEl, text ?? '-');
  }

  /** Human-readable version of the first FOV bound the look angle breaks. */
  static describeFovReason_(sensor: DetailedSensor, rae: { az: number; el: number; rng: number }): string {
    const reason = sensor.getFovRejectReason(rae.az as Degrees, rae.el as Degrees, rae.rng as Kilometers);

    if (!reason) {
      return l('values.outOfFov');
    }

    const deg = (v: number) => `${formatLocaleNumber(v, 1)}°`;
    const km = (v: number) => `${formatLocaleNumber(v, 0)} km`;
    const limited = FOV_LIMIT_REASONS.get(reason.kind);

    if (limited) {
      const format = limited.unit === 'km' ? km : deg;

      return t7e(limited.key as Parameters<typeof t7e>[0], { value: format(reason.value), limit: format(reason.limit) });
    }

    if (reason.kind === 'azimuth') {
      return t7e('plugins.SatInfoBoxSensor.values.reasonAzimuth' as Parameters<typeof t7e>[0], {
        value: deg(reason.value),
        min: deg(reason.limit),
        max: deg(reason.limit2 ?? reason.limit),
      });
    }

    return l('values.reasonCone');
  }

  /**
   * Asks the registered providers for extra reasons and, when there are any, regroups the row by category.
   * When the object is inside the sensor limits only the providers' lines are shown (the row stays hidden if there are none).
   */
  private static appendReasonExtras_(inFov: boolean): void {
    if (SatInfoBoxSensor.reasonProviders_.length === 0) {
      return;
    }

    const reasonEl = getEl(EL.REASON, true);
    const sensor = getSensors().currentSensors[0];
    const obj = SatSelection.getInstance().primarySatObj;

    if (!reasonEl || !sensor || !obj) {
      return;
    }

    const time = keepTrackApi.getTimeManager().simulationTimeObj;
    const lines = SatInfoBoxSensor.collectReasonLines_({ sensor, obj, time });

    if (lines.length === 0 || (inFov && !lines.some((x) => x.category === 'sensor'))) {
      return;
    }

    SatInfoBoxSensor.setReasonRow_(SatInfoBoxSensor.groupReasonLines_(inFov, reasonEl.innerHTML, lines));
  }

  /** The Reason row markup regrouped by category: kinematic first, then the sensor lines when there are any. */
  private static groupReasonLines_(inFov: boolean, currentReasonHtml: string, lines: FovReasonLine[]): string {
    const kinematic = inFov ? [l('values.kinematicOk')] : [currentReasonHtml, ...lines.filter((x) => x.category === 'kinematic').map((x) => x.text)];
    const sensorLines = lines.filter((x) => x.category === 'sensor').map((x) => x.text);
    const parts = [`<b>${l('values.categoryKinematic')}:</b> ${kinematic.join('; ')}`];

    if (sensorLines.length > 0) {
      parts.push(`<b>${l('values.categorySensor')}:</b> ${sensorLines.join('; ')}`);
    }

    return parts.join('<br>');
  }

  /** Every registered provider's lines; a provider that throws is logged and skipped. */
  private static collectReasonLines_(context: FovReasonContext): FovReasonLine[] {
    const lines: FovReasonLine[] = [];

    for (const provider of SatInfoBoxSensor.reasonProviders_) {
      try {
        lines.push(...provider(context));
      } catch (e) {
        errorManagerInstance.debug(String(e));
      }
    }

    return lines;
  }

  private updateSatelliteTearrData_(obj: BaseObject, sensorManagerInstance: SensorView, timeManagerInstance: TimeView) {
    const elements: SensorInfoElements = {
      az: getEl('sat-azimuth'),
      el: getEl('sat-elevation'),
      rng: getEl('sat-range'),
      ra: getEl('sat-ra'),
      dec: getEl('sat-dec'),
      vmag: getEl('sat-vmag'),
      beamwidth: getEl('sat-beamwidth'),
      maxTmx: getEl('sat-maxTmx'),
    };

    if (getCurrentTearr()?.inView) {
      this.updateSatTearrInFov_(elements, obj, sensorManagerInstance, timeManagerInstance);
    } else {
      this.updateSatTearrOutFov_(elements, sensorManagerInstance);
    }
    SatInfoBoxSensor.updateOtherSensors_(obj, sensorManagerInstance, timeManagerInstance);
  }

  /** Text lines for the sensors after the first: "name: az / el / range (in view)". Empty with one sensor. */
  static formatOtherSensorLines(tearrs: { objName?: string; az: number; el: number; rng: number; inView: boolean }[]): string[] {
    return tearrs.slice(1).map((t) => `${t.objName ?? ''}: ${t.az.toFixed(1)}° / ${t.el.toFixed(1)}° / ${t.rng.toFixed(0)} km${t.inView ? '' : ` (${l('values.outOfFov')})`}`);
  }

  /** Per-sensor look angles for an OEM object, interpolated from its ephemeris at the given time. */
  private static getOemTearrAll_(
    obj: OemSatellite,
    sensors: readonly DetailedSensor[],
    simTime: Date
  ): { objName: string; az: number | null; el: number | null; rng: number | null; inView: boolean }[] {
    return sensors.map((sensor) => {
      const raw = obj.rae(sensor, simTime);
      const rae = raw ? { az: raw.az ?? 0, el: raw.el ?? 0, rng: raw.rng ?? 0 } : ZERO_RAE;

      return {
        objName: sensor.objName,
        az: rae.az as number,
        el: rae.el as number,
        rng: rae.rng as number,
        inView: !!raw && sensor.isRaeInFov(rae.az as Degrees, rae.el as Degrees, rae.rng as Kilometers),
      };
    });
  }

  /** With several sensors selected, list the look angles from every sensor after the first (the first fills the rows above). */
  private static updateOtherSensors_(obj: BaseObject, sensorManagerInstance: SensorView, timeManagerInstance: TimeView): void {
    const container = getEl(EL.OTHER_SENSORS, true);

    if (!container) {
      return;
    }
    const sensors = sensorManagerInstance.currentSensors;

    if (!(obj instanceof Satellite || obj instanceof OemSatellite) || !sensors || sensors.length < 2) {
      container.style.display = 'none';

      return;
    }
    const simTime = timeManagerInstance.simulationTimeObj;
    const tearrs = obj instanceof OemSatellite ? SatInfoBoxSensor.getOemTearrAll_(obj, sensors, simTime) : SensorMath.getTearrAll(obj, [...sensors], simTime);
    const lines = SatInfoBoxSensor.formatOtherSensorLines(tearrs as never);

    container.style.display = 'flex';
    writeHtmlIfChanged(container, lines.map((line) => `<div class="sat-info-value">${escapeHtml(line)}</div>`).join(''));
  }

  private updateSatTearrOutFov_(elements: SensorInfoElements, sensorManagerInstance: SensorView) {
    const tearr = getCurrentTearr();

    if (elements.vmag) {
      writeHtmlIfChanged(elements.vmag, '-');
    }

    /*
     * The look angles are still meaningful outside the FOV (they are what the
     * reason row compares against the sensor limits), so show them instead of
     * hiding them behind a tooltip.
     */
    SatInfoBoxSensor.writeLookAngles_(elements, tearr, true);

    SatInfoBoxSensor.setReasonRow_(tearr.fovReason ?? l('values.outOfFov'));
    SatInfoBoxSensor.appendReasonExtras_(false);

    if (elements.ra) {
      writeHtmlIfChanged(elements.ra, '-');
    }
    if (elements.dec) {
      writeHtmlIfChanged(elements.dec, '-');
    }

    const beamwidthString = SatInfoBoxSensor.outOfFovBeamwidthText_(sensorManagerInstance);

    if (elements.beamwidth) {
      writeHtmlIfChanged(elements.beamwidth, '-');
    }
    if (elements.beamwidth) {
      writeTitleIfChanged(elements.beamwidth, beamwidthString);
    }
    if (elements.maxTmx) {
      writeHtmlIfChanged(elements.maxTmx, '-');
    }
  }

  private static outOfFovBeamwidthText_(sensorManagerInstance: SensorView): string {
    if (sensorManagerInstance.currentSensors[0] instanceof RfSensor) {
      return sensorManagerInstance.currentSensors[0]?.beamwidth ? `${sensorManagerInstance.currentSensors[0].beamwidth}°` : l('values.unknown');
    }

    return l('values.unknown');
  }

  /** Azimuth, elevation and range rows ("unknown" for a zero or missing value); out of FOV their tooltips are cleared too. */
  private static writeLookAngles_(elements: SensorInfoElements, tearr: { az: number; el: number; rng: number }, isClearTitles: boolean): void {
    const rows: [HTMLElement | null, number, number, string][] = [
      [elements.az, tearr.az, 0, '°'],
      [elements.el, tearr.el, 1, '°'],
      [elements.rng, tearr.rng, 2, ' km'],
    ];

    for (const [element, value, digits, suffix] of rows) {
      if (element) {
        writeHtmlIfChanged(element, value ? `${formatLocaleNumber(value, digits)}${suffix}` : l('values.unknown'));
        if (isClearTitles) {
          writeTitleIfChanged(element, '');
        }
      }
    }
  }

  /**
   * Topocentric RA/Dec of `obj` seen from `sensor`, both evaluated at the simulation time `simTime`
   * (never the wall clock). Both state vectors are J2000 (TEME/ITRF rotated with precession and
   * nutation), so the result is referred to the J2000 mean equator and equinox. It is the geometric
   * direction: no refraction, aberration or light-time correction.
   */
  static computeTopocentricRaDec_(obj: Satellite | OemSatellite, sensor: DetailedSensor, simTime: Date): { ra: number; dec: number } {
    const raDec = RadecTopocentric.fromStateVector(obj.toJ2000(simTime), sensor.toJ2000(simTime));
    const ra = ((raDec.rightAscensionDegrees % 360) + 360) % 360;

    return { ra, dec: raDec.declinationDegrees };
  }

  /**
   * Same intrinsic (standard) magnitude the Object Data card's Apparent Mag uses: the catalog value
   * when present, otherwise the preset/physics estimate. Without this the Vis Mag fell back to a
   * flat 8.0 for objects with no catalog vmag and disagreed with Apparent Mag by several magnitudes.
   */
  static intrinsicMagOverride_(sat: Satellite): number | undefined {
    if (typeof sat.vmag === 'number' && !Number.isNaN(sat.vmag)) {
      return undefined;
    }

    return estimateStdMag(sat) ?? undefined;
  }

  private static updateRaDec_(elements: { ra: HTMLElement | null; dec: HTMLElement | null }, obj: BaseObject, sensor: DetailedSensor, simTime: Date): void {
    let raText = l('values.notApplicable');
    let decText = l('values.notApplicable');

    if (obj instanceof Satellite || obj instanceof OemSatellite) {
      try {
        const { ra, dec } = SatInfoBoxSensor.computeTopocentricRaDec_(obj, sensor, simTime);

        raText = `${formatLocaleNumber(ra, 4)}°`;
        decText = `${formatLocaleNumber(dec, 4)}°`;
      } catch {
        raText = l('values.unableToCalculate');
        decText = raText;
      }
    }

    if (elements.ra) {
      writeHtmlIfChanged(elements.ra, raText);
    }
    if (elements.dec) {
      writeHtmlIfChanged(elements.dec, decText);
    }
  }

  private updateSatTearrInFov_(elements: SensorInfoElements, obj: BaseObject, sensorManagerInstance: SensorView, timeManagerInstance: TimeView) {
    SatInfoBoxSensor.setReasonRow_(null);

    SatInfoBoxSensor.appendReasonExtras_(true);

    SatInfoBoxSensor.writeLookAngles_(elements, getCurrentTearr(), false);

    SatInfoBoxSensor.updateRaDec_(elements, obj, sensorManagerInstance.currentSensors[0], timeManagerInstance.simulationTimeObj);

    const sun = keepTrackApi.getScene().sun;

    if (elements.vmag) {
      SatInfoBoxSensor.writeVisMag_(elements.vmag, obj, sensorManagerInstance, timeManagerInstance, sun);
    }
    const beamwidthString = SatInfoBoxSensor.inFovBeamwidthText_(sensorManagerInstance);

    if (elements.beamwidth) {
      writeHtmlIfChanged(elements.beamwidth, beamwidthString);
    }
    if (elements.maxTmx) {
      const currentRange = getCurrentTearr()?.rng;
      // Time for RF to hit target and bounce back

      writeHtmlIfChanged(elements.maxTmx, currentRange ? `${formatLocaleNumber((currentRange / cKmPerMs) * 2, 2)} ms` : l('values.unknown'));
    }
  }

  private static writeVisMag_(vmagEl: HTMLElement, obj: BaseObject, sensorManagerInstance: SensorView, timeManagerInstance: TimeView, sun: SunView): void {
    if (obj.isMissile() || obj instanceof OemSatellite) {
      writeHtmlIfChanged(vmagEl, l('values.notApplicable'));

      return;
    }

    const sat = obj as Satellite;

    const reading = SensorMath.getVisMagReading(
      sat,
      sensorManagerInstance.currentSensors[0],
      timeManagerInstance.simulationTimeObj,
      sun,
      SatInfoBoxSensor.intrinsicMagOverride_(sat)
    );

    writeHtmlIfChanged(
      vmagEl,
      reading.kind === 'notSunlit' ? l('values.notSunlit') : `${formatLocaleNumber(reading.value, 2)}${reading.assumed ? ` ${l('values.assumedSuffix')}` : ''}`
    );
  }

  /** The RF beam footprint at the current range, or "unknown" for a non-RF sensor or a missing beamwidth or range. */
  private static inFovBeamwidthText_(sensorManagerInstance: SensorView): string {
    if (sensorManagerInstance.currentSensors[0] instanceof RfSensor) {
      const currentRange = getCurrentTearr()?.rng;

      return sensorManagerInstance.currentSensors[0].beamwidth && currentRange
        ? `${formatLocaleNumber(currentRange * Math.sin(DEG2RAD * sensorManagerInstance.currentSensors[0].beamwidth), 2)} km`
        : l('values.unknown');
    }

    return l('values.unknown');
  }
}

declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    SatInfoBoxSensor: SatInfoBoxSensor;
  }
}
