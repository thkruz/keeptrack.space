import {
  abs,
  attribute,
  clamp,
  cross,
  Discard,
  dFdx,
  dFdy,
  dot,
  exp,
  exp2,
  Fn,
  float,
  floor,
  fract,
  fwidth,
  If,
  int,
  ivec2,
  length,
  log,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalize,
  positionGeometry,
  pow,
  select,
  smoothstep,
  sqrt,
  step,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Float, SceneryParams, Vec2, Vec3, Vec4 } from './scenery-params';
import type { SceneryOptions, SurfaceFinish } from './scenery-types';

/** Light on the night side, so that it is not quite black */
export const NIGHT_LIGHT = 0.0025;

/** From the middle of the body to this point, in scene axes. Small numbers, however far the body is. */
export const fromCenter = (): Vec3 => varying(modelWorldMatrix.mul(vec4(positionGeometry, 0)).xyz) as unknown as Vec3;
export const bodyNormal = (): Vec3 => varying(modelWorldMatrix.mul(vec4(attribute('normal', 'vec3'), 0)).xyz) as unknown as Vec3;
export const surfaceUv = (): Vec2 => varying(attribute('uv', 'vec2')) as unknown as Vec2;

const peakOf = (color: Vec3): Float => max(color.r, max(color.g, color.b));
/** Keeps bright ground below white. */
const compress = (color: Vec3, amount: number): Vec3 => {
  const peak = peakOf(color).toVar();

  return color.div(peak.mul(peak).mul(amount).add(1));
};

/** The image stores opacity seen straight on; optical depth is what adds up along a slanted line. */
export const ringOpticalDepth = (opacity: Float): Float => log(float(1).sub(min(opacity, 0.97))).negate();

/** Turns the lit color of the ground into what the camera sees. All directions are unit vectors in scene axes. */
type Finish = (p: SceneryParams, lit: Vec3, normal: Vec3, toCamera: Vec3, toSun: Vec3) => Vec3;

/** The reasons for each formula are with the bodies, in `surfaceGlsl_`. */
export const FINISHES: Record<SurfaceFinish, Finish> = {
  plain: (_p, lit) => lit,
  jupiter: (_p, lit) => compress(lit, 0.4),
  mars: (_p, lit, normal, toCamera, toSun) => {
    const mu0 = max(dot(normal, toSun), 0);
    const mu = max(dot(normal, toCamera), 0.05);

    return compress(
      lit
        .mul(0.8)
        .mul(pow(max(mu0.mul(mu), 0.02), -0.3))
        .toVar(),
      0.5
    );
  },
  moon: (_p, lit, normal, toCamera, toSun) => {
    const mu0 = max(dot(normal, toSun), 0);
    const mu = max(dot(normal, toCamera), 0);

    return compress(
      lit
        .mul(1.3)
        .div(max(mu0.add(mu), 0.6))
        .toVar(),
      0.4
    );
  },
  saturn: (p, lit, normal, _toCamera, toSun) => {
    const pole = p.vec3('pole');
    const radii = p.vec2('radii');
    const rings = p.vec2('ringRadii');
    const sinLat = dot(normal, pole).toVar();
    const r2 = radii.mul(radii).toVar();
    // Point of the flattened planet whose surface faces along the normal.
    const point = r2.x
      .mul(normal.sub(pole.mul(sinLat)))
      .add(pole.mul(r2.y.mul(sinLat)))
      .div(sqrt(r2.x.mul(float(1).sub(sinLat.mul(sinLat))).add(r2.y.mul(sinLat).mul(sinLat))))
      .toVar();
    const sunSin = dot(toSun, pole).toVar();
    const toPlane = dot(point, pole)
      .negate()
      .div(select(abs(sunSin).lessThan(1e-4), float(1e-4), sunSin))
      .toVar();
    const u = length(point.add(toSun.mul(toPlane)))
      .sub(rings.x)
      .div(rings.y.sub(rings.x))
      .toVar();
    const depth = ringOpticalDepth(p.picture('ringAlpha').sample(vec2(float(1).sub(clamp(u, 0, 1)), 0.5)).r);
    const isCrossing = p.float('hasRings').mul(step(0, toPlane)).mul(step(0, u)).mul(step(u, 1));
    const sunlight = mix(1, exp(depth.negate().div(max(abs(sunSin), 0.2))), isCrossing);

    // A little light reaches the shadow from the lit rings and the hazy air.
    return compress(lit.mul(mix(0.06, 0.85, sunlight)).toVar(), 0.25);
  },
};

/** The tile at `uv`; alpha is 0 where none is loaded. Same lookup as `tileLookupGlsl` in streamed-map.ts. */
const tileAt = (p: SceneryParams, name: string, uv: Vec2, layersUp: Float): Vec4 => {
  const table = p.picture(`${name}Table`);
  const gutter = p.float(`${name}Gutter`);
  const at = vec2(fract(uv.x), clamp(uv.y, 0, 0.999999)).toVar();
  const cells = ivec2(table.size(int(0) as never)).toVar();
  const texel = ivec2(min(floor(at.mul(vec2(cells))), vec2(cells).sub(1)) as unknown as Vec2);
  const tile = floor(
    table
      .load(texel as never)
      .rg.mul(255)
      .add(0.5)
  ).toVar();
  const tiles = vec2(exp2(tile.y.add(1)), exp2(tile.y)).toVar();
  const inner = float(1).sub(gutter.mul(2)).toVar();
  const picture = p
    .picture(`${name}Tiles`)
    .sample(fract(at.mul(tiles)).mul(inner).add(gutter) as unknown as Vec2)
    .depth(int(tile.x.add(layersUp)) as never)
    .grad(dFdx(uv).mul(tiles).mul(inner) as unknown as Vec2, dFdy(uv).mul(tiles).mul(inner) as unknown as Vec2);

  return select(tile.y.equal(0), vec4(0), vec4(picture.rgb, 1)) as unknown as Vec4;
};

/** Color of a picture without its brightness. In near black the color is only rounding. */
const hueOf = (picture: Vec3): Vec3 => {
  const gray = dot(picture, vec3(0.2126, 0.7152, 0.0722)).toVar();

  return mix(vec3(1), picture.div(max(gray, 0.02)), smoothstep(0.02, 0.1, gray));
};

export const groundColor = (p: SceneryParams, uv: Vec2, tiles: SceneryOptions['tiles']): Vec3 => {
  const whole = p.picture('map').sample(uv).toVar();

  if (!tiles || tiles === 'none') {
    return whole.rgb;
  }
  const tile = tileAt(p, 'map', uv, float(0)).toVar();
  const color = tiles === 'gray' ? tile.rgb.mul(hueOf(p.picture('map').sample(uv).bias(2).rgb.toVar())) : tile.rgb;

  // Where the picture is half transparent nothing was photographed, or only a shadow. Tiles are black there.
  return mix(whole.rgb, color, tile.a.mul(smoothstep(0.6, 0.95, whole.a)));
};

/** Slope of the ground (height over distance) toward east and north */
export const slopeAt = (p: SceneryParams, uv: Vec2, hasTiles: boolean): Vec2 => {
  const relief = p.picture('relief');
  const east = vec2(uv.x, clamp(uv.y, 0.001, 0.999).mul(0.5)).toVar();
  const whole = vec2(relief.sample(east).r, relief.sample(east.add(vec2(0, 0.5))).r).sub(0.5);

  if (!hasTiles) {
    return whole;
  }
  const tile = tileAt(p, 'slope', uv, p.float('slopeLayer')).toVar();
  const root = tile.rg.mul(2).sub(1).toVar();

  return mix(whole, root.mul(abs(root)), tile.a);
};

/** The normal bent by a picture of heights. Same as `RELIEF_NORMAL_GLSL` in relief-shading.ts. */
const normalFromHeights = (p: SceneryParams, n: Vec3, uv: Vec2): Vec3 => {
  const heights = p.picture('relief');
  const size = vec2(heights.size(int(0) as never)).toVar();
  const texelsPerPixel = max(fwidth(uv.x).mul(size.x), fwidth(uv.y).mul(size.y));
  // The map may have no smaller copies, so relief fades out before it would sparkle.
  const scale = p.float('reliefScale').mul(float(1).sub(smoothstep(2, 6, texelsPerPixel)));
  const point = n.mul(p.float('radius')).toVar();
  const dp1 = dFdx(point).toVar();
  const dp2 = dFdy(point).toVar();
  const duv1 = dFdx(uv).toVar();
  const duv2 = dFdy(uv).toVar();
  const dp2perp = cross(dp2, n).toVar();
  const dp1perp = cross(n, dp1).toVar();
  const det = dot(dp1, dp2perp).toVar();
  const gradU = dp2perp.mul(duv1.x).add(dp1perp.mul(duv2.x)).div(det);
  const gradV = dp2perp.mul(duv1.y).add(dp1perp.mul(duv2.y)).div(det);
  const d = max(vec2(1).div(size), max(abs(duv1), abs(duv2))).toVar();
  const u = fract(uv.x).toVar();
  const height = (at: Vec2) => heights.sample(at).r;
  const slopeU = height(vec2(fract(u.add(d.x)), uv.y)).sub(height(vec2(fract(u.sub(d.x)), uv.y)));
  const slopeV = height(vec2(u, uv.y.add(d.y))).sub(height(vec2(u, uv.y.sub(d.y))));
  const slope = vec2(slopeU, slopeV).div(d.mul(2)).mul(scale).toVar();
  const bent = normalize(n.sub(gradU.mul(slope.x).add(gradV.mul(slope.y))));
  const isUsable = det
    .abs()
    .greaterThanEqual(1e-12)
    .and(abs(duv1.x).add(abs(duv2.x)).lessThanEqual(0.25));

  return select(isUsable, bent, n);
};

const normalFromSlopes = (p: SceneryParams, n: Vec3, uv: Vec2, hasTiles: boolean): Vec3 => {
  const east = normalize(cross(p.vec3('pole'), n).add(vec3(1e-9))).toVar();
  const slope = slopeAt(p, uv, hasTiles).mul(p.float('reliefScale')).toVar();

  return normalize(n.sub(east.mul(slope.x)).sub(cross(n, east).mul(slope.y)));
};

/** Ground or cloud tops of a planet or moon. Same look as the surface shader in celestial-body.ts. */
export const bodySurface = (p: SceneryParams, { finish = 'plain', relief = 'none', tiles = 'none' }: SceneryOptions): Vec4 =>
  Fn(() => {
    const uv = surfaceUv();
    const flat = bodyNormal();
    const n = normalize(flat).toVar();
    const toCamera = normalize(p.vec3('camera').sub(fromCenter())).toVar();
    const sun = p.vec3('sun');
    const light = max(dot(flat, sun), 0).toVar();

    // Before the discard, so that every pixel has neighbors to compare with.
    const ground = groundColor(p, uv, tiles).toVar();

    Discard(dot(toCamera, n).lessThan(0));
    if (relief !== 'none') {
      If(p.float('reliefScale').greaterThan(0), () => {
        const bent = relief === 'slopes' ? normalFromSlopes(p, n, uv, tiles !== 'none') : normalFromHeights(p, n, uv);

        // The smooth ball still owns the day-night line, so relief cannot light the night side.
        light.assign(max(dot(bent, sun), 0).mul(smoothstep(0, 0.05, light)));
      });
    }
    const lit = ground.mul(p.vec3('tint')).mul(light.add(NIGHT_LIGHT)).toVar();

    return vec4(FINISHES[finish](p, lit, n, toCamera, sun), 1);
  })() as unknown as Vec4;

/** A see-through layer of clouds that closes up toward the edge of the disk. */
export const cloudDeck = (p: SceneryParams): Vec4 =>
  Fn(() => {
    const normal = bodyNormal();
    const cloud = p.picture('map').sample(surfaceUv()).rgb.toVar();
    const facing = dot(normalize(p.vec3('camera').sub(fromCenter())), normal).toVar();

    Discard(facing.lessThanEqual(0));
    const light = max(dot(normal, p.vec3('sun')), 0).add(NIGHT_LIGHT);
    const opacity = p.float('opacity');
    const limb = pow(max(float(1).sub(facing), 0), 3);

    return vec4(cloud.mul(p.vec3('tint')).mul(light), clamp(opacity.add(float(1).sub(opacity).mul(limb)), 0, 1));
  })() as unknown as Vec4;
