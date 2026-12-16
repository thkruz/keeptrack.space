import { SensorManager } from '@app/app/sensors/sensorManager';
import { defaultSensor } from '@test/environment/apiMocks';

describe('SensorManager state setters used by the sensor plugins', () => {
  it('setCustomSensorMenuOpen sets the flag the custom sensor menu reads', () => {
    const sm = new SensorManager();

    sm.setCustomSensorMenuOpen(true);
    expect(sm.isCustomSensorMenuOpen).toBe(true);
    sm.setCustomSensorMenuOpen(false);
    expect(sm.isCustomSensorMenuOpen).toBe(false);
  });

  it('setLastMultiSiteArray stores the rows the multi-site menu last computed', () => {
    const sm = new SensorManager();
    const rows = [{ az: 1 }] as unknown as typeof sm.lastMultiSiteArray;

    sm.setLastMultiSiteArray(rows);
    expect(sm.lastMultiSiteArray).toBe(rows);
  });

  it('setSecondarySensors replaces the secondary sensor list', () => {
    const sm = new SensorManager();
    const sensors = [defaultSensor];

    sm.setSecondarySensors(sensors);
    expect(sm.secondarySensors).toBe(sensors);
  });
});
