import { sensors } from '@app/app/data/catalogs/sensors';
import { TearrType } from '@app/app/sensors/sensor-math';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { LookAnglesPlugin } from '@app/plugins/sensor/look-angles-plugin';
import { Degrees, Kilometers } from '@ootk/src/main';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('LookAnglesPlugin multi-sensor review fixes', () => {
  let plugin: LookAnglesPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  const base = { az: 120 as Degrees, el: 25 as Degrees, rng: 900 as Kilometers };
  const rise = (time: string, objName: string) => ({ ...base, time, objName, type: TearrType.RISE });
  const set = (time: string, objName: string) => ({ ...base, time, objName, type: TearrType.SET });
  const startMs = Date.UTC(2026, 9, 16, 6, 0, 0);
  const lastInView = (looks: unknown[]) => {
    const rows = p().constructor.buildExportRows_(looks, 'S', { startMs, lengthSec: 1800 }) as Record<string, unknown>[];

    return rows[rows.length - 1]['Time in view (s)'];
  };
  const cells = (rowIdx: number) => Array.from(getEl('looks')!.querySelectorAll('tr')[rowIdx].querySelectorAll('td')).map((c) => c.textContent);

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new LookAnglesPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('export Sensor column uses each row objName and falls back only for rows without one', () => {
    const rows = p().constructor.buildExportRows_(
      [
        { ...base, time: '2026-10-16 06:00:00', objName: 'ONLY' },
        { ...base, time: '2026-10-16 06:01:00' },
      ],
      'Fallback'
    ) as Record<string, unknown>[];

    expect(rows.map((r) => r.Sensor)).toEqual(['ONLY', 'Fallback']);
  });

  it('framing is computed from the first sensor rows only', () => {
    const looks = [rise('2026-10-16 06:00:00', 'A'), set('2026-10-16 06:10:00', 'A'), rise('2026-10-16 06:00:00', 'B'), set('2026-10-16 06:20:00', 'B')];

    expect(lastInView(looks)).toBe(600);
  });

  it('framing is empty when the first selected sensor has no passes but the second does', () => {
    ServiceLocator.getSensorManager().currentSensors = [
      { ...defaultSensor, objName: 'A' },
      { ...sensors.GEODDSSOC, objName: 'B' },
    ];

    expect(lastInView([rise('2026-10-16 06:00:00', 'B'), set('2026-10-16 06:10:00', 'B')])).toBe(0);
  });

  it('tags rows with the sensor when several sensors are selected even if only one has rows', () => {
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor, sensors.GEODDSSOC];
    p().populateSideMenuTable_([{ ...base, time: '2026-10-16 06:00:00', objName: 'ONLY', type: TearrType.RISE }], ServiceLocator.getTimeManager());

    expect(getEl('looks')!.querySelector('.la-sensor-tag')?.textContent).toContain('ONLY');
  });

  it('shows the optical column when any selected sensor is optical, with a dash for non-optical rows', () => {
    ServiceLocator.getSensorManager().currentSensors = [defaultSensor, sensors.GEODDSSOC];
    p().populateSideMenuTable_(
      [
        { ...base, time: '2026-10-16 06:00:00', objName: 'RADAR', sunlit: true },
        { ...base, time: '2026-10-16 06:01:00', objName: 'GEODDSSOC', sunlit: true, opticalVisible: true },
      ],
      ServiceLocator.getTimeManager()
    );

    const header = cells(0);

    expect(header).toContain('Optically visible');
    expect(cells(1)[header.indexOf('Optically visible')]).toBe('-');
    expect(cells(2)[header.indexOf('Optically visible')]).toBe('Yes');
  });
});
