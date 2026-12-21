import { Tle as AppTle } from '@app/engine/ootk/src/main';
import { Tle as WorkerTle } from '@ootk/src/main';
import { type Seconds, Sgp4OpsMode, Tle } from 'ootk';
import { expect, it } from 'vitest';

it('shares improved SGP4 across app, worker and plugin imports while honoring an explicit AFSPC request', () => {
  expect(AppTle).toBe(Tle);
  expect(WorkerTle).toBe(Tle);
  // WGS72 TEME y (+1 second), independently computed with python-sgp4 2.27 for OOTK #76.
  const l1 = '1 00005U 24001A   24100.50000000  .00000000  00000+0  00000+0 0  9992';
  const l2 = '2 00005   0.0000   0.0000 0000000   0.0000   0.0000 01.00000000    08';
  const y = (tle: Tle) => tle.propagate(tle.epoch.roll(1 as Seconds)).position.y;

  expect(y(new Tle(l1, l2))).toBeCloseTo(7.810828946, 6);
  expect(y(new Tle(l1, l2, Sgp4OpsMode.AFSPC))).toBeCloseTo(7.774328484, 6);
});
