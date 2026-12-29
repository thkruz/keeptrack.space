import { abs, clamp, cross, dot, Fn, float, floor, fract, If, int, ivec2, length, max, mix, renderGroup, select, sign, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { AMBIENT_DIRECTIONS, AMBIENT_GRID, ambientDirection, axesAround } from '../mesh/mesh-shadow';
import { set } from './model-surface-nodes';
import type { DepthTextureNode } from './model-textures';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type Texel = THREE.Node<'ivec2'>;

/** Half the Sun's 0.53 degree disk as a slope: a shadow edge blurs by this much per unit of distance to what casts it. */
const SUN_SLOPE = 0.00465;
/** How much sunlight an average spacecraft part passes on: about 0.4 reflected, and about half of it in shadow itself. */
const BOUNCE_ALBEDO = 0.2;
const BLOCKER_TAPS = 12;
const SHADOW_TAPS = 16;

const shared = <T>(value: T) => uniform(value as never).setGroup(renderGroup) as unknown as { value: T };

/** Values of the shadow pictures, the same for all parts of the model. */
export class ShadowUniforms {
  readonly isSunOn = shared(0) as unknown as Float & { value: number };
  readonly isAmbientOn = shared(0) as unknown as Float & { value: number };
  readonly center = shared(new THREE.Vector3()) as unknown as Vec3 & { value: THREE.Vector3 };
  /** 1 / radius of the model */
  readonly scale = shared(1) as unknown as Float & { value: number };
  readonly x = shared(new THREE.Vector3()) as unknown as Vec3 & { value: THREE.Vector3 };
  readonly y = shared(new THREE.Vector3()) as unknown as Vec3 & { value: THREE.Vector3 };
  readonly z = shared(new THREE.Vector3()) as unknown as Vec3 & { value: THREE.Vector3 };
  /** Toward the Earth, in model space */
  readonly earth = shared(new THREE.Vector3()) as unknown as Vec3 & { value: THREE.Vector3 };
  /** Texels across the Sun picture, and across one tile of the ambient atlas */
  readonly size = shared(new THREE.Vector2(1, 1)) as unknown as Vec2 & { value: THREE.Vector2 };
}

export interface ShadowResult {
  /** 0 (blocked) to 1 (open) */
  sun: Float;
  sky: Float;
  earth: Float;
  /** Sunlight that reaches the surface off other parts of the model, as a share of direct sunlight */
  bounce: Float;
}

const diskPoint = (i: number, count: number) => {
  const r = Math.sqrt((i + 0.5) / count);

  return vec2(r * Math.cos(i * 2.39996323), r * Math.sin(i * 2.39996323));
};

/** One lookup with the four nearest texels compared first and blended after. */
const openShare = (t: Vec2, depth: Float, depthAt: (texel: Texel) => Float): Float => {
  const i = ivec2(floor(t)).toVar() as unknown as Texel & { add(other: Texel): Texel };
  const f = fract(t).toVar();
  const at = (x: number, y: number) => step(depth, depthAt(i.add(ivec2(x, y) as unknown as Texel)));

  return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
};

/** The texel of a picture or tile that holds (x, y), counted from the bottom left. The pictures have their top row first. */
const inTile = (texel: Texel, size: Float): Texel => {
  const last = int(size).sub(1);
  const { x, y } = clamp(texel as never, ivec2(0, 0) as never, ivec2(last, last) as never) as unknown as { x: THREE.Node<'int'>; y: THREE.Node<'int'> };

  return ivec2(x, last.sub(y)) as unknown as Texel;
};

/** Where tile `i` of the atlas starts: the effect places the rows from the top. */
const tileOf = (i: number) => vec2(i % AMBIENT_GRID[0], Math.floor(i / AMBIENT_GRID[0]));

/** The shadows a satellite model casts on itself. */
export class ShadowNodes {
  readonly uniforms = new ShadowUniforms();

  constructor(
    private readonly sun_: DepthTextureNode,
    private readonly ambient_: DepthTextureNode
  ) {}

  /** @param view position in view space, for the side of the surface that faces the camera */
  build(position: Vec3, normal: Vec3, view: Vec3): ShadowResult {
    const { uniforms: u } = this;
    const result = { sun: float(1).toVar(), sky: float(1).toVar(), earth: float(1).toVar(), bounce: float(0).toVar() };
    if (!(this.sun_.value instanceof THREE.DepthTexture)) {
      return result;
    }
    const p = position.sub(u.center).mul(u.scale).toVar();
    const face = cross(p.dFdx(), p.dFdy()).toVar();
    // Model and view space differ by a rotation, so the side facing the camera is the same in both.
    const side = select(dot(cross(view.dFdx(), view.dFdy()), view).greaterThan(0), -1, 1);
    const size = length(face).toVar();
    const g = face.mul(side).div(max(size, 1e-30)).toVar();

    If(u.isSunOn.greaterThan(0.5).and(size.greaterThan(0)), () => {
      set(result.sun, this.sunShadow_(p, g));
    });
    If(u.isAmbientOn.greaterThan(0.5).and(size.greaterThan(0)), () => {
      const ownLength = length(normal);
      const own = select(ownLength.greaterThan(0), normal.div(max(ownLength, 1e-30)), g).toVar();

      // Some models carry normals that point inward.
      this.ambientShadow_(p, select(dot(own, g).lessThan(0), own.negate(), own).toVar(), result);
    });

    return result;
  }

  private readonly shadowTap_ = Fn(([uv, depth]: [Vec2, Float]) => {
    const size = this.uniforms.size.x;

    return openShare(uv.mul(size).sub(0.5).toVar(), depth, (texel) => this.sun_.load(inTile(texel, size)));
  }).setLayout({
    name: 'modelShadowTap',
    type: 'float',
    inputs: [
      { name: 'uv', type: 'vec2' },
      { name: 'depth', type: 'float' },
    ],
  }) as unknown as (uv: Vec2, depth: Float) => Float;

  /** @param g true surface normal, on the side that faces the camera */
  private readonly sunShadow_ = Fn(([p, g]: [Vec3, Vec3]) => {
    const { x, y, z, size } = this.uniforms;
    const texel = float(2).div(size.x).toVar();
    const facing = dot(g, z).toVar();
    // Step off the surface so it does not shadow itself; more where the light grazes it.
    const q = p.add(g.mul(sign(facing)).mul(texel).mul(abs(facing).oneMinus().mul(1.6).add(0.6))).toVar();
    const uv = vec2(dot(q, x), dot(q, y)).mul(0.5).add(0.5).toVar();
    const depth = float(0.5).sub(dot(q, z).mul(0.5)).sub(texel.mul(0.35)).toVar();
    // How far away is whatever blocks the Sun here?
    const reach = max(depth.mul(SUN_SLOPE), float(1.5).div(size.x)).toVar();
    const blocker = float(0).toVar();
    const blockers = float(0).toVar();
    const lit = float(1).toVar();

    for (let i = 0; i < BLOCKER_TAPS; i++) {
      const at = ivec2(uv.add(reach.mul(diskPoint(i, BLOCKER_TAPS))).mul(size.x));
      const found = this.sun_.load(inTile(at as unknown as Texel, size.x)).toVar();
      const isBlocking = step(depth, found).oneMinus().toVar();

      blocker.addAssign(found.mul(isBlocking));
      blockers.addAssign(isBlocking);
    }
    If(blockers.greaterThan(0.5), () => {
      // uv and depth both run 0..1 over two radii, so the slope applies to them directly.
      const blur = max(depth.sub(blocker.div(blockers)).mul(SUN_SLOPE), float(1.1).div(size.x)).toVar();
      const sum = float(0).toVar();

      for (let i = 0; i < SHADOW_TAPS; i++) {
        sum.addAssign(this.shadowTap_(uv.add(blur.mul(diskPoint(i, SHADOW_TAPS))), depth));
      }
      lit.assign(sum.div(SHADOW_TAPS));
    });

    return lit;
  }).setLayout({
    name: 'modelSunShadow',
    type: 'float',
    inputs: [
      { name: 'p', type: 'vec3' },
      { name: 'g', type: 'vec3' },
    ],
  }) as unknown as (p: Vec3, g: Vec3) => Float;

  /** For one direction of the atlas: open share times weight, weight, sunlight off what blocks it, weight toward the Earth */
  private readonly ambientTap_ = Fn(([p, n, x, y, z, tile]: [Vec3, Vec3, Vec3, Vec3, Vec3, Vec2]) => {
    const { size, earth, z: toSun } = this.uniforms;
    const out = vec4(0).toVar();
    const weight = dot(n, z).toVar();

    If(weight.greaterThan(0), () => {
      const t = vec2(dot(p, x), dot(p, y)).mul(0.5).add(0.5).mul(size.y).sub(0.5).toVar();
      const depth = float(0.5).sub(dot(p, z).mul(0.5)).toVar();
      const origin = ivec2(tile.mul(size.y)).toVar() as unknown as { add(texel: Texel): Texel };
      const open = openShare(t, depth, (texel) => this.ambient_.load(origin.add(inTile(texel, size.y)))).toVar();
      const toEarth = dot(z, earth).mul(0.5).add(0.5).toVar();

      // A part that blocks this direction shows its near side, which is sunlit when it lies away from the Sun.
      const bounce = open
        .oneMinus()
        .mul(weight)
        .mul(max(dot(z, toSun).negate(), 0));

      out.assign(vec4(open.mul(weight), weight, bounce, weight.mul(toEarth).mul(toEarth)));
    });

    return out;
  }).setLayout({
    name: 'modelAmbientTap',
    type: 'vec4',
    inputs: [...['p', 'n', 'x', 'y', 'z'].map((name) => ({ name, type: 'vec3' })), { name: 'tile', type: 'vec2' }],
  }) as unknown as (p: Vec3, n: Vec3, x: Vec3, y: Vec3, z: Vec3, tile: Vec2) => Vec4;

  private ambientShadow_(surface: Vec3, n: Vec3, result: ShadowResult): void {
    // Step off the surface by about one and a half texels of the coarse atlas.
    const p = surface.add(n.mul(float(3.2).div(this.uniforms.size.y))).toVar();
    const sum = vec4(0).toVar();
    const earthOpen = float(0).toVar();

    for (let i = 0; i < AMBIENT_DIRECTIONS; i++) {
      const { x, y, z } = axesAround(ambientDirection(i));
      const axis = (v: readonly number[]) => vec3(v[0], v[1], v[2]);
      const tap = this.ambientTap_(p, n, axis(x), axis(y), axis(z), tileOf(i)).toVar();

      sum.addAssign(tap);
      earthOpen.addAssign(tap.x.div(max(tap.y, 1e-6)).mul(tap.w));
    }
    const orOpen = (share: Float, weight: Float) => select(weight.greaterThan(0), share.div(max(weight, 1e-6)), 1);

    set(result.sky, orOpen(sum.x, sum.y));
    set(result.earth, orOpen(earthOpen, sum.w));
    set(result.bounce, sum.z.mul(BOUNCE_ALBEDO).div(max(sum.y, 1e-6)));
  }
}
