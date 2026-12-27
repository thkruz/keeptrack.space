// biome-ignore-all lint/style/noExcessiveClassesPerFile: Ring, GpuTimer, and FrameProfiler are one cohesive unit (a buffer, the GPU query pump it feeds, and the collector that owns both), so they live together
import { ServiceLocator } from '@app/engine/core/service-locator';

/**
 * Per-frame performance profiler.
 *
 * A singleton that collects fine-grained CPU and GPU timings for the render
 * loop so a slow machine can be diagnosed beyond a single FPS number. It is
 * **disabled by default** and every hook early-returns when off, so the
 * instrumentation sprinkled through the engine costs a branch per call when
 * nobody is profiling.
 *
 * CPU stages are timed with `performance.now()` around single statements and
 * may nest freely. GPU stages use the WebGL2 `EXT_disjoint_timer_query_webgl2`
 * extension (`TIME_ELAPSED_EXT`); because only one such query can be active at
 * a time, GPU hooks must wrap **non-overlapping** leaf draw calls. Results come
 * back a few frames late and are polled once per frame in {@link frameEnd}.
 *
 * The Debug Menu plugin turns this on, reads {@link getSnapshot}, and renders /
 * exports the breakdown.
 */

/** Rolling window length (frames). ~4s at 60fps - long enough to smooth spikes. */
const RING_CAPACITY = 240;
/** Hard cap on unresolved GPU queries so a stalled pipeline can't leak memory. */
const MAX_PENDING_QUERIES = 64;
/** Free-list cap for recycled query objects. */
const QUERY_POOL_CAP = 32;
/** Frames slower than this (30fps budget) count toward the long-frame tally. */
const LONG_FRAME_MS = 33.4;

/** CPU stage identifiers. Kept stable - the UI humanizes them for display. */
export const CpuStage = {
  updateEvent: 'cpu:update-event',
  rendererUpdate: 'cpu:renderer-update',
  primarySat: 'cpu:primary-sat',
  camera: 'cpu:camera',
  sceneUpdate: 'cpu:scene-update',
  orbitsAbove: 'cpu:orbits-above',
  drawSubmit: 'cpu:draw-submit',
  endOfDraw: 'cpu:end-of-draw',
  pickRead: 'cpu:pick-readback',
  colorBuffers: 'cpu:color-buffers',
  dotBuffers: 'cpu:dot-buffer-upload',
  cruncherMsg: 'cpu:cruncher-message',
} as const;

/** GPU stage identifiers (non-overlapping leaves within one frame). */
export const GpuStage = {
  clear: 'gpu:clear',
  sceneryTarget: 'gpu:scenery-target',
  sceneryResolve: 'gpu:scenery-resolve',
  overlay: 'gpu:overlay',
  politicalMap: 'gpu:political-map',
  worldMarkers: 'gpu:world-markers',
  countryLabels: 'gpu:country-labels',
  sun: 'gpu:sun',
  occlusion: 'gpu:occlusion',
  godrays: 'gpu:godrays',
  skybox: 'gpu:skybox',
  planets: 'gpu:planets',
  asteroidBelt: 'gpu:asteroid-belt',
  earthBackground: 'gpu:earth-background',
  scenery: 'gpu:scenery',
  customBackground: 'gpu:custom-background',
  earth: 'gpu:earth',
  atmosphere: 'gpu:atmosphere',
  dots: 'gpu:dots',
  picking: 'gpu:picking',
  labels: 'gpu:labels',
  orbits: 'gpu:orbits',
  lines: 'gpu:lines',
  mesh: 'gpu:mesh',
  transparent: 'gpu:transparent',
  fov: 'gpu:fov',
  /** Overlay, transparent and fov together, when three.js draws them */
  surfaces: 'gpu:surfaces',
} as const;

/**
 * Per-frame workload counters (how MUCH was drawn, to correlate with how LONG
 * stages took). Values accumulate across render passes within one frame.
 */
export const CounterStage = {
  dots: 'count:dots-drawn',
  orbits: 'count:orbits-drawn',
  labelGlyphs: 'count:label-glyphs',
  lines: 'count:lines-drawn',
  viewportPasses: 'count:viewport-passes',
} as const;

/**
 * Top-level CPU stages whose averages sum to a meaningful main-thread total.
 * Excludes the renderer sub-stages (camera/scene/etc.) which are nested inside
 * {@link CpuStage.rendererUpdate} and would double-count, plus the off-loop
 * stages (cruncher messages) that don't run every frame.
 */
const TOP_LEVEL_CPU_STAGES = new Set<string>([CpuStage.updateEvent, CpuStage.rendererUpdate, CpuStage.drawSubmit, CpuStage.endOfDraw]);

export interface StageStat {
  id: string;
  last: number;
  avg: number;
  min: number;
  max: number;
  p95: number;
  samples: number;
}

/**
 * Frame-time statistics for frames carrying a given tag (see
 * {@link FrameProfiler.tagFrame}). Lets a discrete off-loop event (a cruncher
 * message arriving on the main thread) be correlated with the frames it
 * lands on, so the long-frame spikes it causes are visible even though the
 * event itself runs before any profiler stage.
 */
export interface FrameTagStat {
  /** Tag name, e.g. `cruncher-msg`, `color-msg`, or the `untagged` rest. */
  tag: string;
  /** Frames observed carrying this tag within the rolling window. */
  samples: number;
  /** Average frame delta (ms) across those frames. */
  avg: number;
  /** Slowest frame delta (ms) across those frames. */
  max: number;
  /** Cumulative frames slower than the 30fps budget carrying this tag. */
  longFrames: number;
}

export interface ProfilerSnapshot {
  enabled: boolean;
  gpuSupported: boolean;
  frames: number;
  fps: { avg: number; low1: number };
  frameTimeMs: { avg: number; p50: number; p95: number; p99: number; max: number };
  cpu: StageStat[];
  gpu: StageStat[];
  /** Per-frame workload counts (dots/orbits/labels drawn, render passes). */
  counters: StageStat[];
  /** Sum of GPU stage averages. Valid because GPU stages never overlap. */
  gpuTotalAvgMs: number;
  /** Sum of the top-level CPU stage averages (no nested double-counting). */
  cpuTopAvgMs: number;
  /** Cumulative frames slower than the 30fps budget since profiling started. */
  longFrames: number;
  /**
   * Per-tag frame-time breakdown (see {@link tagFrame}), plus the `untagged`
   * rest, biggest average first. Used to attribute long frames to off-loop
   * events like cruncher-message arrival.
   */
  frameTags: FrameTagStat[];
  /** Count of GPU_DISJOINT events - high values mean GPU timings are unreliable. */
  disjointEvents: number;
}

/** Minimal shape of the WebGL2 disjoint timer-query extension. */
interface DisjointTimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/** Fixed-capacity circular buffer of samples with cheap stats. */
class Ring {
  private readonly buf_: Float64Array;
  private idx_ = 0;
  private count_ = 0;

  constructor(capacity: number) {
    this.buf_ = new Float64Array(capacity);
  }

  push(value: number): void {
    this.buf_[this.idx_] = value;
    this.idx_ = (this.idx_ + 1) % this.buf_.length;
    if (this.count_ < this.buf_.length) {
      this.count_++;
    }
  }

  /**
   * Adds to the most recent sample instead of pushing a new one. Used to merge
   * results from the same stage rendered multiple times in one frame (e.g.
   * multi-viewport passes) so a sample always means "ms per frame".
   */
  addToLast(value: number): void {
    if (this.count_ === 0) {
      this.push(value);

      return;
    }
    const i = (this.idx_ - 1 + this.buf_.length) % this.buf_.length;

    this.buf_[i] += value;
  }

  clear(): void {
    this.idx_ = 0;
    this.count_ = 0;
  }

  get size(): number {
    return this.count_;
  }

  last(): number {
    if (this.count_ === 0) {
      return 0;
    }
    const i = (this.idx_ - 1 + this.buf_.length) % this.buf_.length;

    return this.buf_[i];
  }

  avg(): number {
    if (this.count_ === 0) {
      return 0;
    }
    let sum = 0;

    for (let i = 0; i < this.count_; i++) {
      sum += this.buf_[i];
    }

    return sum / this.count_;
  }

  /** Ascending copy of the populated slots (order-independent stats only). */
  sorted(): number[] {
    const out: number[] = [];

    for (let i = 0; i < this.count_; i++) {
      out.push(this.buf_[i]);
    }
    out.sort((a, b) => a - b);

    return out;
  }
}

/** Percentile from an already-ascending array (nearest-rank). */
function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) {
    return 0;
  }
  const rank = Math.round((p / 100) * (sortedAsc.length - 1));
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, rank));

  return sortedAsc[idx];
}

interface TracePass {
  stage: string;
  durationMs: number | null;
  status: 'pending' | 'measured' | 'disjoint' | 'dropped';
}
export interface RotationGpuTrace {
  supported: boolean;
  frames: { tMs: number; passes: TracePass[] }[];
}

interface PendingQuery {
  pass?: TracePass;
  stage: string;
  query: WebGLQuery;
  /** Frame the query was issued in, so same-stage passes merge per frame. */
  frameId: number;
}

/**
 * Manages a pool of `TIME_ELAPSED_EXT` queries. Only one query is active at any
 * moment (the extension forbids overlap); results are drained in submission
 * order a few frames later.
 */
class GpuTimer {
  private gl_: WebGL2RenderingContext | null = null;
  private ext_: DisjointTimerExt | null = null;
  private supported_ = false;
  private activeStage_: string | null = null;
  private readonly pending_: PendingQuery[] = [];
  private readonly free_: WebGLQuery[] = [];
  disjointEvents = 0;
  tracePasses?: TracePass[];

  get hasPendingTracePasses(): boolean {
    return this.pending_.some((item) => item.pass !== undefined);
  }
  /** Set once per frame by the profiler; stamps queries issued that frame. */
  frameId = 0;

  get supported(): boolean {
    return this.supported_;
  }

  /** Lazily grabs the live context + extension. Safe to call repeatedly. */
  init(): void {
    if (this.gl_) {
      return;
    }
    try {
      const gl = ServiceLocator.getRenderer()?.gl ?? null;

      if (!gl) {
        return;
      }
      this.gl_ = gl;
      this.ext_ = gl.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerExt | null;
      this.supported_ = this.ext_ !== null && typeof this.ext_.TIME_ELAPSED_EXT === 'number';
    } catch {
      this.supported_ = false;
    }
  }

  begin(stage: string): void {
    if (!this.supported_ || !this.gl_ || !this.ext_) {
      return;
    }
    // Never overlap a TIME_ELAPSED query - a misplaced hook must not corrupt state.
    if (this.activeStage_ !== null) {
      return;
    }
    const query = this.free_.pop() ?? this.gl_.createQuery();

    if (!query) {
      return;
    }
    this.gl_.beginQuery(this.ext_.TIME_ELAPSED_EXT, query);
    this.activeStage_ = stage;
    const pass: TracePass | undefined = this.tracePasses && { stage, durationMs: null, status: 'pending' };

    if (pass) {
      this.tracePasses!.push(pass);
    }
    this.pending_.push({ stage, query, frameId: this.frameId, pass });
  }

  end(stage: string): void {
    if (!this.supported_ || !this.gl_ || !this.ext_ || this.activeStage_ !== stage) {
      return;
    }
    this.gl_.endQuery(this.ext_.TIME_ELAPSED_EXT);
    this.activeStage_ = null;
  }

  /** Recover a query left open by an early return / throw between begin and end. */
  private recoverOpenQuery_(gl: WebGL2RenderingContext): void {
    if (this.activeStage_ === null) {
      return;
    }
    try {
      gl.endQuery(this.ext_!.TIME_ELAPSED_EXT);
    } catch {
      // Context may be lost; nothing to recover.
    }
    this.activeStage_ = null;
  }

  /** Queries resolve in submission order, so drain from the front. */
  private drainResolved_(gl: WebGL2RenderingContext, sink?: (stage: string, ms: number, frameId: number) => void): void {
    while (this.pending_.length > 0) {
      const head = this.pending_[0];

      if (!gl.getQueryParameter(head.query, gl.QUERY_RESULT_AVAILABLE)) {
        break;
      }
      const ns = gl.getQueryParameter(head.query, gl.QUERY_RESULT) as number;

      if (head.pass) {
        head.pass.durationMs = ns / 1e6;
        head.pass.status = 'measured';
      }
      sink?.(head.stage, ns / 1e6, head.frameId);
      this.recycle_(head.query);
      this.pending_.shift();
    }
  }

  /** Resolves completed queries, feeding each stage's elapsed ms + frame to `sink`. */
  poll(sink?: (stage: string, ms: number, frameId: number) => void): void {
    if (!this.supported_ || !this.gl_ || !this.ext_) {
      return;
    }
    const gl = this.gl_;

    this.recoverOpenQuery_(gl);

    if (gl.getParameter(this.ext_.GPU_DISJOINT_EXT)) {
      // A disjoint event invalidates all in-flight timings.
      this.disjointEvents++;
      for (const p of this.pending_) {
        if (p.pass) {
          p.pass.status = 'disjoint';
        }
        this.recycle_(p.query);
      }
      this.pending_.length = 0;

      return;
    }

    this.drainResolved_(gl, sink);

    if (this.pending_.length > MAX_PENDING_QUERIES) {
      const dropped = this.pending_.splice(0, this.pending_.length - MAX_PENDING_QUERIES);

      for (const p of dropped) {
        if (p.pass) {
          p.pass.status = 'dropped';
        }
        this.recycle_(p.query);
      }
    }
  }

  dispose(): void {
    const gl = this.gl_;

    if (gl && this.ext_) {
      if (this.activeStage_ !== null) {
        try {
          gl.endQuery(this.ext_.TIME_ELAPSED_EXT);
        } catch {
          // ignore
        }
        this.activeStage_ = null;
      }
      for (const p of this.pending_) {
        if (p.pass) {
          p.pass.status = 'dropped';
        }
        gl.deleteQuery(p.query);
      }
      for (const q of this.free_) {
        gl.deleteQuery(q);
      }
    }
    this.pending_.length = 0;
    this.free_.length = 0;
  }

  private recycle_(query: WebGLQuery): void {
    if (this.free_.length < QUERY_POOL_CAP) {
      this.free_.push(query);
    } else {
      this.gl_?.deleteQuery(query);
    }
  }
}

export class FrameProfiler {
  private static instance_: FrameProfiler | null = null;

  static getInstance(): FrameProfiler {
    this.instance_ ??= new FrameProfiler();

    return this.instance_;
  }

  private enabled_ = false;
  private readonly gpu_ = new GpuTimer();
  private rotationGpu_: { trace: RotationGpuTrace; startMs: number } | null = null;
  private drainingRotationGpu_ = false;

  startRotationGpuTrace(startMs: number): RotationGpuTrace {
    this.gpu_.init();
    const trace: RotationGpuTrace = { supported: this.gpu_.supported, frames: [] };

    if (trace.supported) {
      this.rotationGpu_ = { trace, startMs };
    }

    return trace;
  }

  async finishRotationGpuTrace(): Promise<void> {
    if (!this.rotationGpu_) {
      return;
    }
    this.rotationGpu_ = null;
    this.gpu_.tracePasses = undefined;
    this.drainingRotationGpu_ = true;
    const deadline = performance.now() + 1000;

    // Let frameEnd resolve submitted work. Never synchronously wait on the GPU.
    while (this.gpu_.hasPendingTracePasses && performance.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: query availability must be checked between frames.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 16));
    }
    this.drainingRotationGpu_ = false;
    if (!this.enabled_) {
      this.gpu_.dispose();
    }
  }
  /**
   * Always-on whole-frame GPU timer for the busy monitor (see
   * {@link gpuBusyAvgMs}). Separate from gpu_ because TIME_ELAPSED queries
   * cannot overlap: this one runs only while the full profiler is OFF.
   */
  private readonly frameGpu_ = new GpuTimer();
  /** ~2 s of whole-frame GPU samples at 30 fps. */
  private readonly frameGpuRing_ = new Ring(60);
  private readonly frameTime_ = new Ring(RING_CAPACITY);
  private readonly cpuRings_ = new Map<string, Ring>();
  private readonly gpuRings_ = new Map<string, Ring>();
  private readonly counterRings_ = new Map<string, Ring>();
  private readonly cpuStart_ = new Map<string, number>();
  private readonly cpuFrameSum_ = new Map<string, number>();
  private readonly counterFrameSum_ = new Map<string, number>();
  /** Last frame each GPU stage pushed a sample for, to merge same-frame passes. */
  private readonly gpuLastFrame_ = new Map<string, number>();
  /** Frame-delta samples per tag (see {@link tagFrame}); `untagged` is the rest. */
  private readonly tagRings_ = new Map<string, Ring>();
  /** Cumulative long-frame tally per tag (parallels {@link longFrames_}). */
  private readonly tagLongFrames_ = new Map<string, number>();
  /** Tags recorded for the frame currently in flight; flushed at {@link frameEnd}. */
  private readonly frameTags_ = new Set<string>();
  /** Delta (ms) of the frame in flight, captured at {@link frameStart}. */
  private currentFrameDt_ = 0;
  private frames_ = 0;
  private longFrames_ = 0;

  get enabled(): boolean {
    return this.enabled_;
  }

  get gpuSupported(): boolean {
    return this.gpu_.supported;
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled_) {
      return;
    }
    this.enabled_ = on;
    // The busy monitor hands the (single) timer-query slot over to the
    // per-stage profiler and back; drop its samples across the transition.
    this.frameGpuRing_.clear();
    if (on) {
      this.reset();
      this.gpu_.init();
    } else {
      this.gpu_.dispose();
    }
  }

  /**
   * Starts the always-on whole-frame GPU query (busy monitor). Call at draw
   * submission start; no-op while the full profiler owns the query slot.
   */
  monitorFrameGpuBegin(): void {
    if (this.enabled_ || this.rotationGpu_ || this.drainingRotationGpu_) {
      return;
    }
    this.frameGpu_.init();
    this.frameGpu_.begin('frame');
  }

  /** Ends the whole-frame query and drains any resolved samples. */
  monitorFrameGpuEnd(): void {
    if (this.enabled_ || this.rotationGpu_ || this.drainingRotationGpu_) {
      return;
    }
    this.frameGpu_.end('frame');
    this.frameGpu_.poll((_stage, ms) => this.frameGpuRing_.push(ms));
  }

  /**
   * Average measured GPU busy time per frame (ms), or null when timer queries
   * are unsupported or no samples exist yet. This is the signal that separates
   * "frames are slow because the GPU is loaded" from "frames are slow because
   * the environment presents slowly" (remote desktop, OS frame caps): the
   * latter shows a long frame delta with an idle GPU.
   */
  gpuBusyAvgMs(): number | null {
    if (this.enabled_) {
      // Per-stage queries cover the frame; their averages sum to frame busy.
      let sum = 0;
      let any = false;

      for (const ring of this.gpuRings_.values()) {
        sum += ring.avg();
        any = true;
      }

      return any ? sum : null;
    }

    if (!this.frameGpu_.supported || this.frameGpuRing_.size < 30) {
      return null;
    }

    return this.frameGpuRing_.avg();
  }

  reset(): void {
    this.frameTime_.clear();
    this.cpuRings_.clear();
    this.gpuRings_.clear();
    this.counterRings_.clear();
    this.cpuStart_.clear();
    this.cpuFrameSum_.clear();
    this.counterFrameSum_.clear();
    this.gpuLastFrame_.clear();
    this.tagRings_.clear();
    this.tagLongFrames_.clear();
    this.frameTags_.clear();
    this.currentFrameDt_ = 0;
    this.frames_ = 0;
    this.longFrames_ = 0;
    this.gpu_.disjointEvents = 0;
  }

  /** Called once at the top of the frame with the frame delta (ms). */
  frameStart(dt: number): void {
    if (this.rotationGpu_) {
      const frame = { tMs: performance.now() - this.rotationGpu_.startMs, passes: [] as TracePass[] };

      this.rotationGpu_.trace.frames.push(frame);
      this.gpu_.tracePasses = frame.passes;
    }
    if (!this.enabled_) {
      return;
    }
    this.currentFrameDt_ = dt;
    if (dt > 0) {
      this.frameTime_.push(dt);
      if (dt > LONG_FRAME_MS) {
        this.longFrames_++;
      }
    }
    this.frames_++;
    this.gpu_.frameId = this.frames_;
  }

  /**
   * Tags the frame currently in flight. Meant for discrete off-loop events
   * (a cruncher message deserializing on the main thread) whose cost is paid
   * before {@link onMessage} runs and therefore never shows up in a CPU/GPU
   * stage. At {@link frameEnd} the frame's delta is attributed to every tag
   * recorded since the previous flush, so the long frames such events cause
   * become visible in {@link getSnapshot}. Multiple tags per frame are allowed.
   */
  tagFrame(tag: string): void {
    if (!this.enabled_) {
      return;
    }
    this.frameTags_.add(tag);
  }

  /** Called once at the end of the frame: flush CPU sums, resolve GPU queries. */
  frameEnd(): void {
    if (!this.enabled_) {
      if (this.rotationGpu_ || this.drainingRotationGpu_) {
        this.gpu_.poll();
      }
      return;
    }
    for (const [stage, sum] of this.cpuFrameSum_) {
      this.ringFor_(this.cpuRings_, stage).push(sum);
    }
    this.cpuFrameSum_.clear();
    for (const [stage, sum] of this.counterFrameSum_) {
      this.ringFor_(this.counterRings_, stage).push(sum);
    }
    this.counterFrameSum_.clear();
    this.gpu_.poll((stage, ms, frameId) => this.recordGpu(stage, ms, frameId));
    this.flushFrameTags_();
  }

  /** Number of the frame in flight, for {@link recordGpu}. */
  get frame(): number {
    return this.frames_;
  }

  /** Stores a GPU time that was measured elsewhere (three.js on WebGPU). `frame` is {@link frame} at the time of the draw. */
  recordGpu(stage: string, ms: number, frame: number): void {
    if (!this.enabled_) {
      return;
    }
    const ring = this.ringFor_(this.gpuRings_, stage);

    // Same stage rendered again in the same frame (second earth draw,
    // multi-viewport pass): merge into that frame's sample so one sample
    // always means "ms per frame", not "ms per pass".
    if (this.gpuLastFrame_.get(stage) === frame) {
      ring.addToLast(ms);
    } else {
      ring.push(ms);
      this.gpuLastFrame_.set(stage, frame);
    }
  }

  /**
   * Attributes the in-flight frame's delta to the tags recorded for it (or the
   * `untagged` rest), then clears the set for the next frame. Cleared here
   * rather than at {@link frameStart} so a tag set between one frame's end and
   * the next frame's start lands on that next frame.
   */
  private flushFrameTags_(): void {
    if (this.currentFrameDt_ > 0) {
      const isLong = this.currentFrameDt_ > LONG_FRAME_MS;

      if (this.frameTags_.size === 0) {
        this.pushTagSample_('untagged', this.currentFrameDt_, isLong);
      } else {
        for (const tag of this.frameTags_) {
          this.pushTagSample_(tag, this.currentFrameDt_, isLong);
        }
      }
    }
    this.frameTags_.clear();
  }

  private pushTagSample_(tag: string, dt: number, isLong: boolean): void {
    this.ringFor_(this.tagRings_, tag).push(dt);
    if (isLong) {
      this.tagLongFrames_.set(tag, (this.tagLongFrames_.get(tag) ?? 0) + 1);
    }
  }

  beginCpu(stage: string): void {
    if (!this.enabled_) {
      return;
    }
    this.cpuStart_.set(stage, performance.now());
  }

  endCpu(stage: string): void {
    if (!this.enabled_) {
      return;
    }
    const start = this.cpuStart_.get(stage);

    if (typeof start !== 'number') {
      return;
    }
    const elapsed = performance.now() - start;

    this.cpuFrameSum_.set(stage, (this.cpuFrameSum_.get(stage) ?? 0) + elapsed);
  }

  beginGpu(stage: string): void {
    if (!this.enabled_ && !this.rotationGpu_) {
      return;
    }
    this.gpu_.begin(stage);
  }

  endGpu(stage: string): void {
    if (!this.enabled_ && !this.rotationGpu_) {
      return;
    }
    this.gpu_.end(stage);
  }

  /**
   * Accumulates a per-frame workload count (dots drawn, orbits drawn, render
   * passes...). Multiple calls within one frame add up; the total is flushed
   * as one sample at {@link frameEnd}.
   */
  addCounter(stage: string, value: number): void {
    if (!this.enabled_ || value <= 0) {
      return;
    }
    this.counterFrameSum_.set(stage, (this.counterFrameSum_.get(stage) ?? 0) + value);
  }

  getSnapshot(): ProfilerSnapshot {
    const frameSorted = this.frameTime_.sorted();
    const frameAvg = this.frameTime_.avg();
    const frameP99 = percentile(frameSorted, 99);
    const cpu = this.collectStats_(this.cpuRings_);
    const gpu = this.collectStats_(this.gpuRings_);
    const counters = this.collectStats_(this.counterRings_);
    const gpuTotalAvgMs = gpu.reduce((sum, s) => sum + s.avg, 0);
    const cpuTopAvgMs = cpu.filter((s) => TOP_LEVEL_CPU_STAGES.has(s.id)).reduce((sum, s) => sum + s.avg, 0);

    return {
      enabled: this.enabled_,
      gpuSupported: this.gpu_.supported || gpu.length > 0,
      frames: this.frames_,
      fps: {
        avg: frameAvg > 0 ? 1000 / frameAvg : 0,
        low1: frameP99 > 0 ? 1000 / frameP99 : 0,
      },
      frameTimeMs: {
        avg: frameAvg,
        p50: percentile(frameSorted, 50),
        p95: percentile(frameSorted, 95),
        p99: frameP99,
        max: frameSorted.at(-1) ?? 0,
      },
      cpu,
      gpu,
      counters,
      gpuTotalAvgMs,
      cpuTopAvgMs,
      longFrames: this.longFrames_,
      frameTags: this.collectTagStats_(),
      disjointEvents: this.gpu_.disjointEvents,
    };
  }

  private collectTagStats_(): FrameTagStat[] {
    const stats: FrameTagStat[] = [];

    for (const [tag, ring] of this.tagRings_) {
      if (ring.size === 0) {
        continue;
      }
      stats.push({
        tag,
        samples: ring.size,
        avg: ring.avg(),
        max: ring.sorted().at(-1) ?? 0,
        longFrames: this.tagLongFrames_.get(tag) ?? 0,
      });
    }
    // Biggest average first - the tag with the worst frames on top.
    stats.sort((a, b) => b.avg - a.avg);

    return stats;
  }

  private collectStats_(map: Map<string, Ring>): StageStat[] {
    const stats: StageStat[] = [];

    for (const [id, ring] of map) {
      if (ring.size === 0) {
        continue;
      }
      const sorted = ring.sorted();

      stats.push({
        id,
        last: ring.last(),
        avg: ring.avg(),
        min: sorted[0],
        max: sorted.at(-1) ?? 0,
        p95: percentile(sorted, 95),
        samples: ring.size,
      });
    }
    // Biggest average first - the panel wants the bottleneck on top.
    stats.sort((a, b) => b.avg - a.avg);

    return stats;
  }

  private ringFor_(map: Map<string, Ring>, stage: string): Ring {
    let ring = map.get(stage);

    if (!ring) {
      ring = new Ring(RING_CAPACITY);
      map.set(stage, ring);
    }

    return ring;
  }
}
