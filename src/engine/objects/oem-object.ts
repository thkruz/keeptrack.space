import type { CameraType } from '@app/engine/camera/camera-type';
import type { rgbaArray } from '@app/engine/core/interfaces';
import type { Seconds, SpaceObject } from '@ootk/src/main';

/**
 * Brand key for OEM (ephemeris-driven) objects. `Symbol.for` so a second bundled copy of the
 * OemSatellite class resolves the same key and its instances still pass the brand check (a structured
 * clone does not carry prototype members, so the brand does not survive a worker message). The app's
 * OemSatellite class sets it on its prototype, so every instance and every subclass (including Pro)
 * would pass `instanceof OemSatellite`.
 */
export const OEM_OBJECT_BRAND: unique symbol = Symbol.for('keeptrack.oem-object');

/**
 * The members of an OEM object that engine code reads. The concrete class (OemSatellite)
 * lives in the app; the engine only depends on this contract.
 */
export interface OemObject extends SpaceObject {
  readonly [OEM_OBJECT_BRAND]: true;
  /** Opt in to tracking the rendered low-altitude dot at a constant standoff. */
  readonly followRenderedPosition?: boolean;
  /** Camera mode used whenever this object is selected, in place of the last satellite mode, which is left as it was for other objects. */
  readonly followCameraType?: CameraType;
  /** Name of the file/source the ephemeris came from */
  source: string;
  /** Dot colour (rgba, 0-255 rgb) */
  dotColor: rgbaArray;
  /** False when the attitude is tumbling and the mesh must not be oriented to the velocity frame */
  isStable: boolean;
  /** Interpolates and stores the state at simTime; returns [x, y, z, vx, vy, vz] or null when out of range */
  updatePosAndVel(simTime: Seconds): [number, number, number, number, number, number] | null;
}

/** Type guard for OEM objects; equivalent to `obj instanceof OemSatellite`. */
export function isOemObject(obj: unknown): obj is OemObject {
  return typeof obj === 'object' && obj !== null && (obj as Record<symbol, unknown>)[OEM_OBJECT_BRAND] === true;
}
