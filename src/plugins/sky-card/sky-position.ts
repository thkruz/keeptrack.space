import { Body, Constellation, DefineStar, Equator, Horizon, Illumination, MakeTime, Observer, SearchRiseSet } from 'astronomy-engine';

/** Where something is on the sky. */
export type SkyPosition =
  /** Fixed among the stars (degrees, J2000). */
  | { kind: 'fixed'; raDeg: number; decDeg: number }
  /** The Sun, the Moon or a planet, by name. */
  | { kind: 'solarSystem'; name: string }
  /** Anything else the app follows: its position from the center of the Earth right now, or null when unknown. */
  | { kind: 'followed'; read: () => ArrayLike<number> | null };

export interface SkyPlace {
  latDeg: number;
  lonDeg: number;
  altKm: number;
}

/** What an observer needs to find something. Times are Unix milliseconds. */
export interface SkySighting {
  /** Full IAU name of the constellation it is in. */
  constellation: string;
  /** Null when the observer is unknown. */
  local: {
    azimuthDeg: number;
    altitudeDeg: number;
    /** 'both' when it rises and sets; the other two never cross the horizon here in the next day. */
    visibility: 'both' | 'alwaysUp' | 'neverUp';
    riseMs: number | null;
    setMs: number | null;
  } | null;
}

const DEG = 180 / Math.PI;
/** Slightly over a day: the Moon can take 25 hours to rise again. */
const SEARCH_DAYS = 1.1;
/** Any distance far enough that the observer's place on Earth does not matter. */
const FAR_LIGHT_YEARS = 1000;

const NAMED_BODIES: ReadonlySet<string> = new Set([Body.Sun, Body.Moon, Body.Mercury, Body.Venus, Body.Mars, Body.Jupiter, Body.Saturn, Body.Uranus, Body.Neptune, Body.Pluto]);

/** True when the position of this body can be calculated for any time, not just now. */
export const isNamedBody = (name: string): boolean => NAMED_BODIES.has(name);

/** Brightness (magnitude) of the Sun, the Moon or a planet seen from Earth. */
export const bodyMagnitude = (name: string, date: Date): number => Illumination(name as Body, date).mag;

const toFixed = (position: Exclude<SkyPosition, { kind: 'solarSystem' }>): { raDeg: number; decDeg: number } | null => {
  if (position.kind === 'fixed') {
    return position;
  }
  const v = position.read();
  const range = v ? Math.hypot(v[0], v[1], v[2]) : 0;

  if (!v || !(range > 0)) {
    return null;
  }

  return { raDeg: (Math.atan2(v[1], v[0]) * DEG + 360) % 360, decDeg: Math.asin(v[2] / range) * DEG };
};

/** Constellation, direction, and next rise and set. Null when the position is unknown. */
export const sightingOf = (position: SkyPosition, place: SkyPlace | null, date: Date): SkySighting | null => {
  const time = MakeTime(date);
  let body: Body;
  let ra: number;
  let dec: number;

  if (position.kind === 'solarSystem') {
    body = position.name as Body;
    const seen = Equator(body, time, new Observer(place?.latDeg ?? 0, place?.lonDeg ?? 0, 0), false, true);

    ra = seen.ra;
    dec = seen.dec;
  } else {
    const fixed = toFixed(position);

    if (!fixed) {
      return null;
    }
    body = Body.Star1;
    ra = (((fixed.raDeg % 360) + 360) % 360) / 15;
    dec = fixed.decDeg;
    DefineStar(body, ra, dec, FAR_LIGHT_YEARS);
  }

  const constellation = Constellation(ra, dec).name;

  if (!place) {
    return { constellation, local: null };
  }

  const observer = new Observer(place.latDeg, place.lonDeg, place.altKm * 1000);
  const ofDate = Equator(body, time, observer, true, true);
  const horizon = Horizon(time, observer, ofDate.ra, ofDate.dec);
  const rise = SearchRiseSet(body, observer, +1, time, SEARCH_DAYS);
  const set = SearchRiseSet(body, observer, -1, time, SEARCH_DAYS);
  let visibility: 'both' | 'alwaysUp' | 'neverUp' = 'both';

  if (!rise && !set) {
    visibility = horizon.altitude > 0 ? 'alwaysUp' : 'neverUp';
  }

  return {
    constellation,
    local: {
      azimuthDeg: horizon.azimuth,
      altitudeDeg: horizon.altitude,
      visibility,
      riseMs: rise?.date.getTime() ?? null,
      setMs: set?.date.getTime() ?? null,
    },
  };
};
