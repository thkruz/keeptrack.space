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
