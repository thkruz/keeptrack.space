import { SatPassTimes } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { sunTeme } from '@app/engine/math/sun-teme';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import {
  BaseObject,
  calcGmst,
  DEG2RAD,
  Degrees,
  earthGravityParam,
  ecefRad2rae,
  eci2ecef,
  eci2lla,
  Kilometers,
  KilometersPerSecond,
  linearDistance,
  llaRad2eci,
  MINUTES_PER_DAY,
  relativeVelocity,
  Satellite,
  SatelliteRecord,
  Sensor,
  Sgp4,
  SpaceObjectType,
  StateVectorSgp4,
  TAU,
  TemeVec3,
} from '@ootk/src/main';
import { SatMath, SunStatus } from '../../engine/math/sat-math';
import { DetailedSensor } from '../../engine/sensors/DetailedSensor';
import { dateFormat } from '../../engine/utils/dateFormat';
import { refinePassEdgeMs } from './pass-edge';
import { refinePeakMs } from './pass-peak';
import { planPassSearch, secondsUntilPossibleView, visibilityReach } from './pass-skip';

export enum TearrType {
  RISE,
  SET,
  MAX_EL,
  RISE_AND_MAX_EL,
  MAX_EL_AND_SET,
  UNKNOWN,
}

export type TearrData = {
  objName?: string;
  rng: Kilometers | null;
  az: Degrees | null;
  el: Degrees | null;
  time: string;
  type?: TearrType;
  inView?: boolean;
  /** Translated explanation when `inView` is false (geometry only). */
  fovReason?: string;
  /** Rise/set rows only: true when the horizon mask, not minEl, produced this edge. */
  maskLimited?: boolean;
  alt?: Kilometers;
  lat?: Degrees;
  lon?: Degrees;
  visible?: boolean;
  /** Satellite outside Earth's umbra at this row's time; null when unknown. */
  sunlit?: boolean | null;
  /** In view, sunlit and site dark. Only set for optical or observer sensors. */
  opticalVisible?: boolean;
};

export class SensorMath {
  /** True when the out-of-view sample next to a pass edge is hidden by the horizon mask rather than minEl. */
  private static isMaskEdge_(sensor: DetailedSensor, rae: { az: Degrees | null; el: Degrees | null }): boolean {
    if (rae.az === null || rae.el === null || typeof sensor.isMaskBlocked !== 'function') {
      return false;
    }

    return sensor.isMaskBlocked(rae.az, rae.el);
  }

  /**
   * The pass edge between an out-of-view epoch and an in-view epoch, on the whole UTC second shared by
   * every pass view (see pass-edge.ts), with the look angles at that second.
   */
  private static refineEdge_(satrec: SatelliteRecord, sensor: DetailedSensor, outMs: number, inMs: number): { date: Date; aer: ReturnType<typeof SatMath.getRae> } {
    const edgeMs = refinePassEdgeMs((epochMs) => SatMath.checkIsInView(sensor, SatMath.getRae(new Date(epochMs), satrec, sensor)), outMs, inMs);
    const date = new Date(edgeMs);

    return { date, aer: SatMath.getRae(date, satrec, sensor) };
  }

  /**
   * @deprecated - Use computeTearr from @keeptrack/plugin-api/analysis. Removed in v15
   */
  static getTearData(now: Date, satrec: SatelliteRecord, sensors: DetailedSensor[], isRiseSetLookangles = false, isMaxElFound = false): TearrData {
    return SensorMath.getTearDataForSensor_(now, satrec, sensors[0], isRiseSetLookangles, isMaxElFound);
  }

  /**
   * TEARR for every sensor, in the order given. `isMaxElFound` is tracked per sensor, so pass an array
   * (one flag per sensor) or a single boolean applied to all.
   */
  static getTearDataAll(now: Date, satrec: SatelliteRecord, sensors: DetailedSensor[], isRiseSetLookangles = false, isMaxElFound: boolean | boolean[] = false): TearrData[] {
    return sensors.map((sensor, idx) =>
      SensorMath.getTearDataForSensor_(now, satrec, sensor, isRiseSetLookangles, Array.isArray(isMaxElFound) ? (isMaxElFound[idx] ?? false) : isMaxElFound)
    );
  }

  private static getTearDataForSensor_(now: Date, satrec: SatelliteRecord, sensor: DetailedSensor, isRiseSetLookangles: boolean, isMaxElFound: boolean): TearrData {
    const aer = SatMath.getRae(now, satrec, sensor);
    const isInFOV = SatMath.checkIsInView(sensor, aer);

    if (aer.az && aer.el && aer.rng && isInFOV) {
      if (isRiseSetLookangles) {
        return SensorMath.getRiseSetTearData_(now, satrec, sensor, aer, isInFOV, isMaxElFound);
      }

      // If not rise set look angles just return all the data
      return {
        time: dateFormat(now, 'isoDateTime', true),
        rng: aer.rng,
        az: aer.az,
        el: aer.el,
        inView: isInFOV,
        objName: sensor.objName,
      };
    }

    // If not in FOV return no time to filter out
    return {
      time: '',
      rng: aer.rng,
      az: aer.az,
      el: aer.el,
      inView: isInFOV,
      objName: sensor.objName,
    };
  }

  private static getRiseSetTearData_(
    now: Date,
    satrec: SatelliteRecord,
    sensor: DetailedSensor,
    aer: ReturnType<typeof SatMath.getRae>,
    isInFOV: boolean,
    isMaxElFound: boolean
  ): TearrData {
    // Previous Pass to Calculate first line of coverage
    const now1 = new Date();

    now1.setTime(Number(now) - 1000);
    const aerPrevious = SatMath.getRae(now1, satrec, sensor);
    const isInFOVPrevious = SatMath.checkIsInView(sensor, aerPrevious);
    const { isRise, isRiseMasked } = SensorMath.getRiseFlags_(sensor, aerPrevious, isInFOVPrevious);

    // Next Pass to Calculate Last line of coverage
    now1.setTime(Number(now) + 1000);
    const aerNext = SatMath.getRae(now1, satrec, sensor);
    const isInFOVNext = SatMath.checkIsInView(sensor, aerNext);

    // Rise and set edges are refined to the whole second shared with Best Passes and Next Pass.
    const rise = isRise ? SensorMath.refineEdge_(satrec, sensor, Number(now) - 1000, Number(now)) : null;

    // if elevation is going down then it is a peak
    if (!isMaxElFound && aerNext.el && aerNext.el < aer.el!) {
      return SensorMath.getMaxElTearData_(now, satrec, sensor, aer, isInFOV, rise, isRise, isRiseMasked);
    } else if (isRise && rise) {
      return {
        time: dateFormat(rise.date, 'isoDateTime', true),
        rng: rise.aer.rng,
        az: rise.aer.az,
        el: rise.aer.el,
        type: TearrType.RISE,
        inView: isInFOV,
        objName: sensor.objName,
        maskLimited: isRiseMasked,
      };
    }

    // Is in FOV and Wont Be Next Time so Last Line of Coverage
    if (!isInFOVNext) {
      const set = SensorMath.refineEdge_(satrec, sensor, Number(now) + 1000, Number(now));

      return {
        time: dateFormat(set.date, 'isoDateTime', true),
        rng: set.aer.rng,
        az: set.aer.az,
        el: set.aer.el,
        type: !isMaxElFound ? TearrType.MAX_EL_AND_SET : TearrType.SET,
        inView: isInFOV,
        objName: sensor.objName,
        maskLimited: SensorMath.isMaskEdge_(sensor, aerNext),
      };
    }

    return {
      time: '',
      rng: null,
      az: null,
      el: null,
      inView: isInFOV,
      objName: sensor.objName,
    };
  }

  /** Is in FOV and Wasn't Last Time so First Line of Coverage. */
  private static getRiseFlags_(sensor: DetailedSensor, aerPrevious: ReturnType<typeof SatMath.getRae>, isInFOVPrevious: boolean): { isRise: boolean; isRiseMasked: boolean } {
    if (!isInFOVPrevious) {
      return { isRise: true, isRiseMasked: SensorMath.isMaskEdge_(sensor, aerPrevious) };
    }

    return { isRise: false, isRiseMasked: false };
  }

  private static getMaxElTearData_(
    now: Date,
    satrec: SatelliteRecord,
    sensor: DetailedSensor,
    aer: ReturnType<typeof SatMath.getRae>,
    isInFOV: boolean,
    rise: { date: Date; aer: ReturnType<typeof SatMath.getRae> } | null,
    isRise: boolean,
    isRiseMasked: boolean
  ): TearrData {
    // The sample at `now` sits on the simulation clock's phase; the peak is the whole second of highest elevation
    // within one step either side (shared with the pass card and the reports, pass-peak.ts), so it does not move with sim time.
    const peak = rise ? null : refinePeakMs((ms) => SatMath.getRae(new Date(ms), satrec, sensor, true).el, Number(now), 1000);
    const peakAer = peak ? SatMath.getRae(new Date(peak.ms), satrec, sensor, true) : aer;
    const edge = rise ?? { date: peak ? new Date(peak.ms) : now, aer: peakAer };

    return {
      time: dateFormat(edge.date, 'isoDateTime', true),
      rng: edge.aer.rng,
      az: edge.aer.az,
      el: edge.aer.el,
      type: isRise ? TearrType.RISE_AND_MAX_EL : TearrType.MAX_EL,
      inView: isInFOV,
      objName: sensor.objName,
      maskLimited: isRiseMasked,
    };
  }

  /**
   * @deprecated - Use computeTearr from @keeptrack/plugin-api/analysis. Removed in v15
   */
  static getTearr(sat: Satellite, sensors: DetailedSensor[], propTime?: Date): TearrData {
    const [first] = ServiceLocator.getSensorManager().verifySensors(sensors);

    return first ? SensorMath.getTearrForSensor_(sat, first, propTime) : (undefined as unknown as TearrData);
  }

  /** TEARR (position plus look angles) from every selected sensor, in order. Always at least one entry. */
  static getTearrAll(sat: Satellite, sensors: DetailedSensor[], propTime?: Date): TearrData[] {
    const sensorManagerInstance = ServiceLocator.getSensorManager();
    const verified = sensorManagerInstance.verifySensors(sensors);

    return verified.map((sensor) => SensorMath.getTearrForSensor_(sat, sensor, propTime));
  }

  private static getTearrForSensor_(sat: Satellite, sensor: DetailedSensor, propTime?: Date): TearrData {
    const timeManagerInstance = ServiceLocator.getTimeManager();

    const tearr = <TearrData>{ objName: sensor.objName }; // Most current TEARR data that is set in satellite object and returned.

    // Set default timing settings. These will be changed to find look angles at different times in future.
    const now = typeof propTime !== 'undefined' ? propTime : timeManagerInstance.simulationTimeObj;
    const { m, gmst } = SatMath.calculateTimeVariables(now, sat.satrec);
    const positionEci = <TemeVec3>Sgp4.propagate(sat.satrec, m!).position;

    if (!positionEci) {
      errorManagerInstance.debug(`No ECI position for ${sat.satrec.satnum} at ${Number.isNaN(now.getTime()) ? 'invalid time' : now.toISOString()}`);
      tearr.alt = <Kilometers>0;
      tearr.lon = <Degrees>0;
      tearr.lat = <Degrees>0;
      tearr.az = <Degrees>0;
      tearr.el = <Degrees>0;
      tearr.rng = <Kilometers>0;
      tearr.inView = false;

      return tearr;
    }

    try {
      const gpos = eci2lla(positionEci, gmst);

      tearr.alt = gpos.alt;
      tearr.lon = gpos.lon;
      tearr.lat = gpos.lat;
      const positionEcf = eci2ecef(positionEci, gmst);
      const lookAngles = ecefRad2rae(sensor.llaRad(), positionEcf);

      tearr.az = lookAngles.az;
      tearr.el = lookAngles.el;
      tearr.rng = lookAngles.rng;
    } catch /* istanbul ignore next */ {
      tearr.alt = <Kilometers>0;
      tearr.lon = <Degrees>0;
      tearr.lat = <Degrees>0;
      tearr.az = <Degrees>0;
      tearr.el = <Degrees>0;
      tearr.rng = <Kilometers>0;
    }

    tearr.inView = SatMath.checkIsInView(sensor, {
      az: tearr.az,
      el: tearr.el,
      rng: tearr.rng,
    });

    return tearr;
  }

  /** Calculate if same beam. */
  private static getSameBeamString_(distanceApart: string): string {
    let sameBeamStr = '';

    try {
      if (SensorMath.isWithinOneBeam_(distanceApart)) {
        sameBeamStr = ` (${t7e('sensorMath.withinOneBeam')})`;
      }
    } catch {
      // Intentionally Blank
    }

    return sameBeamStr;
  }

  private static isWithinOneBeam_(distanceApart: string): boolean {
    const sensorManagerInstance = ServiceLocator.getSensorManager();

    if (!sensorManagerInstance.currentTEARR?.inView) {
      return false;
    }
    const firstSensor = sensorManagerInstance.currentSensors[0];

    if (
      firstSensor instanceof Sensor &&
      firstSensor.beamwidth &&
      Number.parseFloat(distanceApart) < sensorManagerInstance.currentTEARR.rng! * Math.sin(DEG2RAD * firstSensor.beamwidth)
    ) {
      return sensorManagerInstance.currentTEARR.rng! < sensorManagerInstance.currentSensors[0].maxRng && sensorManagerInstance.currentTEARR.rng! > 0;
    }

    return false;
  }

  static distanceString(hoverSat: BaseObject, secondaryObj?: DetailedSensor | Satellite): string {
    // Sanity Check
    if (!hoverSat || !secondaryObj) {
      return '';
    }

    /*
     * Get Objects
     * const catalogManagerInstance = ServiceLocator.getCatalogManager();
     * hoverSat = catalogManagerInstance.getObject(hoverSat.id);
     * selectedSat = catalogManagerInstance.getObject(selectedSat.id);
     */

    if (secondaryObj.type === SpaceObjectType.STAR || hoverSat.type === SpaceObjectType.STAR) {
      return '';
    }

    // Calculate Distance - need to check if objects have position property
    const hoverPos = 'position' in hoverSat ? (hoverSat as { position: TemeVec3 }).position : null;
    const secondaryPos = 'position' in secondaryObj ? (secondaryObj as { position: TemeVec3 }).position : null;

    if (!hoverPos || !secondaryPos) {
      return '';
    }

    const distanceApart = linearDistance(hoverPos, secondaryPos).toFixed(2);

    const sameBeamStr = SensorMath.getSameBeamString_(distanceApart);

    return `<br />${t7e('sensorMath.range').replace('{km}', distanceApart)}${sameBeamStr}`;
  }

  static velocityString(hoverSat: BaseObject, secondaryObj?: DetailedSensor | Satellite): string {
    // Sanity Check
    if (!hoverSat || !secondaryObj) {
      return '';
    }

    if (secondaryObj.type === SpaceObjectType.STAR || hoverSat.type === SpaceObjectType.STAR) {
      return '';
    }

    // Calculate Velocities - need to check if objects have velocity property
    const hoverVel = 'velocity' in hoverSat ? (hoverSat as { velocity: TemeVec3<KilometersPerSecond> }).velocity : null;
    const secondaryVel = 'velocity' in secondaryObj ? (secondaryObj as { velocity: TemeVec3<KilometersPerSecond> }).velocity : null;

    if (!hoverVel || !secondaryVel) {
      return '';
    }

    const velApart = relativeVelocity(hoverVel, secondaryVel).toFixed(3);

    return `<br />${t7e('sensorMath.relativeVelocity').replace('{kms}', velApart)}`;
  }

  /**
   * Retained for API compatibility. The previous body searched for the smallest sun-to-satellite distance while
   * the satellite was in a sensor's field of view but never stored or returned the result, so it only burned CPU.
   * It returns nothing; callers (none in the repo) get undefined as before.
   */
  static getSunTimes(sat: Satellite, _sensors?: DetailedSensor[], _searchLength = 2, _interval = 30) {
    if (!sat.satrec) {
      errorManagerInstance.debug('No satellite record');
    }
  }

  /**
   * A coarse search finds the first sample inside the field of view; the pass actually began somewhere in the
   * step before it. Returns that start on the whole second shared with Look Angles and Best Passes. A first
   * sample already in view is returned as is (the pass is under way).
   */
  private static refineRise_(sat: Satellite, sensor: DetailedSensor, firstInView: Date, stepSec: number): Date {
    const inMs = firstInView.getTime();
    // Never reach back before the search start: a pass already under way at the start reports the start
    const outMs = Math.max(inMs - stepSec * 1000, ServiceLocator.getTimeManager().getOffsetTimeObj(0).getTime());

    if (outMs >= inMs) {
      return firstInView;
    }
    const isInView = (epochMs: number) => SatMath.checkIsInView(sensor, SatMath.getRae(new Date(epochMs), sat.satrec, sensor, true));

    if (isInView(outMs)) {
      return firstInView;
    }

    return new Date(refinePassEdgeMs(isInView, outMs, inMs));
  }

  /**
   * Text that changes when a sensor is added, removed or given other limits, to tell whether results found for one
   * selection still hold. Covers everything that decides whether a sensor sees an object.
   */
  static selectionKey(sensors: readonly DetailedSensor[]): string {
    return JSON.stringify(
      sensors.map((s) => [
        [s.objName ?? s.name, s.id, s.type, s.lat, s.lon, s.alt],
        [s.minAz, s.maxAz, s.minEl, s.maxEl, s.minRng, s.maxRng],
        [s.minAz2, s.maxAz2, s.minEl2, s.maxEl2, s.minRng2, s.maxRng2],
        [s.fovParams, s.elevationMasks, s.interpolateMask],
      ])
    );
  }

  static nextNpasses(sat: Satellite, sensors: DetailedSensor[], searchLength: number, interval: number, numPasses: number): Date[] {
    const [first] = ServiceLocator.getSensorManager().verifySensors(sensors);

    return first ? SensorMath.nextNpassesForSensor_(sat, first, searchLength, interval, numPasses) : [];
  }

  /** Next N pass start times for every sensor, in the order given. Always at least one entry. */
  static nextNpassesAll(sat: Satellite, sensors: DetailedSensor[], searchLength: number, interval: number, numPasses: number): Date[][] {
    const verified = ServiceLocator.getSensorManager().verifySensors(sensors);

    return verified.map((sensor) => SensorMath.nextNpassesForSensor_(sat, sensor, searchLength, interval, numPasses));
  }

  /** How far a pass search may jump ahead while the satellite is out of view, see pass-skip.ts. */
  static secondsUntilPossibleView(rae: { rng: Kilometers; el: Degrees }, sensor: DetailedSensor, orbit: { semiMajorAxis: number; eccentricity: number }): number {
    return secondsUntilPossibleView(rae, sensor, visibilityReach(orbit, sensor));
  }

  /**
   * Plans a pass search over one sensor: seconds between samples, and the whole steps to skip after a sample out of
   * view. A thin fan (isFan) is crossed in seconds, sometimes twice in one overflight, so it is sampled about once a
   * second while the satellite can reach it. Pass null for an object without an orbit (an ephemeris).
   */
  static planPassSearch(
    satrec: SatelliteRecord | null,
    sensor: DetailedSensor,
    intervalSec: number
  ): { step: number; isFan: boolean; skipAfter: (rae: { az?: number | null; el?: number | null; rng?: number | null }) => number } {
    return planPassSearch(satrec, sensor, intervalSec);
  }

  private static nextNpassesForSensor_(sat: Satellite, sensor: DetailedSensor, searchLength: number, interval: number, numPasses: number): Date[] {
    const timeManagerInstance = ServiceLocator.getTimeManager();

    // If length and interval not set try to use defaults
    searchLength = searchLength || 2;
    interval = interval || 30;
    numPasses = numPasses || 1;

    const passTimesArray = [] as Date[]; // Array of pass times in UTC
    let offset = 0;
    let isInListedPass = false;

    const orbitalPeriod = MINUTES_PER_DAY / ((sat.satrec.no * MINUTES_PER_DAY) / TAU); // Seconds in a day divided by mean motion
    const meanMotion = sat.satrec.no / 60; // rad/s
    const orbit = { semiMajorAxis: Math.cbrt(earthGravityParam / (meanMotion * meanMotion)), eccentricity: sat.satrec.ecco };
    const search = planPassSearch(sat.satrec, sensor, interval);

    interval = search.step;

    for (let i = 0; i < searchLength * 24 * 60 * 60; i += interval) {
      /*
       * 5second Looks
       * Only pass a maximum of N passes
       */
      if (passTimesArray.length >= numPasses) {
        return passTimesArray;
      }

      offset = i * 1000; // Offset in seconds (msec * 1000)
      const now = timeManagerInstance.getOffsetTimeObj(offset);
      const aer = SatMath.getRae(now, sat.satrec, sensor, true);

      const isInFOV = SatMath.checkIsInView(sensor, aer);

      if (isInFOV && !isInListedPass) {
        passTimesArray.push(SensorMath.refineRise_(sat, sensor, now, interval));
        if (sensor.fovParams) {
          // One overflight can cross a thin fan, or a second fan of the same radar, again minutes later
          isInListedPass = true;
        } else {
          // Jump 3/4th to the next orbit
          i += orbitalPeriod * 60 * 0.75; // NOSONAR
        }
      } else if (!isInFOV) {
        isInListedPass = false;
        // Whole steps, so that the samples stay on the same grid
        i += search.isFan ? search.skipAfter(aer) : Math.floor(SensorMath.secondsUntilPossibleView(aer as { rng: Kilometers; el: Degrees }, sensor, orbit) / interval) * interval;
      }
    }

    return passTimesArray;
  }

  static nextpass(sat: Satellite, sensors?: DetailedSensor[], searchLength?: number, interval?: number) {
    const timeManagerInstance = ServiceLocator.getTimeManager();
    const sensorManagerInstance = ServiceLocator.getSensorManager();

    sensors = sensorManagerInstance.verifySensors(sensors);
    // Loop through sensors looking for in view times
    const inViewTime = [] as Date[];
    // If length and interval not set try to use defaults

    searchLength ??= 2;
    interval ??= 30;

    for (const sensor of sensors) {
      let offset = 0;
      const search = planPassSearch(sat.satrec, sensor, interval);

      for (let i = 0; i < searchLength * 24 * 60 * 60; i += search.step) {
        // 5second Looks
        offset = i * 1000; // Offset in seconds (msec * 1000)
        const now = timeManagerInstance.getOffsetTimeObj(offset);
        const aer = SatMath.getRae(now, sat.satrec, sensor, true);

        const isInFOV = SatMath.checkIsInView(sensor, aer);

        if (isInFOV) {
          inViewTime.push(SensorMath.refineRise_(sat, sensor, now, search.step));
          break;
        }
        if (search.isFan) {
          i += search.skipAfter(aer);
        }
      }
    }
    // If there are in view times find the earlierst and return it formatted
    if (inViewTime.length > 0) {
      inViewTime.sort((a, b) => a.getTime() - b.getTime());

      return dateFormat(inViewTime[0], 'isoDateTime', true);
    }

    return t7e('sensorMath.noPassesInDays').replace('{days}', String(searchLength));
  }

  /** The next passes of every satellite over every sensor, each with the sensor it belongs to. */
  static nextpassList(satArray: Satellite[], sensorArray: DetailedSensor[], interval?: number, days = 7): SatPassTimes[] {
    const nextPassArray: SatPassTimes[] = [];
    const sensors = ServiceLocator.getSensorManager().verifySensors(sensorArray);
    const nextNPassesCount = settingsManager ? settingsManager.nextNPassesCount : 1;

    for (const sat of satArray) {
      const passesBySensor = SensorMath.nextNpassesAll(sat, sensors, days, interval || 30, nextNPassesCount);

      for (const [i, passes] of passesBySensor.entries()) {
        for (const time of passes) {
          nextPassArray.push({ sat, time, sensor: sensors[i] });
        }
      }
    }

    return nextPassArray;
  }

  /**
   * Sun elevation below which a site counts as dark for optical observing (nautical twilight).
   * Matches the Pro Optical Observability Planner (DARK_SUN_EL_DEG); OSS cannot import it.
   */
  static readonly SITE_DARK_SUN_EL_DEG = -12;

  /** Optical sensors and observers (the custom-sensor default) are subject to lighting; radar is not. */
  static isOpticalSensor(sensor: DetailedSensor | undefined): boolean {
    return sensor?.type === SpaceObjectType.OPTICAL || sensor?.type === SpaceObjectType.OBSERVER;
  }

  /**
   * Lighting at one instant: is the satellite sunlit (outside Earth's shadow) and is the site dark
   * (Sun at or below {@link SITE_DARK_SUN_EL_DEG}). Each field is null when it cannot be computed.
   * @param satPos The satellite's ECI position at `now` (km), not a stale cached one.
   */
  static getLightingState(satPos: TemeVec3 | null | undefined, sensor: DetailedSensor, now: Date): { sunlit: boolean | null; siteDark: boolean | null; sunElDeg: number | null } {
    const { gmst } = calcGmst(now);
    const sunPos = sunTeme(now);
    const sitePos = llaRad2eci(sensor.llaRad(), gmst);
    // Geodetic normal of the site (lat/lon rotated into ECI by GMST), as the Pro planner's site.up
    const lla = sensor.llaRad();
    const up = {
      x: Math.cos(lla.lat) * Math.cos(lla.lon + gmst),
      y: Math.cos(lla.lat) * Math.sin(lla.lon + gmst),
      z: Math.sin(lla.lat),
    } as TemeVec3;
    const sunElDeg = SatMath.calculateGroundSiteSunElevation(sitePos, sunPos, up);

    let sunlit: boolean | null = null;

    if (satPos && !(satPos.x === 0 && satPos.y === 0 && satPos.z === 0)) {
      const status = SatMath.calculateIsInSun({ position: satPos } as unknown as StateVectorSgp4, sunPos);

      // Only the umbra is eclipsed; penumbra still reflects (partial) sunlight, as in the Pro planner
      sunlit = status === SunStatus.UNKNOWN ? null : status !== SunStatus.UMBRAL;
    }

    return { sunlit, siteDark: sunElDeg === null ? null : sunElDeg <= SensorMath.SITE_DARK_SUN_EL_DEG, sunElDeg };
  }

  /**
   * What the Vis Mag rows should show. A satellite in Earth's shadow reflects no sunlight, so it has no
   * apparent magnitude ("notSunlit"); otherwise the number, flagged `assumed` whenever the intrinsic magnitude
   * is not a catalog value: the flat default, a preset or a physics estimate (passed as the override) all count.
   */
  static getVisMagReading(
    sat: Satellite,
    sensor: DetailedSensor,
    now: Date,
    sun: { readonly eci: TemeVec3 },
    intrinsicMagOverride?: number
  ): { kind: 'notSunlit' } | { kind: 'mag'; value: number; assumed: boolean } {
    if (SensorMath.getLightingState(sat.position, sensor, now).sunlit === false) {
      return { kind: 'notSunlit' };
    }

    const assumed = !sat.vmag || Boolean((sat as Satellite & { isVmagEstimated?: boolean }).isVmagEstimated);

    return { kind: 'mag', value: SatMath.calculateVisMag(sat, sensor, now, sun, intrinsicMagOverride), assumed };
  }

  /** Optically visible = above the horizon (in view) AND satellite sunlit AND site dark. */
  static getOpticalVerdict(inView: boolean, state: { sunlit: boolean | null; siteDark: boolean | null }): boolean {
    return inView && state.sunlit === true && state.siteDark === true;
  }

  static checkIfVisibleForOptical(sat: BaseObject, sensor: DetailedSensor, now: Date): boolean {
    const { gmst } = calcGmst(now);
    const sunPos = sunTeme(now);
    const sensorPos = llaRad2eci(sensor.llaRad(), gmst);

    sensor.position = sensorPos;

    // An optical sensor sees the satellite when the site is dark (Sun fully below its horizon) and the satellite is sunlit
    return SatMath.isGroundSiteInNight(sensorPos, sunPos) && SatMath.calculateIsInSun(sat, sunPos) === SunStatus.SUN;
  }
}
