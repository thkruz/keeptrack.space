import {
  interpolateRows,
  j2000ToTemeRotation,
  ORBIT_ANCHOR_COUNT,
  sampleOrbitPath,
  trailRotationTable,
} from '@app/engine/rendering/draw-manager/celestial-bodies/orbit-path-samples';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '@ootk/src/main';
import { BackdatePosition, Body, KM_PER_AU } from 'astronomy-engine';

const DAY = 86400;
const START = Date.UTC(2026, 11, 25) / 1000;

const teme = (body: Body, time: Date) => {
  const p = BackdatePosition(time, Body.Sun, body, false);
  const km = new Vector3D((p.x * KM_PER_AU) as Kilometers, (p.y * KM_PER_AU) as Kilometers, (p.z * KM_PER_AU) as Kilometers);
  const still = new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);

  return new J2000(new EpochUTC((time.getTime() / 1000) as Seconds), km, still).toTEME().position;
};

describe('sampleOrbitPath', () => {
  // Radius in km: a ring that misses its planet by less than a tenth of this still goes through it.
  it.each([
    [Body.Mercury, 87.969, 2439.7],
    [Body.Mars, 686.98, 3389.5],
    [Body.Jupiter, 4332.59, 69911],
  ])('stays within a tenth of a radius of the exact orbit: %s', (body, days, radius) => {
    const count = 8192;
    const step = (days * DAY) / count;
    const points = sampleOrbitPath((time) => teme(body, time), START, step, count);
    let worst = 0;

    expect(points).toHaveLength(count);
    for (let i = 0; i < count; i += 37) {
      const p = teme(body, new Date((START + i * step) * 1000));

      worst = Math.max(worst, Math.hypot(points![i][0] - p.x, points![i][1] - p.y, points![i][2] - p.z));
    }
    expect(worst).toBeLessThan(radius / 10);
  });

  it('asks for a small share of the points it returns', () => {
    const positionAt = vi.fn((time: Date) => ({ x: time.getTime(), y: 1, z: 2 }));

    sampleOrbitPath(positionAt, 0, 10, 8192);
    expect(positionAt).toHaveBeenCalledTimes(ORBIT_ANCHOR_COUNT);
  });

  it('gives up when a position is missing', () => {
    expect(sampleOrbitPath((time) => (time.getTime() > 5000 ? null : { x: 0, y: 0, z: 0 }), 0, 1, 100)).toBeNull();
  });
});

describe('interpolateRows', () => {
  it('reproduces a cubic, ends included', () => {
    const cubic = (t: number) => 2 * t ** 3 - t + 5;
    const rows = interpolateRows(
      [0, 1, 2, 3, 4, 5].map((t) => [cubic(t)]),
      11
    );

    rows.forEach(([value], i) => expect(value).toBeCloseTo(cubic(i / 2), 9));
  });

  it('refuses too few anchors', () => {
    expect(() => interpolateRows([[1], [2], [3]], 5)).toThrow('four');
  });
});

it('the trail rotation stays within an arcsecond of the exact one', () => {
  const from = Date.UTC(1990, 0, 1);
  const to = Date.UTC(2048, 0, 1);
  const table = trailRotationTable(from, to, 8192);
  let worst = 0;

  for (let i = 0; i < 8192; i += 101) {
    const exact = j2000ToTemeRotation(new Date(from + ((to - from) * i) / 8191)).flat();

    worst = Math.max(worst, ...table[i].map((value, k) => Math.abs(value - exact[k])));
  }
  expect(worst * 206265).toBeLessThan(1);
  expect(trailRotationTable(from, to, 8192)).toBe(table);
});
