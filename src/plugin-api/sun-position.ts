import { sunTeme as engineSunTeme } from '@app/engine/math/sun-teme';
import type { Kilometers, Vector3D } from '@ootk/src/main';

/** Position of the Sun in TEME (km), the frame of SGP4 positions, GMST and the scene. ootk's `Sun.eci` gives J2000. */
export const sunTeme = (time: Date): Vector3D<Kilometers> => engineSunTeme(time);
