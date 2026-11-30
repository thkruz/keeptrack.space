import { SatMath } from '@app/app/analysis/sat-math';
import { DopMath } from '@app/engine/math/dop-math';
import { Degrees, Kilometers, Satellite } from '@ootk/src/main';
import { vi } from 'vitest';

const sat = (name: string, x: number, y: number, z: number) => ({ name, position: { x, y, z } }) as unknown as Satellite;

describe('DopMath.getDops (gates y2)', () => {
  const when = new Date('2024-01-01T00:00:00Z');
  const overhead = sat('OVERHEAD', 26560, 0, 0);
  const below = sat('BELOW', -26560, 0, 0);

  beforeEach(() => {
    // gmst 0 makes ECI equal ECEF so the geometry below is exact.
    vi.spyOn(SatMath, 'calculateTimeVariables').mockReturnValue({ gmst: 0 } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns N/A values when the observer position is missing', () => {
    const result = DopMath.getDops(when, [overhead], undefined as unknown as Degrees, 0 as Degrees);

    expect(result).toEqual({ pdop: 'N/A', hdop: 'N/A', gdop: 'N/A', vdop: 'N/A', tdop: 'N/A', visibleSats: 0 });
    expect(DopMath.getDops(when, [overhead], 0 as Degrees, undefined as unknown as Degrees).visibleSats).toBe(0);
  });

  it('counts only satellites above the default 10 degree mask', () => {
    const result = DopMath.getDops(when, [overhead, below], 0 as Degrees, 0 as Degrees);

    expect(result.visibleSats).toBe(1);
    expect(result.allSatAzEl).toBeUndefined();
  });

  it('applies a numeric elevation mask and an explicit altitude', () => {
    const result = DopMath.getDops(when, [overhead], 0 as Degrees, 0 as Degrees, 0 as Kilometers, 95 as Degrees);

    expect(result.visibleSats).toBe(0);
  });

  it('calls an azimuth-dependent mask function with each azimuth', () => {
    const mask = vi.fn(() => 0 as Degrees);

    const result = DopMath.getDops(when, [overhead], 0 as Degrees, 0 as Degrees, undefined, mask);

    expect(mask).toHaveBeenCalledTimes(1);
    expect(result.visibleSats).toBe(1);
  });

  it('reports every satellite position, visible or not, when asked', () => {
    const result = DopMath.getDops(when, [overhead, below], 0 as Degrees, 0 as Degrees, undefined, 10 as Degrees, true);

    expect(result.allSatAzEl?.map((s) => [s.name, s.isVisible])).toEqual([
      ['OVERHEAD', true],
      ['BELOW', false],
    ]);
    expect(result.allSatAzEl?.[0].el).toBeCloseTo(90, 3);
  });
});
