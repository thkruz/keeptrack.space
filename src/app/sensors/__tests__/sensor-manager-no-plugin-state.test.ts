import { SensorManager } from '@app/app/sensors/sensorManager';

describe('SensorManager holds no plugin-owned state', () => {
  it('has no custom-sensor menu flag, multi-site rows or secondary-sensor setter for plugins to write', () => {
    const sm = new SensorManager() as unknown as Record<string, unknown>;

    expect('isCustomSensorMenuOpen' in sm).toBe(false);
    expect('lastMultiSiteArray' in sm).toBe(false);
    expect(sm.setCustomSensorMenuOpen).toBeUndefined();
    expect(sm.setLastMultiSiteArray).toBeUndefined();
    expect(sm.setSecondarySensors).toBeUndefined();
  });
});
