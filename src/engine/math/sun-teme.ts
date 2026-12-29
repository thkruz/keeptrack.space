import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, Sun, Vector3D } from '@ootk/src/main';

/**
 * The position of the Sun in TEME (km), the frame of SGP4 positions, GMST and the scene.
 *
 * ootk's `Sun.eci` gives J2000. Precession has moved that frame about 0.38 degrees away from TEME by 2027, which is
 * most of the Sun's width. Use this function whenever the Sun is combined with a satellite, a site turned by GMST or
 * the scene.
 *
 * Workers import this file: keep it free of DOM and ServiceLocator imports.
 */
export const sunTeme = (time: Date): Vector3D<Kilometers> => {
  const still = new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);

  return new J2000(new EpochUTC((time.getTime() / 1000) as Seconds), Sun.eci(time), still).toTEME().position;
};
