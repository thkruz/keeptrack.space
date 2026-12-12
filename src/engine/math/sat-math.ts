/* eslint-disable max-lines */
/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * satMath.ts an expansion library for the Orbital Object Toolkit (OOTK)
 * providing tailored functions for calculating orbital data.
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

import { settingsManager } from '@app/engine/core/engine-settings';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import { Earth } from '@app/engine/rendering/draw-manager/earth';
import type { Sun } from '@app/engine/rendering/draw-manager/sun';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { jday, lon2yaw } from '@app/engine/utils/transforms';
import {
  BaseObject,
  DEG2RAD,
  Degrees,
  ecefRad2rae,
  eci2ecef,
  eci2lla,
  eci2rae,
  GreenwichMeanSiderealTime,
  geodeticSurfaceNormal,
  Kilometers,
  KilometersPerSecond,
  MILLISECONDS_TO_DAYS,
  MINUTES_PER_DAY,
  Sun as OotkSun,
  PosVel,
  RAD2DEG,
  Radians,
  RIC,
  Satellite,
  SatelliteRecord,
  Sgp4,
  SpaceObjectType,
  StateVectorSgp4,
  SunBody,
  SunStatus,
  TemeVec3,
  Vector3D,
  WGS84_A,
  WGS84_B,
} from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import numeric from 'numeric';

if (!global) {
  window._numeric = numeric; // numeric will break if it is not available globally
}

export type StringifiedNumber = `${number}.${number}`;

// Re-export SunStatus from ootk for backward compatibility
export { SunStatus } from '@ootk/src/main';

/** True when the candidate shares a known bus with the input and has a positive RCS. */
function isSameBusWithRcs_(sat: Satellite, satInput: Satellite): boolean {
  return !!(sat.bus === satInput.bus && sat.bus !== 'Unknown' && sat.rcs && sat.rcs > 0);
}

/** True when the candidate's first name word matches more than 85% of the input's and it has a positive RCS. */
function isSimilarNameWithRcs_(sat: Satellite, satInput: Satellite): boolean {
  if (typeof sat.name !== 'string') {
    return false;
  }

  const name = sat.name.toLowerCase().split(' ')[0];
  const satName = satInput.name.toLowerCase().split(' ')[0];
  const minLength = Math.min(name.length, satName.length);
  const maxLength = Math.max(name.length, satName.length);
  let matchCount = 0;

  for (let i = 0; i < minLength; i++) {
    if (name[i] === satName[i]) {
      matchCount++;
    }
  }

  return !!(matchCount / maxLength > 0.85 && sat.rcs && sat.rcs > 0);
}

/** Geodetic altitude (km) below which {@link SatMath.calculateIsInSun} treats a position as a ground site (row SM1). */
export const GROUND_SITE_MAX_ALT_KM = 10;

export abstract class SatMath {
  /**
   * Calculates the altitude of a satellite at a given time using its TLE and the current time.
   * @param tle1 The first line of the TLE.
   * @param tle2 The second line of the TLE.
   * @param now The current time.
   * @returns The altitude of the satellite in kilometers.
   */
  static altitudeCheck(satrec: SatelliteRecord, now: Date): Kilometers {
    const { m, gmst } = SatMath.calculateTimeVariables(now, satrec) as {
      gmst: GreenwichMeanSiderealTime;
      m: number;
    };

    let positionEci: TemeVec3;

    try {
      const stateVector = Sgp4.propagate(satrec, m);

      positionEci = <TemeVec3>stateVector.position;
      if (!stateVector || !positionEci) {
        errorManagerInstance.log(`No ECI position for ${satrec.satnum} at ${Number.isNaN(now.getTime()) ? 'invalid time' : now.toISOString()}`);

        return <Kilometers>0;
      }
    } catch {
      errorManagerInstance.log(`Error propagating satrec at ${now}`);

      return <Kilometers>0;
    }

    return SatMath.getAlt(positionEci, gmst);
  }

  /**
   * Calculates whether a satellite is in the sun's shadow (umbra), in the penumbra, or in sunlight.
   * Uses ootk's Sun.lightingRatio() for accurate eclipse calculations.
   * @param obj The satellite object.
   * @param sunECI The position of the sun in ECI coordinates.
   * @returns A value indicating whether the satellite is in the sun's shadow (umbra), in the penumbra, or in sunlight.
   */
  static calculateIsInSun(obj: BaseObject | StateVectorSgp4, sunECI: TemeVec3): SunStatus {
    const pos = SatMath.sunStatusPosition_(obj);

    if (!pos || !sunECI) {
      return SunStatus.UNKNOWN;
    }

    const { x, y, z } = pos;
    const r = Math.hypot(x, y, z);

    if (!Number.isFinite(r) || r === 0) {
      return SunStatus.UNKNOWN;
    }

    /*
     * A point within GROUND_SITE_MAX_ALT_KM of the WGS84 ellipsoid is a ground site (sensors sit on the ellipsoid via
     * llaRad2eci), not a satellite: the shadow cone's asin(R / r) is NaN there, which used to fall through to SUN.
     * Judge it by the Sun's elevation above its horizon instead. A plain radius test fails here: an equatorial site
     * sits at r = 6378.137 km + alt, above any fixed radius a polar LEO test could use.
     */
    if (SatMath.isGroundSitePosition(x, y, z)) {
      return SatMath.calculateGroundSiteSunStatus({ x, y, z } as TemeVec3, sunECI);
    }

    // Convert to Vector3D for ootk's Sun.lightingRatio
    const satPos = new Vector3D(x, y, z);
    const sunPos = new Vector3D(sunECI.x, sunECI.y, sunECI.z);

    // Use ootk's lighting ratio calculation
    const ratio = OotkSun.lightingRatio(satPos, sunPos);

    return SatMath.lightingRatioToSunStatus_(ratio);
  }

  /** Position used by {@link calculateIsInSun}: a state vector's or a catalog object's, or null when it has none. */
  private static sunStatusPosition_(obj: BaseObject | StateVectorSgp4): TemeVec3 | null {
    if (!obj) {
      return null;
    }
    // StateVectorSgp4 (has a position property directly)
    if ('position' in obj && typeof obj.position !== 'boolean' && obj.position) {
      return obj.position;
    }

    return null;
  }

  /**
   * Map ootk's lighting ratio to a SunStatus: 0 is fully eclipsed (umbra), between 0 and 1 is partial illumination
   * (penumbra), 1 is fully lit. NaN is UNKNOWN.
   */
  private static lightingRatioToSunStatus_(ratio: number): SunStatus {
    if (Number.isNaN(ratio)) {
      return SunStatus.UNKNOWN;
    }
    if (ratio === 0) {
      return SunStatus.UMBRAL;
    }

    return ratio < 1 ? SunStatus.PENUMBRAL : SunStatus.SUN;
  }

  /**
   * True when an ECI/ECEF point lies inside the ellipsoid with semi-axes (a + h, b + h), h = {@link GROUND_SITE_MAX_ALT_KM}:
   * geodetic altitude below about 10 km (covers the highest sensor sites, under 6 km; exact at the equator and the poles, within meters between). Rotation about
   * the polar axis does not change the result, so no GMST is needed.
   */
  static isGroundSitePosition(x: number, y: number, z: number): boolean {
    const a = WGS84_A + GROUND_SITE_MAX_ALT_KM;
    const b = WGS84_B + GROUND_SITE_MAX_ALT_KM;

    return (x * x + y * y) / (a * a) + (z * z) / (b * b) <= 1;
  }

  /**
   * Sun status at a ground site from the Sun's elevation above the site's geodetic horizon (WGS84 normal): SUN while the whole
   * solar disk is above it, UMBRAL once the whole disk is below it, PENUMBRAL while the disk straddles it.
   *
   * Use this, not the shadow cone in {@link calculateIsInSun}, for anything on the ground. Both vectors must share a
   * frame (TEME/J2000 differ by ~0.3 deg in 2026, well inside this test's resolution).
   * @param sitePos The site's ECI position in km on the WGS84 ellipsoid (e.g. from llaRad2eci).
   * @param sunECI The Sun's ECI position in km.
   * @returns UNKNOWN when either vector is degenerate.
   */
  static calculateGroundSiteSunStatus(sitePos: TemeVec3, sunECI: TemeVec3): SunStatus {
    if (!sitePos || !sunECI) {
      return SunStatus.UNKNOWN;
    }

    const r = Math.hypot(sitePos.x, sitePos.y, sitePos.z);
    const toSun = { x: sunECI.x - sitePos.x, y: sunECI.y - sitePos.y, z: sunECI.z - sitePos.z };
    const sunDist = Math.hypot(toSun.x, toSun.y, toSun.z);

    if (!Number.isFinite(r) || !Number.isFinite(sunDist) || r === 0 || sunDist === 0) {
      return SunStatus.UNKNOWN;
    }

    // Geodetic up (unit length): the WGS84 normal, not the geocentric radial, which tilts up to 0.19 deg at 45 deg lat.
    const up = geodeticSurfaceNormal(sitePos);
    const sinSunEl = (up.x * toSun.x + up.y * toSun.y + up.z * toSun.z) / sunDist;
    const sunEl = Math.asin(Math.min(1, Math.max(-1, sinSunEl)));
    const sunAngularRadius = Math.asin(Math.min(1, SunBody.RADIUS / sunDist));

    if (sunEl < -sunAngularRadius) {
      return SunStatus.UMBRAL;
    }
    if (sunEl > sunAngularRadius) {
      return SunStatus.SUN;
    }

    return SunStatus.PENUMBRAL;
  }

  /**
   * Geometric elevation of the Sun's centre above a ground site's local horizon.
   * @param sitePos The site's ECI position in km on the WGS84 ellipsoid (e.g. from llaRad2eci).
   * @param sunECI The Sun's ECI position in km.
   * @param upECI Unit vector of the site's local vertical in ECI. Defaults to the WGS84 geodetic normal at `sitePos`.
   * @returns Degrees (negative below the horizon), or null when either vector is degenerate.
   */
  static calculateGroundSiteSunElevation(sitePos: TemeVec3, sunECI: TemeVec3, upECI?: TemeVec3): Degrees | null {
    if (!sitePos || !sunECI) {
      return null;
    }

    const r = Math.hypot(sitePos.x, sitePos.y, sitePos.z);
    const toSun = { x: sunECI.x - sitePos.x, y: sunECI.y - sitePos.y, z: sunECI.z - sitePos.z };
    const sunDist = Math.hypot(toSun.x, toSun.y, toSun.z);

    if (!SatMath.isUsableLength_(r) || !SatMath.isUsableLength_(sunDist)) {
      return null;
    }

    const up = upECI ?? geodeticSurfaceNormal(sitePos);
    const upLen = Math.hypot(up.x, up.y, up.z);

    if (!SatMath.isUsableLength_(upLen)) {
      return null;
    }

    const sinSunEl = (up.x * toSun.x + up.y * toSun.y + up.z * toSun.z) / (upLen * sunDist);

    return (Math.asin(Math.min(1, Math.max(-1, sinSunEl))) * RAD2DEG) as Degrees;
  }

  /** True for a finite, non-zero vector length (Math.hypot never returns a negative). */
  private static isUsableLength_(len: number): boolean {
    return Number.isFinite(len) && len > 0;
  }

  /**
   * True when the Sun has fully set at a ground site (its centre more than its own radius, about 0.27 deg, below the
   * horizon). This is the "station is dark" test for optical sensors.
   * @param sitePos The site's ECI position in km on the WGS84 ellipsoid (e.g. from llaRad2eci).
   * @param sunECI The Sun's ECI position in km.
   */
  static isGroundSiteInNight(sitePos: TemeVec3, sunECI: TemeVec3): boolean {
    return SatMath.calculateGroundSiteSunStatus(sitePos, sunECI) === SunStatus.UMBRAL;
  }

  /**
   * Calculates the GMST, M, and J variables for a given date and optional satellite record.
   * @param now The date for which to calculate the variables.
   * @param satrec Optional satellite record to calculate the M variable.
   * @returns An object containing the GMST, M, and J variables.
   */
  static calculateTimeVariables(now: Date, satrec?: SatelliteRecord): { gmst: GreenwichMeanSiderealTime; m: number | null; j: number } {
    const j =
      jday(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()) +
      now.getUTCMilliseconds() * MILLISECONDS_TO_DAYS;
    const gmst = Sgp4.gstime(j);

    const m = satrec ? (j - satrec.jdsatepoch) * MINUTES_PER_DAY : null;

    return { gmst, m, j };
  }

  /**
   * Calculates the nadir yaw angle of a satellite at a given date.
   * @param sat - The satellite object.
   * @param selectedDate - The selected date.
   * @returns The nadir yaw angle in radians.
   */
  static calculateNadirYaw(position: TemeVec3, selectedDate: Date): Radians {
    const gmst = SatMath.calculateTimeVariables(selectedDate).gmst;

    return <Radians>(lon2yaw(eci2lla(position, gmst).lon, selectedDate) + 180 * DEG2RAD);
  }

  /**
   * Calculates the visual magnitude of a satellite as seen from a sensor at a given time.
   * @param sat The satellite object.
   * @param sensor The sensor object.
   * @param propTime The time at which to calculate the visual magnitude.
   * @param sun The Sun object.
   * @param intrinsicMagOverride Optional standard magnitude to use instead of `sat.vmag`. Lets
   *   callers supply an estimator-derived value when the catalog has no published vmag, without
   *   mutating the satellite (which would erase provenance for the UI's `(est.)` marker).
   * @returns The visual magnitude of the satellite.
   */
  static calculateVisMag(sat: Satellite, sensor: DetailedSensor, propTime: Date, sun: Sun, intrinsicMagOverride?: number): number {
    let rae: {
      az: Degrees | null;
      el: Degrees | null;
      rng: Kilometers | null;
    };

    if (sat.position.x > 0) {
      rae = eci2rae(propTime, sat.position, sensor);
    } else {
      rae = SatMath.getRae(propTime, sat.satrec, sensor);
    }

    const distanceToSatellite = rae.rng; // This is in KM

    if (!distanceToSatellite) {
      throw new Error('Distance to satellite is null');
    }

    /*
     * Phase angle: the angle at the satellite between the direction to the Sun and the direction to
     * the observer (the sensor site), so the observer's geometry is used rather than the geocenter.
     */
    const observer = sensor.eci(propTime);
    const toSun = [sun.eci.x - sat.position.x, sun.eci.y - sat.position.y, sun.eci.z - sat.position.z];
    const toObserver = [observer.x - sat.position.x, observer.y - sat.position.y, observer.z - sat.position.z];
    const cosPhase = <number>numeric.dot(toSun, toObserver) / (Math.hypot(toSun[0], toSun[1], toSun[2]) * Math.hypot(toObserver[0], toObserver[1], toObserver[2]));
    const phaseAngle = Math.acos(Math.max(-1, Math.min(1, cosPhase)));

    // Degenerate geometry (zero-length vector) or the Sun directly behind the object: treat as not visible
    if (Number.isNaN(phaseAngle)) {
      return 30;
    }

    /*
     * standard magnitude
     *  DEBUG:
     *  if (!sat.vmag) console.debug('No standard magnitude in the database defaulting to 8');
     */
    const intrinsicMagnitude = typeof intrinsicMagOverride === 'number' && !Number.isNaN(intrinsicMagOverride) ? intrinsicMagOverride : sat.vmag || 8;

    const term2 = 5.0 * Math.log10(distanceToSatellite / 1000);

    const arg = Math.sin(phaseAngle) + (Math.PI - phaseAngle) * Math.cos(phaseAngle);
    const term3 = -2.5 * Math.log10(arg);

    const visMag = intrinsicMagnitude + term2 + term3;

    // A phase angle of 180 deg gives log10(0); report the not-visible sentinel instead of Infinity
    return Number.isFinite(visMag) ? Math.min(visMag, 30) : 30;
  }

  /**
   * Checks if a satellite is within the field of view of a sensor.
   * @param sensor The sensor object.
   * @param rae An object containing the range, azimuth, and elevation of the satellite in RAE coordinates.
   * @returns A boolean indicating whether the satellite is within the field of view of the sensor.
   */
  static checkIsInView(sensor: DetailedSensor, rae: { rng: Kilometers | null; az: Degrees | null; el: Degrees | null }): boolean {
    const { az, el, rng } = rae;

    if (az === null || el === null || rng === null) {
      return false;
    }

    if (!SatMath.isInSectorBox_(sensor, az, el, rng)) {
      return false;
    }

    // Horizon mask: the effective floor is max(minEl, mask(az)); the box above already enforced minEl.
    if (typeof sensor.getMaskElevationAt === 'function') {
      const maskEl = sensor.getMaskElevationAt(az);

      if (maskEl !== null && el < maskEl) {
        return false;
      }
    }

    return true;
  }

  /** Legacy az/el/range box test (primary and secondary face), without the horizon mask. */
  private static isInSectorBox_(sensor: DetailedSensor, az: Degrees, el: Degrees, rng: Kilometers): boolean {
    if (SatMath.isInFace_(az, el, rng, sensor.minAz, sensor.maxAz, sensor.minEl, sensor.maxEl, sensor.minRng, sensor.maxRng)) {
      return true;
    }

    return SatMath.isInFace_(
      az,
      el,
      rng,
      sensor.minAz2 as number,
      sensor.maxAz2 as number,
      sensor.minEl2 as number,
      sensor.maxEl2 as number,
      sensor.minRng2 as number,
      sensor.maxRng2 as number
    );
  }

  /** Azimuth window test; a window whose min is above its max runs through north. */
  private static isAzInWindow_(az: number, min: number, max: number): boolean {
    return min > max ? az >= min || az <= max : az >= min && az <= max;
  }

  /** One face of the az/el/range box. A face whose azimuth min is above its max runs through north. */
  // biome-ignore lint/complexity/useMaxParams: plain numbers keep this allocation free; it runs inside pass-prediction loops
  private static isInFace_(az: number, el: number, rng: number, minAz: number, maxAz: number, minEl: number, maxEl: number, minRng: number, maxRng: number): boolean {
    return SatMath.isAzInWindow_(az, minAz, maxAz) && el >= minEl && el <= maxEl && rng <= maxRng && rng >= minRng;
  }

  /**
   * Calculates the altitude of a satellite given its position in ECI coordinates and the Greenwich Mean Sidereal Time (GMST).
   * @param positionEci The position of the satellite in ECI coordinates.
   * @param gmst The Greenwich Mean Sidereal Time (GMST).
   * @returns The altitude of the satellite in kilometers.
   * If the altitude calculation fails, returns 0.
   */
  static getAlt(positionEci: TemeVec3, gmst: GreenwichMeanSiderealTime, radius?: Kilometers): Kilometers {
    let alt: number;

    try {
      if (!radius) {
        alt = eci2lla(positionEci, gmst).alt;
      } else {
        alt = Math.sqrt(positionEci.x ** 2 + positionEci.y ** 2 + positionEci.z ** 2) - radius;
      }

      if (Number.isNaN(alt)) {
        return <Kilometers>0;
      }
    } catch {
      return 0 as Kilometers; // Auto fail the altitude check
    }

    return alt as Kilometers;
  }

  static getPositionFromCenterBody(position: TemeVec3, centerBody?: Earth | CelestialBody): TemeVec3 {
    centerBody ??= ServiceLocator.getScene().getBodyById(settingsManager.centerBody)!;

    const centerBodyPosition = centerBody.position;

    return {
      x: (position.x - centerBodyPosition[0]) as Kilometers,
      y: (position.y - centerBodyPosition[1]) as Kilometers,
      z: (position.z - centerBodyPosition[2]) as Kilometers,
    };
  }

  static estimateRcsUsingHistoricalData(satInput: Satellite): number | null {
    const historicRcs: number[] = [];
    const catalogManager = ServiceLocator.getCatalogManager();
    const objectCache = catalogManager.objectCache;

    for (const obj of objectCache) {
      if (!obj?.isSatellite()) {
        continue;
      }

      const sat = obj as Satellite;

      if (isSameBusWithRcs_(sat, satInput)) {
        historicRcs.push(sat.rcs as number);
        continue;
      }

      if (isSimilarNameWithRcs_(sat, satInput)) {
        historicRcs.push(sat.rcs as number);
      }
    }

    if (historicRcs.length === 0) {
      return null;
    }

    return historicRcs.map((rcs_) => rcs_).reduce((a, b) => a + b, 0) / historicRcs.length;
  }

  /**
   * Angle at sat2 between the direction to the Sun and the direction to sat1, in radians.
   * @deprecated Use sat1.sunAngleTo(sat2, sunPosition, date) instead (removal: https://github.com/thkruz/keeptrack-space-pro/issues/695). Note: this method uses pre-propagated
   * positions, while the ootk method propagates to the specified date.
   */
  static getAngleBetweenSatellitesAndSun(sat1: Satellite, sat2: Satellite, sunVec: TemeVec3): number {
    const pos1 = sat1.position as TemeVec3 | undefined;
    const pos2 = sat2.position as TemeVec3 | undefined;

    // Check if positions are identical
    if (pos1 && pos2 && pos1.x === pos2.x && pos1.y === pos2.y && pos1.z === pos2.z) {
      return Number.NaN;
    }

    // Sanity checks
    if (typeof pos1 === 'undefined') {
      throw new Error('Sat1 position is undefined');
    }
    if (typeof pos2 === 'undefined') {
      throw new Error('Sat2 position is undefined');
    }

    const sat2ToSun = vec3.fromValues(sunVec.x - pos2.x, sunVec.y - pos2.y, sunVec.z - pos2.z);
    const sat2ToSat1 = vec3.fromValues(pos1.x - pos2.x, pos1.y - pos2.y, pos1.z - pos2.z);

    return vec3.angle(sat2ToSun, sat2ToSat1);
  }

  /**
   * Calculates the ECF (Earth Centered Fixed) coordinates for a given number of points along a satellite's current orbit.
   * Each ECI (TEME) sample is rotated into the Earth-fixed frame by GMST at that sample's own time, so the
   * curve traces the orbit relative to the rotating Earth (its longitude matches the subpoint at that time).
   * @param sat The satellite object.
   * @param points The number of points to calculate along the orbit.
   * @param getOffsetTimeObj A function that returns a Date object with the specified offset from the current simulation time.
   * @returns An array of objects containing the ECF coordinates for each point along the orbit.
   */
  static getEcfOfCurrentOrbit(sat: Satellite, points: number, getOffsetTimeObj: (offset: number) => Date): { x: number; y: number; z: number }[] {
    return SatMath.getOrbitPoints(sat, points, getOffsetTimeObj, (params: { eciPts: TemeVec3; offset: number }) => {
      const { gmst } = SatMath.calculateTimeVariables(getOffsetTimeObj(params.offset));

      return eci2ecef(params.eciPts, gmst);
    });
  }

  /**
   * Calculates the ECI (Earth Centered Inertial) coordinates for a given number of points along a satellite's current orbit.
   * @param sat The satellite object.
   * @param points The number of points to calculate along the orbit.
   * @param getOffsetTimeObj A function that returns a Date object with the specified offset from the current simulation time.
   * @returns An array of objects containing the ECI coordinates for each point along the orbit.
   */
  static getEciOfCurrentOrbit(sat: Satellite, points: number, getOffsetTimeObj: (offset: number) => Date): { x: number; y: number; z: number }[] {
    return SatMath.getOrbitPoints(sat, points, getOffsetTimeObj, (params: { eciPts: TemeVec3 }) => params.eciPts);
  }

  /**
   * Calculates the latitude, longitude, altitude, and time for a given number of points along a satellite's current orbit.
   * @param sat The satellite object.
   * @param points The number of points to calculate along the orbit(s).
   * @param getOffsetTimeObj A function that returns a Date object with the specified offset from the current simulation time.
   * @param orbits The number of orbital periods to span (default 1). Increase to sample multiple days of history.
   * @returns An array of objects containing the latitude, longitude, altitude, and time for each point along the orbit.
   */
  static getLlaOfCurrentOrbit(sat: Satellite, points: number, getOffsetTimeObj: (offset: number) => Date, orbits = 1): { lat: number; lon: number; alt: number; time: number }[] {
    return SatMath.getOrbitPoints(
      sat,
      points,
      getOffsetTimeObj,
      (params: { eciPts: TemeVec3; offset: number }) => {
        const now = getOffsetTimeObj(params.offset);
        const { gmst } = SatMath.calculateTimeVariables(now);
        const lla = eci2lla(params.eciPts, gmst);

        return { ...lla, ...{ time: now.getTime() } };
      },
      undefined,
      orbits
    );
  }

  /**
   * Returns an array of RIC coordinates for a given satellite and a reference satellite over a given number of orbits
   * @param sat The satellite to calculate RIC coordinates for
   * @param sat2 The reference satellite to calculate RIC coordinates relative to
   * @param points The number of RIC coordinates to calculate
   * @param getOffsetTimeObj A function that returns a Date object with the specified offset from the current simulation time
   * @param orbits The number of orbits to calculate RIC coordinates for (default is 1)
   * @returns An array of RIC coordinates for the given satellite and reference satellite
   */
  static getRicOfCurrentOrbit(sat: Satellite, sat2: Satellite, points: number, getOffsetTimeObj: (offset: number) => Date, orbits?: number): { x: number; y: number; z: number }[] {
    return SatMath.getOrbitPoints(
      sat,
      points,
      getOffsetTimeObj,
      (params: { eciPts: TemeVec3; eciPts2: TemeVec3; velPts: TemeVec3<KilometersPerSecond>; velPts2: TemeVec3<KilometersPerSecond>; offset: number }) => {
        /*
         * Work on plain state copies. Writing the samples onto the live catalog objects left the primary's and
         * secondary's .position several orbits ahead of the sim clock until the next cruncher update, which any
         * readout of .position (the info box Linear range, the 3D line) would then show.
         */
        const state1 = { position: { ...params.eciPts }, velocity: { ...params.velPts } };
        const state2 = { position: { ...params.eciPts2 }, velocity: { ...params.velPts2 } };
        const ric = RIC.fromPosVel(state1, state2).position;

        return { x: ric.x, y: ric.y, z: ric.z };
      },
      sat2,
      orbits
    );
  }

  /**
   * Calculates the points along a satellite's current orbit.
   * @param sat The satellite object.
   * @param points The number of points to calculate along the orbit.
   * @param getOffsetTimeObj A function that returns a Date object with an offset from the current time.
   * @param transformFunc A function that transforms the ECI coordinates to the desired output format.
   * @param sat2 The reference satellite to calculate RIC coordinates relative to
   * @param orbits The number of orbits to calculate coordinates for (default is 1). Mainly used for RIC calculations.
   * @returns An array of objects containing the transformed coordinates for each point along the orbit.
   */
  private static getOrbitPoints<T>(
    sat: Satellite,
    points: number,
    getOffsetTimeObj: (offset: number) => Date,
    transformFunc: (params: { eciPts: TemeVec3; eciPts2: TemeVec3; velPts: TemeVec3<KilometersPerSecond>; velPts2: TemeVec3<KilometersPerSecond>; offset: number }) => T,
    sat2?: Satellite,
    orbits = 1
  ): T[] {
    const orbitPoints: T[] = [];

    for (let i = 0; i < points; i++) {
      const offset = ((i * sat.period * orbits) / points) * 60 * 1000; // Offset in seconds (msec * 1000)
      const now = getOffsetTimeObj(offset);
      const eciPts = SatMath.getEci(sat, now).position;
      const velPts = SatMath.getEci(sat, now).velocity;

      if (!eciPts) {
        errorManagerInstance.debug(`No ECI position for ${sat.sccNum} at ${Number.isNaN(now.getTime()) ? 'invalid time' : now.toISOString()}`);
        continue;
      }

      let eciPts2 = { x: 0, y: 0, z: 0 } as TemeVec3;
      let velPts2 = { x: 0, y: 0, z: 0 } as TemeVec3<KilometersPerSecond>;

      if (sat2) {
        eciPts2 = SatMath.getEci(sat2, now).position;
        velPts2 = SatMath.getEci(sat2, now).velocity;
        if (!eciPts2) {
          errorManagerInstance.debug(`No ECI position for ${sat2.sccNum} at ${Number.isNaN(now.getTime()) ? 'invalid time' : now.toISOString()}`);
          continue;
        }
      }

      orbitPoints.push(transformFunc({ eciPts, velPts, eciPts2, velPts2, offset }));
    }

    return orbitPoints;
  }

  /**
   * Calculates the ECI (Earth Centered Inertial) coordinates of a satellite at a given time using its TLE (Two-Line Element) set.
   * @param sat The satellite object containing the TLE set.
   * @param now The time at which to calculate the ECI coordinates.
   * @returns An object containing the ECI coordinates and velocity of the satellite at the given time.
   */
  static getEci(sat: Satellite, now: Date): PosVel {
    try {
      const { m } = SatMath.calculateTimeVariables(now, sat.satrec) as { m: number };
      const sv = Sgp4.propagate(sat.satrec, m);

      if (!sv.position || !sv.velocity) {
        return { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } } as PosVel;
      }

      return sv as PosVel;
    } catch {
      return { position: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } } as PosVel;
    }
  }

  /**
   * Calculates the azimuth, elevation, and range of a satellite relative to a sensor at a given time.
   * @param now The current time.
   * @param satrec The satellite record.
   * @param sensor The sensor object.
   * @returns An object containing the azimuth, elevation, and range of the satellite relative to the sensor.
   */
  static getRae(
    now: Date,
    satrec: SatelliteRecord,
    sensor: DetailedSensor,
    isHideToasts = false
  ): {
    az: Degrees | null;
    el: Degrees | null;
    rng: Kilometers | null;
  } {
    const { gmst, m } = SatMath.calculateTimeVariables(now, satrec) as { gmst: GreenwichMeanSiderealTime; m: number };
    const positionEci = <TemeVec3>Sgp4.propagate(satrec, m).position;

    if (!positionEci) {
      if (!isHideToasts) {
        errorManagerInstance.info(`No ECI position for ${satrec.satnum} at ${Number.isNaN(now.getTime()) ? 'invalid time' : now.toISOString()}`);
      }

      return { az: null, el: null, rng: null };
    }
    const positionEcf = eci2ecef(positionEci, gmst);

    return ecefRad2rae(sensor.llaRad(), positionEcf);
  }

  /**
   * Angle between two objects as seen from the Sun's direction (see getAngleBetweenSatellitesAndSun).
   * @param hoverSat The first object.
   * @param secondaryObj The second object.
   * @returns The angle in degrees, or NaN when an object is missing or is a star.
   */
  static sunAngle(hoverSat: BaseObject, secondaryObj?: DetailedSensor | Satellite): Degrees {
    if (!hoverSat || !secondaryObj) {
      return Number.NaN as Degrees;
    }
    if (secondaryObj.type === SpaceObjectType.STAR || hoverSat.type === SpaceObjectType.STAR) {
      return Number.NaN as Degrees;
    }

    // Calculate Sun Angle
    const sunEci = ServiceLocator.getScene().sun.eci;
    const angle = this.getAngleBetweenSatellitesAndSun(hoverSat as Satellite, secondaryObj as Satellite, sunEci);

    return (angle * RAD2DEG) as Degrees;
  }

  /**
   * Calculate the angle between Sun, Satellite, and Earth with vertex at the
   * satellite: angle(Sun - Satellite - Earth).
   *
   * This computes the angle between the vector from the satellite to the Sun
   * and the vector from the satellite to the Earth (Earth is at origin).
   */
  static sunSatEarthAngle(satPos: TemeVec3<Kilometers>, sunPos: TemeVec3<Kilometers>): number {
    // Vector from satellite to Sun
    const s2sunX = sunPos.x - satPos.x;
    const s2sunY = sunPos.y - satPos.y;
    const s2sunZ = sunPos.z - satPos.z;

    // Vector from satellite to Earth (Earth at origin -> -satPos)
    const s2earthX = -satPos.x;
    const s2earthY = -satPos.y;
    const s2earthZ = -satPos.z;

    const mag1 = Math.hypot(s2sunX, s2sunY, s2sunZ);
    const mag2 = Math.hypot(s2earthX, s2earthY, s2earthZ);

    if (mag1 === 0 || mag2 === 0) {
      return Number.NaN;
    }

    const dot = s2sunX * s2earthX + s2sunY * s2earthY + s2sunZ * s2earthZ;
    const cosAngle = dot / (mag1 * mag2);
    const angle = Math.acos(Math.max(-1, Math.min(1, cosAngle)));

    return (angle * 180) / Math.PI;
  }
}
