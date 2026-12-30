import { CLOUD_DETAIL_ROTATIONS, CLOUD_EVOLUTION } from '@app/engine/rendering/draw-manager/cloud-evolution';
import { NIGHT_AS_DAY_SUN_COSINE } from '@app/engine/rendering/draw-manager/night-as-day';
import { PAINTED_CLOUD_OPACITY_HI, PAINTED_CLOUD_OPACITY_LO } from '@app/engine/rendering/draw-manager/painted-cloud-opacity';
import {
  abs,
  asin,
  atan,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  fract,
  If,
  int,
  length,
  log2,
  max,
  mix,
  normalize,
  select,
  sin,
  smoothstep,
  sqrt,
  vec2,
  vec3,
} from 'three/tsl';
import type { Float, PictureNode, SceneryParams, Vec2, Vec3 } from './scenery-params';

/** Shader functions of the Earth that its surface, its map tiles and its cloud layers share. */

/** Place on a whole-Earth map of a unit direction that turns with the Earth */
const uvOfDirection = (dir: Vec3): Vec2 =>
  vec2(
    atan(dir.y, dir.x)
      .div(2 * Math.PI)
      .add(0.5),
    float(0.5).sub(asin(clamp(dir.z, -1, 1)).div(Math.PI))
  ) as unknown as Vec2;

/** A plain mix of two noises is flatter half way through; this keeps their spread. */
const crossFade = (a: Float, b: Float, s: Float): Float => {
  const rest = s.oneMinus();

  return mix(a, b, s)
    .sub(0.5)
    .div(sqrt(rest.mul(rest).add(s.mul(s))))
    .add(0.5);
};

/** Cloud from elsewhere on the map, so that the edges of the holes look like real cloud. */
const borrowedDetail = (map: PictureNode, dir: Vec3, synthetic: Float): Float => {
  const width = float(map.size(int(0) as never).x as never);
  const level = max(log2(width.div(CLOUD_EVOLUTION.detailLodMapWidth)).add(CLOUD_EVOLUTION.detailLod), 0).toVar();
  const reads = CLOUD_DETAIL_ROTATIONS.map((m) => {
    const q = vec3(dot(vec3(m[0], m[1], m[2]), dir), dot(vec3(m[3], m[4], m[5]), dir), dot(vec3(m[6], m[7], m[8]), dir)).toVar();
    const weight = max(q.z.mul(q.z).oneMinus(), 1e-4).toVar();
    const place = uvOfDirection(q as unknown as Vec3);
    const cloud = map.sample(vec2(fract(place.x), place.y) as unknown as Vec2).level(level).r;

    return { weight: weight.mul(weight).toVar(), cloud: smoothstep(CLOUD_EVOLUTION.detailLo, CLOUD_EVOLUTION.detailHi, cloud).toVar() };
  });
  const [a, b] = reads;
  const real = a.weight.mul(a.cloud).add(b.weight.mul(b.cloud)).div(a.weight.add(b.weight));
  const { synthWeight } = CLOUD_EVOLUTION;

  return real.mul(1 - synthWeight).add(synthetic.mul(synthWeight));
};

/**
 * Cover of the clouds at a date: the map with holes that come and go. Same as `cloudEvolutionCoverage`.
 * Reads the values of `cloudEvolutionValues`. @param dir unit direction, turning with the Earth
 */
export const evolvedCover = (p: SceneryParams, map: PictureNode, dir: Vec3, cover: Float): Float => {
  const cut = p.vec2('cloudCut');
  const result = float(cover).toVar();

  If(cut.x.greaterThan(0), () => {
    const { periods, detail } = p.cloudPattern;
    const place = uvOfDirection(dir).toVar() as unknown as Vec2;
    const noise = periods.sample(place).level(0).toVar();
    const holes = crossFade(noise.x, noise.y, p.vec4('cloudHoles1').w).toVar();
    const storms = crossFade(noise.z, noise.w, p.vec4('cloudStorms1').w).toVar();
    const { lo, hi, stormLo, stormHi, detailAmp, feather } = CLOUD_EVOLUTION;
    const isHole = smoothstep(cut.y.add(lo), cut.y.add(hi), holes).oneMinus();
    const isStormGap = smoothstep(cut.y.add(stormLo), cut.y.add(stormHi), storms).oneMinus();
    const erosion = cut.x.mul(max(isHole, isStormGap)).toVar();

    If(erosion.greaterThan(0), () => {
      const score = result.add(borrowedDetail(map, dir, detail.sample(place).level(0).r).sub(0.5).mul(detailAmp)).toVar();
      const limit = erosion
        .mul(1 + detailAmp + 2 * feather)
        .add(-0.5 * detailAmp - feather)
        .toVar();

      result.mulAssign(smoothstep(limit.sub(feather), limit.add(feather), score));
    });
  });

  return result as unknown as Float;
};

/** Unit direction, turning with the Earth, of a place on a whole-Earth map */
export const directionOfUv = (uv: Vec2): Vec3 => {
  const lon = uv.x.sub(0.5).mul(2 * Math.PI);
  const lat = float(0.5).sub(uv.y).mul(Math.PI);

  return vec3(cos(lat).mul(cos(lon)), cos(lat).mul(sin(lon)), sin(lat));
};

/** Opacity from the cover: thin haze faded out, thick cloud nearly opaque */
export const cloudOpacityOf = (cover: Float): Float => smoothstep(PAINTED_CLOUD_OPACITY_LO, PAINTED_CLOUD_OPACITY_HI, cover);

/** Brightness of the painted clouds. `isNightAsDay` is 0 or 1. */
export const paintedCloudLight = (diffuse: Float, isNightAsDay: Float): Float => max(diffuse, max(isNightAsDay.mul(NIGHT_AS_DAY_SUN_COSINE), 0.02));

/** Height of the Sun (cosine from straight up) with the night-as-day floor. A floor of 0 changes nothing. */
export const raisedSunCosine = (cosine: Float, floorCosine: Float): Float => select(floorCosine.lessThanEqual(0), cosine, max(cosine, floorCosine)) as unknown as Float;

/** Direction of the Sun, raised on its own azimuth to the night-as-day floor. Same as `nightAsDaySunDir`. */
export const raisedSun = (up: Vec3, sun: Vec3, floorCosine: Float): Vec3 => {
  const cosine = dot(up, sun).toVar();
  const raised = raisedSunCosine(cosine, floorCosine).toVar();
  const along = sun.sub(up.mul(cosine)).toVar();
  const size = length(along).toVar();
  const anySide = normalize(cross(up, select(abs(up.z).lessThan(0.9), vec3(0, 0, 1), vec3(1, 0, 0))));
  const side = select(size.greaterThan(1e-5), along.div(max(size, 1e-5)), anySide);

  return select(raised.equal(cosine), sun, up.mul(raised).add(side.mul(sqrt(max(raised.mul(raised).oneMinus(), 0))))) as unknown as Vec3;
};

/**
 * The normal bent by a whole-Earth picture of heights.
 * @param point in the axes of `n` (km)
 * @param scale height (km) of white
 */
export const reliefNormal = (heights: PictureNode, n: Vec3, point: Vec3, uv: Vec2, scale: Float): Vec3 => {
  const dp1 = dFdx(point).toVar();
  const dp2 = dFdy(point).toVar();
  const duv1 = dFdx(uv).toVar();
  const duv2 = dFdy(uv).toVar();
  const dp2perp = cross(dp2, n).toVar();
  const dp1perp = cross(n, dp1).toVar();
  const det = dot(dp1, dp2perp).toVar();
  const gradU = dp2perp.mul(duv1.x).add(dp1perp.mul(duv2.x)).div(det);
  const gradV = dp2perp.mul(duv1.y).add(dp1perp.mul(duv2.y)).div(det);
  const texel = vec2(1).div(vec2(heights.size(int(0) as never)));
  const d = max(texel, max(abs(duv1), abs(duv2))).toVar();
  const u = fract(uv.x).toVar();
  const height = (at: unknown) => heights.sample(at as Vec2).r;
  const rise = vec2(height(vec2(fract(u.add(d.x)), uv.y)).sub(height(vec2(fract(u.sub(d.x)), uv.y))), height(vec2(u, uv.y.add(d.y))).sub(height(vec2(u, uv.y.sub(d.y)))));
  const slope = rise.div(d.mul(2)).mul(scale).toVar();
  const bent = normalize(n.sub(gradU.mul(slope.x).add(gradV.mul(slope.y))));
  const isUsable = abs(det)
    .greaterThanEqual(1e-12)
    .and(abs(duv1.x).add(abs(duv2.x)).lessThanEqual(0.25))
    .and(scale.greaterThan(0));

  return select(isUsable, bent, n) as unknown as Vec3;
};

/** How much the Sun 45 degrees up lights bent ground, compared with flat ground, on the azimuth of the real Sun */
export const raisedSunShade = (bent: Vec3, n: Vec3, sun: Vec3): Float => {
  const along = sun.sub(n.mul(dot(n, sun))).toVar();
  const raised = normalize(n.add(normalize(along))).toVar();

  return select(dot(along, along).greaterThan(1e-6), clamp(dot(bent, raised).div(dot(n, raised)), 0, 1.6), float(1)) as unknown as Float;
};

/** Gray version, darker, for the setting that takes the color out of the Earth */
export const grayGround = (color: Vec3): Vec3 => vec3(dot(color, vec3(0.299, 0.587, 0.114)).mul(0.4));
