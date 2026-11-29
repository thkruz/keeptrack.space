import { SensorMath } from '@app/app/sensors/sensor-math';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { vi } from 'vitest';

describe('SensorMath.getSunTimes (retained no-op)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports a missing satellite record through the debug log and returns nothing', () => {
    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
    const sat = { ...defaultSat, satrec: undefined } as unknown as typeof defaultSat;

    expect(SensorMath.getSunTimes(sat, [defaultSensor])).toBeUndefined();
    expect(debug).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledWith('No satellite record');
  });

  it('stays silent and returns nothing for a satellite that has a record', () => {
    const debug = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);

    expect(SensorMath.getSunTimes(defaultSat, [defaultSensor])).toBeUndefined();
    expect(debug).not.toHaveBeenCalled();
  });
});
