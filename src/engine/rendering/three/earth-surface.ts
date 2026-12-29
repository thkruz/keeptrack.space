import { NIGHT_AS_DAY_SUN_COSINE } from '@app/engine/rendering/draw-manager/night-as-day';
import { abs, clamp, Discard, dot, Fn, float, fwidth, If, max, min, mix, mod, normalize, pow, select, smoothstep, step, varying, vec2, vec3, vec4 } from 'three/tsl';
import { cloudOpacityOf, directionOfUv, evolvedCover, grayGround, paintedCloudLight, raisedSun, raisedSunShade, reliefNormal } from './earth-nodes';
import { eclipseSunlight } from './fx/eclipse';
import { bodyNormal, fromBodyCenter as fromCenter, bodyUv as surfaceUv } from './fx/planets/nodes';
import type { Float, SceneryParams, Vec2, Vec3, Vec4 } from './scenery-params';

/** Same constants as the surface shader in draw-manager/earth.ts, where the reasons are. */
const AMBIENT_LIGHT = 0.1;
const RELIEF_HEIGHT_KM = 8.8;
const SHINE = 0.03;
const GRID_DEGREES = 15;
const FIRST_LEVEL = 0.0039;

/** What a step of a plugin can use. All directions are unit vectors in scene axes. */
export interface EarthGround {
  /** Lit ground, before clouds */
  color: Vec3;
  /** Color of the map without light */
  day: Vec3;
  uv: Vec2;
  /** From the middle of the Earth (km) */
  point: Vec3;
  normal: Vec3;
  toCamera: Vec3;
  toSun: Vec3;
  /** Light of the Sun on flat ground, 0 to 1. Less in the shadow of the Moon. */
  diffuse: Float;
  /** Part of the Sun's light that the clouds let through, 0 to 1. The shadow of the Moon is not in it: see `sunLeft`. */
  sunlight: Float;
  /** Part of the Sun's light that the Moon lets through, 0 to 1. `diffuse` already has it; a glint of its own needs it. */
  sunLeft: Float;
}

/** Places where a plugin can change the surface. */
export interface EarthSurfaceSteps {
  /** Light on flat ground from the cosine of the Sun's angle */
  diffuse?: (cosine: Float) => Float;
  /** Color and strength of the night lights for that light */
  nightLights?: (diffuse: Float) => Vec3;
  /** Direct sunlight left under cloud cover. */
  sunlight?: (normal: Vec3, sun: Vec3, uv: Vec2) => Float;
  /** After the ground is lit and before clouds cover it */
  ground?: (ground: EarthGround) => Vec3;
  /** After the clouds and before borders and coverage */
  finish?: (color: Vec3) => Vec3;
}

/** Blue, cyan, yellow, red */
const coverageColor = (level: Float): Vec3 => {
  const low = mix(vec3(0, 0.2, 1), vec3(0, 0.9, 0.9), level.div(0.33));
  const middle = mix(vec3(0, 0.9, 0.9), vec3(1, 0.9, 0), level.sub(0.33).div(0.33));
  const high = mix(vec3(1, 0.9, 0), vec3(1, 0.15, 0), level.sub(0.66).div(0.34));

  return select(level.lessThan(0.33), low, select(level.lessThan(0.66), middle, high)) as unknown as Vec3;
};

const withCoverage = (p: SceneryParams, uv: Vec2, color: Vec3): void => {
  const cover = p.picture('coverage').sample(uv).rg.toVar();
  const strength = p.float('coverageOpacity');
  const level = clamp(cover.x, 0, 1).toVar();

  If(cover.x.greaterThan(FIRST_LEVEL), () => {
    color.assign(mix(color, coverageColor(level), strength.mul(level.mul(0.55).add(0.45))));
  }).ElseIf(cover.y.greaterThan(FIRST_LEVEL), () => {
    // Places that the plugin left out for another reason
    color.assign(mix(color, vec3(0.85, 0.35, 0.85), strength.mul(0.75)));
  });
};

/** How much of a pixel a line of latitude or longitude covers */
const gridLines = (uv: Vec2): Float => {
  const degrees = vec2(uv.x.sub(0.5).mul(360), float(0.5).sub(uv.y).mul(180)).toVar();
  const width = vec2(min(fwidth(uv.x).mul(360), 20), fwidth(uv.y).mul(180)).toVar();
  const distance = abs(mod(degrees.add(GRID_DEGREES / 2), GRID_DEGREES).sub(GRID_DEGREES / 2)).toVar();
  const line = (away: Float, reach: Float) => smoothstep(0, reach, away).oneMinus();
  const grid = max(line(distance.x, width.x.mul(1.5)), line(distance.y, width.y.mul(1.5)));
  const equatorAndGreenwich = max(line(abs(degrees.x) as unknown as Float, width.x.mul(2.5)), line(abs(degrees.y) as unknown as Float, width.y.mul(2.5)));

  return max(grid, equatorAndGreenwich);
};

/**
 * Part of the Sun's light that the Moon lets through at a place, from the middle of the Earth (km). For every look of the
 * Earth that adds up its own light. The part needs the values `eclipseSun` and `eclipseMoon`. Call it inside `Fn`.
 */
export const sunlightLeft = (p: SceneryParams, point: Vec3): Float => eclipseSunlight({ point, sun: p.vec4('eclipseSun'), moon: p.vec4('eclipseMoon') });

/** Day and night maps on the Earth ellipsoid. */
export const earthSurface = (p: SceneryParams, steps: EarthSurfaceSteps = {}): Vec4 => {
  const point = fromCenter();
  const flat = bodyNormal();
  // For each vertex, as in the engine: the edge of the globe depends on it.
  const toCameraAtVertex = varying(normalize(p.vec3('camera').sub(point))) as unknown as Vec3;

  return Fn(() => {
    const uv = surfaceUv();
    const sun = p.vec3('sun');
    const isLit = p.float('isLit');
    const isNightAsDay = p.float('isNightAsDay');
    const n = normalize(flat).toVar() as unknown as Vec3;
    const toCamera = normalize(toCameraAtVertex).toVar() as unknown as Vec3;
    const facing = dot(toCamera, flat).toVar();
    const edge = fwidth(facing).toVar();

    Discard(facing.lessThan(edge.negate()));
    const cosine = dot(flat, sun).toVar();
    const diffuse = float(0).toVar();
    const ground = float(0).toVar();
    const bent = n.toVar() as unknown as Vec3;

    // The smooth normal owns the day-night line, so that relief cannot light the night side.
    If(isLit.greaterThan(0.5), () => {
      diffuse.assign(steps.diffuse ? steps.diffuse(cosine) : max(cosine, 0));
      bent.assign(reliefNormal(p.picture('relief'), n, point, uv, p.float('reliefScale').mul(RELIEF_HEIGHT_KM)));
      ground.assign(max(dot(bent, sun), 0).mul(smoothstep(0, 0.05, diffuse)));
    });
    // The night lights keep the plain light: it stands for the height of the Sun.
    const sunLeft = sunlightLeft(p, point).toVar() as unknown as Float;
    const sunlight = diffuse.mul(sunLeft).toVar() as unknown as Float;

    ground.mulAssign(sunLeft);
    const day = p.picture('day').sample(uv).rgb.toVar() as unknown as Vec3;
    const color = p.picture('shine').sample(uv).rgb.mul(sunlight).mul(SHINE).toVar() as unknown as Vec3;

    const throughClouds = steps.sunlight
      ? steps.sunlight(n, select(isNightAsDay.greaterThan(0.5), raisedSun(n, sun, float(NIGHT_AS_DAY_SUN_COSINE) as unknown as Float), sun) as unknown as Vec3, uv)
      : float(1);
    const illumination = throughClouds.add(AMBIENT_LIGHT);
    If(isNightAsDay.lessThan(0.5), () => {
      const lights = steps.nightLights ? steps.nightLights(diffuse) : vec3(pow(diffuse.oneMinus(), 2));
      const night = p.picture('night').sample(uv).rgb.mul(lights).mul(p.float('nightStrength'));

      color.addAssign(day.mul(ground.mul(illumination)).add(night));
    }).Else(() => {
      const shade = select(isLit.greaterThan(0.5), raisedSunShade(bent, n, sun), float(1));

      color.addAssign(day.mul(max(ground, shade.mul(NIGHT_AS_DAY_SUN_COSINE)).mul(illumination)));
    });
    if (steps.ground) {
      color.assign(steps.ground({ color, day, uv, point, normal: n, sunlight: throughClouds as unknown as Float, toCamera, toSun: sun, diffuse: sunlight, sunLeft }));
    }

    // Clouds hide the ground under them. They fade out when the camera is low.
    If(p.float('cloudOpacity').greaterThan(0), () => {
      const cloudUv = vec2(uv.x.sub(p.float('cloudShift')), uv.y).toVar() as unknown as Vec2;
      const map = p.picture('clouds');
      const cover = evolvedCover(p, map, directionOfUv(cloudUv).toVar(), map.sample(cloudUv).r.toVar());

      color.assign(mix(color, vec3(paintedCloudLight(sunlight, isNightAsDay)), cloudOpacityOf(cover).mul(p.float('cloudOpacity'))));
    });
    if (steps.finish) {
      color.assign(steps.finish(color));
    }
    // Borders are not lit, so that they show at night too.
    If(p.float('borderOpacity').greaterThan(0), () => {
      const border = p.picture('borders').sample(uv).toVar();

      color.addAssign(border.rgb.mul(border.a).mul(p.float('borderOpacity')));
    });
    If(p.float('coverageOpacity').greaterThan(0), () => withCoverage(p, uv, color));
    If(p.float('isGray').greaterThan(0.5), () => {
      color.assign(grayGround(color));
    });
    If(p.float('hasGrid').greaterThan(0.5), () => {
      color.assign(mix(color, vec3(1), gridLines(uv).mul(0.15)));
    });

    // The edge of the globe fades into the air over several pixels.
    return vec4(color, smoothstep(0, max(edge.mul(4), 0.06), facing));
  })() as unknown as Vec4;
};

/** Same look as `auroraFrag` in draw-manager/earth.ts. */
export const auroraShell = (p: SceneryParams): Vec4 => {
  const normal = bodyNormal();

  return Fn(() => {
    const glow = p.float('glow');
    const latitude = abs(surfaceUv().y.mul(180).sub(90)).toVar();
    const reach = glow.div(2).add(7).toVar();
    const center = 67.5;
    const isInside = step(float(center).sub(reach), latitude).sub(step(reach.add(center), latitude));
    const band = smoothstep(0, 1, abs(latitude.sub(center)).div(reach).oneMinus())
      .mul(isInside)
      .mul(0.5);
    const night = max(dot(normalize(normal), p.vec3('sun').negate()), 0).mul(glow.div(10).add(0.75));
    const alpha = band.mul(night).toVar();

    Discard(alpha.lessThan(0.004));

    return vec4(0, 0.8, glow.div(20).add(0.55), alpha);
  })() as unknown as Vec4;
};
