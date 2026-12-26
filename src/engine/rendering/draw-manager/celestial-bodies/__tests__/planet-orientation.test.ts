import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { ChebyshevInterpolator } from '@ootk/src/interpolator/ChebyshevInterpolator';
import { EpochUTC, PlanetBody, type Seconds } from '@ootk/src/main';
import { Body, HelioVector, RotationAxis } from 'astronomy-engine';
import { mat4, vec3 } from 'gl-matrix';
import type { CelestialBody } from '../celestial-body';
import { Charon } from '../charon';
import { Jupiter } from '../jupiter';
import { Mars } from '../mars';
import { Mercury } from '../mercury';
import { Neptune } from '../neptune';
import { j2000ToTemeRotation } from '../orbit-path-samples';
import { attitudeAt, type BodyAttitude, planetRotation } from '../planet-orientation';
import { Pluto } from '../pluto';
import { Saturn } from '../saturn';
import { SaturnRings } from '../saturn-rings';
import { streamedMapSource } from '../streamed-map';
import { Uranus } from '../uranus';
import { UranusRings } from '../uranus-rings';
import { Venus } from '../venus';

const WHEN = new Date(Date.UTC(2026, 11, 25, 12));

/** The same three turns `CelestialBody.update` applies. */
const toMatrix = (rotation: number[]): mat4 => {
  const matrix = mat4.create();

  mat4.rotateX(matrix, matrix, rotation[0]);
  mat4.rotateY(matrix, matrix, rotation[1]);
  mat4.rotateZ(matrix, matrix, rotation[2]);

  return matrix;
};

const toTeme = (v: { x: number; y: number; z: number }): vec3 => {
  const c = j2000ToTemeRotation(WHEN);
  const out = vec3.fromValues(v.x * c[0][0] + v.y * c[1][0] + v.z * c[2][0], v.x * c[0][1] + v.y * c[1][1] + v.z * c[2][1], v.x * c[0][2] + v.y * c[1][2] + v.z * c[2][2]);

  return vec3.normalize(out, out);
};

const angleDeg = (a: vec3, b: vec3): number => (Math.acos(Math.min(vec3.dot(a, b), 1)) * 180) / Math.PI;

describe('planetRotation', () => {
  it.each([Body.Mercury, Body.Venus, Body.Mars, Body.Jupiter, Body.Saturn, Body.Uranus, Body.Neptune])('points the pole of %s where astronomy-engine does', (body) => {
    const matrix = toMatrix(planetRotation(body, WHEN));
    const pole = vec3.fromValues(matrix[8], matrix[9], matrix[10]);

    expect(angleDeg(pole, toTeme(RotationAxis(body, WHEN).north))).toBeLessThan(0.05);
  });

  it('puts the sun over the published latitudes on 2026-12-25', () => {
    const subsolarLatitude = (body: Body): number => {
      const matrix = toMatrix(planetRotation(body, WHEN));
      const planet = HelioVector(body, WHEN);
      const toSun = toTeme({ x: -planet.x, y: -planet.y, z: -planet.z });

      return 90 - angleDeg(vec3.fromValues(matrix[8], matrix[9], matrix[10]), toSun);
    };

    // The sun lights the south face of Saturn's rings after the May 2025 equinox.
    expect(subsolarLatitude(Body.Saturn)).toBeCloseTo(-8.9, 0);
    expect(subsolarLatitude(Body.Mars)).toBeCloseTo(16, 0);
    expect(subsolarLatitude(Body.Uranus)).toBeCloseTo(74.1, 0);
  });

  it('puts the prime meridian W degrees past the node', () => {
    const { ra, spin } = RotationAxis(Body.Mars, WHEN);
    const matrix = toMatrix(planetRotation(Body.Mars, WHEN));
    const node = toTeme({ x: -Math.sin((ra * 15 * Math.PI) / 180), y: Math.cos((ra * 15 * Math.PI) / 180), z: 0 });
    const w = (spin * Math.PI) / 180;
    const x = vec3.dot(node, vec3.fromValues(matrix[0], matrix[1], matrix[2]));
    const y = vec3.dot(node, vec3.fromValues(matrix[4], matrix[5], matrix[6]));

    // In body axes the node sits at longitude -W.
    expect(x).toBeCloseTo(Math.cos(w), 4);
    expect(y).toBeCloseTo(-Math.sin(w), 4);
  });
});

describe('Pluto and Charon', () => {
  type Parts = { attitude: BodyAttitude; interpolator_: ChebyshevInterpolator };
  const parts = (body: Pluto | Charon) => body as unknown as Parts;

  // The IAU defines longitude 0 of each as the side that faces the other; the ephemerides are fitted separately.
  it.each([WHEN, new Date(Date.UTC(2026, 11, 28, 17)), new Date(Date.UTC(2028, 2, 3))])('keep longitude 0 toward each other on %s', (when) => {
    const at = (body: Pluto | Charon) =>
      parts(body)
        .interpolator_.interpolate(new EpochUTC((when.getTime() / 1000) as Seconds))!
        .toTEME().position;
    const [pluto, charon] = [at(new Pluto()), at(new Charon())];
    const toCharon = vec3.normalize(vec3.create(), [charon.x - pluto.x, charon.y - pluto.y, charon.z - pluto.z]);
    const longitude0 = (body: Pluto | Charon) => {
      const matrix = toMatrix(attitudeAt(parts(body).attitude, when));

      return vec3.fromValues(matrix[0], matrix[1], matrix[2]);
    };

    expect(angleDeg(longitude0(new Pluto()), toCharon)).toBeLessThan(2);
    expect(angleDeg(longitude0(new Charon()), vec3.negate(vec3.create(), toCharon))).toBeLessThan(2);
  });

  // Charon (901) from Pluto (999), km, J2000 equator, from JPL Horizons at these times in UT.
  it.each([
    [Date.UTC(2000, 0, 1, 12), [-6847.0, -8798.8, -16118.3]],
    [Date.UTC(2026, 11, 25, 12), [-283.9, -3158.2, -19339.2]],
    [Date.UTC(2026, 11, 28, 17), [484.5, 3339.6, 19301.3]],
    [Date.UTC(2028, 2, 3), [10309.6, 7381.8, -14939.3]],
  ])('are as far apart as JPL has them at %d', (when, expected) => {
    const at = (body: Pluto | Charon) => parts(body).interpolator_.interpolate(new EpochUTC((when / 1000) as Seconds))!;
    const [pluto, charon] = [at(new Pluto()), at(new Charon())];
    const { position: p } = charon;

    expect(Math.hypot(p.x - pluto.position.x - expected[0], p.y - pluto.position.y - expected[1], p.z - pluto.position.z - expected[2])).toBeLessThan(8);
    // The speed belongs to the path: 0.223 km/s around Pluto.
    expect(Math.hypot(charon.velocity.x - pluto.velocity.x, charon.velocity.y - pluto.velocity.y, charon.velocity.z - pluto.velocity.z)).toBeCloseTo(0.223, 3);
  });

  it('have a picture each', () => {
    expect(new Charon().getTexturePath()).not.toBe(new Pluto().getTexturePath());
  });
});

describe('planet sizes', () => {
  it.each([
    [new Mercury(), SolarBody.Mercury],
    [new Venus(), SolarBody.Venus],
    [new Mars(), SolarBody.Mars],
    [new Jupiter(), SolarBody.Jupiter],
    [new Saturn(), SolarBody.Saturn],
    [new Uranus(), SolarBody.Uranus],
    [new Neptune(), SolarBody.Neptune],
  ])('%# matches the ootk mean radius', (planet, name) => {
    const expected = new PlanetBody(name as never).radius;

    expect(Math.abs(planet.RADIUS - expected) / expected).toBeLessThan(0.001);
  });
});

it.each([new SaturnRings(new Saturn()), new UranusRings(new Uranus())])('ring mesh %# fits in 16-bit indices', (rings) => {
  const { NUM_HEIGHT_SEGS, NUM_WIDTH_SEGS } = rings as unknown as { NUM_HEIGHT_SEGS: number; NUM_WIDTH_SEGS: number };

  expect((NUM_HEIGHT_SEGS + 1) * (NUM_WIDTH_SEGS + 1)).toBeLessThanOrEqual(65536);
});

describe('streamed maps', () => {
  const fragOf = (body: CelestialBody) => (body as unknown as { shaders: { frag: string } }).shaders.frag;

  it('compiles the tile samplers only for bodies that have tiles', () => {
    expect(fragOf(new Mars())).toContain('sampler2DArray uMapTiles');
    expect(fragOf(new Venus())).not.toContain('uMapTiles');
  });

  it('follows the hook when it changes or goes away', () => {
    const gl = new Proxy({} as Record<string, unknown>, {
      get: (target, key) => (target[key as string] ??= /^[A-Z]/u.test(String(key)) ? key : vi.fn(() => ({}))),
    }) as unknown as WebGL2RenderingContext;
    const mapOf = (name: string) => ({ color: null, slopes: { images: name, table: `${name} table`, gutter: 4, layersUp: 0 }, update: vi.fn() });
    const [first, second] = [mapOf('first'), mapOf('second')];
    const mars = new Mars();
    const bind = () => {
      vi.mocked(gl.bindTexture).mockClear();
      (mars as unknown as { bindStreamedMap_(gl: WebGL2RenderingContext): void }).bindStreamedMap_(gl);

      return vi.mocked(gl.bindTexture).mock.calls.findLast(([target]) => target === gl.TEXTURE_2D_ARRAY)?.[1];
    };

    mars.mesh = { material: { uniforms: {} } } as never;
    mars.relativeSatPos = { x: 0, y: 0, z: 0 } as never;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: mat4.create() } as never);
    const hook = vi.fn(() => first as never);

    try {
      streamedMapSource.hook = hook;
      expect(bind()).toBe('first');
      bind();
      expect(hook).toHaveBeenCalledTimes(1);
      streamedMapSource.hook = () => second as never;
      expect(bind()).toBe('second');
      streamedMapSource.hook = null;
      first.update.mockClear();
      second.update.mockClear();
      expect(bind()).not.toBe('second');
      expect(second.update).not.toHaveBeenCalled();
    } finally {
      streamedMapSource.hook = null;
      vi.restoreAllMocks();
    }
  });
});
