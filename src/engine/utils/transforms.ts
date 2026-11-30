import { DEG2RAD, Degrees, getDayOfYear, Kilometers, llaRad2eci, Radians, TAU } from '@ootk/src/main';
import { geodeticLatitudeGlslMirror } from '../rendering/shaders/wgs84-glsl';
import { RADIUS_OF_EARTH, ZOOM_EXP } from './constants';

/**
 * This function normalizes the angle to be between -TAU/2 and TAU/2.
 */
export const normalizeAngle = (angle: Radians): Radians => {
  let normalizedAngle = angle % TAU;

  if (normalizedAngle > TAU / 2) {
    normalizedAngle -= TAU;
  }
  if (normalizedAngle < -TAU / 2) {
    normalizedAngle += TAU;
  }

  return <Radians>normalizedAngle;
};

/**
 * This function converts longitude in degrees to yaw in radians for the camera.
 */
export const lon2yaw = (lon: Degrees, selectedDate: Date): Radians => {
  const realTime = new Date();
  let propTime = new Date();

  /*
   * NOTE: camera formula sometimes is incorrect, but has been stable for over a year
   * NOTE: Looks wrong again as of 8/29/2020 - time of year issue?
   * NOTE: Could camera be related to daylight savings time? Subtracting one hour from selected date works
   */
  const doy = getDayOfYear(selectedDate);
  const modifier = 1000 * 60 * 60 * (-11.23 + 0.065666667 * doy);

  propTime.setUTCHours(selectedDate.getUTCHours());
  // + (selectedDate.getUTCMonth() * 2 - 11) / 2); // Offset has to account for time of year. Add 2 Hours per month into the year starting at -12.
  propTime.setUTCMinutes(selectedDate.getUTCMinutes());
  propTime.setUTCSeconds(selectedDate.getUTCSeconds());
  propTime = new Date(propTime.getTime() * 1 + modifier);

  realTime.setUTCHours(0, 0, 0, 0);
  const longOffset = (((propTime.getTime() - realTime.getTime()) / 60 / 60 / 1000) % 24) * 15; // 15 Degress Per Hour longitude Offset

  return normalizeAngle(<Radians>((lon + longOffset) * DEG2RAD));
};
/**
 * This function converts latitude in degrees to pitch in radians.
 */
export const lat2pitch = (lat: Degrees): Radians => {
  const QUARTER_TAU = TAU / 4;

  let pitch = lat * DEG2RAD;

  pitch = Math.min(Math.max(pitch, -QUARTER_TAU), QUARTER_TAU);

  return <Radians>pitch;
};

/**
 * This function converts altitude in kilometers to a zoom level between MIN_ZOOM_LEVEL and MAX_ZOOM_LEVEL for the camera.
 */
export const alt2zoom = (alt: Kilometers, minZoomDistance: Kilometers, maxZoomDistance: Kilometers, minDistanceFromSatellite: Kilometers): number => {
  if (minZoomDistance > maxZoomDistance) {
    throw new Error('minZoomDistance must be less than maxZoomDistance');
  }

  // Clamp so low-altitude satellites (below minZoomDistance) return 0 instead of NaN
  const distanceFromCenter = Math.max(alt + RADIUS_OF_EARTH + minDistanceFromSatellite, minZoomDistance);
  const range = maxZoomDistance - minZoomDistance;

  // Equal limits leave no range to interpolate over; avoid 0 / 0 = NaN
  if (range <= 0) {
    return distanceFromCenter > minZoomDistance ? 1 : 0;
  }

  const zoomLevel = ((distanceFromCenter - minZoomDistance) / range) ** (1 / ZOOM_EXP);

  return Math.min(Math.max(zoomLevel, 0), 1);
};

/** Default bounding radii (meters) used when an object carries no usable size metadata. */
const DEFAULT_RADIUS_M = {
  rocketBody: 5,
  payload: 2,
  debris: 0.3,
} as const;

/**
 * Estimate an object's bounding radius (km) from catalog metadata, for scaling the minimum
 * camera standoff so the camera can approach small objects at true physical scale. Priority:
 * explicit dimensions (span/length/diameter, in meters) → RCS-derived (m² → equivalent-area
 * radius) → object-type default. span/length/diameter are catalog strings that may be empty.
 */
export const estimateObjectRadiusKm = (dims: {
  span?: string | null;
  length?: string | null;
  diameter?: string | null;
  rcs?: number | null;
  isRocketBody?: boolean;
  isPayload?: boolean;
}): Kilometers => {
  const meters = [dims.span, dims.length, dims.diameter].map((v) => (typeof v === 'string' ? Number.parseFloat(v) : Number.NaN)).filter((v) => Number.isFinite(v) && v > 0);

  let radiusM: number;

  if (meters.length > 0) {
    radiusM = Math.max(...meters) / 2;
  } else if (typeof dims.rcs === 'number' && dims.rcs > 0) {
    radiusM = Math.sqrt(dims.rcs / Math.PI);
  } else if (dims.isRocketBody) {
    radiusM = DEFAULT_RADIUS_M.rocketBody;
  } else if (dims.isPayload) {
    radiusM = DEFAULT_RADIUS_M.payload;
  } else {
    radiusM = DEFAULT_RADIUS_M.debris;
  }

  return (radiusM / 1000) as Kilometers;
};

/**
 * Minimum camera standoff (km) for an object of the given bounding radius: three times the
 * radius so the whole object stays in frame, floored at 2 m so the camera never lands inside a
 * point-like target. This is the zoom-in floor (closest the camera may get), not the initial
 * framing distance - see initialFramingDistanceKm.
 */
export const targetStandoffDistanceKm = (radiusKm: Kilometers): Kilometers => Math.max(3 * radiusKm, 0.002) as Kilometers;

/**
 * Initial camera framing distance (km) when a satellite is selected: six times the radius so the
 * object sits comfortably in frame with room to zoom in, but floored at 30 m so small objects are
 * not framed uncomfortably close (the user should not have to zoom out after selecting). Large
 * objects scale with 6x radius; small objects are lifted off by the floor. Always at least the
 * standoff minimum, so the camDistBuffer clamp never has to raise it.
 */
export const initialFramingDistanceKm = (radiusKm: Kilometers): Kilometers => Math.max(6 * radiusKm, 0.03) as Kilometers;

/**
 * Camera floors for an object whose 3D model is loaded (#389). The catalog size estimate can be far
 * smaller than the drawn mesh (the ISS has no span in most catalogs), so the model's own bounding radius
 * (km) wins whenever it is larger. Objects without a model keep the catalog-derived floors, and the
 * result is never below them, so a CubeSat mesh can still be approached closely.
 */
const isPositiveFinite_ = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

const isUsableView_ = (view: { fovRad: number; aspect: number } | undefined): view is { fovRad: number; aspect: number } =>
  !!view && view.fovRad > 0 && view.aspect > 0 && Number.isFinite(view.fovRad) && Number.isFinite(view.aspect);

export const modelAwareStandoffKm = (
  catalogRadiusKm: Kilometers | null,
  modelRadiusKm: number | null | undefined,
  view?: { fovRad: number; aspect: number }
): { minStandoff: Kilometers; framing: Kilometers } | null => {
  const hasModel = isPositiveFinite_(modelRadiusKm);

  if (!hasModel && catalogRadiusKm === null) {
    return null;
  }
  const radiusKm = Math.max(catalogRadiusKm ?? 0, hasModel ? modelRadiusKm : 0) as Kilometers;
  let minStandoff = targetStandoffDistanceKm(radiusKm);
  let framing = initialFramingDistanceKm(radiusKm);

  // Keep the whole bounding sphere inside the narrower of the vertical and horizontal FOV (aspect-aware).
  if (hasModel && isUsableView_(view)) {
    const halfV = view.fovRad / 2;
    const halfH = Math.atan(Math.tan(halfV) * view.aspect);
    const halfMin = Math.min(halfV, halfH);
    const fitKm = (FIT_MARGIN * radiusKm) / Math.sin(Math.min(halfMin, Math.PI / 2 - 0.01));

    minStandoff = Math.max(minStandoff, fitKm) as Kilometers;
    framing = Math.max(framing, 1.5 * minStandoff) as Kilometers;
  }

  return { minStandoff, framing };
};

/** Margin on the bounding-sphere fit so the model does not touch the frame edge at the closest zoom. */
const FIT_MARGIN = 1.1;

const isLeapYear_ = (dateIn: Date) => {
  const year = dateIn.getUTCFullYear();

  if ((year & 3) !== 0) {
    return false;
  }

  return year % 100 !== 0 || year % 400 === 0;
};

const assertJdayInputs_ = (year: number, month: number, day: number, hour: number, minute: number, second: number): void => {
  // Checked in order; the first failing rule throws.
  const rules: [boolean, string][] = [
    [year < 0 || month < 1 || day < 0 || hour < 0 || minute < 0 || second < 0, 'Invalid negative value'],
    [month > 12, 'Invalid month value'],
    [day > 31, 'Invalid day value'],
    [hour > 23, 'Invalid hour value'],
    [minute > 59, 'Invalid minute value'],
    [second > 60, 'Invalid second value'],
  ];
  const failed = rules.find(([isInvalid]) => isInvalid);

  if (failed) {
    throw new Error(failed[1]);
  }
};

/**
 * Calculate the julian day from a calendar date.
 */
export const jday = (year: number, month: number, day: number, hour: number, minute: number, second: number): number => {
  assertJdayInputs_(year, month, day, hour, minute, second);

  return (
    367.0 * year -
    Math.trunc(7 * (year + Math.trunc((month + 9) / 12.0)) * 0.25) +
    Math.trunc((275 * month) / 9.0) +
    day +
    1721013.5 +
    ((second / 60.0 + minute) / 60.0 + hour) / 24.0
  );
};

/**
 * Converts a local date to a zulu (UTC) date.
 */
export const localToZulu = (date: Date) => new Date(date.toISOString());

export const dateFromJday = (year: number, day: number): Date => {
  if (year < 0) {
    throw new Error('Invalid negative value');
  }
  if (day < 1 || day > 366) {
    throw new Error('Invalid day value');
  }

  const date = new Date(Date.UTC(year, 0)); // initialize a date in `year-01-01` in UTC

  if (!isLeapYear_(date) && day > 365) {
    throw new Error('Invalid day value');
  }

  return new Date(date.setUTCDate(day)); // set the UTC date to the specified day
};

/**
 * Normalize a longitude in radians to [-PI, PI].
 * Mirrors the GLSL: mod(lon + PI, 2.0 * PI) - PI
 */
export const wrapLon = (lon: number): number => {
  const TWO_PI = 2 * Math.PI;
  // JS % can return negative values, so add TWO_PI to ensure positive modulus
  const result = ((((lon + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;

  return result;
};

/**
 * Convert an ECI (or ECEF) position to flat-map X coordinate.
 * Mirrors the vertex shader logic in line-manager.ts.
 *
 * @param eciX - ECI X component (km)
 * @param eciY - ECI Y component (km)
 * @param gmst - Greenwich Mean Sidereal Time (radians), 0 for ECEF mode
 * @param earthRadius - Earth radius (km)
 * @param flatMapCenterX - Camera pan center X (km)
 * @returns The wrapped flat-map X coordinate (km)
 */
export const eciToFlatMapX = (eciX: number, eciY: number, gmst: number, earthRadius: number, flatMapCenterX: number): number => {
  const lon = wrapLon(Math.atan2(eciY, eciX) - gmst);
  const mapW = 2 * Math.PI * earthRadius;
  const rawX = lon * earthRadius;

  return flatMapCenterX + ((((rawX - flatMapCenterX + mapW * 0.5) % mapW) + mapW) % mapW) - mapW * 0.5;
};

/**
 * WGS84 ECI position of a point given in degrees and km altitude (missile trail samples).
 *
 * @param latDeg - Geodetic latitude (degrees)
 * @param lonDeg - Longitude (degrees)
 * @param altKm - Height above the ellipsoid (km)
 * @param gmst - Greenwich Mean Sidereal Time (radians)
 * @returns TEME position (km)
 */
export const llaDegToEciWgs84 = (latDeg: number, lonDeg: number, altKm: number, gmst: number) =>
  llaRad2eci({ lat: (latDeg * DEG2RAD) as Radians, lon: (lonDeg * DEG2RAD) as Radians, alt: altKm as Kilometers }, gmst);

/**
 * Convert an ECI (or ECEF) position to flat-map Y coordinate.
 * CPU twin of the flat-map branch in the shaders: Y is the geodetic latitude
 * (WGS84, same Bowring formula as the shared GLSL chunk) times the map radius.
 *
 * @param eciX - ECI X component (km)
 * @param eciY - ECI Y component (km)
 * @param eciZ - ECI Z component (km, pole axis)
 * @param earthRadius - Earth radius (km), the plate carree scale
 * @returns The flat-map Y coordinate (km)
 */
export const eciToFlatMapY = (eciX: number, eciY: number, eciZ: number, earthRadius: number): number => geodeticLatitudeGlslMirror(eciX, eciY, eciZ) * earthRadius;

/**
 * Convert an ECI (or ECEF) position to the flat-map render position. CPU twin of the
 * dots vertex shader flat-map branch: longitude wrapped to the map copy nearest the
 * camera pan center, geodetic latitude, and altitude scaled to a small depth.
 *
 * @param eciX - ECI X component (km)
 * @param eciY - ECI Y component (km)
 * @param eciZ - ECI Z component (km, pole axis)
 * @param gmst - Greenwich Mean Sidereal Time (radians), 0 for ECEF mode
 * @param earthRadius - Earth radius (km), the plate carree scale
 * @param flatMapCenterX - Camera pan center X (km)
 * @returns [x, y, z] in map units (km)
 */
export const eciToFlatMapPosition = (eciX: number, eciY: number, eciZ: number, gmst: number, earthRadius: number, flatMapCenterX: number): [number, number, number] => {
  const alt = Math.sqrt(eciX * eciX + eciY * eciY + eciZ * eciZ) - earthRadius;

  return [eciToFlatMapX(eciX, eciY, gmst, earthRadius, flatMapCenterX), eciToFlatMapY(eciX, eciY, eciZ, earthRadius), alt * 0.001];
};

/**
 * Determine whether a flat-map line fragment should be discarded due to
 * antimeridian crossing. Mirrors the two-check discard logic in the
 * line-manager fragment shader.
 *
 * @param interpolatedFlatX - Linearly interpolated flat X between two vertices (km)
 * @param interpolatedEci - Linearly interpolated ECI position [x, y] (km)
 * @param gmst - Greenwich Mean Sidereal Time (radians), 0 for ECEF mode
 * @param earthRadius - Earth radius (km)
 * @param flatMapCenterX - Camera pan center X (km)
 * @returns true if the fragment should be discarded (antimeridian crossing artifact)
 */
export const shouldDiscardFlatMapFragment = (interpolatedFlatX: number, interpolatedEci: [number, number], gmst: number, earthRadius: number, flatMapCenterX: number): boolean => {
  const mapW = 2 * Math.PI * earthRadius;
  const recomputedFlatX = eciToFlatMapX(interpolatedEci[0], interpolatedEci[1], gmst, earthRadius, flatMapCenterX);

  // Check 1: position divergence (matches shader threshold of mapW * 0.02)
  if (Math.abs(interpolatedFlatX - recomputedFlatX) > mapW * 0.02) {
    return true;
  }

  return false;
};

export const dateToLocalInIso = (date: Date): string => {
  const offsetMs = -date.getTimezoneOffset() * 60 * 1000;
  const localDate = new Date(date.getTime() + offsetMs);
  const iso = localDate.toISOString().replace('T', ' ');

  // Characters 25-33 of Date.prototype.toString are the "GMT+hhmm" token (the 24-character ISO string has none)
  return `${iso.slice(0, 19)} ${date.toString().slice(25, 33)}`;
};
