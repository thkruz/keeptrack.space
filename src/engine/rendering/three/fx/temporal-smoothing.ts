import {
  abs,
  clamp,
  dot,
  exp,
  Fn,
  float,
  floor,
  greaterThanEqual,
  ivec2,
  length,
  lessThanEqual,
  max,
  min,
  mix,
  select,
  smoothstep,
  sqrt,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { PreparePass, ThreeEffect } from './effect';
import { type Float, FullPass, lightTarget, Picture, type PictureInput, passUv, pictureOf, type Texel, type Vec2, type Vec3, type Vec4 } from './pass';

export interface TemporalSmoothingInput {
  /** Color of this frame, drawn with the offset below. It can be smaller than the result. */
  color: PictureInput;
  /** Depth of this frame, the same size as the color */
  depth: PictureInput;
  /** How far this frame was moved, in pixels of the color picture: right and down */
  jitter: readonly [number, number];
  /** Size of the result */
  width: number;
  height: number;
  /** False after a cut, when the last frame says nothing about this one */
  hasHistory: boolean;
}

export interface TemporalSmoothingOptions {
  /** Distance along the view direction for a value of the depth picture */
  viewDepth(depth: Float): Float;
  /**
   * Where the point at this place was in the last frame: clip x, y and w.
   * @param ndc from -1 to 1, right and up, without the jitter
   */
  lastClip(ndc: Vec2, viewDepth: Float): Vec3;
}

/** Frames a still pixel averages at most */
const HISTORY_LIMIT = 20;

/** Average in a compressed range, or one glint outweighs every other sample of its pixel. */
const squeeze = (color: Vec3): Vec3 => {
  const lit = max(color, vec3(0)).toVar();

  lit.divAssign(max(lit.r, max(lit.g, lit.b)).add(1));

  return vec3(dot(lit, vec3(0.25, 0.5, 0.25)), lit.r.sub(lit.b).mul(0.5), lit.g.mul(0.5).sub(lit.r.add(lit.b).mul(0.25))).toVar() as unknown as Vec3;
};

const unsqueeze = (y: Vec3): Vec3 => {
  const c = max(vec3(y.x.add(y.y).sub(y.z), y.x.add(y.z), y.x.sub(y.y).sub(y.z)), vec3(0)).toVar();

  return c.div(max(float(1).sub(max(c.r, max(c.g, c.b))), 1e-3)) as unknown as Vec3;
};

/** Catmull-Rom in five smoothed reads: a single one goes soft within a few frames of motion. */
const readHistory = (picture: Picture, uv: Vec2): Vec4 => {
  const { size } = picture;
  const at = uv.mul(size).toVar();
  const c = floor(at.sub(0.5)).add(0.5).toVar();
  const f = at.sub(c).toVar();
  const w0 = f.mul(f.mul(float(1).sub(f.mul(0.5))).sub(0.5)).toVar();
  const w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1);
  const w2 = f.mul(f.mul(float(2).sub(f.mul(1.5))).add(0.5)).toVar();
  const w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)).toVar();
  const w12 = w1.add(w2).toVar();
  const p0 = c.sub(1).div(size).toVar();
  const p12 = c.add(w2.div(w12)).div(size).toVar();
  const p3 = c.add(2).div(size).toVar();
  const mid = picture.sample(p12 as unknown as Vec2).toVar();
  const taps: [Float, Float, Float][] = [
    [p12.x, p0.y, w12.x.mul(w0.y)],
    [p0.x, p12.y, w0.x.mul(w12.y)],
    [p3.x, p12.y, w3.x.mul(w12.y)],
    [p12.x, p3.y, w12.x.mul(w3.y)],
  ] as never;
  const total = w12.x.mul(w12.y).toVar();
  const sum = mid.mul(total).toVar();

  for (const [x, y, weight] of taps) {
    sum.addAssign(picture.sample(vec2(x, y) as unknown as Vec2).mul(weight));
    total.addAssign(weight);
  }

  return vec4(max(sum.rgb.div(total), vec3(0)), mid.a) as unknown as Vec4;
};

/**
 * Averages frames that were each drawn with an offset of less than a pixel. It smooths edges, and it can turn a smaller
 * picture into a larger one. The result has no lights brighter than about 1000.
 */
export class TemporalSmoothing implements ThreeEffect<TemporalSmoothingInput> {
  private targets_ = [lightTarget(), lightTarget()];
  private readonly color_: Picture;
  private readonly depth_: Picture;
  private readonly history_ = new Picture(this.targets_[1].texture);
  private readonly outputSize_ = uniform(new THREE.Vector2(1, 1));
  private readonly jitter_ = uniform(new THREE.Vector2());
  private readonly hasHistory_ = uniform(0);
  private readonly pass_: FullPass;
  private isFilled_ = false;

  constructor(options: TemporalSmoothingOptions) {
    this.color_ = new Picture(this.targets_[1].texture);
    this.depth_ = new Picture(this.targets_[1].texture);
    this.pass_ = new FullPass(this.shader_(options));
  }

  /** The finished picture, after {@link render} */
  get result(): PictureInput {
    return pictureOf(this.targets_[0]);
  }

  /** Forgets the frames before. */
  reset(): void {
    this.isFilled_ = false;
  }

  /** Gives back the memory of the pictures while the effect is off. The shader stays ready. */
  rest(): void {
    this.targets_.forEach((target) => target.setSize(1, 1));
    this.reset();
  }

  update({ color, depth, jitter, width, height, hasHistory }: TemporalSmoothingInput): void {
    if (this.targets_[0].width !== width || this.targets_[0].height !== height) {
      this.targets_.forEach((target) => target.setSize(width, height));
      this.isFilled_ = false;
    }
    this.color_.show(color);
    this.depth_.show(depth);
    this.outputSize_.value.set(width, height);
    this.jitter_.value.set(jitter[0], jitter[1]);
    this.hasHistory_.value = hasHistory && this.isFilled_ ? 1 : 0;
  }

  prepare(pass: PreparePass): Promise<void> {
    return this.pass_.prepare(pass, this.targets_[0]);
  }

  render(renderer: THREE.WebGPURenderer): void {
    const [old, next] = this.targets_;

    this.targets_ = [next, old];
    this.history_.show(pictureOf(old));
    this.pass_.draw(renderer, next);
    this.isFilled_ = true;
  }

  dispose(): void {
    this.targets_.forEach((target) => target.dispose());
    this.pass_.dispose();
  }

  private shader_({ viewDepth, lastClip }: TemporalSmoothingOptions): Vec4 {
    const renderSize = this.color_.size;
    const outputSize = this.outputSize_ as unknown as Vec2;

    return Fn(() => {
      const uv = passUv();
      // Texel i holds the scene at i + 0.5 - jitter.
      const src = uv.mul(renderSize).add(this.jitter_).toVar();
      const base = floor(src).toVar();
      const last = renderSize.sub(1);
      const perOutput = outputSize.div(renderSize).toVar();
      const sum = vec3(0).toVar();
      const m1 = vec3(0).toVar();
      const m2 = vec3(0).toVar();
      const weights = float(0).toVar();
      const best = float(0).toVar();
      const near = float(1).toVar();

      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          const at = base.add(vec2(x, y)).toVar();
          const texel = ivec2(clamp(at, vec2(0), last)).toVar() as unknown as Texel;
          const c = squeeze(this.color_.load(texel).rgb as unknown as Vec3);
          const d = at.add(0.5).sub(src).mul(perOutput).toVar();
          const w = exp(dot(d, d).mul(-2.29)).toVar();

          sum.addAssign(c.mul(w));
          weights.addAssign(w);
          best.assign(max(best, w));
          m1.addAssign(c);
          m2.addAssign(c.mul(c));
          // The nearest surface decides the motion, so the edge of a moving part takes its history along.
          near.assign(min(near, this.depth_.load(texel).r));
        }
      }
      const mean = m1.div(9).toVar();
      const deviation = sqrt(max(m2.div(9).sub(mean.mul(mean)), vec3(0)));
      const current = select(weights.greaterThan(1e-4), sum.div(max(weights, 1e-4)), mean).toVar();

      const depth = viewDepth(near as unknown as Float).toVar() as unknown as Float;
      const was = lastClip(vec2(uv.x.mul(2).sub(1), float(1).sub(uv.y.mul(2))) as unknown as Vec2, depth).toVar();
      const from = select(was.z.greaterThan(0), vec2(was.x, was.y.negate()).div(was.z).mul(0.5).add(0.5), vec2(-1)).toVar() as unknown as Vec2;
      const isKept = this.hasHistory_
        .greaterThan(0.5)
        .and(greaterThanEqual(from, vec2(0)).all())
        .and(lessThanEqual(from, vec2(1)).all());

      const old = readHistory(this.history_, from).toVar();
      const history = squeeze(old.rgb as unknown as Vec3);
      // A still picture may keep detail that this frame's samples missed (a boom thinner than a pixel); a moving one may not.
      const motion = length(from.sub(uv).mul(outputSize)).toVar();
      const reach = deviation.mul(mix(3, 1.1, clamp(motion.mul(0.5), 0, 1))).add(1e-4);
      const away = abs(history.sub(mean).div(reach)).toVar();
      const over = max(away.x, max(away.y, away.z)).toVar();
      const held = mean.add(history.sub(mean).div(max(over, 1)));
      // Far from everything around it: something else was here, like a rocket in front of the sky. Any share of it would
      // leave a faint copy behind when the view turns.
      const isSame = float(1).sub(smoothstep(2, 5, over).mul(smoothstep(0.5, 2, motion)));
      const count = min(old.a, HISTORY_LIMIT)
        .mul(select(over.greaterThan(1), max(0.35, float(1).div(max(over, 1))), float(1)))
        .mul(isSame)
        .toVar();
      const confidence = max(best, 0.05).toVar();
      const blended = vec4(unsqueeze(mix(held, current, confidence.div(count.add(confidence))) as unknown as Vec3), count.add(confidence));

      return select(isKept, blended, vec4(unsqueeze(current as unknown as Vec3), 1));
    })() as unknown as Vec4;
  }
}
