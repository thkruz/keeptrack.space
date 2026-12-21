import { ServiceLocator } from '@app/engine/core/service-locator';
import { SensorMath } from '@keeptrack/plugin-api/analysis';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { computeTearr } from '../tearr';

describe('computeTearr', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('matches the app readout (SensorMath.getTearrAll) for the same satellite, sensor and time', () => {
    const date = new Date('2023-01-01T12:00:00Z');
    const tearr = computeTearr(defaultSat, defaultSensor, date);
    const legacy = SensorMath.getTearrAll(defaultSat, [defaultSensor], date)[0];

    expect(tearr.objName).toBe(defaultSat.name);
    expect(tearr.time).toBe(date.toISOString());
    expect(tearr.lat).toBeCloseTo(legacy.lat as number, 1);
    expect(tearr.lon).toBeCloseTo(legacy.lon as number, 1);
    expect(tearr.alt).toBeCloseTo(legacy.alt as number, 0);
    expect(tearr.az).toBeCloseTo(legacy.az as number, 1);
    expect(tearr.el).toBeCloseTo(legacy.el as number, 1);
    expect(tearr.rng).toBeCloseTo(legacy.rng as number, 0);
    expect(tearr.inView).toBe(legacy.inView);
  });

  it('defaults the time to the simulation clock', () => {
    const sim = ServiceLocator.getTimeManager().simulationTimeObj;

    expect(computeTearr(defaultSat, defaultSensor).time).toBe(sim.toISOString());
  });

  it('returns null look angles and inView false when the satellite cannot be propagated', () => {
    const date = new Date('2023-01-01T12:00:00Z');
    const broken = Object.create(defaultSat, {
      lla: { value: () => null },
      rae: { value: () => null },
    }) as typeof defaultSat;
    const tearr = computeTearr(broken, defaultSensor, date);

    expect(tearr).toMatchObject({ az: null, el: null, rng: null, inView: false });
    expect(tearr.lat).toBeUndefined();
  });

  it('rejects a missing satellite or sensor and an invalid date', () => {
    expect(() => computeTearr(null as never, defaultSensor)).toThrow(TypeError);
    expect(() => computeTearr(defaultSat, null as never)).toThrow(TypeError);
    expect(() => computeTearr(defaultSat, defaultSensor, new Date(Number.NaN))).toThrow(RangeError);
  });
});
