import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { Degrees, Kilometers, SpaceObjectType } from '@ootk/src/main';

const radar = (over: Record<string, unknown> = {}) =>
  new DetailedSensor({
    objName: 'TESTRADAR',
    lat: 10 as Degrees,
    lon: 20 as Degrees,
    alt: 0 as Kilometers,
    type: SpaceObjectType.PHASED_ARRAY_RADAR,
    minAz: 0 as Degrees,
    maxAz: 180 as Degrees,
    minEl: 5 as Degrees,
    maxEl: 80 as Degrees,
    minRng: 100 as Kilometers,
    maxRng: 3000 as Kilometers,
    ...over,
  } as ConstructorParameters<typeof DetailedSensor>[0]);

describe('DetailedSensor.getFaceFovs', () => {
  it('returns a single-element array for a single-face sensor', () => {
    const s = radar();
    const fovs = s.getFaceFovs();

    expect(fovs).toHaveLength(1);
    expect(fovs![0].minRange).toBe(100);
  });

  it('returns undefined when there is no internal sensor', () => {
    const s = radar();

    (s as unknown as { sensor_: unknown }).sensor_ = undefined;

    expect(s.getFaceFovs()).toBeUndefined();
  });

  it('returns the per-face fovs of a multi-face phased array', () => {
    const s = radar({
      boresightAz: [30, 300] as Degrees[],
      boresightEl: [80, 80] as Degrees[],
      fovParams: { halfAngle: 80, minorHalfAngle: 1, rollAngle: 0, minRange: 100, maxRange: 3000, minElevation: 0 },
    });

    expect(s.getFaceFovs()!.map((f) => f.boresightAz)).toEqual([30, 300]);
  });
});
