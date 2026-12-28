import { abs, clamp, cross, Discard, dFdx, dFdy, dot, Fn, float, fract, fwidth, If, int, max, mix, normalize, pow, select, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import type { Float, Vec2, Vec3, Vec4 } from '../pass';
import type { QualityLevel } from '../quality';
import { PLANET_FINISHES, type PlanetFinish, type PlanetRingShadow } from './finishes';
import { bodyNormal, bodyUv, fromBodyCenter, type PlanetPicture } from './nodes';
import { type PlanetTiles, planetTileAt } from './tiles';

/** Light on the night side, so that it is not quite black */
export const PLANET_NIGHT_LIGHT = 0.0025;

/** Heights of the whole body in red. `scaleKm` is the height of white; 0 turns relief off. */
export interface PlanetHeights {
  kind: 'heights';
  picture: PlanetPicture;
  scaleKm: Float;
  radiusKm: Float;
}

/** Slopes of the whole body in red: toward east in the upper half of the picture, toward north in the lower half; 0.5 is flat. */
export interface PlanetSlopes {
  kind: 'slopes';
  picture: PlanetPicture;
  /** How much steeper than the picture says; 0 turns relief off */
  scale: Float;
  /** Unit vector to the north pole */
  pole: Vec3;
  /** Sharper slopes near the camera. Red and green are the signed root of the slope toward east and north. */
  tiles?: PlanetTiles;
}

/** All vectors are in scene axes. The shape needs the attributes `normal` and `uv`; v = 0 is the north pole. */
export interface PlanetSurfaceInput {
  map: PlanetPicture;
  /** Sharper pictures near the camera. Gray ones take their color from `map`. Where `map` is see-through they do not show. */
  mapTiles?: PlanetTiles & { isGray?: boolean };
  /** Unit vector */
  toSun: Vec3;
  /** Camera from the middle of the body (km) */
  camera: Vec3;
  /** Multiplies the map */
  tint: Vec3;
  finish?: PlanetFinish;
  /** Needed by the finish `saturn` */
  rings?: PlanetRingShadow;
  relief?: PlanetHeights | PlanetSlopes;
  /** `potato` leaves the relief out. The default draws everything that the input has. */
  quality?: QualityLevel;
}

/** Color of a picture without its brightness. In near black the color is only rounding. */
const hueOf = (picture: Vec3): Vec3 => {
  const gray = dot(picture, vec3(0.2126, 0.7152, 0.0722)).toVar();

  return mix(vec3(1), picture.div(max(gray, 0.02)), smoothstep(0.02, 0.1, gray));
};

/** Color of the ground without light. For grounds with their own shape, such as hills near the camera. */
export const planetGroundColor = ({ map, mapTiles }: Pick<PlanetSurfaceInput, 'map' | 'mapTiles'>, uv: Vec2): Vec3 => {
  const whole = map.sample(uv).toVar();

  if (!mapTiles) {
    return whole.rgb;
  }
  const tile = planetTileAt(mapTiles, uv).toVar();
  const color = mapTiles.isGray ? tile.rgb.mul(hueOf(map.sample(uv).bias(2).rgb.toVar())) : tile.rgb;

  // Where the picture is half transparent nothing was photographed, or only a shadow. Tiles are black there.
  return mix(whole.rgb, color, tile.a.mul(smoothstep(0.6, 0.95, whole.a)));
};

/** Slope of the ground (height over distance) toward east and north, before `scale` */
export const planetSlopeAt = ({ picture, tiles }: Pick<PlanetSlopes, 'picture' | 'tiles'>, uv: Vec2): Vec2 => {
  const east = vec2(uv.x, clamp(uv.y, 0.001, 0.999).mul(0.5)).toVar();
  const whole = vec2(picture.sample(east).r, picture.sample(east.add(vec2(0, 0.5))).r).sub(0.5);

  if (!tiles) {
    return whole;
  }
  const tile = planetTileAt(tiles, uv).toVar();
  const root = tile.rg.mul(2).sub(1).toVar();

  return mix(whole, root.mul(abs(root)), tile.a);
};

/** The normal bent by a picture of heights. `n` is the unit normal of the smooth body. */
const normalFromHeights = ({ picture: heights, scaleKm, radiusKm }: PlanetHeights, n: Vec3, uv: Vec2): Vec3 => {
  const size = vec2(heights.size(int(0) as never)).toVar();
  const texelsPerPixel = max(fwidth(uv.x).mul(size.x), fwidth(uv.y).mul(size.y));
  // The map may have no smaller copies, so relief fades out before it would sparkle.
  const scale = scaleKm.mul(float(1).sub(smoothstep(2, 6, texelsPerPixel)));
  const point = n.mul(radiusKm).toVar();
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

const normalFromSlopes = (slopes: PlanetSlopes, n: Vec3, uv: Vec2): Vec3 => {
  const east = normalize(cross(slopes.pole, n).add(vec3(1e-9))).toVar();
  const slope = planetSlopeAt(slopes, uv).mul(slopes.scale).toVar();

  return normalize(n.sub(east.mul(slope.x)).sub(cross(n, east).mul(slope.y)));
};

/** Ground or cloud tops of a planet or moon. Opaque; the far side is left out. */
export const planetSurface = (input: PlanetSurfaceInput): Vec4 =>
  Fn(() => {
    const { finish = 'plain', toSun, rings } = input;
    const relief = input.quality === 'potato' ? undefined : input.relief;
    const uv = bodyUv();
    const flat = bodyNormal();
    const n = normalize(flat).toVar();
    const toCamera = normalize(input.camera.sub(fromBodyCenter())).toVar();
    const light = max(dot(flat, toSun), 0).toVar();

    // Before the discard, so that every pixel has neighbors to compare with.
    const ground = planetGroundColor(input, uv).toVar();

    Discard(dot(toCamera, n).lessThan(0));
    if (relief) {
      If((relief.kind === 'slopes' ? relief.scale : relief.scaleKm).greaterThan(0), () => {
        const bent = relief.kind === 'slopes' ? normalFromSlopes(relief, n, uv) : normalFromHeights(relief, n, uv);

        // The smooth ball still owns the day-night line, so relief cannot light the night side.
        light.assign(max(dot(bent, toSun), 0).mul(smoothstep(0, 0.05, light)));
      });
    }
    const lit = ground.mul(input.tint).mul(light.add(PLANET_NIGHT_LIGHT)).toVar();

    return vec4(PLANET_FINISHES[finish]({ lit, normal: n, toCamera, toSun, rings }), 1);
  })() as unknown as Vec4;

export interface PlanetCloudDeckInput {
  map: PlanetPicture;
  toSun: Vec3;
  /** Camera from the middle of the body (km) */
  camera: Vec3;
  tint: Vec3;
  /** Seen straight on, 0 to 1 */
  opacity: Float;
}

/** A see-through layer of clouds that closes up toward the edge of the disk. Alpha is its opacity; the color is not weighted. */
export const planetCloudDeck = ({ map, toSun, camera, tint, opacity }: PlanetCloudDeckInput): Vec4 =>
  Fn(() => {
    const normal = bodyNormal();
    const cloud = map.sample(bodyUv()).rgb.toVar();
    const facing = dot(normalize(camera.sub(fromBodyCenter())), normal).toVar();

    Discard(facing.lessThanEqual(0));
    const light = max(dot(normal, toSun), 0).add(PLANET_NIGHT_LIGHT);
    const limb = pow(max(float(1).sub(facing), 0), 3);

    return vec4(cloud.mul(tint).mul(light), clamp(opacity.add(float(1).sub(opacity).mul(limb)), 0, 1));
  })() as unknown as Vec4;
