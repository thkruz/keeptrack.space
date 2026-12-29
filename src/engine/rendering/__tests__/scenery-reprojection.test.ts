import { mat4, vec4 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { halton, jitterMatrix, modelFarKm, reproject, type SceneryFrame, viewDepthOf } from '../scenery-reprojection';

const viewProjection = (eye: [number, number, number], at: [number, number, number]) =>
  mat4.mul(new Float64Array(16) as never, mat4.perspective(new Float64Array(16) as never, 0.6, 1.6, 0.01, 1e6), mat4.lookAt(new Float64Array(16) as never, eye, at, [0, 0, 1]));

const place = (x: number, y: number, z: number, turn = 0) => {
  const m = mat4.fromTranslation(new Float64Array(16) as never, [x, y, z]);

  return mat4.rotateZ(m, m, turn);
};

const clip = (vp: mat4, m: mat4, p: [number, number, number]) =>
  vec4.transformMat4(new Float64Array(4) as never, vec4.transformMat4(new Float64Array(4) as never, [...p, 1], m), vp);

/** Largest error, in NDC, between the matrix's answer and the point's true place last frame. */
const errorOf = (matrix: Float32Array, now: vec4, before: vec4) => {
  const got = vec4.transformMat4(vec4.create(), [now[0], now[1], now[3], 1], matrix as unknown as mat4);

  return Math.max(Math.abs(got[0] / got[2] - before[0] / before[3]), Math.abs(got[1] / got[2] - before[1] / before[3]));
};

describe('scenery reprojection', () => {
  const satNow = place(6800, 10, 5, 0.3);
  const satBefore = place(6799.2, 7.4, 5.1, 0.29);
  const now: SceneryFrame = {
    viewProjection: viewProjection([6800.4, 10.2, 5.1], [6800, 10, 5]),
    model: { matrix: satNow, radiusKm: 0.1, key: 'a' },
    body: { matrix: place(0, 0, 0, 1.001), radiusKm: 6378 },
    worldShift: [0, 0, 0],
  };
  const before: SceneryFrame = {
    viewProjection: viewProjection([6799.7, 7.5, 5.25], [6799.2, 7.4, 5.1]),
    model: { matrix: satBefore, radiusKm: 0.1, key: 'a' },
    body: { matrix: place(0, 0, 0, 1), radiusKm: 6378 },
    worldShift: [1, 2, 3],
  };
  const r = reproject(now, before);
  const PIXEL = 2 / 3840;

  it('finds a point on the turning satellite to a small part of a 4K pixel, 6800 km from the origin', () => {
    const p: [number, number, number] = [0.03, -0.02, 0.01];

    expect(errorOf(r!.model, clip(now.viewProjection as mat4, satNow, p), clip(before.viewProjection as mat4, satBefore, p))).toBeLessThan(PIXEL * 0.1);
  });

  it('finds a point on the turning Earth and one that moves with the scene', () => {
    const ground: [number, number, number] = [6300, 900, 400];
    const at = [6700, -50, 20] as const;

    expect(
      errorOf(r!.body, clip(now.viewProjection as mat4, now.body!.matrix as mat4, ground), clip(before.viewProjection as mat4, before.body!.matrix as mat4, ground))
    ).toBeLessThan(PIXEL * 0.1);
    expect(errorOf(r!.world, clip(now.viewProjection as mat4, place(0, 0, 0), [...at]), clip(before.viewProjection as mat4, place(1, 2, 3), [...at]))).toBeLessThan(PIXEL * 0.1);
  });

  it('does not carry the ground over from one world to the next', () => {
    const [mercury, moon] = [
      { ...now, body: { ...now.body!, key: 'Mercury' } },
      { ...before, body: { ...before.body!, key: 'Moon' } },
    ];

    expect(reproject(mercury, moon)!.body).toEqual(reproject(mercury, moon)!.world);
    expect(reproject(mercury, moon)!.bodyFarKm).toBe(0);
    expect(reproject(mercury, { ...before, body: { ...before.body!, key: 'Mercury' } })!.body).toEqual(r!.body);
  });

  it('finds ground a few meters from the camera, on a body that turns below it', () => {
    const RADIUS = 1737.4;
    const frame = (turn: number, eye: [number, number, number]) => {
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      const rows = [c, -s, 0, s, c, 0, 0, 0, 1];
      const inScene: [number, number, number] = [c * eye[0] - s * eye[1], s * eye[0] + c * eye[1], eye[2]];
      const vp = viewProjection(inScene, [inScene[0] - 0.001, inScene[1] + 0.003, inScene[2] + 0.002]);

      return {
        exact: vp,
        place: place(0, 0, 0, turn),
        scene: { viewProjection: Float32Array.from(vp), model: null, body: null, worldShift: [0, 0, 0] as const, ground: { eye, turn: rows } },
      };
    };
    const a = frame(1.00000005, [RADIUS + 0.003, 0.00002, 0.00001]);
    const b = frame(1, [RADIUS + 0.0031, 0, 0]);
    const point: [number, number, number] = [RADIUS, 0.009, 0.004];
    const [at, was] = [clip(a.exact as mat4, a.place, point), clip(b.exact as mat4, b.place, point)];
    const told = reproject(a.scene, b.scene)!;
    const untold = reproject({ ...a.scene, ground: null }, { ...b.scene, ground: null })!;

    expect(errorOf(told.body, at, was)).toBeLessThan(PIXEL);
    expect(at[3]).toBeLessThan(told.bodyFarKm);
    expect(errorOf(untold.body, at, was)).toBeGreaterThan(PIXEL * 5);
  });

  it('holds things that ride with a moving origin still, and not without being told', () => {
    const vp = viewProjection([0.05, 0.02, 0.01], [0, 0, 0]);
    const frame = (x: number, riderRadiusKm: number): SceneryFrame => ({
      viewProjection: vp,
      model: null,
      body: { matrix: place(x, 0, 0), radiusKm: 6378 },
      riderRadiusKm,
      worldShift: [x, 0, 0],
    });
    const at = clip(vp as mat4, place(0, 0, 0), [0.01, 0, 0.005]);
    const told = reproject(frame(-6500, 1), frame(-6500.13, 1))!;

    expect(errorOf(told.model, at, at)).toBeLessThan(PIXEL * 0.1);
    expect(told.modelFarKm).toBeCloseTo(Math.hypot(0.05, 0.02, 0.01) + 1, 6);
    const untold = reproject(frame(-6500, 0), frame(-6500.13, 0))!;

    expect(untold.modelFarKm).toBe(0);
    expect(errorOf(untold.body, at, at)).toBeGreaterThan(PIXEL * 100);
  });

  it('separates the model from what is behind it by view depth', () => {
    expect(viewDepthOf(now)).toBeCloseTo(Math.hypot(0.4, 0.2, 0.1), 6);
    expect(modelFarKm(now)).toBeCloseTo(Math.hypot(0.4, 0.2, 0.1) + 0.1, 6);
    expect(modelFarKm({ ...now, model: null })).toBe(0);
    expect(r!.bodyFarKm).toBeGreaterThan(6378);
  });

  it('treats everything as the scene without a model or an Earth, and gives up on a flat projection', () => {
    const bare = reproject({ ...now, model: null, body: null }, before);

    expect([bare!.model, bare!.body]).toEqual([bare!.world, bare!.world]);
    expect([bare!.modelFarKm, bare!.bodyFarKm]).toEqual([0, 0]);
    expect(reproject({ ...now, viewProjection: mat4.ortho(mat4.create(), -1, 1, -1, 1, 0, 1) }, before)).toBeNull();
  });

  it('shifts the picture by exactly the offset asked for', () => {
    const p: [number, number, number] = [0.02, 0.01, 0];
    const a = clip(now.viewProjection as mat4, satNow, p);
    const b = clip(jitterMatrix(now.viewProjection, 0.25, -0.5) as mat4, satNow, p);

    expect(b[0] / b[3] - a[0] / a[3]).toBeCloseTo(0.25, 2);
    expect(b[1] / b[3] - a[1] / a[3]).toBeCloseTo(-0.5, 2);
  });

  it('spreads the offsets evenly', () => {
    expect([1, 2, 3, 4].map((i) => halton(i, 2))).toEqual([0.5, 0.25, 0.75, 0.125]);
    expect(halton(1, 3)).toBeCloseTo(1 / 3, 10);
  });
});
