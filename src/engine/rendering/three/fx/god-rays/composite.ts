import { Break, clamp, cos, dot, exp, Fn, float, fract, If, Loop, length, max, mix, select, sin, smoothstep, texture, vec2, vec3, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;

/**
 * Places are given like in OpenGL: `uv` and `pixel` count from the bottom left corner, `sunPosition` (0 to 1) from the
 * top left one.
 */
export interface GodRaysNodes {
  /** Picture of {@link GodRaysEffect}: the Sun with the bodies in front of it */
  picture: THREE.Texture;
  uv: Vec2;
  /** Center of this pixel, in pixels */
  pixel: Vec2;
  sunPosition: Vec2;
  resolution: Vec2;
  /** Radius of the disc on the screen, as a share of its height */
  sunRadius: Float;
  /** 1 leaves the disc as it is. More lifts it above white, for a floating-point canvas. */
  hdrBoost: Float;
}

const SAMPLES = 40;
const DECAY = 0.95;
const EXPOSURE = 0.21;
const DENSITY = 0.965;
const WEIGHT = 0.65;
const MARGIN = 0.15;
const SOFT_EDGE = 0.15;

const rand = (at: Vec2): Float => fract(sin(dot(at, vec2(12.9898, 78.233))).mul(43758.5453)) as unknown as Float;

/** The picture with rays that stream from the Sun, in one pass of radial samples */
export const godRaysColor = ({ picture, uv, pixel, sunPosition, resolution, sunRadius, hdrBoost }: GodRaysNodes): THREE.Node<'vec4'> =>
  Fn(() => {
    // The picture has its top row first; the places here count from the bottom.
    const read = (at: Vec2) => texture(picture, vec2(at.x, float(1).sub(at.y))).level(float(0));
    const at = uv.toVar();
    const sun = vec2(sunPosition.x, float(1).sub(sunPosition.y)).toVar();
    const delta = at.sub(sun).toVar();
    const dist = length(delta.mul(vec2(resolution.x.div(resolution.y), 1))).toVar();
    const out = read(uv).toVar();
    const isVisible = sun.x
      .greaterThan(-MARGIN)
      .and(sun.x.lessThan(1 + MARGIN))
      .and(sun.y.greaterThan(-MARGIN))
      .and(sun.y.lessThan(1 + MARGIN))
      .and(dist.lessThanEqual(1.5 + MARGIN));

    If(isVisible, () => {
      const edge = smoothstep(sunRadius, sunRadius.add(SOFT_EDGE), dist);
      const speckle = rand(uv.mul(resolution).add(pixel.x.add(pixel.y)).add(sunPosition.x.mul(100)).add(sunPosition.y.mul(1000)) as unknown as Vec2);
      const noise = select(dist.greaterThan(sunRadius), speckle.mul(edge), float(0)).toVar();
      const angle = rand(uv.mul(100).add(pixel).add(sunPosition.mul(50)) as unknown as Vec2).mul(6.2831853);
      const reach = (scale: number, shift: number) =>
        rand(uv.mul(scale).add(sunPosition.mul(shift)) as unknown as Vec2)
          .mul(0.0003)
          .add(0.0002);
      const offset = vec2(cos(angle).mul(reach(300, 30)), sin(angle).mul(reach(200, 20)));
      const density = rand(uv.mul(400).add(pixel).add(sunPosition.mul(40)) as unknown as Vec2)
        .sub(0.5)
        .mul(0.05)
        .add(DENSITY);
      const stride = delta.add(offset).mul(density).div(SAMPLES).toVar();
      const light = float(1)
        .add(
          rand(uv.mul(500).add(pixel).add(sunPosition.mul(60)) as unknown as Vec2)
            .sub(0.5)
            .mul(0.1)
        )
        .toVar();
      const sum = vec3(0).toVar();

      at.subAssign(stride.mul(noise));
      Loop(SAMPLES, ({ i }) => {
        at.subAssign(stride);
        const jitter = vec2(
          rand(at.mul(600).add(float(i)).add(sunPosition.x.mul(70)) as unknown as Vec2),
          rand(at.mul(700).add(float(i)).add(sunPosition.y.mul(80)) as unknown as Vec2)
        )
          .sub(0.5)
          .mul(0.001);
        const place = at.add(jitter).toVar();

        If(place.x.lessThan(0).or(place.x.greaterThan(1)).or(place.y.lessThan(0)).or(place.y.greaterThan(1)), () => {
          Break();
        });
        sum.addAssign(read(place as unknown as Vec2).rgb.mul(light.mul(WEIGHT)));
        light.mulAssign(DECAY);
      });

      const scene = read(uv).rgb.toVar();
      const rays = vec3(1)
        .sub(exp(sum.mul(-EXPOSURE)))
        .toVar();
      const disc = smoothstep(0.55, 0.95, max(scene.r, max(scene.g, scene.b)));
      const boosted = scene.mul(hdrBoost.sub(1).mul(disc).add(1)).toVar();
      const blend = clamp(noise.mul(0.3).add(0.7), 0, 1);
      const inside = boosted.add(rays);

      out.assign(vec4(select(dist.greaterThan(sunRadius), mix(inside, rays, blend), inside), 1));
    });

    return out;
  })() as unknown as THREE.Node<'vec4'>;
