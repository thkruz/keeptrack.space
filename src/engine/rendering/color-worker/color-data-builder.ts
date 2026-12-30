import { isOemObject, OemObject } from '@app/engine/objects/oem-object';

/**
 * Builds struct-of-arrays ColorDataArrays from the main-thread objectCache.
 * Runs once on catalog load and again on catalog swap.
 */

import { getConfidence } from '@app/engine/data/orbit-confidence';
import { getMeasuredPositionError } from '@app/engine/data/satellite-position-error';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { Planet } from '@app/engine/objects/planet';
import { CatalogSource, Satellite, SpaceObjectType, Star } from '@ootk/src/main';
import { BaseObject } from '../../ootk/src/objects';
import { MissionColorScheme } from '../color-schemes/mission-color-scheme';
import { ColorDataArrays, CountryCode, MissionCategory, ObjFlags, SourceCode } from './color-data-arrays';

const COUNTRY_MAP: Record<string, CountryCode> = {
  US: CountryCode.US,
  UK: CountryCode.UK,
  F: CountryCode.F,
  D: CountryCode.D,
  J: CountryCode.J,
  CN: CountryCode.CN,
  /*
   * Aliases the main-thread Country rule (country-color-scheme.ts) also treats as China / Russia.
   * Without them PRC and CIS objects (ISS included) fell through to "Other" in the worker.
   */
  PRC: CountryCode.CN,
  China: CountryCode.CN,
  "China, People's Reof": CountryCode.CN,
  'Hong Kong Special Administrative Region, China': CountryCode.CN,
  'China (Republic)': CountryCode.CN,
  CIS: CountryCode.RU,
  Russia: CountryCode.RU,
  'Russian Federation': CountryCode.RU,
  IN: CountryCode.IN,
  RU: CountryCode.RU,
  SU: CountryCode.SU,
  KR: CountryCode.KR,
  AU: CountryCode.AU,
  ANALSAT: CountryCode.ANALSAT,
};

const TRACKED_COUNTRIES = new Set(['US', 'UK', 'F', 'D', 'J', 'CN', 'IN', 'RU', 'SU', 'KR', 'AU']);

/** Encodes a country string to its compact enum representation. */
function encodeCountry(country: string | undefined): CountryCode {
  if (!country) {
    return CountryCode.OTHER;
  }

  return COUNTRY_MAP[country] ?? CountryCode.OTHER;
}

/** Encodes a catalog source string to its compact enum representation. */
function encodeSource(source: string | undefined): SourceCode {
  switch (source) {
    case CatalogSource.USSF:
    case 'USSF':
      return SourceCode.USSF;
    case CatalogSource.CELESTRAK:
    case 'Celestrak':
      return SourceCode.CELESTRAK;
    case CatalogSource.VIMPEL:
    case 'JSC Vimpel':
      return SourceCode.VIMPEL;
    case CatalogSource.CELESTRAK_SUP:
      return SourceCode.CELESTRAK_SUP;
    case CatalogSource.SATNOGS:
      return SourceCode.SATNOGS;
    case 'OEM Import':
      return SourceCode.OEM_IMPORT;
    case 'KeepTrack':
      return SourceCode.KEEPTRACK;
    default:
      return SourceCode.OTHER;
  }
}

const MISSION_NAME_MAP: Record<string, MissionCategory> = {
  Military: MissionCategory.MILITARY,
  Communication: MissionCategory.COMMUNICATION,
  Technology: MissionCategory.TECHNOLOGY,
  'Earth Observation': MissionCategory.EARTH_OBSERVATION,
  Science: MissionCategory.SCIENCE,
  Astronomy: MissionCategory.ASTRONOMY,
  Navigation: MissionCategory.NAVIGATION,
};

/**
 * Pre-categorize mission using the existing MissionColorScheme logic.
 * We reuse the scheme's regex-based categorizer so behavior is identical.
 */
function encodeMission(sat: Satellite, categorizer: MissionColorScheme): MissionCategory {
  const category = categorizer.categoryFor(sat);

  if (!category) {
    return MissionCategory.UNKNOWN;
  }

  return MISSION_NAME_MAP[category] ?? MissionCategory.OTHER;
}

/** Builds a bitmask of object type flags for the given space object. */
function buildObjFlags(obj: BaseObject): number {
  let flags = ObjFlags.NONE;

  if (obj instanceof Planet) {
    flags |= ObjFlags.IS_PLANET;
  }
  if (isOemObject(obj)) {
    const oemSource = (obj as OemObject).source ?? '';

    if (oemSource === 'OEM Import' || oemSource === 'KeepTrack') {
      flags |= ObjFlags.IS_OEM;
    }
  }
  if (obj.name?.includes('STARLINK')) {
    flags |= ObjFlags.IS_STARLINK;
  }
  if (obj.isStar()) {
    flags |= ObjFlags.IS_STAR;
  }
  if (obj.isSensor()) {
    flags |= ObjFlags.IS_SENSOR;
  }
  if (obj.isMissile()) {
    flags |= ObjFlags.IS_MISSILE;
  }
  if (obj.isMarker()) {
    flags |= ObjFlags.IS_MARKER;
  }
  if (obj.isStatic()) {
    flags |= ObjFlags.IS_STATIC;
  }

  return flags;
}

/** Allocates the empty struct-of-arrays, with NaN defaults for the optional float fields. */
function allocColorData(n: number): ColorDataArrays {
  const data: ColorDataArrays = {
    type: new Int8Array(n),
    objFlags: new Uint8Array(n),
    country: new Uint8Array(n),
    source: new Uint8Array(n),
    apogee: new Float32Array(n),
    perigee: new Float32Array(n),
    inclination: new Float32Array(n),
    eccentricity: new Float32Array(n),
    rcs: new Float32Array(n),
    status: new Uint8Array(n),
    vmag: new Float32Array(n),
    mission: new Uint8Array(n),
    tle1EpochYear: new Uint8Array(n),
    tle1EpochDay: new Float32Array(n),
    tle1Confidence: new Uint8Array(n),
    bstar: new Float32Array(n),
    measuredErrorKm: new Float32Array(n),
    measuredErrorInterval: new Float32Array(n),
    starColorTemp: new Float32Array(n),
    specialColor: new Float32Array(n * 4),
    active: new Uint8Array(n),
    numObjects: n,
  };

  data.rcs.fill(NaN);
  data.vmag.fill(NaN);

  return data;
}

/** Copies the orbital and catalog fields of a satellite into slot i. */
function fillSatelliteFields(data: ColorDataArrays, i: number, sat: Satellite, missionCategorizer: MissionColorScheme): void {
  data.country[i] = encodeCountry(sat.country);
  data.source[i] = encodeSource(sat.source);
  data.apogee[i] = sat.apogee ?? 0;
  data.perigee[i] = sat.perigee ?? 0;
  data.inclination[i] = sat.inclination ?? 0;
  data.eccentricity[i] = sat.eccentricity ?? 0;

  if (typeof sat.rcs === 'number') {
    data.rcs[i] = sat.rcs;
  }

  // Status as char code for compact storage
  if (sat.status) {
    data.status[i] = (sat.status as string).charCodeAt(0);
  }

  if (typeof sat.vmag === 'number') {
    data.vmag[i] = sat.vmag;
  }

  // Pre-categorize mission
  data.mission[i] = encodeMission(sat, missionCategorizer);
}

/** Copies the TLE-derived epoch and confidence into slot i. */
function fillTleFields(data: ColorDataArrays, i: number, sat: Satellite): void {
  // Independent of the epoch guard: an explicit confidence needs no TLE column.
  data.tle1Confidence[i] = getConfidence(sat);
  data.bstar[i] = sat.bstar ?? 0;

  const measured = getMeasuredPositionError(sat);

  if (measured) {
    data.measuredErrorKm[i] = measured.rss;
    data.measuredErrorInterval[i] = measured.intervalDays;
  }

  if (!sat.tle1 || sat.tle1.length <= 32) {
    return;
  }

  data.tle1EpochYear[i] = parseInt(sat.tle1.substring(18, 20), 10) || 0;
  data.tle1EpochDay[i] = parseFloat(sat.tle1.substring(20, 32)) || 0;
}

/** Writes an RGBA color into the special-color array at slot i. */
function setSpecialColor(data: ColorDataArrays, i: number, color: ArrayLike<number>): void {
  data.specialColor[i * 4] = color[0];
  data.specialColor[i * 4 + 1] = color[1];
  data.specialColor[i * 4 + 2] = color[2];
  data.specialColor[i * 4 + 3] = color[3];
}

/** OEM objects imported from a file or created in KeepTrack carry their own dot color. */
function fillOemColor(data: ColorDataArrays, i: number, obj: BaseObject): void {
  if (!isOemObject(obj)) {
    return;
  }

  const oemSource = obj.source ?? '';

  if (oemSource === 'OEM Import' || oemSource === 'KeepTrack') {
    setSpecialColor(data, i, obj.dotColor);
  }
}

/** Copies the star, planet, OEM and missile specific fields into slot i. */
function fillSpecialFields(data: ColorDataArrays, i: number, obj: BaseObject): void {
  if (obj.isStar()) {
    data.starColorTemp[i] = (obj as Star).colorTemp ?? 0;
  }

  if (obj instanceof Planet) {
    setSpecialColor(data, i, obj.color);
  }

  fillOemColor(data, i, obj);

  if (obj.isMissile()) {
    data.active[i] = (obj as MissileObject).active ? 1 : 0;
  }
}

/** Builds struct-of-arrays color data from the object cache for the color worker. */
export function buildColorDataArrays(objectCache: BaseObject[]): ColorDataArrays {
  const n = objectCache.length;
  const missionCategorizer = new MissionColorScheme();
  const data = allocColorData(n);

  for (let i = 0; i < n; i++) {
    const obj = objectCache[i];

    if (!obj) {
      continue;
    }

    data.type[i] = obj.type ?? SpaceObjectType.UNKNOWN;
    data.objFlags[i] = buildObjFlags(obj);
    fillSatelliteFields(data, i, obj as Satellite, missionCategorizer);
    fillTleFields(data, i, obj as Satellite);
    fillSpecialFields(data, i, obj);
  }

  return data;
}

/**
 * Check if a country is in the "tracked" set (US, UK, F, D, J, CN, IN, RU, SU, KR, AU).
 * Exported for use in the worker's "other countries" filter check.
 */
export { TRACKED_COUNTRIES };
