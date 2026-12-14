import { SensorMath } from '@app/app/sensors/sensor-math';
import { SatMath } from '@app/engine/math/sat-math';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { SatInfoBoxSensor } from '@app/plugins/sat-info-box-sensor/sat-info-box-sensor';
import { Degrees, Kilometers, SatelliteRecord, SpaceObjectType } from '@ootk/src/main';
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
