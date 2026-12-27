import { type SceneryFrame, type SceneryReprojection, viewDepthOf } from './scenery-reprojection';

/**
 * Optional full-screen steps between the scenery target and its resolve: temporal antialiasing (which also scales a
 * smaller picture up), depth of field and automatic exposure. The plugin that owns the resolve asks for them through
 * its settings; none of them runs otherwise. Pictures hold the same gamma-encoded, scene-referred color as the target.
 */

export interface PassProgram {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

/** What the target lends its passes. A full-screen triangle's vertex array is bound while they run. */
export interface PassTools {
  gl: WebGL2RenderingContext;
  compile(fragment: string, uniformNames: string[]): PassProgram | null;
  makeTexture(width: number, height: number, internalFormat: number): WebGLTexture;
}

export interface SceneryTemporalSettings {
  /** Share of the canvas size, per side, that the scenery is drawn at. 1 is full size. */
  renderScale: number;
}

export interface SceneryExposureSettings {
  /** Linear brightness that maps to no change. */
  key: number;
  /** 0 ignores the measured brightness, 1 corrects it fully. */
  strength: number;
  /** Limits of the correction, in stops. */
  minEv: number;
  maxEv: number;
  /** Share of the way per second toward a darker and toward a brighter picture. */
  dimRate: number;
  brightenRate: number;
}

export interface SceneryFocusSettings {
  /** Focus distance as a multiple of the automatic one (the selected satellite, else the middle of the picture). */
  distance: number;
  /** Largest blur radius as a share of the picture height. */
  radius: number;
}

interface Slot {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

const makeSlot = (tools: PassTools, width: number, height: number): Slot => {
  const { gl } = tools;
  const texture = tools.makeTexture(width, height, gl.RGBA16F);
  const framebuffer = gl.createFramebuffer() as WebGLFramebuffer;

  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

  return { texture, framebuffer, width, height };
};

const freeSlots = (gl: WebGL2RenderingContext, slots: Slot[]): void => {
  for (const slot of slots) {
    gl.deleteFramebuffer(slot.framebuffer);
    gl.deleteTexture(slot.texture);
  }
};

const bindTextures = (gl: WebGL2RenderingContext, info: PassProgram, textures: Array<[string, WebGLTexture]>): void => {
  textures.forEach(([name, texture], unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(info.uniforms[name], unit);
  });
};

const drawInto = (gl: WebGL2RenderingContext, slot: Slot, textureCount: number): void => {
  gl.bindFramebuffer(gl.FRAMEBUFFER, slot.framebuffer);
  gl.viewport(0, 0, slot.width, slot.height);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // Leave no picture bound: the next pass may draw into it.
  for (let unit = textureCount - 1; unit >= 0; unit--) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
};

/** Inverse of DepthManager's logarithmic depth: view depth in km. */
const VIEW_DEPTH_GLSL = `
uniform float uLogDepthFC;
float viewDepth(float d) { return exp2(d * 2.0 / uLogDepthFC) - 1.0; }
`;

/** Frames a still pixel averages at most. */
const HISTORY_LIMIT = 20;

export const TEMPORAL_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform sampler2D uHistory;
uniform vec2 uRenderSize;
uniform vec2 uOutputSize;
uniform vec2 uJitter;
uniform mat4 uFromModel;
uniform mat4 uFromBody;
uniform mat4 uFromWorld;
uniform vec2 uFar;
uniform float uHasHistory;
${VIEW_DEPTH_GLSL}
out vec4 fragColor;

// Average in a compressed range, or one glint outweighs every other sample of its pixel.
vec3 squeeze(vec3 c) {
  c = max(c, vec3(0.0));
  c /= 1.0 + max(c.r, max(c.g, c.b));
  return vec3(dot(c, vec3(0.25, 0.5, 0.25)), 0.5 * (c.r - c.b), 0.5 * c.g - 0.25 * (c.r + c.b));
}

vec3 unsqueeze(vec3 y) {
  vec3 c = max(vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z), vec3(0.0));
  return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3);
}

// Catmull-Rom in five bilinear taps: plain bilinear history goes soft within a few frames of motion.
vec4 readHistory(vec2 uv) {
  vec2 at = uv * uOutputSize;
  vec2 c = floor(at - 0.5) + 0.5;
  vec2 f = at - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 p0 = (c - 1.0) / uOutputSize;
  vec2 p12 = (c + w2 / w12) / uOutputSize;
  vec2 p3 = (c + 2.0) / uOutputSize;
  vec4 mid = textureLod(uHistory, p12, 0.0);
  vec4 sum = mid * (w12.x * w12.y);
  float total = w12.x * w12.y;
  sum += textureLod(uHistory, vec2(p12.x, p0.y), 0.0) * (w12.x * w0.y); total += w12.x * w0.y;
  sum += textureLod(uHistory, vec2(p0.x, p12.y), 0.0) * (w0.x * w12.y); total += w0.x * w12.y;
  sum += textureLod(uHistory, vec2(p3.x, p12.y), 0.0) * (w3.x * w12.y); total += w3.x * w12.y;
  sum += textureLod(uHistory, vec2(p12.x, p3.y), 0.0) * (w12.x * w3.y); total += w12.x * w3.y;
  return vec4(max(sum.rgb / total, vec3(0.0)), mid.a);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uOutputSize;
  // Texel i holds the scene at i + 0.5 - jitter.
  vec2 src = uv * uRenderSize + uJitter;
  ivec2 base = ivec2(floor(src));
  ivec2 last = ivec2(uRenderSize) - 1;
  vec2 perOutput = uOutputSize / uRenderSize;
  vec3 sum = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0);
  float weights = 0.0, best = 0.0, near = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 p = clamp(base + ivec2(x, y), ivec2(0), last);
      vec3 c = squeeze(texelFetch(uColor, p, 0).rgb);
      vec2 d = (vec2(base + ivec2(x, y)) + 0.5 - src) * perOutput;
      float w = exp(-2.29 * dot(d, d));
      sum += c * w;
      weights += w;
      best = max(best, w);
      m1 += c;
      m2 += c * c;
      // The nearest surface decides the motion, so the edge of a moving part takes its history along.
      near = min(near, texelFetch(uDepth, p, 0).r);
    }
  }
  vec3 mean = m1 / 9.0;
  vec3 deviation = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));
  vec3 current = weights > 1e-4 ? sum / weights : mean;

  float w = viewDepth(near);
  vec4 clip = vec4((uv * 2.0 - 1.0) * w, w, 1.0);
  vec3 was = (w <= uFar.x ? uFromModel * clip : (w <= uFar.y ? uFromBody * clip : uFromWorld * clip)).xyz;
  vec2 from = was.z > 0.0 ? was.xy / was.z * 0.5 + 0.5 : vec2(-1.0);
  bool isKept = uHasHistory > 0.5 && all(greaterThanEqual(from, vec2(0.0))) && all(lessThanEqual(from, vec2(1.0)));

  if (!isKept) {
    fragColor = vec4(unsqueeze(current), 1.0);
    return;
  }
  vec4 old = readHistory(from);
  vec3 history = squeeze(old.rgb);
  // A still picture may keep detail that this frame's samples missed (a boom thinner than a pixel); a moving one may not.
  float motion = length((from - uv) * uOutputSize);
  vec3 reach = deviation * mix(3.0, 1.1, clamp(motion * 0.5, 0.0, 1.0)) + 1e-4;
  vec3 away = (history - mean) / reach;
  float over = max(abs(away.x), max(abs(away.y), abs(away.z)));
  if (over > 1.0) history = mean + (history - mean) / over;
  float count = min(old.a, ${HISTORY_LIMIT}.0) * (over > 1.0 ? max(0.35, 1.0 / over) : 1.0);
  float confidence = max(best, 0.05);
  fragColor = vec4(unsqueeze(mix(history, current, confidence / (count + confidence))), count + confidence);
}
`;

export class TemporalPass {
  private slots_: Slot[] = [];
  private info_: PassProgram | null = null;
  private hasHistory_ = false;

  constructor(private readonly tools_: PassTools) {}

  prepare(): boolean {
    this.info_ ??= this.tools_.compile(TEMPORAL_FRAG, [
      'uColor',
      'uDepth',
      'uHistory',
      'uRenderSize',
      'uOutputSize',
      'uJitter',
      'uFromModel',
      'uFromBody',
      'uFromWorld',
      'uFar',
      'uHasHistory',
      'uLogDepthFC',
    ]);

    return this.info_ !== null;
  }

  /** The finished picture. Without a reprojection the history starts over. */
  run(
    source: { color: WebGLTexture; depth: WebGLTexture; width: number; height: number },
    output: { width: number; height: number },
    jitter: readonly [number, number],
    logDepthFC: number,
    motion: SceneryReprojection | null
  ): WebGLTexture {
    const { gl } = this.tools_;
    const info = this.info_ as PassProgram;

    if (this.slots_[0]?.width !== output.width || this.slots_[0]?.height !== output.height) {
      freeSlots(gl, this.slots_);
      this.slots_ = [makeSlot(this.tools_, output.width, output.height), makeSlot(this.tools_, output.width, output.height)];
      this.hasHistory_ = false;
    }
    const [next, old] = this.slots_;
    const { uniforms } = info;

    gl.useProgram(info.program);
    bindTextures(gl, info, [
      ['uColor', source.color],
      ['uDepth', source.depth],
      ['uHistory', old.texture],
    ]);
    gl.uniform2f(uniforms.uRenderSize, source.width, source.height);
    gl.uniform2f(uniforms.uOutputSize, output.width, output.height);
    gl.uniform2f(uniforms.uJitter, jitter[0], jitter[1]);
    gl.uniform1f(uniforms.uLogDepthFC, logDepthFC);
    gl.uniform1f(uniforms.uHasHistory, this.hasHistory_ && motion ? 1 : 0);
    if (motion) {
      gl.uniformMatrix4fv(uniforms.uFromModel, false, motion.model);
      gl.uniformMatrix4fv(uniforms.uFromBody, false, motion.body);
      gl.uniformMatrix4fv(uniforms.uFromWorld, false, motion.world);
      gl.uniform2f(uniforms.uFar, motion.modelFarKm, motion.bodyFarKm);
    }
    drawInto(gl, next, 3);
    this.slots_ = [old, next];
    this.hasHistory_ = true;

    return next.texture;
  }

  release(): void {
    freeSlots(this.tools_.gl, this.slots_);
    this.slots_ = [];
    this.hasHistory_ = false;
  }

  /** The context was lost: its objects are gone already. */
  forget(): void {
    this.slots_ = [];
    this.info_ = null;
    this.hasHistory_ = false;
  }
}

/** How much smaller each metering step makes the picture, per side. */
const METER_STEP = 8;
/** Linear brightness above this counts the same, so the Sun does not black out the frame. */
const METER_CEILING = 4;

const METER_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uSource;
uniform vec2 uSourceSize;
uniform float uIsFirst;
uniform float uGamma;
out vec4 fragColor;

void main() {
  vec2 corner = floor(gl_FragCoord.xy) * ${METER_STEP}.0;
  vec2 sum = vec2(0.0);
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec4 c = textureLod(uSource, (corner + 1.0 + 2.0 * vec2(float(x), float(y))) / uSourceSize, 0.0);
      if (uIsFirst > 0.5) {
        float l = dot(pow(max(c.rgb, vec3(0.0)), vec3(uGamma)), vec3(0.2126, 0.7152, 0.0722));
        l = min(l, ${METER_CEILING}.0);
        sum += vec2(l * l, l);
      } else {
        sum += c.rg;
      }
    }
  }
  fragColor = vec4(sum / 16.0, 0.0, 1.0);
}
`;

const ADAPT_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform sampler2D uPrevious;
uniform vec2 uSourceSize;
uniform vec4 uCurve;
uniform vec2 uStep;
out vec4 fragColor;

void main() {
  vec2 sum = vec2(0.0);
  float n = 0.0;
  for (int y = 0; y < ${METER_STEP}; y++) {
    for (int x = 0; x < ${METER_STEP}; x++) {
      if (float(x) < uSourceSize.x && float(y) < uSourceSize.y) {
        sum += texelFetch(uSource, ivec2(x, y), 0).rg;
        n += 1.0;
      }
    }
  }
  // Each part of the picture counts by its own light, so black space around a small lit Earth does not count.
  float light = max(sum.x / max(sum.y, 1e-6 * n), 1e-3);
  float target = clamp(log2(uCurve.x / light) * uCurve.y, uCurve.z, uCurve.w);
  float before = texelFetch(uPrevious, ivec2(0), 0).r;
  float share = target > before ? uStep.x : uStep.y;
  fragColor = vec4(mix(before, target, share), light, 0.0, 1.0);
}
`;

/** Sizes of the metering steps, ending at one that the last step can read texel by texel. */
export const planMeter = (width: number, height: number): Array<{ width: number; height: number }> => {
  const out: Array<{ width: number; height: number }> = [];
  let [w, h] = [width, height];

  do {
    w = Math.max(1, Math.ceil(w / METER_STEP));
    h = Math.max(1, Math.ceil(h / METER_STEP));
    out.push({ width: w, height: h });
  } while (w > METER_STEP || h > METER_STEP);

  return out;
};

/** The same curve as the shader: stops of correction for a measured brightness. */
export const exposureTarget = (light: number, s: SceneryExposureSettings): number => Math.min(s.maxEv, Math.max(s.minEv, Math.log2(s.key / Math.max(light, 1e-3)) * s.strength));

export class ExposurePass {
  private steps_: Slot[] = [];
  private state_: Slot[] = [];
  private meter_: PassProgram | null = null;
  private adapt_: PassProgram | null = null;
  private size_ = '';
  private lastMs_ = 0;

  constructor(private readonly tools_: PassTools) {}

  prepare(): boolean {
    this.meter_ ??= this.tools_.compile(METER_FRAG, ['uSource', 'uSourceSize', 'uIsFirst', 'uGamma']);
    this.adapt_ ??= this.tools_.compile(ADAPT_FRAG, ['uSource', 'uPrevious', 'uSourceSize', 'uCurve', 'uStep']);

    return this.meter_ !== null && this.adapt_ !== null;
  }

  /** A 1x1 picture whose red channel is the correction in stops. */
  run(source: WebGLTexture, width: number, height: number, gamma: number, settings: SceneryExposureSettings, nowMs: number): WebGLTexture {
    const { gl } = this.tools_;
    const meter = this.meter_ as PassProgram;
    const adapt = this.adapt_ as PassProgram;
    const isFresh = this.state_.length === 0;

    if (this.size_ !== `${width}x${height}`) {
      freeSlots(gl, this.steps_);
      this.steps_ = planMeter(width, height).map((s) => makeSlot(this.tools_, s.width, s.height));
      this.size_ = `${width}x${height}`;
    }
    if (isFresh) {
      this.state_ = [makeSlot(this.tools_, 1, 1), makeSlot(this.tools_, 1, 1)];
    }

    gl.useProgram(meter.program);
    gl.uniform1f(meter.uniforms.uGamma, gamma);
    let from = { texture: source, width, height };

    this.steps_.forEach((step, i) => {
      bindTextures(gl, meter, [['uSource', from.texture]]);
      gl.uniform2f(meter.uniforms.uSourceSize, from.width, from.height);
      gl.uniform1f(meter.uniforms.uIsFirst, i === 0 ? 1 : 0);
      drawInto(gl, step, 1);
      from = step;
    });

    const [next, old] = this.state_;
    // A long gap (hidden tab, first frame) has nothing to adapt from: take the measured value at once.
    const seconds = isFresh || nowMs - this.lastMs_ > 1000 ? Infinity : Math.max(0, nowMs - this.lastMs_) / 1000;

    this.lastMs_ = nowMs;
    gl.useProgram(adapt.program);
    bindTextures(gl, adapt, [
      ['uSource', from.texture],
      ['uPrevious', old.texture],
    ]);
    gl.uniform2f(adapt.uniforms.uSourceSize, from.width, from.height);
    gl.uniform4f(adapt.uniforms.uCurve, settings.key, settings.strength, settings.minEv, settings.maxEv);
    gl.uniform2f(adapt.uniforms.uStep, 1 - Math.exp(-seconds * settings.brightenRate), 1 - Math.exp(-seconds * settings.dimRate));
    drawInto(gl, next, 2);
    this.state_ = [old, next];

    return next.texture;
  }

  release(): void {
    freeSlots(this.tools_.gl, [...this.steps_, ...this.state_]);
    this.steps_ = [];
    this.state_ = [];
    this.size_ = '';
  }

  forget(): void {
    this.steps_ = [];
    this.state_ = [];
    this.size_ = '';
    this.meter_ = null;
    this.adapt_ = null;
  }
}

const FOCUS_TAPS = 72;

const FOCUS_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform vec2 uOutputSize;
uniform vec2 uDepthSize;
uniform float uFocusKm;
uniform float uDistance;
uniform float uRadius;
uniform float uGamma;
${VIEW_DEPTH_GLSL}
out vec4 fragColor;

float depthAt(vec2 uv) { return viewDepth(texelFetch(uDepth, clamp(ivec2(uv * uDepthSize), ivec2(0), ivec2(uDepthSize) - 1), 0).r); }

// Thin lens: the blur circle grows with |1 - focus / distance| and levels off far behind the focus.
float circle(float w, float focus) { return uRadius * min(abs(1.0 - focus / max(w, 1e-6)), 1.0); }

void main() {
  vec2 uv = gl_FragCoord.xy / uOutputSize;
  float focus = (uFocusKm > 0.0 ? uFocusKm : depthAt(vec2(0.5))) * uDistance;
  float here = depthAt(uv);
  float mine = circle(here, focus);
  vec3 sum = pow(max(texelFetch(uColor, ivec2(gl_FragCoord.xy), 0).rgb, vec3(0.0)), vec3(uGamma));
  float total = 1.0;
  float turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < ${FOCUS_TAPS}; i++) {
    float r = sqrt((float(i) + 0.5) / ${FOCUS_TAPS}.0) * uRadius;
    float a = turn + float(i) * 2.39996323;
    vec2 at = uv + vec2(cos(a), sin(a)) * r / uOutputSize;
    float there = depthAt(at);
    float c = circle(there, focus);
    // What lies behind this pixel cannot spread over it further than this pixel is blurred itself.
    if (there > here) c = min(c, mine);
    float reaches = smoothstep(r - 0.75, r + 0.75, c);
    vec3 tap = pow(max(textureLod(uColor, at, 0.0).rgb, vec3(0.0)), vec3(uGamma));
    sum += mix(sum / total, tap, reaches);
    total += 1.0;
  }
  fragColor = vec4(pow(sum / total, vec3(1.0 / uGamma)), 1.0);
}
`;

export class FocusPass {
  private slots_: Slot[] = [];
  private info_: PassProgram | null = null;

  constructor(private readonly tools_: PassTools) {}

  prepare(): boolean {
    this.info_ ??= this.tools_.compile(FOCUS_FRAG, ['uColor', 'uDepth', 'uOutputSize', 'uDepthSize', 'uFocusKm', 'uDistance', 'uRadius', 'uGamma', 'uLogDepthFC']);

    return this.info_ !== null;
  }

  run(
    color: WebGLTexture,
    depth: { texture: WebGLTexture; width: number; height: number },
    size: { width: number; height: number },
    gamma: number,
    logDepthFC: number,
    settings: SceneryFocusSettings,
    frame: SceneryFrame | null
  ): WebGLTexture {
    const { gl } = this.tools_;
    const { program, uniforms } = this.info_ as PassProgram;

    if (this.slots_[0]?.width !== size.width || this.slots_[0]?.height !== size.height) {
      this.release();
      this.slots_ = [makeSlot(this.tools_, size.width, size.height)];
    }
    gl.useProgram(program);
    bindTextures(gl, this.info_ as PassProgram, [
      ['uColor', color],
      ['uDepth', depth.texture],
    ]);
    gl.uniform2f(uniforms.uOutputSize, size.width, size.height);
    gl.uniform2f(uniforms.uDepthSize, depth.width, depth.height);
    gl.uniform1f(uniforms.uFocusKm, frame ? Math.max(0, viewDepthOf(frame) ?? 0) : 0);
    gl.uniform1f(uniforms.uDistance, settings.distance);
    gl.uniform1f(uniforms.uRadius, settings.radius * size.height);
    gl.uniform1f(uniforms.uGamma, gamma);
    gl.uniform1f(uniforms.uLogDepthFC, logDepthFC);
    drawInto(gl, this.slots_[0], 2);

    return this.slots_[0].texture;
  }

  release(): void {
    freeSlots(this.tools_.gl, this.slots_);
    this.slots_ = [];
  }

  forget(): void {
    this.slots_ = [];
    this.info_ = null;
  }
}
