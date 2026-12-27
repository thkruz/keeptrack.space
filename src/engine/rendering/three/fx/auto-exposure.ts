import { abs, clamp, dot, Fn, float, floor, If, int, ivec2, Loop, log2, max, min, pow, select, sign, uniform, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { PreparePass, ThreeEffect } from './effect';
import { FullPass, lightTarget, Picture, type PictureInput, passUv, pictureOf, type Texel, type Vec2, type Vec4 } from './pass';

export interface AutoExposureInput {
  color: PictureInput;
  /** Turns the values of the color picture into light: light = value ^ gamma */
  gamma: number;
  /** Brightness that needs no change */
  key: number;
  /** 0 ignores the measured brightness, 1 corrects it fully. */
  strength: number;
  /** Limits of the correction, in stops */
  minEv: number;
  maxEv: number;
  /** Share of the way per second toward a darker and toward a brighter picture */
  dimRate: number;
  brightenRate: number;
  nowMs: number;
}

/** How much smaller each step makes the picture, per side */
const STEP = 8;
/** Enough steps for a picture of 32,768 pixels per side */
const STEPS = 4;
/** Light above this counts the same, so the Sun does not black out the picture. */
const CEILING = 4;
/** In stops. A 16-bit number near 2 cannot take a smaller step, and the correction would stop short of its goal. */
const SMALLEST_STEP = 0.002;
/** After a gap this long there is nothing to adapt from. */
const GAP_MS = 1000;

/** Sizes of the steps, ending at one that the last shader can read texel by texel */
export const planSteps = (width: number, height: number): { width: number; height: number }[] => {
  const steps: { width: number; height: number }[] = [];
  let [w, h] = [width, height];

  do {
    w = Math.max(1, Math.ceil(w / STEP));
    h = Math.max(1, Math.ceil(h / STEP));
    steps.push({ width: w, height: h });
  } while (w > STEP || h > STEP);

  return steps;
};

/**
 * Averages 8 by 8 texels with 4 by 4 smoothed reads. A size that 8 does not divide gives its last row more weight. The
 * first step turns the picture upside down, so that this is the top of the view and not the ground.
 */
const shrink = (source: Picture, outputSize: Vec2, isFirst: boolean, read: (color: Vec4) => Vec2): Vec4 =>
  Fn(() => {
    const corner = floor(passUv().mul(outputSize)).mul(STEP).toVar();
    const sum = vec2(0).toVar();

    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const at = corner.add(vec2(1 + 2 * x, 1 + 2 * y)).div(source.size);

        sum.addAssign(read(source.sample((isFirst ? vec2(at.x, float(1).sub(at.y)) : at) as unknown as Vec2)));
      }
    }

    return vec4(sum.div(16), 0, 1);
  })() as unknown as Vec4;

/** Measures how bright the picture is, and follows it slowly as an eye does. */
export class AutoExposure implements ThreeEffect<AutoExposureInput> {
  private readonly targets_ = Array.from({ length: STEPS }, lightTarget);
  private readonly sources_ = this.targets_.map(({ texture }) => new Picture(texture));
  private readonly sizes_ = this.targets_.map(() => uniform(new THREE.Vector2(1, 1)));
  private readonly gamma_ = uniform(1);
  private readonly steps_: FullPass[];
  private states_ = [lightTarget(), lightTarget()];
  private readonly last_ = new Picture(this.targets_[0].texture);
  private readonly before_ = new Picture(this.states_[0].texture);
  private readonly curve_ = uniform(new THREE.Vector4());
  private readonly share_ = uniform(new THREE.Vector2(1, 1));
  private readonly adapt_: FullPass;
  private used_ = 1;
  private lastMs_ = -Infinity;

  constructor() {
    this.steps_ = this.targets_.map(
      (_, i) => new FullPass(shrink(this.sources_[i], this.sizes_[i] as unknown as Vec2, i === 0, i === 0 ? (c) => this.light_(c) : (c) => c.rg as unknown as Vec2))
    );
    this.adapt_ = new FullPass(this.adaptShader_());
  }

  /** One pixel, after {@link render}: red is the correction in stops, green the measured light. */
  get result(): PictureInput {
    return pictureOf(this.states_[0]);
  }

  /** The next picture gets its measured value at once. */
  reset(): void {
    this.lastMs_ = -Infinity;
  }

  /** Gives back the memory of the pictures while the effect is off. The shaders stay ready. */
  rest(): void {
    this.targets_.forEach((target) => target.setSize(1, 1));
    this.reset();
  }

  update({ color, gamma, key, strength, minEv, maxEv, dimRate, brightenRate, nowMs }: AutoExposureInput): void {
    const plan = planSteps(color.width, color.height);
    let source = color;

    this.used_ = plan.length;
    plan.forEach(({ width, height }, i) => {
      this.targets_[i].setSize(width, height);
      this.sizes_[i].value.set(width, height);
      this.sources_[i].show(source);
      source = pictureOf(this.targets_[i]);
    });
    this.last_.show(source);
    this.gamma_.value = gamma;
    this.curve_.value.set(key, strength, minEv, maxEv);
    const gap = nowMs - this.lastMs_;
    const seconds = gap > GAP_MS ? Infinity : Math.max(0, gap) / 1000;

    this.share_.value.set(1 - Math.exp(-seconds * brightenRate), 1 - Math.exp(-seconds * dimRate));
    this.lastMs_ = nowMs;
  }

  async prepare(pass: PreparePass): Promise<void> {
    // The later steps share one shader.
    for (const [i, step] of this.steps_.entries()) {
      await step.prepare(pass, this.targets_[i]);
    }
    await this.adapt_.prepare(pass, this.states_[0]);
    this.reset();
  }

  render(renderer: THREE.WebGPURenderer): void {
    for (let i = 0; i < this.used_; i++) {
      this.steps_[i].draw(renderer, this.targets_[i]);
    }
    const [old, next] = this.states_;

    this.states_ = [next, old];
    this.before_.show(pictureOf(old));
    this.adapt_.draw(renderer, next);
  }

  dispose(): void {
    [...this.targets_, ...this.states_].forEach((target) => target.dispose());
    [...this.steps_, this.adapt_].forEach((pass) => pass.dispose());
  }

  /** The light squared, and the light. Their sums give a mean in which each part counts by its own light. */
  private light_(color: Vec4): Vec2 {
    const light = min(dot(pow(max(color.rgb, vec3(0)), vec3(this.gamma_)), vec3(0.2126, 0.7152, 0.0722)), CEILING).toVar();

    return vec2(light.mul(light), light) as unknown as Vec2;
  }

  private adaptShader_(): Vec4 {
    return Fn(() => {
      const size = this.last_.size;
      const sum = vec2(0).toVar();
      const n = float(0).toVar();

      Loop(STEP * STEP, ({ i }) => {
        const index = int(i);
        const texel = ivec2(index.mod(int(STEP)), index.div(int(STEP))).toVar() as unknown as Texel;

        If(float(texel.x).lessThan(size.x).and(float(texel.y).lessThan(size.y)), () => {
          sum.addAssign(this.last_.load(texel).rg);
          n.addAssign(1);
        });
      });
      // Black space around a small lit Earth has no light, so it does not count.
      const light = max(sum.x.div(max(sum.y, n.mul(1e-6))), 1e-3).toVar();
      const wanted = clamp(log2(this.curve_.x.div(light)).mul(this.curve_.y), this.curve_.z, this.curve_.w).toVar();
      const before = this.before_.load(ivec2(0, 0) as unknown as Texel).r.toVar();

      const way = wanted.sub(before).toVar();
      const step = abs(way).mul(select(way.greaterThan(0), this.share_.x, this.share_.y));

      return vec4(before.add(sign(way).mul(min(max(step, SMALLEST_STEP), abs(way)))), light, 0, 1);
    })() as unknown as Vec4;
  }
}
