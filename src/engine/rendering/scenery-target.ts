/** Three.js owns both HDR attachments, from the first scenery pass through depth resolve. */

import { ServiceLocator } from '@app/engine/core/service-locator';
import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
import { GpuStage } from '@app/engine/utils/frame-profiler';
import { mat4 } from 'gl-matrix';
import * as THREE from 'three/webgpu';
import type { DrawnGround } from '../camera/camera';
import { DepthManager } from './depth-manager';
import type { SceneryExposureSettings, SceneryFocusSettings, SceneryTemporalSettings } from './scenery-passes';
import { halton, modelFarKm, reproject, type SceneryFrame, type SceneryReprojection, viewDepthOf } from './scenery-reprojection';
import { getEffectLayer, registerThreeEffect } from './three/effects';
import { getSceneryLayer } from './three/scenery';
import { SCENERY_FINISH, type SceneryFinishInput } from './three/scenery-finish-types';
import type { SceneryPart, SceneryValue } from './three/scenery-types';
import { markBottomFirst } from './three/target-orientation';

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

export interface SceneryTargetHook {
  /** True when the target should be used this frame. */
  isEnabled(): boolean;
  getSettings(): SceneryTargetSettings;
  threeLook: { kind: string; values(): Record<string, SceneryValue>; onDrawn?(): void };
}

export type SceneryTargetStatus = 'idle' | 'active' | 'unsupported' | 'error';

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

interface Resources {
  plan: SceneryAttachmentPlan;
  target: THREE.RenderTarget;
}

/** Sub-pixel offsets before the sequence repeats, at full size. A smaller picture needs more to cover each pixel. */
const JITTER_COUNT = 16;
/** Edge contrast given back after averaging. */
const TEMPORAL_SHARPEN = 0.35;

export class SceneryTarget {
  status: SceneryTargetStatus = 'idle';
  /** Why the target switched itself off (for diagnostics). */
  failureReason = '';

  private res_: Resources | null = null;
  private failed_ = false;
  /** Set by the canvas `webglcontextrestored` event: every object held above belongs to the lost context. */
  private isContextRestored_ = false;
  /** Settings of the frame between begin() and resolve(). */
  private settings_: SceneryTargetSettings | null = null;
  private frame_: SceneryFrame | null = null;
  private previousFrame_: SceneryFrame | null = null;
  private jitterIndex_ = 0;
  private jitterPixels_: [number, number] = [0, 0];

  /** Keeps the three.js steps and their look from frame to frame. */
  private readonly threeOwner_ = {};
  private readonly onContextRestored_ = (): void => {
    this.isContextRestored_ = true;
  };

  constructor(private readonly graphics_: GraphicsDevice) {
    // The event replaces a per-frame isTexture/isProgram probe (each a synchronous GPU round trip).
    const canvas = graphics_.canvas as HTMLCanvasElement | OffscreenCanvas | undefined;

    canvas?.addEventListener?.('webglcontextrestored', this.onContextRestored_);
  }

  /** Shared by scenery and the temporal model pass until the canvas resolve. */
  get renderTarget(): THREE.RenderTarget | null {
    return this.res_?.target ?? null;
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

  /** False once the target gave up (no float format, allocation or shader failure). */
  get isUsable(): boolean {
    return this.isContextRestored_ || !this.failed_;
  }

  /** Allows another attempt after the owner changed something (a new hook, a restored context). */
  reset(): void {
    this.isContextRestored_ = false;
    this.release_();
    this.releaseThree_();
    this.failed_ = false;
    this.failureReason = '';
    this.status = 'idle';
  }

  /** Clear the native target once. Each subsequent pass selects it through its ThreeView. */
  begin(hook: SceneryTargetHook, clearColor: ArrayLike<number>, isSingleFrame = false): boolean {
    const graphics = this.graphics_;

    if (graphics.isLost) {
      return false;
    }

    if (this.isContextRestored_) {
      this.reset();
    }
    if (this.failed_) {
      return false;
    }

    // A capture measures one frame: nothing in it may depend on the frames before.
    const settings = isSingleFrame ? { ...hook.getSettings(), temporal: null, exposure: null } : hook.getSettings();
    const plan = planSceneryAttachments(graphics.drawingBufferWidth, graphics.drawingBufferHeight, SCENERY_BLOOM_LEVELS, settings.temporal?.renderScale);

    if (!plan) {
      return false;
    }
    if (!this.ensureAllocated_(plan)) {
      return false;
    }

    // Keep drawing directly to the canvas until both the postprocessing and the display shader can run.
    if (!this.ready_(hook, settings)) {
      this.previousFrame_ = null;
      return false;
    }
    const host = ServiceLocator.getRenderer()?.threeHost;
    const target = this.renderTarget;
    if (!host || !target) {
      return false;
    }
    try {
      const { renderer } = host;
      if (
        !host.use(GpuStage.sceneryTarget, () => {
          renderer.setRenderTarget(target);
          renderer.setClearColor(new THREE.Color(clearColor[0], clearColor[1], clearColor[2]), clearColor[3]);
          renderer.clear(true, true, false);
        })
      ) {
        return false;
      }
    } catch (error) {
      this.fail_('error', String(error));
      return false;
    }
    this.settings_ = settings;
    this.frame_ = null;
    this.advanceJitter_(plan);
    this.status = 'active';

    return true;
  }

  /** Reallocate to the current drawing-buffer size (the renderer calls this from its resize path). */
  resize(): void {
    const graphics = this.graphics_;

    if (!this.res_ || graphics.isLost) {
      return;
    }
    const plan = planSceneryAttachments(graphics.drawingBufferWidth, graphics.drawingBufferHeight, SCENERY_BLOOM_LEVELS, this.settings_?.temporal?.renderScale);

    if (!plan) {
      this.release_();

      return;
    }
    if (!isSamePlan(this.res_.plan, plan)) {
      this.allocate_(plan);
    }
  }

  /** Resolve color and depth to the canvas before drawing unjittered satellite overlays. */
  resolve(hook: SceneryTargetHook): void {
    const res = this.res_;

    if (!res || this.failed_) {
      return;
    }

    if (this.graphics_.isLost) {
      return;
    }
    try {
      const effects = getEffectLayer();
      const scenery = getSceneryLayer();
      const input = this.input_(res, this.settings_ ?? hook.getSettings(), this.takeMotion_());
      if (!effects?.run(SCENERY_FINISH, this.threeOwner_, input, GpuStage.sceneryResolve) || !scenery) {
        this.fail_('error', 'Three.js scenery processing failed');
        return;
      }
      scenery.begin(this.canvasView_);
      const drawn = scenery.add(this.part_(hook));
      scenery.finish();
      if (drawn) {
        hook.threeLook.onDrawn?.();
      } else {
        this.fail_('error', 'Three.js scenery display failed');
      }
    } catch (error) {
      this.fail_('error', String(error));
    }
  }

  /** How everything moved since the last frame, or null after a cut. Call once per frame. */
  private takeMotion_(): SceneryReprojection | null {
    const [now, before] = [this.frame_, this.previousFrame_];

    this.previousFrame_ = now;

    return this.settings_?.temporal && now && before && now.model?.key === before.model?.key ? reproject(now, before) : null;
  }

  private readonly canvasView_ = { projection: mat4.create(), view: mat4.create(), pane: null, stage: GpuStage.sceneryResolve };

  private part_(hook: SceneryTargetHook): SceneryPart {
    return { owner: this.threeOwner_, kind: hook.threeLook.kind, shape: null, values: hook.threeLook.values() };
  }

  private preparedLook_: string | null = null;

  private ready_(hook: SceneryTargetHook, settings: SceneryTargetSettings): boolean {
    const effects = getEffectLayer();
    const scenery = getSceneryLayer();
    if (!effects || !scenery || !hook.threeLook) {
      return false;
    }
    if (!effects.get(this.threeOwner_)) {
      this.preparedLook_ = null;
      if (effects.hasFailed(SCENERY_FINISH, this.threeOwner_)) {
        this.fail_('error', 'Three.js scenery effect unavailable');
        return false;
      }
      effects.prepare(SCENERY_FINISH, this.threeOwner_, this.input_(this.res_!, settings, null));
      return false;
    }
    if (this.preparedLook_ === hook.threeLook.kind) {
      return true;
    }
    const part = this.part_(hook);
    if (scenery.hasFailed(part)) {
      this.fail_('error', 'Three.js scenery look unavailable');
      return false;
    }
    scenery.begin(this.canvasView_);
    const ready = scenery.prepare(part);
    scenery.finish();
    if (ready) {
      this.preparedLook_ = part.kind;
    }
    return ready;
  }

  private input_(res: Resources, settings: SceneryTargetSettings, motion: SceneryReprojection | null): SceneryFinishInput {
    const isBloom = settings.bloomIntensity > 0 && res.plan.bloom.length > 0;
    const { plan, target } = res;
    const frame = this.frame_;
    return {
      color: target.texture,
      depth: target.depthTexture!,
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
  }
  private advanceJitter_(plan: SceneryAttachmentPlan): void {
    const count = Math.round(JITTER_COUNT * (plan.outputWidth / plan.width) ** 2);

    this.jitterIndex_ = (this.jitterIndex_ + 1) % count;
    this.jitterPixels_ = [halton(this.jitterIndex_ + 1, 2) - 0.5, halton(this.jitterIndex_ + 1, 3) - 0.5];
  }

  dispose(): void {
    this.releaseThree_();
    (this.graphics_.canvas as HTMLCanvasElement | OffscreenCanvas | undefined)?.removeEventListener?.('webglcontextrestored', this.onContextRestored_);
    this.release_();
  }

  private ensureAllocated_(plan: SceneryAttachmentPlan): boolean {
    return isSamePlan(this.res_?.plan ?? null, plan) || this.allocate_(plan);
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
    this.preparedLook_ = null;
    getSceneryLayer()?.remove(this.threeOwner_);
    getEffectLayer()?.remove(this.threeOwner_);
  }

  private release_(): void {
    this.previousFrame_ = null;
    this.res_?.target.dispose();
    this.res_ = null;
  }

  private allocate_(plan: SceneryAttachmentPlan): boolean {
    this.release_();
    const gpu = ServiceLocator.getRenderer()?.threeHost?.isWebGpu;
    if (!gpu && !this.graphics_.halfFloatColor) {
      this.fail_('unsupported', 'neither EXT_color_buffer_float nor EXT_color_buffer_half_float is available');
      return false;
    }
    try {
      const depth = new THREE.DepthTexture(plan.width, plan.height, gpu ? THREE.FloatType : THREE.UnsignedIntType);
      depth.name = 'Scenery depth';
      depth.minFilter = depth.magFilter = THREE.NearestFilter;
      const target = new THREE.RenderTarget(plan.width, plan.height, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        depthTexture: depth,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 0,
        generateMipmaps: false,
      });
      target.texture.name = 'Scenery HDR';
      markBottomFirst(target);
      this.res_ = { plan, target };
      return true;
    } catch (error) {
      this.fail_('error', String(error));
      return false;
    }
  }
}
