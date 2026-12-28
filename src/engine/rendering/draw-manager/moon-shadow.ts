import { eclipseMissKm, MOON_RADIUS_KM, SUN_RADIUS_KM } from '@app/engine/rendering/three/fx/eclipse/eclipse-math';
import { WGS84_A_KM } from '@app/engine/utils/constants';
import { EpochUTC, J2000, type Kilometers, type KilometersPerSecond, type Seconds, Vector3D } from '@ootk/src/main';
import { Body, BackdatePosition as backdatePosition, KM_PER_AU } from 'astronomy-engine';

/** Faster than the Moon ever moves around the Earth (1.08 km/s) */
const SHADOW_KM_PER_S = 1.2;
/** Closer than the Moon is to the shadow line when it crosses to the day side */
const FAR_KM = 300_000;

type Quad = [number, number, number, number];

/**
 * Where a body is as seen from the Earth (km, TEME): the time its light needs is taken off, which puts the shadow where it
 * really falls. `Earth.lightDirection` cannot be used here: it is 0.4 degrees off (it is J2000), which is 2,500 km of shadow.
 */
const fromEarth = (body: Body, time: Date): Vector3D<Kilometers> => {
  const { x, y, z } = backdatePosition(time, Body.Earth, body, false);
  const still = new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);
  const position = new Vector3D((x * KM_PER_AU) as Kilometers, (y * KM_PER_AU) as Kilometers, (z * KM_PER_AU) as Kilometers);

  return new J2000(new EpochUTC((time.getTime() / 1000) as Seconds), position, still).toTEME().position;
};

/** The Sun and the Moon for the shadow of the Moon on the Earth. Both backends read the same numbers. */
export class MoonShadow {
  /** Center from the middle of the Earth in scene axes (TEME, km), and radius (km) */
  readonly sun: Quad = [0, 0, 0, SUN_RADIUS_KM];
  /** The radius is 0 while the shadow misses the Earth. */
  readonly moon: Quad = [0, 0, 0, 0];
  private checkedMs_ = -Infinity;
  /** No shadow can reach the Earth within this time of the last check. */
  private quietMs_ = 0;

  update(time: Date): void {
    const awayMs = Math.abs(time.getTime() - this.checkedMs_);

    // Also stops at a broken date
    if (!(awayMs > 0 && awayMs >= this.quietMs_)) {
      return;
    }
    const sun = fromEarth(Body.Sun, time);
    const moon = fromEarth(Body.Moon, time);
    const missKm = eclipseMissKm({ sun: [sun.x, sun.y, sun.z], moon: [moon.x, moon.y, moon.z], sunRadiusKm: SUN_RADIUS_KM, moonRadiusKm: MOON_RADIUS_KM }, [0, 0, 0], WGS84_A_KM);

    this.checkedMs_ = time.getTime();
    this.quietMs_ = (Math.min(Math.max(missKm, 0), FAR_KM) / SHADOW_KM_PER_S) * 1000;
    this.sun.splice(0, 3, sun.x, sun.y, sun.z);
    this.moon.splice(0, 4, moon.x, moon.y, moon.z, missKm > 0 ? 0 : MOON_RADIUS_KM);
  }
}
