/**
 * Optional off-screen "scenery target": a floating-point colour and a depth texture that the Sun,
 * skybox, planets, Earth surface, Moon, atmosphere and aurora render into, followed by one
 * full-screen resolve to the canvas.
 *
 * Convention for the target's contents: gamma-encoded, scene-referred colour. These are the same
 * values the existing shaders write to an 8-bit canvas, except that values above 1.0 are allowed
 * and preserved. A plugin supplies the resolve step through {@link SceneryTargetHook}; the engine
 * knows nothing about what the resolve does to the colour. The engine owns the parts that must be
 * right regardless of the plugin:
 *   - depth is copied from the depth texture into the canvas depth buffer by writing gl_FragDepth
 *     (depth test ALWAYS, depth write on), so dots, orbits, lines and meshes drawn afterwards
 *     depth-test against the Earth and Moon as they do without the target;
 *   - a bloom chain (bright pass above `bloomThreshold` in linear light, five-level 13-tap
 *     downsample, tent upsample) whose result the hook receives as `bloom`;
 *   - the optional steps in scenery-passes.ts (temporal antialiasing, depth of field, automatic exposure);
 *   - allocation, resize, context loss and the fallback to the plain frame when the float
 *     formats are not available or a framebuffer is incomplete.
 */

import { GpuStage } from '@app/engine/utils/frame-profiler';
import { mat4 } from 'gl-matrix';
import type { DrawnGround } from '../camera/camera';
import { DepthManager } from './depth-manager';
import { ExposurePass, FocusPass, type PassTools, type SceneryExposureSettings, type SceneryFocusSettings, type SceneryTemporalSettings, TemporalPass } from './scenery-passes';
import { halton, modelFarKm, reproject, type SceneryFrame, type SceneryReprojection, viewDepthOf } from './scenery-reprojection';
import { getEffectLayer, registerThreeEffect } from './three/effects';
import type { EngineTarget } from './three/engine-targets';
import { getSceneryLayer } from './three/scenery';
import { SCENERY_FINISH, type SceneryFinishInput } from './three/scenery-finish-types';
import type { SceneryPart, SceneryValue } from './three/scenery-types';

registerThreeEffect<SceneryFinishInput>(SCENERY_FINISH, async () => (await import('./three/scenery-finish')).makeSceneryFinish);

/** Number of levels in the bloom pyramid. Level 0 is half the drawing-buffer size. */
export const SCENERY_BLOOM_LEVELS = 5;

export interface SceneryTargetSettings {
  /** Scale on the bloom added by the resolve. 0 skips the bloom chain entirely. */
  bloomIntensity: number;
  /** Tent radius of the upsample, in texels of the source level (1 is the plain tent). */
  bloomRadius: number;
  /** Linear value above which the bright pass lets light into the bloom. */
  bloomThreshold: number;
  /** Exponent used to go from the encoded values to linear light for the bright pass. */
  gamma: number;
  /** Multiplier for the Sun disc (encoded value) in the godrays composite. 1 leaves it alone. */
  sunBoost: number;
  /** Average jittered frames, and optionally draw the scenery smaller than the canvas. */
  temporal?: SceneryTemporalSettings | null;
  /** Follow the brightness of the picture. */
  exposure?: SceneryExposureSettings | null;
  /** Fixed correction in stops, on top of the automatic one. */
  exposureBias?: number;
  /** Depth of field. */
  focus?: SceneryFocusSettings | null;
}

export interface SceneryResolveContext {
  /** Drawing-buffer size of the canvas. */
  width: number;
  height: number;
}

/**
 * Supplied by the plugin that owns the look of the resolve. `resolveSource` is GLSL ES 3.00 that
 * declares its own uniforms and defines
 *
 *   vec3 sceneryResolve(vec3 sceneEncoded, vec3 bloomLinear, vec2 fragCoord)
 *
 * returning the final display-encoded colour. The engine wraps it in a `main` that fetches the
 * scene colour (with the exposure applied) and depth, samples the bloom, and writes `gl_FragDepth`.
 * The bloom picture is also there as `uBloomTex` (linear light, exposure applied, read it with
 * textureLod) when `uBloomEnabled` is above 0.5.
 */
export interface SceneryTargetHook {
  /** True when the target should be used this frame. */
  isEnabled(): boolean;
  resolveSource: string;
  /** Extra uniform names declared by `resolveSource` (looked up on the resolve program). */
  uniformNames: string[];
  getSettings(): SceneryTargetSettings;
  /** Called with the resolve program in use, before the draw; set the hook's uniforms here. */
  bind(gl: WebGL2RenderingContext, uniforms: Record<string, WebGLUniformLocation | null>, ctx: SceneryResolveContext): void;
  /** The same step for three.js: a scenery look made with `p.effect<SceneryFinish>().look()`, and its numbers for this frame. */
  threeLook?: { kind: string; values(): Record<string, SceneryValue> };
}

export type SceneryTargetStatus = 'idle' | 'active' | 'unsupported' | 'incomplete' | 'error';

export interface SceneryAttachmentPlan {
  /** Size the scenery is drawn at. */
  width: number;
  height: number;
  /** Size of the canvas, which the finished picture and the bloom follow. */
  outputWidth: number;
  outputHeight: number;
  /** Size of each bloom level, level 0 first. */
  bloom: Array<{ width: number; height: number }>;
}

/** Sizes of every attachment for a drawing buffer, or null for an empty (zero-size) buffer. */
export const planSceneryAttachments = (width: number, height: number, levels = SCENERY_BLOOM_LEVELS, renderScale = 1): SceneryAttachmentPlan | null => {
  const w = Math.floor(width);
  const h = Math.floor(height);

  if (!(w > 0) || !(h > 0)) {
    return null;
  }

  const bloom: SceneryAttachmentPlan['bloom'] = [];
  let bw = w;
  let bh = h;

  for (let i = 0; i < levels; i++) {
    bw = Math.max(1, Math.floor(bw / 2));
    bh = Math.max(1, Math.floor(bh / 2));
    bloom.push({ width: bw, height: bh });
  }

  return { width: Math.max(1, Math.round(w * renderScale)), height: Math.max(1, Math.round(h * renderScale)), outputWidth: w, outputHeight: h, bloom };
};

/** True when two plans need the same allocations. */
export const isSamePlan = (a: SceneryAttachmentPlan | null, b: SceneryAttachmentPlan | null): boolean =>
  !!a && !!b && a.width === b.width && a.height === b.height && a.outputWidth === b.outputWidth && a.outputHeight === b.outputHeight;

/** Name of the extension that makes RGBA16F renderable, or null when the context has neither. */
export const findFloatColorExtension = (gl: Pick<WebGL2RenderingContext, 'getExtension'>): 'EXT_color_buffer_float' | 'EXT_color_buffer_half_float' | null => {
  if (gl.getExtension('EXT_color_buffer_float')) {
    return 'EXT_color_buffer_float';
  }
  if (gl.getExtension('EXT_color_buffer_half_float')) {
    return 'EXT_color_buffer_half_float';
  }

  return null;
};

const FULLSCREEN_VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const DOWN_FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uSrc;
uniform sampler2D uExposureTex;
uniform vec2 uSrcTexel;
uniform vec2 uDstSize;
uniform float uIsFirst;
uniform float uThreshold;
uniform float uGamma;
uniform float uGain;
out vec4 fragColor;

float gain = 1.0;

vec3 fetchTap(vec2 uv) {
  vec3 c = texture(uSrc, uv).rgb;
  if (uIsFirst > 0.5) {
    // Bright pass: only light above the threshold in linear terms reaches the bloom. The color is scaled as a whole:
    // a threshold per channel would strip the weaker ones and an orange light would glow red.
    c = pow(max(c, vec3(0.0)), vec3(uGamma)) * gain;
    float peak = max(c.r, max(c.g, c.b));
    c *= max(peak - uThreshold, 0.0) / max(peak, 1e-6);
    c = min(c, vec3(64.0));
  }
  return c;
}

void main() {
  gain = uGain * exp2(texelFetch(uExposureTex, ivec2(0), 0).r);
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 t = uSrcTexel;
  vec3 a = fetchTap(uv + t * vec2(-2.0, 2.0));
  vec3 b = fetchTap(uv + t * vec2(0.0, 2.0));
  vec3 c = fetchTap(uv + t * vec2(2.0, 2.0));
  vec3 d = fetchTap(uv + t * vec2(-2.0, 0.0));
  vec3 e = fetchTap(uv);
  vec3 f = fetchTap(uv + t * vec2(2.0, 0.0));
  vec3 g = fetchTap(uv + t * vec2(-2.0, -2.0));
  vec3 h = fetchTap(uv + t * vec2(0.0, -2.0));
  vec3 i = fetchTap(uv + t * vec2(2.0, -2.0));
  vec3 j = fetchTap(uv + t * vec2(-1.0, 1.0));
  vec3 k = fetchTap(uv + t * vec2(1.0, 1.0));
  vec3 l = fetchTap(uv + t * vec2(-1.0, -1.0));
  vec3 m = fetchTap(uv + t * vec2(1.0, -1.0));
  vec3 r = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  fragColor = vec4(r, 1.0);
}
`;

const UP_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uSrcTexel;
uniform vec2 uDstSize;
uniform float uRadius;
out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 o = uSrcTexel * uRadius;
  vec3 r = texture(uSrc, uv).rgb * 4.0;
  r += texture(uSrc, uv + vec2(-o.x, 0.0)).rgb * 2.0;
  r += texture(uSrc, uv + vec2(o.x, 0.0)).rgb * 2.0;
  r += texture(uSrc, uv + vec2(0.0, -o.y)).rgb * 2.0;
  r += texture(uSrc, uv + vec2(0.0, o.y)).rgb * 2.0;
  r += texture(uSrc, uv + vec2(-o.x, -o.y)).rgb;
  r += texture(uSrc, uv + vec2(o.x, -o.y)).rgb;
  r += texture(uSrc, uv + vec2(-o.x, o.y)).rgb;
  r += texture(uSrc, uv + vec2(o.x, o.y)).rgb;
  fragColor = vec4(r / 16.0, 1.0);
}
`;

/** Wraps the hook's function in the engine-owned `main` (scene fetch, bloom sample, depth copy). */
export const buildResolveFragment = (resolveSource: string): string => `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSceneTex;
uniform sampler2D uDepthTex;
uniform sampler2D uBloomTex;
uniform vec2 uResolution;
uniform float uBloomEnabled;
uniform sampler2D uExposureTex;
uniform float uGain;
uniform float uGamma;
uniform float uSharpen;
uniform vec4 uDepthMap;
uniform float uModelDepth;
out vec4 fragColor;

${resolveSource}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 scene = texelFetch(uSceneTex, p, 0).rgb;
  if (uSharpen > 0.0) {
    // Give back the edge contrast the averaging costs, never past the brightest or darkest neighbor.
    ivec2 last = ivec2(uResolution) - 1;
    vec3 a = texelFetch(uSceneTex, min(p + ivec2(1, 0), last), 0).rgb;
    vec3 b = texelFetch(uSceneTex, max(p - ivec2(1, 0), ivec2(0)), 0).rgb;
    vec3 c = texelFetch(uSceneTex, min(p + ivec2(0, 1), last), 0).rgb;
    vec3 d = texelFetch(uSceneTex, max(p - ivec2(0, 1), ivec2(0)), 0).rgb;
    vec3 lo = min(scene, min(min(a, b), min(c, d)));
    vec3 hi = max(scene, max(max(a, b), max(c, d)));
    scene = clamp(scene + (scene - 0.25 * (a + b + c + d)) * uSharpen, lo, hi);
  }
  scene *= pow(uGain * exp2(texelFetch(uExposureTex, ivec2(0), 0).r), 1.0 / uGamma);
  vec3 bloom = uBloomEnabled > 0.5 ? texture(uBloomTex, gl_FragCoord.xy / uResolution).rgb : vec3(0.0);
  fragColor = vec4(sceneryResolve(scene, bloom, gl_FragCoord.xy), 1.0);
  float depth = texelFetch(uDepthTex, clamp(ivec2(gl_FragCoord.xy * uDepthMap.xy + uDepthMap.zw), ivec2(0), textureSize(uDepthTex, 0) - 1), 0).r;
  // The model's depth moves with the jitter; whoever drew it into the target draws its depth again, held still.
  gl_FragDepth = depth < uModelDepth ? 1.0 : depth;
}
`;

/** What the bloom and the resolve read. */
interface Picture {
  color: WebGLTexture;
  /** 1x1: the automatic correction in stops. */
  exposure: WebGLTexture;
}

interface BloomLevel {
  width: number;
  height: number;
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

interface Resources {
  plan: SceneryAttachmentPlan;
  color: WebGLTexture;
  depth: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  bloom: BloomLevel[];
  engineTarget: EngineTarget;
}

/** Sub-pixel offsets before the sequence repeats, at full size. A smaller picture needs more to cover each pixel. */
const JITTER_COUNT = 16;
/** Edge contrast given back after averaging. */
const TEMPORAL_SHARPEN = 0.35;

interface ProgramInfo {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

export class SceneryTarget {
  status: SceneryTargetStatus = 'idle';
  /** Why the target switched itself off (for diagnostics). */
  failureReason = '';

  private res_: Resources | null = null;
  private failed_ = false;
  private vao_: WebGLVertexArrayObject | null = null;
  private down_: ProgramInfo | null = null;
  private up_: ProgramInfo | null = null;
  private resolve_: (ProgramInfo & { source: string }) | null = null;
  /** Set by the canvas `webglcontextrestored` event: every object held above belongs to the lost context. */
  private isContextRestored_ = false;
  private readonly tools_: PassTools;
  private readonly temporal_: TemporalPass;
  private readonly exposure_: ExposurePass;
  private readonly focus_: FocusPass;
  /** Settings of the frame between begin() and resolve(). */
  private settings_: SceneryTargetSettings | null = null;
  private frame_: SceneryFrame | null = null;
  private previousFrame_: SceneryFrame | null = null;
  private jitterIndex_ = 0;
  private jitterPixels_: [number, number] = [0, 0];
  private canvasViewport_: Int32Array | null = null;
  /** Holds 0: the exposure correction while automatic exposure is off. */
  private noExposure_: WebGLTexture | null = null;
  /** Keeps the three.js steps and their look from frame to frame. */
  private readonly threeOwner_ = {};
  private readonly onContextRestored_ = (): void => {
    this.isContextRestored_ = true;
  };

  constructor(private readonly gl_: WebGL2RenderingContext) {
    this.tools_ = {
      gl: gl_,
      compile: (fragment, names) => this.compile_(fragment, names),
      makeTexture: (width, height, format) => this.makeTexture_(width, height, format),
    };
    this.temporal_ = new TemporalPass(this.tools_);
    this.exposure_ = new ExposurePass(this.tools_);
    this.focus_ = new FocusPass(this.tools_);
    // The event replaces a per-frame isTexture/isProgram probe (each a synchronous GPU round trip).
    const canvas = gl_.canvas as HTMLCanvasElement | OffscreenCanvas | undefined;

    canvas?.addEventListener?.('webglcontextrestored', this.onContextRestored_);
  }

  /** The framebuffer the scenery renders into, or null when the target is not allocated. */
  get framebuffer(): WebGLFramebuffer | null {
    return this.res_?.framebuffer ?? null;
  }

  /** The framebuffer with its textures, for three.js. The same object until the target is allocated again. */
  get engineTarget(): EngineTarget | null {
    return this.res_?.engineTarget ?? null;
  }

  get plan(): SceneryAttachmentPlan | null {
    return this.res_?.plan ?? null;
  }

  /** Offset (NDC) to draw this frame's scenery with, or null while frames are not averaged. */
  get jitter(): [number, number] | null {
    const plan = this.res_?.plan;

    return plan && this.settings_?.temporal ? [(2 * this.jitterPixels_[0]) / plan.width, (2 * this.jitterPixels_[1]) / plan.height] : null;
  }

  /** What the frame shows, for the passes that need depth or motion. Call between begin() and resolve(). */
  setFrame(frame: SceneryFrame): void {
    this.frame_ = frame;
  }

  /** Tells it about ground that was drawn after {@link setFrame}. */
  setGround(ground: DrawnGround | null): void {
    if (this.frame_) {
      this.frame_.ground = ground;
    }
  }

  /** False once the target gave up (no float format, incomplete framebuffer, shader failure). */
  get isUsable(): boolean {
    return !this.failed_;
  }

  /** Allows another attempt after the owner changed something (a new hook, a restored context). */
  reset(): void {
    this.release_();
    this.releaseThree_();
    this.failed_ = false;
    this.failureReason = '';
    this.status = 'idle';
  }

  /**
   * Bind the target and clear it. Returns false (and leaves the default framebuffer bound) when the
   * target cannot be used this frame; the caller then renders the frame the plain way.
   */
  begin(hook: SceneryTargetHook, clearColor: ArrayLike<number>, isSingleFrame = false): boolean {
    const gl = this.gl_;

    if (this.failed_ || gl.isContextLost()) {
      return false;
    }

    this.dropObjectsIfContextRestored_();
    // A capture measures one frame: nothing in it may depend on the frames before.
    const settings = this.usableSettings_(isSingleFrame ? { ...hook.getSettings(), temporal: null, exposure: null } : hook.getSettings());
    const plan = planSceneryAttachments(gl.drawingBufferWidth, gl.drawingBufferHeight, SCENERY_BLOOM_LEVELS, settings.temporal?.renderScale);

    if (!plan) {
      return false;
    }
    if (!this.ensureAllocated_(plan)) {
      return false;
    }

    // Compile before the frame renders into the target: a failure here must leave the plain frame intact.
    if (!this.ensureResolveProgram_(hook) || !this.ensureBloomPrograms_()) {
      this.fail_('error', `resolve shader failed: ${this.failureReason}`);

      return false;
    }

    const res = this.res_ as Resources;

    this.settings_ = settings;
    this.frame_ = null;
    this.advanceJitter_(plan);
    this.canvasViewport_ = null;
    if (plan.width !== plan.outputWidth || plan.height !== plan.outputHeight) {
      this.canvasViewport_ = gl.getParameter(gl.VIEWPORT) as Int32Array | null;
      gl.viewport(0, 0, plan.width, plan.height);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, res.framebuffer);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clearColor(clearColor[0], clearColor[1], clearColor[2], clearColor[3]);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.status = 'active';

    return true;
  }

  /** Reallocate to the current drawing-buffer size (the renderer calls this from its resize path). */
  resize(): void {
    const gl = this.gl_;

    if (!this.res_ || gl.isContextLost()) {
      return;
    }
    const plan = planSceneryAttachments(gl.drawingBufferWidth, gl.drawingBufferHeight, SCENERY_BLOOM_LEVELS, this.settings_?.temporal?.renderScale);

    if (!plan) {
      this.release_();

      return;
    }
    if (!isSamePlan(this.res_.plan, plan)) {
      this.allocate_(plan);
    }
  }

  /**
   * Run the bloom chain and the hook's resolve, writing colour and depth to the default
   * framebuffer. Draw state that the chain touches is restored; depth write, depth function and
   * blend factors go back to the engine baseline (see saveState_).
   */
  resolve(hook: SceneryTargetHook): void {
    const gl = this.gl_;
    const res = this.res_;

    if (!res || this.failed_) {
      return;
    }

    const saved = this.saveState_();

    if (!saved) {
      return;
    }

    try {
      const settings = this.settings_ ?? this.usableSettings_(hook.getSettings());
      const info = this.ensureResolveProgram_(hook);

      if (!info || !this.ensureBloomPrograms_()) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        return;
      }

      const isBloom = settings.bloomIntensity > 0 && res.bloom.length > 0;
      const motion = this.takeMotion_();

      if (this.finishWithThree_(res, hook, settings, isBloom, motion)) {
        this.temporal_.release();
        this.focus_.release();
        this.exposure_.release();

        return;
      }
      this.prepareToDraw_();
      const picture = this.runPasses_(res, settings, motion);

      if (isBloom) {
        this.runBloom_(res, settings, picture);
      }

      this.drawResolve_(info, res, hook, isBloom, settings, picture);
    } finally {
      this.restoreState_(saved);
    }
  }

  private prepareToDraw_(): void {
    const gl = this.gl_;

    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(this.vao_);
  }

  /** How everything moved since the last frame, or null after a cut. Call once per frame. */
  private takeMotion_(): SceneryReprojection | null {
    const [now, before] = [this.frame_, this.previousFrame_];

    this.previousFrame_ = now;

    return this.settings_?.temporal && now && before && now.model?.key === before.model?.key ? reproject(now, before) : null;
  }

  /** False while three.js is off or still prepares its shaders. */
  private finishWithThree_(res: Resources, hook: SceneryTargetHook, settings: SceneryTargetSettings, isBloom: boolean, motion: SceneryReprojection | null): boolean {
    const effects = getEffectLayer();
    const scenery = getSceneryLayer();

    if (!effects || !scenery || !hook.threeLook) {
      return false;
    }
    const { plan, color, depth } = res;
    const frame = this.frame_;
    const input: SceneryFinishInput = {
      color,
      depth,
      width: plan.width,
      height: plan.height,
      outputWidth: plan.outputWidth,
      outputHeight: plan.outputHeight,
      gamma: settings.gamma,
      logDepthFC: DepthManager.getConfig().logDepthBufFC,
      jitter: settings.temporal ? this.jitterPixels_ : null,
      motion,
      focus: settings.focus ?? null,
      subjectKm: frame ? Math.max(0, viewDepthOf(frame) ?? 0) : 0,
      exposure: settings.exposure ?? null,
      gain: 2 ** (settings.exposureBias ?? 0),
      bloom: isBloom ? { threshold: settings.bloomThreshold, radius: settings.bloomRadius } : null,
      sharpen: settings.temporal ? TEMPORAL_SHARPEN : 0,
      modelDepth: frame?.model ? DepthManager.encodeDepth(modelFarKm(frame)) : 0,
      nowMs: performance.now(),
    };

    if (!effects.run(SCENERY_FINISH, this.threeOwner_, input, GpuStage.sceneryResolve)) {
      return false;
    }
    const part: SceneryPart = { owner: this.threeOwner_, kind: hook.threeLook.kind, shape: null, values: hook.threeLook.values() };

    // The look places its own vertices, so the camera does not matter.
    scenery.begin({ projection: mat4.create(), view: mat4.create(), pane: null, stage: GpuStage.sceneryResolve });
    const isDrawn = scenery.add(part);

    scenery.finish();

    return isDrawn;
  }

  /** Leaves out what this device cannot compile; the rest of the picture does not depend on it. */
  private usableSettings_(settings: SceneryTargetSettings): SceneryTargetSettings {
    return {
      ...settings,
      temporal: settings.temporal && this.temporal_.prepare() ? settings.temporal : null,
      exposure: settings.exposure && this.exposure_.prepare() ? settings.exposure : null,
      focus: settings.focus && this.focus_.prepare() ? settings.focus : null,
    };
  }

  private advanceJitter_(plan: SceneryAttachmentPlan): void {
    const count = Math.round(JITTER_COUNT * (plan.outputWidth / plan.width) ** 2);

    this.jitterIndex_ = (this.jitterIndex_ + 1) % count;
    this.jitterPixels_ = [halton(this.jitterIndex_ + 1, 2) - 0.5, halton(this.jitterIndex_ + 1, 3) - 0.5];
  }

  /** The picture the bloom and the resolve read, at canvas size, and the exposure to show it with. */
  private runPasses_(res: Resources, settings: SceneryTargetSettings, motion: SceneryReprojection | null): Picture {
    const { plan } = res;
    const output = { width: plan.outputWidth, height: plan.outputHeight };
    const logDepthFC = DepthManager.getConfig().logDepthBufFC;
    let { color } = res;

    if (settings.temporal) {
      color = this.temporal_.run({ ...res, width: plan.width, height: plan.height }, output, this.jitterPixels_, logDepthFC, motion);
    } else {
      this.temporal_.release();
    }

    if (settings.focus) {
      color = this.focus_.run(color, { texture: res.depth, width: plan.width, height: plan.height }, output, settings.gamma, logDepthFC, settings.focus, this.frame_);
    } else {
      this.focus_.release();
    }

    if (settings.exposure) {
      return { color, exposure: this.exposure_.run(color, output.width, output.height, settings.gamma, settings.exposure, performance.now()) };
    }
    this.exposure_.release();

    return { color, exposure: this.ensureNoExposure_() };
  }

  private ensureNoExposure_(): WebGLTexture {
    if (!this.noExposure_) {
      const { gl_: gl } = this;

      // New texture storage is zero, which is the correction we want.
      this.noExposure_ = this.makeTexture_(1, 1, gl.RGBA16F);
    }

    return this.noExposure_;
  }

  dispose(): void {
    this.releaseThree_();
    (this.gl_.canvas as HTMLCanvasElement | OffscreenCanvas | undefined)?.removeEventListener?.('webglcontextrestored', this.onContextRestored_);
    this.release_();
    if (this.noExposure_) {
      this.gl_.deleteTexture(this.noExposure_);
      this.noExposure_ = null;
    }
    for (const info of [this.down_, this.up_, this.resolve_]) {
      if (info) {
        this.gl_.deleteProgram(info.program);
      }
    }
    this.down_ = null;
    this.up_ = null;
    this.resolve_ = null;
    if (this.vao_) {
      this.gl_.deleteVertexArray(this.vao_);
      this.vao_ = null;
    }
  }

  private runBloom_(res: Resources, settings: SceneryTargetSettings, picture: Picture): void {
    const gl = this.gl_;
    const down = this.down_ as ProgramInfo;
    const up = this.up_ as ProgramInfo;

    gl.useProgram(down.program);
    gl.uniform1i(down.uniforms.uSrc, 0);
    gl.uniform1f(down.uniforms.uThreshold, settings.bloomThreshold);
    gl.uniform1f(down.uniforms.uGamma, settings.gamma);
    gl.uniform1f(down.uniforms.uGain, 2 ** (settings.exposureBias ?? 0));
    gl.uniform1i(down.uniforms.uExposureTex, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, picture.exposure);
    gl.activeTexture(gl.TEXTURE0);

    for (let i = 0; i < res.bloom.length; i++) {
      const level = res.bloom[i];
      const srcTex = i === 0 ? picture.color : res.bloom[i - 1].texture;
      const srcW = i === 0 ? res.plan.outputWidth : res.bloom[i - 1].width;
      const srcH = i === 0 ? res.plan.outputHeight : res.bloom[i - 1].height;

      gl.bindFramebuffer(gl.FRAMEBUFFER, level.framebuffer);
      gl.viewport(0, 0, level.width, level.height);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.uniform2f(down.uniforms.uSrcTexel, 1 / srcW, 1 / srcH);
      gl.uniform2f(down.uniforms.uDstSize, level.width, level.height);
      gl.uniform1f(down.uniforms.uIsFirst, i === 0 ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.useProgram(up.program);
    gl.uniform1i(up.uniforms.uSrc, 0);
    gl.uniform1f(up.uniforms.uRadius, settings.bloomRadius);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);

    for (let i = res.bloom.length - 1; i > 0; i--) {
      const src = res.bloom[i];
      const dst = res.bloom[i - 1];

      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.framebuffer);
      gl.viewport(0, 0, dst.width, dst.height);
      gl.bindTexture(gl.TEXTURE_2D, src.texture);
      gl.uniform2f(up.uniforms.uSrcTexel, 1 / src.width, 1 / src.height);
      gl.uniform2f(up.uniforms.uDstSize, dst.width, dst.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private dropObjectsIfContextRestored_(): void {
    if (this.isContextRestored_) {
      // The context was lost and restored: every object we held is gone. begin() recreates the
      // target, the resolve and bloom programs and the vertex array because all of them are null here.
      this.isContextRestored_ = false;
      this.release_();
      this.down_ = null;
      this.up_ = null;
      this.resolve_ = null;
      this.vao_ = null;
      this.noExposure_ = null;
      this.temporal_.forget();
      this.exposure_.forget();
      this.focus_.forget();
    }
  }

  private ensureAllocated_(plan: SceneryAttachmentPlan): boolean {
    return isSamePlan(this.res_?.plan ?? null, plan) || this.allocate_(plan);
  }

  private drawResolve_(info: ProgramInfo, res: Resources, hook: SceneryTargetHook, isBloom: boolean, settings: SceneryTargetSettings, picture: Picture): void {
    const { plan } = res;
    const gl = this.gl_;

    // Resolve to the canvas over the whole drawing buffer: fragment coordinates index the target 1:1.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, plan.outputWidth, plan.outputHeight);
    gl.useProgram(info.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, picture.color);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, res.depth);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, isBloom ? res.bloom[0].texture : null);
    gl.uniform1i(info.uniforms.uSceneTex, 0);
    gl.uniform1i(info.uniforms.uDepthTex, 1);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, picture.exposure);
    gl.uniform1i(info.uniforms.uBloomTex, 2);
    gl.uniform1i(info.uniforms.uExposureTex, 3);
    gl.uniform1f(info.uniforms.uGain, 2 ** (settings.exposureBias ?? 0));
    gl.uniform1f(info.uniforms.uGamma, settings.gamma);
    gl.uniform1f(info.uniforms.uSharpen, settings.temporal ? TEMPORAL_SHARPEN : 0);
    const jitter = settings.temporal ? this.jitterPixels_ : [0, 0];

    gl.uniform4f(info.uniforms.uDepthMap, plan.width / plan.outputWidth, plan.height / plan.outputHeight, jitter[0], jitter[1]);
    gl.uniform1f(info.uniforms.uModelDepth, this.frame_?.model ? DepthManager.encodeDepth(modelFarKm(this.frame_)) : 0);
    gl.uniform2f(info.uniforms.uResolution, plan.outputWidth, plan.outputHeight);
    gl.uniform1f(info.uniforms.uBloomEnabled, isBloom ? 1 : 0);
    hook.bind(gl, info.uniforms, { width: plan.outputWidth, height: plan.outputHeight });

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    gl.depthMask(true);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    for (const unit of [3, 2, 1, 0]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  }

  /**
   * Reads back only the state the browser answers without a GPU round trip (viewport, enable flags,
   * active unit). Depth write, depth function and blend factors are not read (each read was a
   * synchronous round trip of 45 to 85 us per frame); restoreState_ puts back the engine baseline
   * instead, which is what the Earth passes that run last before the resolve leave behind
   * (surface, atmosphere and aurora end with blendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA) and
   * depthMask(true); DepthManager keeps depthFunc at LEQUAL and every other setter restores it).
   */
  private saveState_() {
    const gl = this.gl_;

    // Context loss between begin and resolve can invalidate the viewport before the canvas event.
    const viewport = this.canvasViewport_ ?? (gl.getParameter(gl.VIEWPORT) as Int32Array | null);

    if (!viewport) {
      return null;
    }

    return {
      viewport,
      scissor: gl.isEnabled(gl.SCISSOR_TEST),
      blend: gl.isEnabled(gl.BLEND),
      depthTest: gl.isEnabled(gl.DEPTH_TEST),
      cull: gl.isEnabled(gl.CULL_FACE),
      activeTexture: gl.getParameter(gl.ACTIVE_TEXTURE) as number,
    };
  }

  private restoreState_(s: NonNullable<ReturnType<SceneryTarget['saveState_']>>): void {
    const gl = this.gl_;

    gl.viewport(s.viewport[0], s.viewport[1], s.viewport[2], s.viewport[3]);
    const toggle = (cap: number, on: boolean) => (on ? gl.enable(cap) : gl.disable(cap));

    toggle(gl.SCISSOR_TEST, s.scissor);
    toggle(gl.BLEND, s.blend);
    toggle(gl.DEPTH_TEST, s.depthTest);
    toggle(gl.CULL_FACE, s.cull);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(s.activeTexture);
    gl.bindVertexArray(null);
    gl.useProgram(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private fail_(status: SceneryTargetStatus, reason: string): void {
    this.failed_ = true;
    this.status = status;
    this.failureReason = reason;
    this.release_();
    this.releaseThree_();
  }

  /** Not on a resize: the shaders of three.js would have to be prepared again. */
  private releaseThree_(): void {
    getSceneryLayer()?.remove(this.threeOwner_);
    getEffectLayer()?.remove(this.threeOwner_);
  }

  private release_(): void {
    const gl = this.gl_;
    const res = this.res_;

    this.previousFrame_ = null;
    if (!res) {
      return;
    }
    try {
      this.temporal_.release();
      this.exposure_.release();
      this.focus_.release();
      gl.deleteFramebuffer(res.framebuffer);
      gl.deleteTexture(res.color);
      gl.deleteTexture(res.depth);
      for (const level of res.bloom) {
        gl.deleteFramebuffer(level.framebuffer);
        gl.deleteTexture(level.texture);
      }
    } catch {
      // The context may already be gone; nothing left to free.
    }
    this.res_ = null;
  }

  private makeTexture_(width: number, height: number, internalFormat: number): WebGLTexture {
    const gl = this.gl_;
    const tex = gl.createTexture() as WebGLTexture;

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, width, height);
    const filter = internalFormat === gl.DEPTH_COMPONENT24 ? gl.NEAREST : gl.LINEAR;

    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    return tex;
  }

  private allocate_(plan: SceneryAttachmentPlan): boolean {
    const gl = this.gl_;

    this.release_();

    if (!findFloatColorExtension(gl)) {
      this.fail_('unsupported', 'neither EXT_color_buffer_float nor EXT_color_buffer_half_float is available');

      return false;
    }

    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;

    try {
      while (gl.getError() !== gl.NO_ERROR) {
        // Drain errors that other code left behind so the check below is ours.
      }

      const color = this.makeTexture_(plan.width, plan.height, gl.RGBA16F);
      const depth = this.makeTexture_(plan.width, plan.height, gl.DEPTH_COMPONENT24);
      const framebuffer = gl.createFramebuffer() as WebGLFramebuffer;

      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
      const mainStatus = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      const bloom: BloomLevel[] = [];
      let isComplete = mainStatus === gl.FRAMEBUFFER_COMPLETE;

      this.res_ = { plan, color, depth, framebuffer, bloom, engineTarget: { framebuffer, color, depth, width: plan.width, height: plan.height } };

      for (const size of plan.bloom) {
        const texture = this.makeTexture_(size.width, size.height, gl.RGBA16F);
        const fb = gl.createFramebuffer() as WebGLFramebuffer;

        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        isComplete &&= gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        bloom.push({ width: size.width, height: size.height, texture, framebuffer: fb });
      }

      const glError = gl.getError();

      if (!isComplete || glError !== gl.NO_ERROR) {
        this.fail_('incomplete', `framebuffer status ${mainStatus}, gl error ${glError}`);

        return false;
      }
    } catch (error) {
      this.fail_('error', error instanceof Error ? error.message : String(error));

      return false;
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, prevTex);
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    }

    return true;
  }

  private compile_(fragment: string, uniformNames: string[]): ProgramInfo | null {
    const gl = this.gl_;
    const make = (type: number, source: string): WebGLShader | null => {
      const shader = gl.createShader(type) as WebGLShader;

      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        this.failureReason = gl.getShaderInfoLog(shader) ?? 'shader compile failed';
        gl.deleteShader(shader);

        return null;
      }

      return shader;
    };
    const vs = make(gl.VERTEX_SHADER, FULLSCREEN_VERT);
    const fs = make(gl.FRAGMENT_SHADER, fragment);

    if (!vs || !fs) {
      return null;
    }
    const program = gl.createProgram() as WebGLProgram;

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      this.failureReason = gl.getProgramInfoLog(program) ?? 'program link failed';
      gl.deleteProgram(program);

      return null;
    }

    const uniforms: Record<string, WebGLUniformLocation | null> = {};

    for (const name of uniformNames) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }

    return { program, uniforms };
  }

  private ensureBloomPrograms_(): boolean {
    if (!this.vao_) {
      this.vao_ = this.gl_.createVertexArray();
    }
    this.down_ ??= this.compile_(DOWN_FRAG, ['uSrc', 'uSrcTexel', 'uDstSize', 'uIsFirst', 'uThreshold', 'uGamma', 'uGain', 'uExposureTex']);
    this.up_ ??= this.compile_(UP_FRAG, ['uSrc', 'uSrcTexel', 'uDstSize', 'uRadius']);

    return !!this.down_ && !!this.up_;
  }

  private ensureResolveProgram_(hook: SceneryTargetHook): (ProgramInfo & { source: string }) | null {
    // No isProgram probe: a restored context nulls resolve_ in dropObjectsIfContextRestored_ first.
    if (this.resolve_ && this.resolve_.source === hook.resolveSource) {
      return this.resolve_;
    }
    if (this.resolve_) {
      this.gl_.deleteProgram(this.resolve_.program);
      this.resolve_ = null;
    }
    const info = this.compile_(buildResolveFragment(hook.resolveSource), [
      'uSceneTex',
      'uDepthTex',
      'uBloomTex',
      'uResolution',
      'uBloomEnabled',
      'uExposureTex',
      'uGain',
      'uGamma',
      'uSharpen',
      'uDepthMap',
      'uModelDepth',
      ...hook.uniformNames,
    ]);

    if (!info) {
      return null;
    }
    this.resolve_ = { ...info, source: hook.resolveSource };

    return this.resolve_;
  }
}
