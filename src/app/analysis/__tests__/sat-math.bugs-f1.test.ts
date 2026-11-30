/* eslint-disable no-undefined */
import { SatMath } from '@app/app/analysis/sat-math';

type Vec = { x: number; y: number; z: number };
const asSat = (position: Vec | undefined, velocity?: Vec | undefined) => ({ position, velocity }) as never;

/*
 * The undefined-position guards were removed in be3c9461b as dead code, but they sat BELOW the
 * pos1.x === pos2.x comparison, so a missing position surfaced as "Cannot read properties of undefined".
 * Their messages ('Sat1 position is undefined', 'Sat2 position is undefined', next to the kept velocity
 * messages) are the intended errors; the guards belong above the comparison.
 */
describe('SatMath.getAngleBetweenTwoSatellites missing position (F1 item 3)', () => {
  const ok = { x: 1, y: 0, z: 0 };
  const v = { x: 0, y: 0, z: 1 };

  it('throws "Sat1 position is undefined" when sat1 has no position', () => {
    expect(() => SatMath.getAngleBetweenTwoSatellites(asSat(undefined, v), asSat(ok, v))).toThrow('Sat1 position is undefined');
  });

  it('throws "Sat2 position is undefined" when sat2 has no position', () => {
    expect(() => SatMath.getAngleBetweenTwoSatellites(asSat(ok, v), asSat(undefined, v))).toThrow('Sat2 position is undefined');
  });

  it('reports sat1 first when both positions are missing', () => {
    expect(() => SatMath.getAngleBetweenTwoSatellites(asSat(undefined, v), asSat(undefined, v))).toThrow('Sat1 position is undefined');
  });
});

/*
 * Two-face sensor, each face's azimuth window tested on its own. A window with min > max runs through north
 * (e.g. 350 to 10 degrees contains 355 and 5 but not 180); a window with min <= max does not
 * (e.g. 100 to 200 contains 150 but not 50 or 250). Elevation 0-90 and range 0-5000 km on both faces, so
 * only azimuth decides. Azimuths are chosen by hand against those definitions.
 */
describe('SatMath.checkIsInView two-face azimuth wrap (F1 item 4)', () => {
  const sensor = (face1: [number, number], face2: [number, number]) =>
    ({
      minAz: face1[0],
      maxAz: face1[1],
      minEl: 0,
      maxEl: 90,
      minRng: 0,
      maxRng: 5000,
      minAz2: face2[0],
      maxAz2: face2[1],
      minEl2: 0,
      maxEl2: 90,
      minRng2: 0,
      maxRng2: 5000,
    }) as never;
  const inView = (s: never, az: number) => SatMath.checkIsInView(s, { rng: 1000 as never, az: az as never, el: 45 as never });

  it('primary wraps through north (350-10), secondary does not (100-200)', () => {
    const s = sensor([350, 10], [100, 200]);

    // Inside the primary face
    expect(inView(s, 355)).toBe(true);
    expect(inView(s, 5)).toBe(true);
    // Inside the secondary face
    expect(inView(s, 150)).toBe(true);
    // Outside both: 50 is below 100 and above 10; 250 and 300 are above 200 and below 350
    expect(inView(s, 50)).toBe(false);
    expect(inView(s, 250)).toBe(false);
    expect(inView(s, 300)).toBe(false);
  });

  it('primary does not wrap (100-200), secondary wraps through north (300-20)', () => {
    const s = sensor([100, 200], [300, 20]);

    // Inside the primary face
    expect(inView(s, 150)).toBe(true);
    // Inside the secondary face
    expect(inView(s, 350)).toBe(true);
    expect(inView(s, 10)).toBe(true);
    // Outside both: 50 is above 20 and below 100; 250 is above 200 and below 300
    expect(inView(s, 50)).toBe(false);
    expect(inView(s, 250)).toBe(false);
  });

  it('both faces wrap (350-10 and 300-20)', () => {
    const s = sensor([350, 10], [300, 20]);

    expect(inView(s, 355)).toBe(true);
    expect(inView(s, 15)).toBe(true);
    expect(inView(s, 310)).toBe(true);
    expect(inView(s, 180)).toBe(false);
    expect(inView(s, 100)).toBe(false);
  });

  it('neither face wraps (10-60 and 100-200)', () => {
    const s = sensor([10, 60], [100, 200]);

    expect(inView(s, 30)).toBe(true);
    expect(inView(s, 150)).toBe(true);
    expect(inView(s, 80)).toBe(false);
    expect(inView(s, 250)).toBe(false);
  });
});
