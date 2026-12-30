import {
  abs,
  attribute,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  exp2,
  Fn,
  float,
  frontFacing,
  If,
  int,
  inverseSqrt,
  length,
  materialReference,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  positionView,
  pow,
  reflect,
  renderGroup,
  select,
  smoothstep,
  sqrt,
  step,
  uniform,
  uniformTexture,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { EARTHSHINE_ARTISTIC_GAIN } from '../mesh/earthshine';
import { SurfaceLayer } from '../mesh/surface-textures';
import type { DepthNodes } from './depth-nodes';
import { ShadowNodes } from './model-shadow-nodes';
import { applySurface, type Surface } from './model-surface-nodes';
import { depthTexture } from './model-textures';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
type Mat3 = THREE.Node<'mat3'>;

const SUN_IRRADIANCE = 3.5;
const ECLIPSE_FILL = 0.07;

/** Numbers of one material, read by the shared shader. */
export interface ModelMaterialData {
  /** Metallic, roughness, normal scale, occlusion strength */
  factors: THREE.Vector4;
  /** Which maps there are: base (2 for a small repeating pattern), metallic/roughness, normal, occlusion */
  maps: THREE.Vector4;
  /** Surface class, feature size in meters, solar cells per UV unit, 1 with procedural detail */
  surface: THREE.Vector4;
}

export const MAP_NAMES = ['modelBase', 'modelMetalRough', 'modelNormal', 'modelOcclusion'] as const;

/** One texture per name, next to the usual fields of a material. */
export type ModelMaterial = THREE.NodeMaterial & Record<(typeof MAP_NAMES)[number], THREE.Texture>;

interface SampledTexture {
  value: THREE.Texture;
  sample(uv: Vec2): SampledTexture & Vec4;
  level(level: Float | number): SampledTexture & Vec4;
  depth(layer: THREE.Node<'int'>): SampledTexture & Vec4;
}

const perMaterial = (pick: (data: ModelMaterialData) => THREE.Vector4) =>
  uniform(new THREE.Vector4()).onObjectUpdate(({ material }) => pick((material as THREE.Material).userData as ModelMaterialData)) as unknown as Vec4;
const perFrame = <N, V>(value: V) => uniform(value as never).setGroup(renderGroup) as unknown as N & { value: V };
const materialTexture = (name: (typeof MAP_NAMES)[number]) => materialReference(name, 'texture') as unknown as SampledTexture;

const srgbToLinear = (c: Vec3): Vec3 => mix(c.div(12.92), pow(max(c.add(0.055).div(1.055), vec3(0)), vec3(2.4)), step(vec3(0.04045), c));

const linearToSrgb = (c: Vec3): Vec3 =>
  mix(
    c.mul(12.92),
    pow(max(c, vec3(0)), vec3(1 / 2.4))
      .mul(1.055)
      .sub(0.055),
    step(vec3(0.0031308), c)
  );

/** Split-sum environment reflectance (Karis approximation). */
const environmentBrdf = (f0: Vec3, rough: Float, nv: Float): Vec3 => {
  const r = rough
    .mul(vec4(-1, -0.0275, -0.572, 0.022))
    .add(vec4(1, 0.0425, 1.04, -0.04))
    .toVar();
  const a004 = min(r.x.mul(r.x), exp2(nv.mul(-9.28)))
    .mul(r.x)
    .add(r.y);
  const ab = vec2(-1.04, 1.04).mul(a004).add(r.zw).toVar();

  return f0.mul(ab.x).add(ab.y);
};

/**
 * Metallic/roughness shading of satellite models, in view space. Parts reflect an
 * analytical Earth against black space. All materials share one shader; the differences are in {@link ModelMaterialData}.
 */
export class ModelMaterials {
  /** Values of the frame. Directions are in view space. */
  readonly uniforms = {
    /** Model normals to view, and world to view */
    normalToView: perFrame<Mat3, THREE.Matrix3>(new THREE.Matrix3()),
    viewToWorld: perFrame<Mat3, THREE.Matrix3>(new THREE.Matrix3()),
    sun: perFrame<Vec3, THREE.Vector3>(new THREE.Vector3(0, 0, 1)),
    inSun: perFrame<Float, number>(1),
    /** `settingsManager.meshLightFloor` */
    lightFloor: perFrame<Float, number>(0.1),
    /** Zero length without earthshine */
    earth: perFrame<Vec3, THREE.Vector3>(new THREE.Vector3()),
    /** Mean radiance of the Earth */
    earthLight: perFrame<Vec3, THREE.Vector3>(new THREE.Vector3()),
    /** 1 when the picture goes into an HDR scene, which keeps what the highlight curve cuts off */
    isSceneReferred: perFrame<Float, number>(0),
    isFlagOn: perFrame<Float, number>(0),
    /** Rect of the flag in the atlas: u0, v0, width, height */
    flagCell: perFrame<Vec4, THREE.Vector4>(new THREE.Vector4()),
    /** The flag's place and the directions that span it, in model space */
    flagCenter: perFrame<Vec3, THREE.Vector3>(new THREE.Vector3()),
    flagDirection: perFrame<Vec3, THREE.Vector3>(new THREE.Vector3(0, 0, 1)),
    flagRight: perFrame<Vec3, THREE.Vector3>(new THREE.Vector3(1, 0, 0)),
    flagUp: perFrame<Vec3, THREE.Vector3>(new THREE.Vector3(0, 1, 0)),
    flagHalfSize: perFrame<Float, number>(1),
    flagAlpha: perFrame<Float, number>(0),
    /** Sine of the Earth's angular radius seen from the satellite; 0 when there is no Earth to reflect */
    earthDisk: perFrame<Float, number>(0),
    earthGain: perFrame<Float, number>(1),
  };
  readonly shadows: ShadowNodes;
  readonly sunPicture;
  readonly ambientPicture;
  readonly detail: SampledTexture;
  readonly flag: SampledTexture;

  private readonly factors_ = perMaterial((d) => d.factors);
  private readonly maps_ = perMaterial((d) => d.maps);
  private readonly surface_ = perMaterial((d) => d.surface);
  private readonly base_ = materialTexture('modelBase');
  private readonly metalRough_ = materialTexture('modelMetalRough');
  private readonly normal_ = materialTexture('modelNormal');
  private readonly occlusion_ = materialTexture('modelOcclusion');
  private readonly fragment_: Vec4;
  private readonly plainFragment_: Vec4;
  private readonly depth_: Float;

  /** @param first textures of the first frame: they tell the shader what kind each one is */
  constructor(
    depth: DepthNodes,
    private readonly isWebGpu_: boolean,
    first: { sun: THREE.Texture; ambient: THREE.Texture; detail: THREE.Texture; flag: THREE.Texture }
  ) {
    this.sunPicture = depthTexture(first.sun);
    this.ambientPicture = depthTexture(first.ambient);
    this.detail = uniformTexture(first.detail) as unknown as SampledTexture;
    this.shadows = new ShadowNodes(this.sunPicture, this.ambientPicture);
    this.depth_ = depth.logDepth({ isClose: true });
    this.flag = uniformTexture(first.flag) as unknown as SampledTexture;
    this.fragment_ = Fn(() => vec4(this.shade_(), 1))() as unknown as Vec4;
    this.plainFragment_ = Fn(() => vec4(this.shadePlain_(), 1))() as unknown as Vec4;
  }

  /** @param data null for a part without PBR values: it keeps the colors of its vertices */
  create(data: ModelMaterialData | null, textures: THREE.Texture[], isDoubleSided: boolean): ModelMaterial {
    const material = new THREE.NodeMaterial() as ModelMaterial;

    material.side = isDoubleSided ? THREE.DoubleSide : THREE.FrontSide;
    material.fragmentNode = data ? this.fragment_ : this.plainFragment_;
    material.depthNode = this.depth_;
    if (data) {
      material.userData = data;
      MAP_NAMES.forEach((name, i) => {
        material[name] = textures[i];
      });
    }

    return material;
  }

  /** Writes only the depth of a part, the same as its material from `create`. */
  createDepth(side: THREE.Side): THREE.NodeMaterial {
    const material = new THREE.NodeMaterial();

    material.side = side;
    material.colorWrite = false;
    material.fragmentNode = vec4(0, 0, 0, 1);
    material.depthNode = this.depth_;

    return material;
  }

  /**
   * Mixes the flag into the base color before the lighting, so that it shades with the model.
   * @returns how much of the flag is there
   */
  private applyFlag_(base: Vec3, position: Vec3, normal: Vec3, isLinear: boolean): Float {
    const u = this.uniforms;
    const p = position.sub(u.flagCenter).toVar();
    const du = dot(p, u.flagRight).div(u.flagHalfSize).toVar();
    // Flags are 3:2, so the decal is 2/3 as tall as it is wide.
    const dv = dot(p, u.flagUp).mul(1.5).div(u.flagHalfSize).toVar();
    const uv = u.flagCell.xy.add(clamp(vec2(du, dv.negate()).mul(0.5).add(0.5), 0, 1).mul(u.flagCell.zw));
    // Read for every pixel: WebGPU allows it only where all pixels go the same way.
    const sampled = this.flag.sample(uv as unknown as Vec2).rgb.toVar() as unknown as Vec3;
    const color = isLinear ? srgbToLinear(sampled) : sampled;
    const inside = step(abs(du), 1)
      .mul(step(abs(dv), 1))
      .mul(step(0.25, dot(normalize(normal), u.flagDirection)));
    const amount = u.flagAlpha.mul(u.isFlagOn).mul(inside).toVar();

    base.assign(mix(base, color, amount));

    return amount;
  }

  /** The look of parts without PBR values, the same as the shader of `mesh/mesh-renderer.ts`. */
  private shadePlain_(): Vec3 {
    const { uniforms: u } = this;
    const position = varying(positionGeometry) as unknown as Vec3;
    const normal = varying(attribute('normal', 'vec3')) as unknown as Vec3;
    const view = positionView as unknown as Vec3;
    const shadow = this.shadows.build(position, normal, view);
    const base = vec3(varying(attribute('diffuse', 'vec3')) as unknown as Vec3).toVar();
    const flag = this.applyFlag_(base, position, normal, false);
    const tint = mix(vec3(varying(attribute('ambient', 'vec3')) as unknown as Vec3), vec3(1), flag);
    const specular = vec3(varying(attribute('specular', 'vec3')) as unknown as Vec3);
    // Not normalized, as the light falls on the normals of the file.
    const n = u.normalToView.mul(normal).toVar();
    const light = max(dot(n, u.sun), 0).toVar();
    const sunAmount = min(u.inSun, 1);
    const direct = sunAmount.mul(0.65);
    // In eclipse the floor rises, with a faint fill toward the light, so the model stays readable.
    const color = base.mul(mix(light.mul(0.1).add(0.32), u.lightFloor, sunAmount).mul(shadow.sky)).toVar();

    color.addAssign(base.mul(tint).mul(light.mul(direct).mul(shadow.sun)));
    color.addAssign(base.mul(shadow.bounce.mul(direct)));
    color.addAssign(specular.mul(light.mul(direct).mul(shadow.sun)));
    // Light from the Earth, wrapped so that faces sideways to it still get some.
    const wrap = dot(n, u.earth).mul(0.5).add(0.5).toVar();

    color.addAssign(base.mul(u.earthLight.div(EARTH_LIGHT_SCALE)).mul(wrap.mul(wrap).mul(shadow.earth)));

    return color;
  }

  /** Our WebGPU canvas is stored bottom row first, which three.js does not know: it turns the sign for its own canvas. */
  private readonly dy_ = <T extends 'vec2' | 'vec3'>(value: THREE.Node<T>): THREE.Node<T> => {
    const slope = dFdy(value as never);

    return (this.isWebGpu_ ? slope.negate() : slope) as unknown as THREE.Node<T>;
  };

  private readonly sampleDetail_ = (uv: Vec2, layer: number, level?: Float): Vec4 => {
    const sampled = this.detail.sample(uv).depth(int(layer) as unknown as THREE.Node<'int'>);

    return level ? sampled.level(level) : sampled;
  };

  private shade_(): Vec3 {
    const { factors_: factors, maps_: maps, surface_: surface, uniforms: u } = this;
    const position = varying(positionGeometry) as unknown as Vec3;
    const normal = varying(attribute('normal', 'vec3')) as unknown as Vec3;
    const uv = varying(attribute('uv', 'vec2')) as unknown as Vec2;
    const view = positionView as unknown as Vec3;
    const shadow = this.shadows.build(position, normal, view);
    // Materials with their own roughness or normal maps are already detailed.
    const hasProcedural = surface.w.greaterThan(0.5).and(maps.y.lessThan(0.5)).and(maps.z.lessThan(0.5)).toVar();

    const base = vec3(varying(attribute('diffuse', 'vec3')) as unknown as Vec3).toVar();

    If(maps.x.greaterThan(1.5).and(hasProcedural), () => {
      // Procedural detail replaces a small repeating pattern: keep only its average color.
      base.mulAssign(this.base_.sample(uv).level(16).rgb);
    }).ElseIf(maps.x.greaterThan(0.5), () => {
      base.mulAssign(this.base_.sample(uv).rgb);
    });
    const mr = vec3(1).toVar();
    const ao = float(1).toVar();

    If(maps.y.greaterThan(0.5), () => {
      mr.assign(this.metalRough_.sample(uv).rgb);
    });
    If(maps.w.greaterThan(0.5), () => {
      ao.assign(mix(1, this.occlusion_.sample(uv).r, factors.w));
    });

    this.applyFlag_(base, position, normal, true);

    const s: Surface = {
      base,
      f0: vec3(0.04).toVar(),
      metal: clamp(factors.x.mul(mr.b), 0, 1).toVar(),
      rough: clamp(factors.y.mul(mr.g), 0.045, 1).toVar(),
      slope: vec3(0).toVar(),
    };

    If(hasProcedural, () => applySurface(s, { position, normal, uv, surface, baseMap: maps.x, detail: this.sampleDetail_ }));

    const { metal } = s;
    const n = this.normalOf_(normal, uv, view, s.slope);
    const v = normalize(view.negate()).toVar();
    // Detail smaller than a pixel must widen the highlight, or it sparkles.
    const dnx = dFdx(n).toVar();
    const dny = dFdy(n).toVar();
    const spread = min(0.18, dot(dnx, dnx).add(dot(dny, dny)).mul(0.25));
    const rough = clamp(sqrt(sqrt(pow(s.rough, 4).add(spread))), 0.045, 1).toVar();
    const l = u.sun;
    const h = normalize(v.add(l)).toVar();
    const nv = max(abs(dot(n, v)), 0.001).toVar();
    const nl = max(dot(n, l), 0).toVar();
    const nh = max(dot(n, h), 0).toVar();
    const vh = max(dot(v, h), 0);
    const alpha = rough.mul(rough).toVar();
    const a2 = alpha.mul(alpha).toVar();
    const lobe = nh.mul(nh).mul(a2.sub(1)).add(1).toVar();
    const d = a2.div(max(lobe.mul(lobe).mul(Math.PI), 1e-7));
    const visible = (cosine: Float) => sqrt(a2.add(a2.oneMinus().mul(cosine).mul(cosine)));
    const gv = nv.mul(2).div(nv.add(visible(nv)));
    const gl = nl.mul(2).div(max(nl.add(visible(nl)), 1e-5));
    const f0 = mix(s.f0, base, metal).toVar();
    const f = f0.add(f0.oneMinus().mul(pow(clamp(vh, 0, 1).oneMinus(), 5))).toVar();
    const brdf = f
      .oneMinus()
      .mul(metal.oneMinus())
      .mul(base)
      .div(Math.PI)
      .add(f.mul(d.mul(gv).mul(gl)).div(max(nv.mul(nl).mul(4), 0.001)));
    // The flat face decides what the Sun can reach; creases only tilt the light on it.
    const face = normalize(u.normalToView.mul(normal)).toVar();

    face.mulAssign(select(dot(n, face).lessThan(0), -1, 1));
    const facing = smoothstep(-0.02, 0.06, dot(face, l));
    const color = brdf.mul(nl.mul(facing).mul(u.inSun).mul(shadow.sun).mul(SUN_IRRADIANCE)).toVar();

    // Sunlight off nearby parts. Metals reflect it too, so the whole base color counts.
    color.addAssign(
      base.mul(
        ao
          .mul(shadow.bounce)
          .mul(u.inSun)
          .mul(SUN_IRRADIANCE / Math.PI)
      )
    );
    const r = reflect(v.negate(), n).toVar();
    const earthDiffuse = max(0, dot(n, u.earth).mul(0.5).add(0.5));
    // Without a known Earth size (presentation light), fall back to a broad lobe around the light direction.
    const broad = u.earthLight.mul(smoothstep(rough.mul(-0.3).sub(0.3), 0.6, dot(r, u.earth))).mul(rough.mul(0.55).oneMinus());
    const reflected = select(u.earthDisk.greaterThan(0), this.surroundings_(r, rough).mul(u.earthGain), broad);
    const earthshine = u.earthLight
      .mul(metal.oneMinus())
      .mul(base)
      .mul(earthDiffuse)
      .add(reflected.mul(environmentBrdf(f0, rough, nv)));

    color.addAssign(earthshine.mul(ao.mul(shadow.earth)));
    // Small readability floor, separate from the directional Sun term. Metals get some too: space is black, a hidden part is not useful.
    const floorLight = mix(0.025, dot(n, v).mul(0.5).add(0.5).mul(0.05).mul(rough.oneMinus()).add(0.035), metal);
    // In eclipse, a stronger fill keeps the model readable, and leans slightly toward the Sun side so the shape still shows.
    const eclipse = nl.mul(0.25).add(0.75).mul(ECLIPSE_FILL).mul(u.inSun.oneMinus());

    color.addAssign(base.mul(ao.mul(shadow.sky).mul(floorLight.add(eclipse))));
    // Filmic highlight compression, then output encoding. All lighting above is linear.
    const filmic = clamp(color.mul(color.mul(2.51).add(0.03)).div(color.mul(color.mul(2.43).add(0.59)).add(0.14)), 0, 1).toVar();

    // The HDR scenery keeps what the curve cut off, so a glint can bloom.
    const peak = max(color.x, max(color.y, color.z));
    const glint = min(max(peak.sub(2.5), 0).mul(0.3), 5);

    return linearToSrgb(filmic.mul(u.isSceneReferred.mul(glint).add(1)));
  }

  private normalOf_(normal: Vec3, uv: Vec2, view: Vec3, slope: Vec3): Vec3 {
    const { maps_: maps, factors_: factors, uniforms: u } = this;
    const m = normalize(normal).toVar();
    const bent = normalize(m.add(slope).sub(m.mul(dot(m, slope))));
    // Only double-sided materials draw back faces, so they alone turn here.
    const n = normalize(u.normalToView.mul(bent))
      .mul(select(frontFacing, 1, -1))
      .toVar();

    If(maps.z.greaterThan(0.5), () => {
      const dp1 = dFdx(view).toVar();
      const dp2 = this.dy_(view).toVar();
      const duv1 = dFdx(uv).toVar();
      const duv2 = this.dy_(uv).toVar();
      const across2 = cross(dp2, n).toVar();
      const across1 = cross(n, dp1).toVar();
      const t = across2.mul(duv1.x).add(across1.mul(duv2.x)).toVar();
      const b = across2.mul(duv1.y).add(across1.mul(duv2.y)).toVar();
      const length2 = max(dot(t, t), dot(b, b)).toVar();
      // Read outside the branch below: WebGPU allows it only where all pixels go the same way.
      const sampled = this.normal_.sample(uv).xyz.mul(2).sub(1).toVar();

      If(length2.greaterThan(1e-20), () => {
        const scale = factors.z.mul(inverseSqrt(length2));

        n.assign(
          normalize(
            t
              .mul(sampled.x.mul(scale))
              .add(b.mul(sampled.y.mul(scale)))
              .add(n.mul(sampled.z))
          )
        );
      });
    });

    return n;
  }

  /** Radiance arriving from direction r (view space): the lit, clouded Earth, its thin blue limb, or nothing. */
  private surroundings_(r: Vec3, rough: Float): Vec3 {
    const { earth, earthDisk, sun, viewToWorld } = this.uniforms;
    const sinA = min(earthDisk, 0.9999).toVar();
    const cosA = sqrt(sinA.mul(sinA).oneMinus()).toVar();
    const b = dot(r, earth).toVar();
    // About the width of the GGX lobe. Any less and crumpled film turns into hard-edged patches.
    const blur = rough
      .mul(1.1)
      .mul(smoothstep(0.08, 0.3, rough))
      .add(rough.mul(rough).mul(0.25))
      .add(0.004)
      .toVar();
    const disk = smoothstep(cosA.sub(blur), cosA.add(blur), b);
    // Where the ray meets an Earth of radius sinA at distance 1. A grazing ray uses the limb.
    const c = max(b, cosA).toVar();
    const t = c.sub(sqrt(max(sinA.mul(sinA).sub(c.mul(c).oneMinus()), 0)));
    const hit = r.mul(t).sub(earth).div(max(sinA, 1e-4)).toVar();
    const up = hit.div(max(length(hit), 1e-4)).toVar();
    const toSun = dot(up, sun).toVar();
    const day = smoothstep(-0.08, 0.25, toSun).mul(max(toSun, 0).mul(0.75).add(0.25));
    const fixedUp = viewToWorld.mul(up).toVar();
    const clouds = this.sampleDetail_(fixedUp.xy.mul(1.7).add(fixedUp.z.mul(0.6)), SurfaceLayer.CLOUD, rough.mul(7).add(1)).a;
    const cloud = mix(0.35, smoothstep(0.42, 0.68, clouds), this.surface_.w);
    const limb = smoothstep(0, 0.35, dot(up, r).negate()).oneMinus();
    const ground = mix(mix(vec3(0.03, 0.075, 0.17), vec3(0.72, 0.75, 0.78), cloud), vec3(0.3, 0.48, 0.85), limb.mul(0.6));

    return ground.mul(
      day
        .mul(disk)
        .mul(step(1e-4, earthDisk))
        .mul(SUN_IRRADIANCE / Math.PI)
    );
  }
}

/** Undoes the artistic gain of the earthshine color, for the same irradiance scale as the Sun. */
export const EARTH_LIGHT_SCALE = SUN_IRRADIANCE / (EARTHSHINE_ARTISTIC_GAIN * Math.PI);
