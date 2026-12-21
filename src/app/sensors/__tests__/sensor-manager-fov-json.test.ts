import { SensorManager } from '@app/app/sensors/sensorManager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SensorManager.drawFov', () => {
  let scanSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setupStandardEnvironment();
    scanSpy = vi.spyOn(lineManagerInstance, 'createSensorScanHorizon').mockImplementation(() => undefined as never);
    warnSpy = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    vi.spyOn(ServiceLocator.getSensorManager(), 'getSensorById').mockReturnValue(defaultSensor);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const draw = (objName: string, sensorId: number | null) => {
    vi.spyOn(ServiceLocator.getCatalogManager(), 'getSensorFromSensorName').mockReturnValue(sensorId as never);
    const s = defaultSensor.clone();

    s.objName = objName;
    SensorManager.drawFov(s);
  };

  it('warns and draws nothing when the sensor is not in the catalog', () => {
    draw('CODSFS', null);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(scanSpy).not.toHaveBeenCalled();
  });

  it.each(['CODSFS', 'BLEAFB', 'CLRSFS', 'THLSFB'])('draws two scan faces for %s', (name) => {
    draw(name, 3);

    expect(scanSpy.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [1, 2],
      [2, 2],
    ]);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('draws three scan faces for RAFFYL', () => {
    draw('RAFFYL', 3);

    expect(scanSpy.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('draws one scan face for COBRADANE', () => {
    draw('COBRADANE', 3);

    expect(scanSpy.mock.calls.map((c) => [c[1], c[2]])).toEqual([[1, 1]]);
  });

  it('warns for a sensor with no scan-horizon definition', () => {
    draw('UNKNOWNSENSOR', 3);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(scanSpy).not.toHaveBeenCalled();
  });
});

describe('SensorManager.loadSensorJson branches', () => {
  let mgr: SensorManager;

  beforeEach(() => {
    setupStandardEnvironment();
    mgr = new SensorManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the persisted sensor when called without arguments', () => {
    const getSpy = vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue('[null, 7]');
    const setSpy = vi.spyOn(mgr, 'setSensor').mockImplementation(() => undefined);

    mgr.loadSensorJson();

    expect(getSpy).toHaveBeenCalled();
    expect(setSpy).toHaveBeenCalledWith(null, 7);
  });

  it('does nothing for an empty persisted value', () => {
    vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue('');
    const setSpy = vi.spyOn(mgr, 'setSensor').mockImplementation(() => undefined);

    mgr.loadSensorJson();

    expect(setSpy).not.toHaveBeenCalled();
  });

  it('does nothing when the JSON is the literal null', () => {
    const setSpy = vi.spyOn(mgr, 'setSensor').mockImplementation(() => undefined);

    mgr.loadSensorJson('null');

    expect(setSpy).not.toHaveBeenCalled();
  });

  it('passes a sensor collection name (no objName) straight through to setSensor', () => {
    const setSpy = vi.spyOn(mgr, 'setSensor').mockImplementation(() => undefined);

    mgr.loadSensorJson('["NorthAmerica", 2]');

    expect(setSpy).toHaveBeenCalledWith('NorthAmerica', 2);
  });

  it('looks up a single stored sensor by objName in the catalog', () => {
    const setSpy = vi.spyOn(mgr, 'setSensor').mockImplementation(() => undefined);

    mgr.loadSensorJson(JSON.stringify([{ objName: 'NOSUCHSENSOR' }, 4]));

    expect(setSpy).toHaveBeenCalledWith(undefined, 4);
  });

  it('removes the persisted entry when setSensor throws', () => {
    vi.spyOn(mgr, 'setSensor').mockImplementation(() => {
      throw new Error('bad sensor');
    });
    const removeSpy = vi.spyOn(PersistenceManager.getInstance(), 'removeItem').mockImplementation(() => undefined);

    mgr.loadSensorJson('[null, 9]');

    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a bare string', '"abc"'],
    ['a number', '5'],
    ['a boolean', 'true'],
    ['an object', '{"objName":"X"}'],
    ['an empty array', '[]'],
    ['a non-string sensor name', '[7, 1]'],
    ['an object with no objName', '[{"lat":1}, 1]'],
    ['a non-numeric sensor id', '["NorthAmerica", "two"]'],
    ['a fractional sensor id', '["NorthAmerica", 1.5]'],
    ['text that is not JSON', '{oops'],
  ])('falls back to no sensor and drops the stored value for %s, without writing it back', (_name, json) => {
    const setSpy = vi.spyOn(mgr, 'setSensor').mockImplementation(() => undefined);
    const removeSpy = vi.spyOn(PersistenceManager.getInstance(), 'removeItem').mockImplementation(() => undefined);
    const saveSpy = vi.spyOn(PersistenceManager.getInstance(), 'saveItem').mockImplementation(() => undefined);

    expect(() => mgr.loadSensorJson(json)).not.toThrow();

    expect(setSpy).not.toHaveBeenCalled();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });
});
