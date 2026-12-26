import { abs, clamp, cos, dot, Fn, float, floor, fract, If, ivec2, Loop, max, min, mix, pow, select, sin, smoothstep, sqrt, uniform, vec2, vec3, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { PreparePass, ThreeEffect } from './effect';
import { type Float, FullPass, lightTarget, Picture, type PictureInput, passUv, pictureOf, type Texel, type Vec2, type Vec4 } from './pass';

export interface DepthOfFieldInput {
  color: PictureInput;
  /** Can have another size than the color */
  depth: PictureInput;
  /** Distance of the subject, or 0 for what is in the middle of the picture */
  subject: number;
  /** The focus is at this many times the distance of the subject. */
  focus: number;
  /** Largest blur radius in pixels */
  radius: number;
  /** Turns the values of the color picture into light: light = value ^ gamma */
  gamma: number;
}

export interface DepthOfFieldOptions {
  /** Distance along the view direction for a value of the depth picture */
  viewDepth(depth: Float): Float;
}

const TAPS = 72;

/** Blurs what is out of focus, as a camera lens does. */
export class DepthOfField implements ThreeEffect<DepthOfFieldInput> {
  private readonly target_ = lightTarget();
  private readonly color_ = new Picture(this.target_.texture);
  private readonly depth_ = new Picture(this.target_.texture);
  private readonly subject_ = uniform(0);
  private readonly focus_ = uniform(1);
  private readonly radius_ = uniform(0);
  private readonly gamma_ = uniform(1);
  private readonly pass_: FullPass;

  constructor(private readonly options_: DepthOfFieldOptions) {
    this.pass_ = new FullPass(this.shader_());
  }

  /** The finished picture, after {@link render} */
  get result(): PictureInput {
    return pictureOf(this.target_);
  }

  update({ color, depth, subject, focus, radius, gamma }: DepthOfFieldInput): void {
    this.target_.setSize(color.width, color.height);
    this.color_.show(color);
    this.depth_.show(depth);
    this.subject_.value = subject;
    this.focus_.value = focus;
    this.radius_.value = radius;
    this.gamma_.value = gamma;
  }

  prepare(pass: PreparePass): Promise<void> {
    return this.pass_.prepare(pass, this.target_);
  }

  render(renderer: THREE.WebGPURenderer): void {
    this.pass_.draw(renderer, this.target_);
  }

  /** Gives back the memory of the picture while the effect is off. The shader stays ready. */
  rest(): void {
    this.target_.setSize(1, 1);
  }

  dispose(): void {
    this.target_.dispose();
    this.pass_.dispose();
  }

  private depthAt_(uv: Vec2): Float {
    const { size } = this.depth_;
    const texel = ivec2(clamp(floor(uv.mul(size)), vec2(0), size.sub(1))) as unknown as Texel;

    return this.options_.viewDepth(this.depth_.load(texel).r as unknown as Float).toVar() as unknown as Float;
  }

  /** Thin lens: the blur circle grows with |1 - focus / distance| and levels off far behind the focus. */
  private circle_(distance: Float, focus: Float): Float {
    return this.radius_.mul(min(abs(float(1).sub(focus.div(max(distance, 1e-6)))), 1)) as unknown as Float;
  }

  private shader_(): Vec4 {
    const { size } = this.color_;
    const light = (color: Vec4) => pow(max(color.rgb, vec3(0)), vec3(this.gamma_));

    return Fn(() => {
      const uv = passUv();
      const pixel = floor(uv.mul(size)).toVar();
      const middle = this.depthAt_(vec2(0.5) as unknown as Vec2);
      const focus = select(this.subject_.greaterThan(0), this.subject_, middle).mul(this.focus_).toVar() as unknown as Float;
      const here = this.depthAt_(uv);
      const mine = this.circle_(here, focus).toVar();
      const sum = light(this.color_.load(ivec2(pixel) as unknown as Texel)).toVar();
      const total = float(1).toVar();
      const turn = fract(float(52.9829189).mul(fract(dot(pixel.add(0.5), vec2(0.06711056, 0.00583715)))))
        .mul(6.2831853)
        .toVar();

      Loop(TAPS, ({ i }) => {
        const n = float(i);
        const r = sqrt(n.add(0.5).div(TAPS)).mul(this.radius_).toVar();
        const a = turn.add(n.mul(2.39996323)).toVar();
        const at = uv.add(vec2(cos(a), sin(a)).mul(r).div(size)).toVar() as unknown as Vec2;
        const there = this.depthAt_(at);
        const c = this.circle_(there, focus).toVar();

        // What lies behind this pixel cannot spread over it further than this pixel is blurred itself.
        If(there.greaterThan(here), () => {
          c.assign(min(c, mine));
        });
        const reaches = smoothstep(r.sub(0.75), r.add(0.75), c);

        sum.addAssign(mix(sum.div(total), light(this.color_.sample(at)), reaches));
        total.addAssign(1);
      });

      return vec4(pow(sum.div(total), vec3(float(1).div(this.gamma_))), 1);
    })() as unknown as Vec4;
  }
}
