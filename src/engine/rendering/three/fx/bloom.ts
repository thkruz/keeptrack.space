import { exp2, Fn, ivec2, max, min, pow, uniform, vec2, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { PreparePass, ThreeEffect } from './effect';
import { FullPass, lightTarget, Picture, type PictureInput, passUv, pictureOf, type Texel, type Vec2, type Vec3, type Vec4 } from './pass';

export interface BloomInput {
  color: PictureInput;
  /** One pixel whose red channel is a brightness correction in stops, such as the result of AutoExposure. Null for none. */
  exposure: PictureInput | null;
  /** Multiplies the light */
  gain: number;
  /** Turns the values of the color picture into light: light = value ^ gamma */
  gamma: number;
  /** Only light above this glows. */
  threshold: number;
  /** How far the glow spreads. 1 is the usual width. */
  radius: number;
}

const LEVELS = 5;
/** Brighter light counts as this, so that one pixel cannot flood the picture. */
const CEILING = 64;

/** Thirteen reads in overlapping squares: place in texels, and weight */
const SHRINK: [number, number, number][] = [
  [0, 0, 0.125],
  ...[-2, 2].flatMap((x) => [-2, 2].map((y): [number, number, number] => [x, y, 0.03125])),
  ...([
    [0, 2],
    [-2, 0],
    [2, 0],
    [0, -2],
  ].map(([x, y]) => [x, y, 0.0625]) as [number, number, number][]),
  ...[-1, 1].flatMap((x) => [-1, 1].map((y): [number, number, number] => [x, y, 0.125])),
];
const TENT: [number, number, number][] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((y): [number, number, number] => [x, y, ((2 - Math.abs(x)) * (2 - Math.abs(y))) / 16]));

const gather = (source: Picture, taps: [number, number, number][], spread: Vec2, read: (color: Vec4) => Vec3): Vec4 =>
  Fn(() => {
    const uv = passUv();
    const reach = spread.div(source.size).toVar();
    const sum = vec3(0).toVar();

    for (const [x, y, weight] of taps) {
      sum.addAssign(read(source.sample(uv.add(reach.mul(vec2(x, y))) as unknown as Vec2)).mul(weight));
    }

    return vec4(sum, 1);
  })() as unknown as Vec4;

/** The glow around bright light. The result is light, half the size of the picture, for the caller to add. */
export class Bloom implements ThreeEffect<BloomInput> {
  private readonly targets_ = Array.from({ length: LEVELS }, lightTarget);
  /** What each level is made from: the picture, then the level before */
  private readonly sources_ = this.targets_.map(({ texture }) => new Picture(texture));
  /** The next smaller level, which each level but the last gets on top */
  private readonly smaller_ = this.targets_.slice(1).map(({ texture }) => new Picture(texture));
  /** Not one of the levels: without an exposure this stays in place, and a pass must not read what it draws. */
  private readonly noExposure_ = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  private readonly exposure_ = new Picture(this.noExposure_);
  private readonly hasExposure_ = uniform(0);
  private readonly gain_ = uniform(1);
  private readonly gamma_ = uniform(1);
  private readonly threshold_ = uniform(1);
  private readonly radius_ = uniform(1);
  private readonly down_: FullPass[];
  private readonly up_: FullPass[];

  constructor() {
    this.noExposure_.needsUpdate = true;
    const one = vec2(1) as unknown as Vec2;
    const spread = vec2(this.radius_) as unknown as Vec2;

    this.down_ = this.sources_.map((source, i) => new FullPass(gather(source, SHRINK, one, i === 0 ? (c) => this.brightPart_(c) : (c) => c.rgb as unknown as Vec3)));
    this.up_ = this.smaller_.map(
      (source) =>
        new FullPass(
          gather(source, TENT, spread, (c) => c.rgb as unknown as Vec3),
          true
        )
    );
  }

  /** The glow, after {@link render} */
  get result(): PictureInput {
    return pictureOf(this.targets_[0]);
  }

  update({ color, exposure, gain, gamma, threshold, radius }: BloomInput): void {
    let source = color;

    this.targets_.forEach((target, i) => {
      target.setSize(Math.max(1, Math.floor(source.width / 2)), Math.max(1, Math.floor(source.height / 2)));
      this.sources_[i].show(source);
      source = pictureOf(target);
      if (i > 0) {
        this.smaller_[i - 1].show(source);
      }
    });
    this.exposure_.show(exposure ?? { texture: this.noExposure_, width: 1, height: 1 });
    this.hasExposure_.value = exposure ? 1 : 0;
    this.gain_.value = gain;
    this.gamma_.value = gamma;
    this.threshold_.value = threshold;
    this.radius_.value = radius;
  }

  async prepare(pass: PreparePass): Promise<void> {
    for (const [i, down] of this.down_.entries()) {
      await down.prepare(pass, this.targets_[i]);
    }
    for (const [i, up] of this.up_.entries()) {
      await up.prepare(pass, this.targets_[i]);
    }
  }

  render(renderer: THREE.WebGPURenderer): void {
    this.down_.forEach((down, i) => down.draw(renderer, this.targets_[i]));
    for (let i = LEVELS - 2; i >= 0; i--) {
      this.up_[i].draw(renderer, this.targets_[i]);
    }
  }

  /** Gives back the memory of the pictures while the effect is off. The shaders stay ready. */
  rest(): void {
    this.targets_.forEach((target) => target.setSize(1, 1));
  }

  dispose(): void {
    this.targets_.forEach((target) => target.dispose());
    this.noExposure_.dispose();
    [...this.down_, ...this.up_].forEach((pass) => pass.dispose());
  }

  /** The color is scaled as a whole: a threshold per channel would strip the weaker ones, and orange would glow red. */
  private brightPart_(color: Vec4): Vec3 {
    const stops = this.exposure_.load(ivec2(0, 0) as unknown as Texel).r.mul(this.hasExposure_);
    const light = pow(max(color.rgb, vec3(0)), vec3(this.gamma_))
      .mul(this.gain_.mul(exp2(stops)))
      .toVar();
    const peak = max(light.r, max(light.g, light.b)).toVar();

    return min(light.mul(max(peak.sub(this.threshold_), 0).div(max(peak, 1e-6))), vec3(CEILING)) as unknown as Vec3;
  }
}
