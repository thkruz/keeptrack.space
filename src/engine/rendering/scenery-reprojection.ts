/**
 * Where was this pixel last frame? The temporal pass answers that from the depth buffer alone.
 *
 * The depth buffer is logarithmic, so clip-space z is not usable, but clip x, y and w are: a pixel at NDC (x, y) with
 * view depth w has clip (x*w, y*w, w), and three rows of the view-projection matrix give its world position back. Each
 * group of things that moves as one body (the satellite model, the Earth, everything else) then gets one matrix that
 * takes that clip position to last frame's. All products are done here in 64 bits and relative to the camera, because
 * a 32-bit world position near a satellite 6800 km from the origin is only good to half a meter.
 */

/** Column-major 4x4 matrix, as gl-matrix and WebGL store it. */
type Mat4Like = ArrayLike<number>;

/** Ground close to the camera. In 32 bits the place of the camera would be centimeters off, which is many pixels near the ground. */
export interface DrawnGround {
  /** Camera from the middle of the body, in axes that turn with it (km, 64 bits) */
  eye: readonly number[];
  /** Turn from those axes to the scene, row-major 3x3 */
  turn: readonly number[];
}

/** What the temporal pass needs to know about the frame being drawn. */
export interface SceneryFrame {
  /** Projection times view, without jitter. */
  viewProjection: Mat4Like;
  /** The selected satellite's model, when this frame draws it into the target. */
  model: { matrix: Mat4Like; radiusKm: number; key: string } | null;
  /** The Earth (it turns, and the whole scene shifts under a selected satellite). Null when another body is centered. */
  body: { matrix: Mat4Like; radiusKm: number } | null;
  /** Ground that a plugin draws below the camera, in place of the body. */
  ground?: DrawnGround | null;
  /** Things within this distance (km) of 0, 0, 0 ride with the scene's origin (a plugin's own craft). Used when no model is drawn. */
  riderRadiusKm?: number;
  /** Scene offset, which carries everything that is neither the model nor the Earth. */
  worldShift: ArrayLike<number>;
}

export interface SceneryReprojection {
  /** Take (ndc.x * w, ndc.y * w, w, 1) to last frame's (clip.x, clip.y, clip.w, 0). Column-major. */
  model: Float32Array;
  body: Float32Array;
  world: Float32Array;
  /** View depths (km) up to which a pixel belongs to the model, then to the body. */
  modelFarKm: number;
  bodyFarKm: number;
}

/** Row-major 3x3. */
type M3 = [number, number, number, number, number, number, number, number, number];
type V3 = [number, number, number];

const mul3 = (a: M3, b: M3): M3 => {
  const out = [] as unknown as M3;

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }

  return out;
};

const apply3 = (m: M3, v: V3): V3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

const inverse3 = (m: M3): M3 | null => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;

  if (!Number.isFinite(det) || det === 0) {
    return null;
  }
  const s = 1 / det;

  return [A * s, (c * h - b * i) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, (c * d - a * f) * s, C * s, (b * g - a * h) * s, (a * e - b * d) * s];
};

/** Rows x, y and w of a view-projection matrix, and their offsets. */
const clipRows = (m: Mat4Like): { m: M3; t: V3 } => ({ m: [m[0], m[4], m[8], m[1], m[5], m[9], m[3], m[7], m[11]], t: [m[12], m[13], m[15]] });

const rigid = (m: Mat4Like): { m: M3; t: V3 } => ({ m: [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]], t: [m[12], m[13], m[14]] });

const shiftOnly = (shift: ArrayLike<number>): { m: M3; t: V3 } => ({ m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [shift[0], shift[1], shift[2]] });

type Rigid = ReturnType<typeof rigid>;

const group = (now: Rigid, prev: Rigid, clipNowInverse: M3, camera: V3, clipPrev: { m: M3; t: V3 }): Float32Array | null => {
  const inverse = inverse3(now.m);

  if (!inverse) {
    return null;
  }
  const turn = mul3(prev.m, inverse);
  const a = mul3(clipPrev.m, mul3(turn, clipNowInverse));
  const fromObject: V3 = [camera[0] - now.t[0], camera[1] - now.t[1], camera[2] - now.t[2]];
  const moved = apply3(turn, fromObject);
  const b = apply3(clipPrev.m, [moved[0] + prev.t[0], moved[1] + prev.t[1], moved[2] + prev.t[2]]);

  return new Float32Array([a[0], a[3], a[6], 0, a[1], a[4], a[7], 0, a[2], a[5], a[8], 0, b[0] + clipPrev.t[0], b[1] + clipPrev.t[1], b[2] + clipPrev.t[2], 0]);
};

/** Only the way that the camera went over the ground counts, so the large numbers cancel out before they are rounded. */
const groundGroup = (now: DrawnGround, prev: DrawnGround, clipNow: M3, clipPrev: M3): Float32Array | null => {
  const inverse = inverse3(mul3(clipNow, now.turn as M3));

  if (!inverse) {
    return null;
  }
  const before = mul3(clipPrev, prev.turn as M3);
  const a = mul3(before, inverse);
  const b = apply3(before, [now.eye[0] - prev.eye[0], now.eye[1] - prev.eye[1], now.eye[2] - prev.eye[2]]);

  return new Float32Array([a[0], a[3], a[6], 0, a[1], a[4], a[7], 0, a[2], a[5], a[8], 0, b[0], b[1], b[2], 0]);
};

/** View depth of the far side of a sphere, so that everything nearer can be told apart from what is behind it. */
const farSide = (viewProjection: Mat4Like, at: V3, radiusKm: number): number =>
  viewProjection[3] * at[0] + viewProjection[7] * at[1] + viewProjection[11] * at[2] + viewProjection[15] + radiusKm;

/** The view depth of an object's center, or null when there is no such object. */
export const viewDepthOf = (frame: SceneryFrame): number | null =>
  frame.model ? farSide(frame.viewProjection, [frame.model.matrix[12], frame.model.matrix[13], frame.model.matrix[14]], 0) : null;

/** View depth (km) that separates the model from everything behind it, or 0 without a model. */
export const modelFarKm = (frame: SceneryFrame): number => (frame.model ? Math.max(0, (viewDepthOf(frame) ?? 0) + frame.model.radiusKm) : 0);

const AT_ORIGIN: Mat4Like = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** What the camera follows: the satellite model, or the things that ride with a moving origin. */
const followed = (frame: SceneryFrame): { matrix: Mat4Like; radiusKm: number } | null =>
  frame.model ?? (frame.riderRadiusKm ? { matrix: AT_ORIGIN, radiusKm: frame.riderRadiusKm } : null);

/** Null when either matrix cannot be undone, e.g. an orthographic view, where w says nothing about depth. */
export const reproject = (now: SceneryFrame, prev: SceneryFrame): SceneryReprojection | null => {
  const clipNow = clipRows(now.viewProjection);
  const clipPrev = clipRows(prev.viewProjection);
  const inverse = inverse3(clipNow.m);

  if (!inverse) {
    return null;
  }
  const back = apply3(inverse, clipNow.t);
  const camera: V3 = [-back[0], -back[1], -back[2]];
  const world = group(shiftOnly(now.worldShift), shiftOnly(prev.worldShift), inverse, camera, clipPrev);

  if (!world) {
    return null;
  }
  const [lead, leadBefore] = [followed(now), followed(prev)];
  const model = lead && leadBefore ? group(rigid(lead.matrix), rigid(leadBefore.matrix), inverse, camera, clipPrev) : null;
  const body = now.body && prev.body ? group(rigid(now.body.matrix), rigid(prev.body.matrix), inverse, camera, clipPrev) : null;
  const at = now.body?.matrix;
  const ground = now.ground && prev.ground ? groundGroup(now.ground, prev.ground, clipNow.m, clipPrev.m) : null;
  // No ground in sight is farther away than the middle of the body.
  const groundFarKm = ground && now.ground ? Math.hypot(...now.ground.eye) : 0;

  return {
    model: model ?? world,
    body: ground ?? body ?? world,
    world,
    modelFarKm: model && lead ? Math.max(0, farSide(now.viewProjection, [lead.matrix[12], lead.matrix[13], lead.matrix[14]], lead.radiusKm)) : 0,
    bodyFarKm: groundFarKm || (body && now.body && at ? Math.max(0, farSide(now.viewProjection, [at[12], at[13], at[14]], now.body.radiusKm)) : 0),
  };
};

/** Low-discrepancy sequence for the sub-pixel offsets. */
export const halton = (index: number, base: number): number => {
  let f = 1;
  let r = 0;

  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }

  return r;
};

/** A copy of a projection (or view-projection) matrix that shifts the picture by an NDC offset. */
export const jitterMatrix = (m: Mat4Like, x: number, y: number): Float32Array => {
  const out = new Float32Array(m);

  for (let c = 0; c < 4; c++) {
    out[c * 4] += x * m[c * 4 + 3];
    out[c * 4 + 1] += y * m[c * 4 + 3];
  }

  return out;
};
