import { SensorMath } from '@app/app/sensors/sensor-math';
import { SatInfoBoxSensor } from '@app/plugins/sat-info-box-sensor/sat-info-box-sensor';
import { OemSatellite } from '@keeptrack/plugin-api/catalog';
import { Satellite } from '@ootk/src/main';
import { vi } from 'vitest';

const makeOem = (rae?: unknown) => {
  const oem = Object.create(OemSatellite.prototype) as OemSatellite;

  if (rae) {
    (oem as unknown as { rae: unknown }).rae = rae;
  }

  return oem;
};
const mkSensor = (objName: string, inFov = true) => ({ objName, isRaeInFov: () => inFov }) as never;

describe('SatInfoBoxSensor OEM extra-sensor rows', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds one look per sensor from the ephemeris', () => {
    const rae = vi.fn((sensor: { objName: string }) => (sensor.objName === 'A' ? { az: 10, el: 20, rng: 500 } : { az: 30, el: 5, rng: 900 }));
    const oem = makeOem(rae);
    const out = (SatInfoBoxSensor as never as { getOemTearrAll_: (...a: unknown[]) => { objName: string; inView: boolean; el: number }[] }).getOemTearrAll_(
      oem,
      [mkSensor('A'), mkSensor('B', false)],
      new Date(0)
    );

    expect(out.map((t) => [t.objName, t.el, t.inView])).toEqual([
      ['A', 20, true],
      ['B', 5, false],
    ]);
  });

  describe('updateOtherSensors_', () => {
    type Call = (obj: unknown, sm: unknown, tm: unknown) => void;
    const call = SatInfoBoxSensor as never as { updateOtherSensors_: Call };
    const tm = { simulationTimeObj: new Date(0) };
    const two = { currentSensors: [mkSensor('A'), mkSensor('B')] };
    let box: HTMLDivElement;

    beforeEach(() => {
      box = document.createElement('div');
      box.id = 'sat-other-sensors';
      document.body.appendChild(box);
    });

    afterEach(() => {
      box.remove();
    });

    it('lists the sensors after the first for an OEM object', () => {
      call.updateOtherSensors_(
        makeOem(() => ({ az: 10, el: 20, rng: 500 })),
        two,
        tm
      );

      expect(box.style.display).toBe('flex');
      expect(box.textContent).toContain('B: 10.0');
      expect(box.textContent).not.toContain('A:');
    });

    it('lists the sensors after the first for a Satellite', () => {
      const sat = Object.create(Satellite.prototype) as Satellite;

      vi.spyOn(SensorMath, 'getTearrAll').mockReturnValue([
        { objName: 'A', az: 1, el: 2, rng: 3, inView: true },
        { objName: 'B', az: 4, el: 5, rng: 6, inView: false },
      ] as never);
      call.updateOtherSensors_(sat, two, tm);

      expect(box.textContent).toContain('B: 4.0');
    });

    it('does nothing when the container is missing', () => {
      box.remove();

      call.updateOtherSensors_({}, two, tm);

      expect(document.getElementById('sat-other-sensors')).toBeNull();
    });

    it('hides the row for a single sensor or a non-satellite object', () => {
      call.updateOtherSensors_(makeOem(), { currentSensors: [mkSensor('A')] }, tm);
      expect(box.style.display).toBe('none');
      call.updateOtherSensors_({}, two, tm);
      expect(box.style.display).toBe('none');
    });
  });
});
