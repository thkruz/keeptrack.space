import { clamp, exp2, Fn, float, floor, If, ivec2, max, min, pow, select, uniform, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { EffectTools } from './effect-types';
import { AutoExposure } from './fx/auto-exposure';
import { Bloom } from './fx/bloom';
import { DepthOfField } from './fx/depth-of-field';
import type { PreparePass, ThreeEffect } from './fx/effect';
import { Picture, type PictureInput, type Texel } from './fx/pass';
import { TemporalSmoothing } from './fx/temporal-smoothing';
import type { SceneryFinishInput } from './scenery-finish-types';
import type { SceneryLook } from './scenery-looks';
import type { Float, SceneryParams, Vec2, Vec3, Vec4 } from './scenery-params';

/** What the last step can read besides the color. Places count from the bottom left, as `gl_FragCoord` does. */
export interface FinishView {
  /** Middle of the pixel */
  pixel: Vec2;
  /** Size of the canvas */
  size: Vec2;
  /** 1 while the bloom runs, else 0 */
  hasBloom: Float;
  /** Glow (light) at a place from (0, 0) to (1, 1) */
  bloomAt(uv: Vec2): Vec3;
}

/** Smoothing, focus, exposure and bloom of the scenery picture. A look with the same owner then paints the canvas. */
export class SceneryFinish implements ThreeEffect<SceneryFinishInput> {
  private readonly logDepthFC_ = uniform(1);
  private readonly fromModel_ = uniform(new THREE.Matrix4());
  private readonly fromBody_ = uniform(new THREE.Matrix4());
  private readonly fromWorld_ = uniform(new THREE.Matrix4());
  private readonly far_ = uniform(new THREE.Vector2());
  private readonly viewDepth_ = (depth: Float): Float => exp2(depth.mul(2).div(this.logDepthFC_)).sub(1) as unknown as Float;
  private readonly smoothing_ = new TemporalSmoothing({ viewDepth: this.viewDepth_, lastClip: (ndc, depth) => this.lastClip_(ndc, depth) });
  private readonly focus_ = new DepthOfField({ viewDepth: this.viewDepth_ });
  private readonly exposure_ = new AutoExposure();
  private readonly bloom_ = new Bloom();

  private readonly shown_: Record<'color' | 'depth' | 'exposure' | 'bloom', Picture>;
  private readonly gamma_ = uniform(1);
  private readonly gain_ = uniform(1);
  private readonly sharpen_ = uniform(0);
  private readonly modelDepth_ = uniform(0);
  private readonly jitter_ = uniform(new THREE.Vector2());
  private readonly hasExposure_ = uniform(0);
  private readonly hasBloom_ = uniform(0);
  private input_: SceneryFinishInput | null = null;

  constructor(private readonly tools_: EffectTools) {
    const first = this.bloom_.result.texture;

    this.shown_ = { color: new Picture(first), depth: new Picture(first), exposure: new Picture(first), bloom: new Picture(first) };
  }

  update(input: SceneryFinishInput): void {
    this.input_ = input;
    this.logDepthFC_.value = input.logDepthFC;
    if (input.motion) {
      const { model, body, world, modelFarKm, bodyFarKm } = input.motion;

      this.fromModel_.value.fromArray(model);
      this.fromBody_.value.fromArray(body);
      this.fromWorld_.value.fromArray(world);
      this.far_.value.set(modelFarKm, bodyFarKm);
    }
    this.gamma_.value = input.gamma;
    this.gain_.value = input.gain;
    this.sharpen_.value = input.sharpen;
    this.modelDepth_.value = input.modelDepth;
    this.jitter_.value.set(input.jitter?.[0] ?? 0, -(input.jitter?.[1] ?? 0));
    this.hasExposure_.value = input.exposure ? 1 : 0;
    this.hasBloom_.value = input.bloom ? 1 : 0;
    this.shown_.depth.show(this.scenery_(input).depth);
  }

  /** Every step, also those that are off: turning one on must not bring the old shaders back for a moment. */
  async prepare(pass: PreparePass): Promise<void> {
    const input = this.input_!;
    const { color } = this.scenery_(input);

    this.updateSmoothing_(input);
    await this.smoothing_.prepare(pass);
    this.updateFocus_(input, color, input.focus ?? { distance: 1, radius: 0 });
    await this.focus_.prepare(pass);
    this.updateExposure_(input, color, input.exposure ?? { key: 1, strength: 0, minEv: 0, maxEv: 0, dimRate: 1, brightenRate: 1 });
    await this.exposure_.prepare(pass);
    this.updateBloom_(input, color, input.bloom ?? { threshold: 1, radius: 1 });
    await this.bloom_.prepare(pass);
    this.smoothing_.reset();
  }

  render(renderer: THREE.WebGPURenderer): void {
    const input = this.input_!;
    let { color } = this.scenery_(input);

    if (input.jitter) {
      this.updateSmoothing_(input);
      this.smoothing_.render(renderer);
      color = this.smoothing_.result;
    } else {
      this.smoothing_.rest();
    }
    if (input.focus) {
      this.updateFocus_(input, color, input.focus);
      this.focus_.render(renderer);
      color = this.focus_.result;
    } else {
      this.focus_.rest();
    }
    if (input.exposure) {
      this.updateExposure_(input, color, input.exposure);
      this.exposure_.render(renderer);
    } else {
      this.exposure_.rest();
    }
    if (input.bloom) {
      this.updateBloom_(input, color, input.bloom);
      this.bloom_.render(renderer);
    } else {
      this.bloom_.rest();
    }
    this.shown_.color.show(color);
    this.shown_.exposure.show(this.exposure_.result);
    this.shown_.bloom.show(this.bloom_.result);
  }

  dispose(): void {
    [this.smoothing_, this.focus_, this.exposure_, this.bloom_].forEach((effect) => effect.dispose());
  }

  /**
   * A look that paints the canvas and copies the depth of the scenery, so that later parts hide behind the Earth.
   * @param toDisplay turns the scenery color (gamma encoded, exposure applied) and the glow (light) into the final color
   */
  look(p: SceneryParams, toDisplay: (scene: Vec3, bloom: Vec3, view: FinishView) => Vec3): SceneryLook {
    const { geometry, clip, ndc } = p.fullView();
    const { size } = this.shown_.color;
    const up = floor(ndc.mul(0.5).add(0.5).mul(size)).add(0.5) as unknown as Vec2;
    const down = vec2(up.x, size.y.sub(up.y)) as unknown as Vec2;
    const bloomAt = (uv: Vec2) => this.shown_.bloom.sample(vec2(uv.x, float(1).sub(uv.y)) as unknown as Vec2).rgb as unknown as Vec3;
    const color = Fn(() => {
      const pixel = up.toVar() as unknown as Vec2;
      const scene = this.sharpScene_(floor(down).toVar() as unknown as Vec2);
      const stops = this.shown_.exposure.load(ivec2(0, 0) as unknown as Texel).r.mul(this.hasExposure_);

      scene.mulAssign(pow(this.gain_.mul(exp2(stops)), float(1).div(this.gamma_)));
      const bloom = bloomAt(pixel.div(size) as unknown as Vec2)
        .mul(this.hasBloom_)
        .toVar() as unknown as Vec3;

      return vec4(toDisplay(scene, bloom, { pixel, size, hasBloom: this.hasBloom_ as unknown as Float, bloomAt }), 1);
    })() as unknown as Vec4;

    return { blend: 'solid', geometry, clip, color, depth: this.sceneryDepth_(down), isDepthWritten: true };
  }

  /** The depth of the model moves with the jitter. Whoever drew it into the scenery draws its depth again, held still. */
  private sceneryDepth_(pixel: Vec2): Float {
    const { depth, color } = this.shown_;

    return Fn(() => {
      const at = floor(pixel.mul(depth.size).div(color.size).add(this.jitter_));
      const value = depth.load(ivec2(clamp(at, vec2(0), depth.size.sub(1))) as unknown as Texel).r.toVar();

      return select(value.lessThan(this.modelDepth_), float(1), value);
    })() as unknown as Float;
  }

  /** Gives back the edge contrast that averaging costs, never past the brightest or darkest neighbor. */
  private sharpScene_(texel: Vec2): Vec3 {
    const { color } = this.shown_;
    const last = color.size.sub(1);
    const read = (x: number, y: number) => color.load(ivec2(clamp(texel.add(vec2(x, y)), vec2(0), last)) as unknown as Texel).rgb.toVar();
    const scene = read(0, 0);

    If(this.sharpen_.greaterThan(0), () => {
      const [a, b, c, d] = [read(1, 0), read(-1, 0), read(0, 1), read(0, -1)];
      const lowest = min(scene, min(min(a, b), min(c, d)));
      const highest = max(scene, max(max(a, b), max(c, d)));

      scene.assign(clamp(scene.add(scene.sub(a.add(b).add(c).add(d).mul(0.25)).mul(this.sharpen_)), lowest, highest));
    });

    return scene as unknown as Vec3;
  }

  private lastClip_(ndc: Vec2, depth: Float): Vec3 {
    const clip = vec4(ndc.mul(depth), depth, 1).toVar();
    const from = select(depth.lessThanEqual(this.far_.x), this.fromModel_.mul(clip), select(depth.lessThanEqual(this.far_.y), this.fromBody_.mul(clip), this.fromWorld_.mul(clip)));

    return vec3(from.xyz) as unknown as Vec3;
  }

  private scenery_({ color, depth, width, height }: SceneryFinishInput): { color: PictureInput; depth: PictureInput } {
    const size = { width, height, isBottomFirst: true };

    return { color: { ...size, texture: this.tools_.picture(color) }, depth: { ...size, texture: this.tools_.picture(depth, 'depth') } };
  }

  private updateSmoothing_(input: SceneryFinishInput): void {
    const [x, y] = input.jitter ?? [0, 0];

    this.smoothing_.update({ ...this.scenery_(input), jitter: [x, -y], width: input.outputWidth, height: input.outputHeight, hasHistory: input.motion !== null });
  }

  private updateFocus_(input: SceneryFinishInput, color: PictureInput, { distance, radius }: NonNullable<SceneryFinishInput['focus']>): void {
    const { depth } = this.scenery_(input);

    this.focus_.update({ color, depth, subject: input.subjectKm, focus: distance, radius: radius * input.outputHeight, gamma: input.gamma });
  }

  private updateExposure_({ gamma, nowMs }: SceneryFinishInput, color: PictureInput, settings: NonNullable<SceneryFinishInput['exposure']>): void {
    this.exposure_.update({ ...settings, color, gamma, nowMs });
  }

  private updateBloom_({ gamma, gain, exposure }: SceneryFinishInput, color: PictureInput, settings: NonNullable<SceneryFinishInput['bloom']>): void {
    this.bloom_.update({ ...settings, color, gamma, gain, exposure: exposure ? this.exposure_.result : null });
  }
}

export const makeSceneryFinish = (tools: EffectTools): SceneryFinish => new SceneryFinish(tools);
