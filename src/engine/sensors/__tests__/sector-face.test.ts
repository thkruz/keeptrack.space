import { sensors } from '@app/app/data/catalogs/sensors';
import { SatMath } from '@app/engine/math/sat-math';
import { SensorFovMesh } from '@app/engine/rendering/draw-manager/sensor-fov-mesh';
import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { isInSectorFace } from '@app/engine/sensors/sector-face';
import { workerCheckIsInViewMasked } from '@app/webworker/shared/pass-worker-helpers';
import { Degrees, Kilometers, rae2eci } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const D = Math.PI / 180;

/** The reference: the angle between a look direction and the direction that a tilted face points at. */
const offBoresight = (az: number, el: number, boresightAz: number, boresightEl: number): number => {
  const cos = Math.sin(el * D) * Math.sin(boresightEl * D) + Math.cos(el * D) * Math.cos(boresightEl * D) * Math.cos((az - boresightAz) * D);

  return Math.acos(Math.max(-1, Math.min(1, cos))) / D;
};

const eglin = sensors.EGLAFB as DetailedSensor;
const sees = (sensor: DetailedSensor, az: number, el: number, rng = 10_000) => SatMath.checkIsInView(sensor, { az: az as Degrees, el: el as Degrees, rng: rng as Kilometers });

describe('a radar face tilted past the zenith', () => {
  it('sees exactly the part of its own meridian within 60 degrees of the boresight (Eglin, face tilted 45 degrees, facing south)', () => {
    let seen = 0;

    // Up the southern sky, over the zenith and down the northern sky
    for (let sweep = 3; sweep <= 177; sweep += 0.5) {
      const az = sweep <= 90 ? 180 : 0;
      const el = sweep <= 90 ? sweep : 180 - sweep;
      const isWithinScan = offBoresight(az, el, 180, 45) <= 60 + 1e-6;

      expect(sees(eglin, az, el), `azimuth ${az}, elevation ${el}`).toBe(isWithinScan);
      seen += isWithinScan ? 1 : 0;
    }
    expect(seen).toBe(205); // 3 to 105 degrees in half degree steps
  });

  it('never claims a direction north of the site that the antenna cannot scan to', () => {
    let seen = 0;

    for (let az = 0; az < 360; az += 5) {
      for (let el = 0; el <= 90; el += 1) {
        if ((az < 120 || az > 240) && sees(eglin, az, el)) {
          seen++;
          expect(offBoresight(az, el, 180, 45), `azimuth ${az}, elevation ${el}`).toBeLessThanOrEqual(60 + 1e-6);
        }
      }
    }
    expect(seen).toBeGreaterThan(300);
  });

  it('leaves faces up to 90 degrees as they were, and keeps the range limits past the zenith', () => {
    expect(isInSectorFace(0, 89, 500, 120, 240, 3, 90, 200, 1000)).toBe(false);
    expect(isInSectorFace(180, 89, 500, 120, 240, 3, 90, 200, 1000)).toBe(true);
    expect(isInSectorFace(0, 80, 500, 120, 240, 3, 105, 200, 1000)).toBe(true);
    expect(isInSectorFace(0, 80, 1001, 120, 240, 3, 105, 200, 1000)).toBe(false);
    expect(isInSectorFace(0, 80, 199, 120, 240, 3, 105, 200, 1000)).toBe(false);
  });

  it('works for a window through north, whose far side is the south', () => {
    const cavalier = sensors.PARCS ?? Object.values(sensors).find((s) => s.system === 'PARCS');

    expect(sees(cavalier as DetailedSensor, 188, 86, 1000)).toBe(true);
    expect(sees(cavalier as DetailedSensor, 188, 84, 1000)).toBe(false);
  });
});

describe('live view, pass tools and pass workers', () => {
  it('agree about every catalog sensor in every direction', () => {
    let seen = 0;
    let fans = 0;

    for (const [key, sensor] of Object.entries(sensors) as [string, DetailedSensor][]) {
      const rng = ((sensor.minRng + sensor.maxRng) / 2) as Kilometers;

      fans += sensor.fovParams ? 1 : 0;
      for (let az = 0; az < 360; az += 7) {
        for (let el = -5; el <= 90; el += 2.5) {
          const live = sensor.isRaeInFov(az as Degrees, el as Degrees, rng);
          const rae = { az: az as Degrees, el: el as Degrees, rng };

          seen += live ? 1 : 0;
          if (SatMath.checkIsInView(sensor, rae) !== live || workerCheckIsInViewMasked(sensor, rae) !== live) {
            throw new Error(`${key} disagrees at azimuth ${az}, elevation ${el}`);
          }
        }
      }
    }
    expect(fans).toBeGreaterThan(5);
    expect(seen).toBeGreaterThan(10_000);
  });
});

describe('drawn volume of a face tilted past the zenith', () => {
  it('has no triangle that jumps across the sky, and only corners that the radar sees', () => {
    setupStandardEnvironment();
    const mesh = new SensorFovMesh(eglin);

    mesh.initGeometry_();
    const { vertices_: v, indices_: indices } = mesh as unknown as { vertices_: Float32Array; indices_: Uint16Array };
    const site = rae2eci({ az: 0 as Degrees, el: 0 as Degrees, rng: 0 as Kilometers }, eglin, 0);
    const up = rae2eci({ az: 0 as Degrees, el: 90 as Degrees, rng: 1 as Kilometers }, eglin, 0);
    const ray = (i: number) => {
      const r = [v[3 * i] - site.x, v[3 * i + 1] - site.y, v[3 * i + 2] - site.z];
      const length = Math.hypot(...r);

      return r.map((c) => c / length);
    };
    const angle = (a: number[], b: number[]) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / D;
    const zenith = [up.x - site.x, up.y - site.y, up.z - site.z];
    let widest = 0;

    expect(indices.length).toBeGreaterThan(300);
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [ray(indices[t]), ray(indices[t + 1]), ray(indices[t + 2])];

      widest = Math.max(widest, angle(corners[0], corners[1]), angle(corners[1], corners[2]), angle(corners[2], corners[0]));
      expect(Math.max(...corners.map((c) => angle(c, zenith)))).toBeLessThan(87.1);
    }
    expect(widest).toBeLessThan(9);
  });
});
