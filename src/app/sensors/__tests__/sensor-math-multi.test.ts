import { SensorMath } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { SatInfoBoxSensor } from '@app/plugins/sat-info-box-sensor/sat-info-box-sensor';
import { Degrees, Kilometers, SatelliteRecord, Sgp4, SpaceObjectType } from '@ootk/src/main';
import { vi } from 'vitest';

const makeSensor = (objName: string) =>
  new DetailedSensor({
    objName,
    lat: 0 as Degrees,
    lon: 0 as Degrees,
    alt: 0 as Kilometers,
    type: SpaceObjectType.PHASED_ARRAY_RADAR,
    minAz: 0 as Degrees,
    maxAz: 360 as Degrees,
    minEl: 10 as Degrees,
    maxEl: 90 as Degrees,
    minRng: 0 as Kilometers,
    maxRng: 50000 as Kilometers,
  });

const high = makeSensor('HIGH');
const low = makeSensor('LOW');
const satrec = {} as SatelliteRecord;
const now = new Date(Date.UTC(2025, 0, 1));

describe('SensorMath multi-sensor TEARR', () => {
  beforeEach(() => {
    vi.spyOn(SatMath, 'getRae').mockImplementation((_d: Date, _s: SatelliteRecord, sensor: DetailedSensor) =>
      sensor.objName === 'HIGH' ? { az: 100 as Degrees, el: 60 as Degrees, rng: 700 as Kilometers } : { az: 200 as Degrees, el: 5 as Degrees, rng: 2000 as Kilometers }
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns one look per sensor in order, each from its own sensor', () => {
    const looks = SensorMath.getTearDataAll(now, satrec, [high, low]);

    expect(looks.map((l) => l.objName)).toEqual(['HIGH', 'LOW']);
    expect(looks[0]).toMatchObject({ az: 100, el: 60, rng: 700, inView: true });
    expect(looks[1]).toMatchObject({ az: 200, el: 5, rng: 2000, inView: false });
  });

  it('keeps getTearData equal to the first entry of getTearDataAll', () => {
    expect(SensorMath.getTearData(now, satrec, [high, low])).toEqual(SensorMath.getTearDataAll(now, satrec, [high, low])[0]);
  });

  it('formats the sensors after the first for the info box', () => {
    const lines = SatInfoBoxSensor.formatOtherSensorLines([
      { objName: 'HIGH', az: 100, el: 60, rng: 700, inView: true },
      { objName: 'LOW', az: 200, el: 5, rng: 2000, inView: false },
    ]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('LOW: 200.0° / 5.0° / 2000 km');
  });
});

describe('SensorMath multi-sensor review fixes', () => {
  const sat = { satrec: { satnum: '1', no: 0.06 } } as never;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const useSensors = (list: DetailedSensor[]) => {
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ verifySensors: (s?: DetailedSensor[]) => s ?? list } as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ simulationTimeObj: now } as never);
  };
  const useFailedPropagation = () => {
    useSensors([high, low]);
    vi.spyOn(SatMath, 'calculateTimeVariables').mockReturnValue({ m: 1, gmst: 0 } as never);
    vi.spyOn(Sgp4, 'propagate').mockReturnValue({ position: false, velocity: false } as never);
  };

  it('getTearrAll rows carry each sensor objName, also when propagation fails', () => {
    useFailedPropagation();

    expect(SensorMath.getTearrAll(sat, [high, low]).map((t) => t.objName)).toEqual(['HIGH', 'LOW']);
  });

  it('getTearr computes only the first sensor', () => {
    useFailedPropagation();
    const spy = vi.spyOn(SensorMath as never, 'getTearrForSensor_');

    expect(SensorMath.getTearr(sat, [high, low]).objName).toBe('HIGH');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('nextpassList lists the passes of every sensor and says whose they are', () => {
    useSensors([high, low]);
    vi.spyOn(SensorMath as unknown as Record<string, (...args: unknown[]) => unknown>, 'nextNpassesForSensor_').mockImplementation((_sat, sensor) =>
      sensor === high ? [now] : [now, later]
    );
    const later = new Date(now.getTime() + 60_000);

    expect(SensorMath.nextpassList([sat], [high, low], 30, 1).map((p) => [p.sensor?.objName, p.time])).toEqual([
      ['HIGH', now],
      ['LOW', now],
      ['LOW', later],
    ]);
  });

  it('selectionKey changes with the sensors, their order and their limits', () => {
    const key = SensorMath.selectionKey([high, low]);

    expect(SensorMath.selectionKey([high, low])).toBe(key);
    expect(SensorMath.selectionKey([high])).not.toBe(key);
    for (const change of [{ maxRng: 1 }, { alt: 2 }, { maxAz2: 90 }, { elevationMasks: [{ az: 0, el: 20 }] }, { interpolateMask: true }, { fovParams: { halfAngle: 3 } }]) {
      expect(SensorMath.selectionKey([high, { ...low, ...change } as never]), JSON.stringify(change)).not.toBe(key);
    }
  });

  it('nextNpasses searches only the first sensor', () => {
    useSensors([high, low]);
    const spy = vi.spyOn(SensorMath as unknown as Record<string, () => unknown>, 'nextNpassesForSensor_').mockReturnValue([now]);

    expect(SensorMath.nextNpasses(sat, [high, low], 1, 30, 1)).toEqual([now]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.calls[0] as unknown[])[1]).toBe(high);
  });
});
