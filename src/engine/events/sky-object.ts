import type { SolarBody } from '@app/engine/core/interfaces';

/** A star the user clicked. */
export interface SkyStar {
  kind: 'star';
  name: string;
  /** Visual magnitude, or null when the catalog has none. */
  magnitude: number | null;
  /** Surface temperature (K), or null when the catalog has none. */
  temperatureK: number | null;
  /** Position on the sky (rad, J2000). */
  ra: number;
  dec: number;
}

/** A planet, dwarf planet, moon or asteroid the user clicked. */
export interface SkyBody {
  kind: 'body';
  name: SolarBody;
  /** What it is, for example "Gas Giant". */
  typeText: string;
  /** The planet a moon orbits; null for anything that orbits the Sun. */
  parent: string | null;
  /** Mean distance (km) from the parent, or from the Sun when there is no parent. Null when unknown. */
  orbitRadiusKm: number | null;
  orbitPeriodDays: number | null;
}

/** A spacecraft far from Earth the user clicked, for example Voyager 1. */
export interface SkySpacecraft {
  kind: 'spacecraft';
  name: string;
}

/** Something on the sky that is not in orbit around Earth as a satellite. Clicking one never moves the camera. */
export type SkyObject = SkyStar | SkyBody | SkySpacecraft;

/** Where on the canvas a click hit nothing (CSS pixels from its top left corner). */
export interface EmptySkyClick {
  x: number;
  y: number;
}
