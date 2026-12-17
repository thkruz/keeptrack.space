import { Line } from './line';
import { ObjToObjLine } from './obj-to-obj-line';
import { OrbitPathLine } from './orbit-path';
import { Path } from './path';
import { RefToRefLine } from './ref-to-ref-line';
import { SatRicLine } from './sat-ric-line';
import { SatScanEarthLine } from './sat-scan-earth-line';
import { SatToCelestialBodyLine } from './sat-to-celestial-body';
import { SatToRefLine } from './sat-to-ref-line';
import { SatToSunLine } from './sat-to-sun-line';
import { SensorMarkerLine } from './sensor-marker-line';
import { SensorScanHorizonLine } from './sensor-scan-horizon-line';
import { SensorToMoonLine } from './sensor-to-moon-line';
import { SensorToRaeLine } from './sensor-to-rae-line';
import { SensorToSatLine } from './sensor-to-sat-line';
import { SensorToSunLine } from './sensor-to-sun-line';
import { SurfaceLine } from './surface-line';

/**
 * The line classes the host defines. A line outside this set (a plugin subclass that overrides `draw` would receive the
 * live GL context and line manager) is refused by `LineManager.add`. `__tests__/host-lines.test.ts` fails when a class in
 * this folder that extends one of these is missing from the list.
 */
const HOST_LINE_CLASSES: readonly (abstract new (...args: never[]) => Line)[] = [
  Line,
  ObjToObjLine,
  OrbitPathLine,
  Path,
  RefToRefLine,
  SatRicLine,
  SatScanEarthLine,
  SatToCelestialBodyLine,
  SatToRefLine,
  SatToSunLine,
  SensorMarkerLine,
  SensorScanHorizonLine,
  SensorToMoonLine,
  SensorToRaeLine,
  SensorToSatLine,
  SensorToSunLine,
  SurfaceLine,
];

const HOST_PROTOTYPES = new Set<object>(HOST_LINE_CLASSES.map((c) => c.prototype as object));

export const hostLineClassNames = (): string[] => HOST_LINE_CLASSES.map((c) => c.name);

/** True when `line` is an instance of a host-defined line class and carries no own `draw` override. */
export const isHostLine = (line: unknown): line is Line => {
  if (typeof line !== 'object' || line === null || Object.hasOwn(line, 'draw')) {
    return false;
  }

  return HOST_PROTOTYPES.has(Object.getPrototypeOf(line) as object);
};
