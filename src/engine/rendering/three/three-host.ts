import { FrameProfiler } from '@app/engine/utils/frame-profiler';
import type { mat4 } from 'gl-matrix';
import * as THREE from 'three/webgpu';
import { type GraphicsDevice, graphicsFor } from '../graphics-device';
import type { WebGpuSession } from '../webgpu/webgpu-session';
import { DepthNodes, keepInDepthRange } from './depth-nodes';
import { DotLayer } from './dot-layer';
import { DrawOrder } from './draw-order';
import { EffectLayer } from './effect-layer';
import { LineLayer } from './line-layer';
import { ModelLayer } from './model-layer';
import { EngineTextures } from './model-textures';
import { SceneryLayer } from './scenery-layer';
import { checkShaders } from './shader-errors';
import { resetThreeState, restoreEngineGlState } from './share-webgl';
import { configureWebGpu, SUPPORTED_THREE_REVISION } from './share-webgpu';
import { SpriteLayer } from './sprite-layer';
import { StaticImages } from './static-images';
import { SurfaceLayer } from './surface-layer';
import { ThreeCanvas } from './three-canvas';
import type { CheckRow } from './three-check';

/** The longest that the start waits for the check of the shaders. After that they count as good. */
const CHECK_WAIT_MS = 3000;

/** Part of the canvas in drawing-buffer pixels, with y counted from the bottom as in `gl.viewport`. */
export interface PaneRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CanvasCommands {
  flush(): void;
  flushCanvas(resolve: boolean): void;
  releaseCanvas(): void;
}

export interface ThreeView {
  /** gl-matrix projection, clip z from -1 to 1 */
  projection: mat4;
  /** World to camera */
  view: mat4;
  /** The pane being drawn, or null for the whole canvas */
  pane: PaneRect | null;
  /** A Three.js pass that draws offscreen instead of drawing to the canvas. */
  nativeTarget?: THREE.RenderTarget;
  /** The flat map uses plain depth. Every other view, the polar view too, uses the logarithmic depth. */
  isFlatMap?: boolean;
  /** Name of this work in the frame profiler, for example `GpuStage.fov` */
  stage: string;
}

/**
 * Runs three.js inside the engine's frame, on the engine's own device or context and canvas. Engine code can draw before
 * and after it in the same frame, and both hide each other correctly.
 *
 * - Every material needs `depthNode = host.depth.logDepth()`.
 * - Colors go to the canvas as given: no tone mapping or color conversion.
 * - On WebGPU our canvas is stored bottom row first. Culling is corrected for that, but normals taken from screen
 *   derivatives (`flatShading`, bump maps, normal maps without tangents) come out inverted there.
 * - On WebGL2 the engine's default state is set again after each call. A caller in a blended pass must turn blending
 *   back on.
 */
export class ThreeHost {
  readonly depth: DepthNodes;
  /** See-through shapes at the end of the frame */
  readonly surfaces: SurfaceLayer;
  private areSurfacesWarm_ = false;
  /** Orbits and all other lines */
  readonly lines: LineLayer;
  private areLinesWarm_ = false;
  /** Everything between the dots and the satellite model */
  private readonly overlay_ = new THREE.Scene();
  private readonly overlayOrder_ = new DrawOrder();
  readonly sprites: SpriteLayer;
  /** Satellites, stars and planets as points */
  readonly dots: DotLayer;
  /** The selected satellite */
  readonly models: ModelLayer;
  /** Sky, planets, moons, rings and air */
  readonly scenery: SceneryLayer;
  /** Effects that draw pictures of their own: clouds, light shafts, bloom */
  readonly effects: EffectLayer;
  /** Lets a scene that belongs to a feature show textures that the engine loaded */
  readonly textures: EngineTextures;
  readonly isWebGpu: boolean;
  private readonly session_: WebGpuSession | null;
  private commands_?: CanvasCommands;

  /** Share attachments and submission order with external draws on the same WebGPU device. */
  connectCanvas(device: GPUDevice, commands: CanvasCommands) {
    if (!this.session_ || this.session_.device !== device) {
      throw new Error('Mismatched WebGPU device');
    }
    this.commands_ = commands;
    return {
      attachments: (width: number, height: number) => this.canvas_.attachments(width, height),
      requestPresent: () => this.requestPresent_(),
    };
  }
  private readonly canvas_: ThreeCanvas;
  private presentPending_ = false;
  private readonly camera_ = new THREE.Camera();
  private timer_: THREE.GPUTimer | null = null;
  private width_ = 0;
  private height_ = 0;
  private hasFailed_ = false;

  readonly graphics: GraphicsDevice;

  private constructor(
    private readonly context_: WebGL2RenderingContext | WebGpuSession,
    readonly renderer: THREE.WebGPURenderer,
    private readonly onFailure_: () => void
  ) {
    this.session_ = 'nativeGpu' in context_ ? context_ : null;
    this.graphics = graphicsFor(context_);
    StaticImages.attach(this.graphics, renderer, this.session_?.device);
    this.isWebGpu = !!this.session_;
    this.canvas_ = new ThreeCanvas(renderer, this.session_?.samples ?? 0);
    this.textures = new EngineTextures(this.isWebGpu);
    this.depth = new DepthNodes(this.isWebGpu);
    this.surfaces = new SurfaceLayer(this.depth);
    this.overlay_.matrixAutoUpdate = false;
    this.overlay_.matrixWorldAutoUpdate = false;
    this.lines = new LineLayer(this.depth, this.overlay_, this.overlayOrder_);
    this.sprites = new SpriteLayer(this.depth, this.overlay_, this.overlayOrder_, this.isWebGpu);
    this.dots = new DotLayer(this);
    this.models = new ModelLayer(this);
    this.effects = new EffectLayer(this);
    this.scenery = new SceneryLayer(this);
    // The engine reports a lost device itself and asks for a reload; see the isContextLost() check in render().
    renderer.onDeviceLost = () => undefined;
    this.camera_.matrixAutoUpdate = false;
    this.camera_.matrixWorldAutoUpdate = false;
    this.camera_.coordinateSystem = this.isWebGpu ? THREE.WebGPUCoordinateSystem : THREE.WebGLCoordinateSystem;
  }

  /** @param onFailure called once when three.js breaks while it draws. The host then draws nothing any more. */
  static async create(gl: WebGL2RenderingContext | WebGpuSession, onFailure: () => void): Promise<ThreeHost> {
    try {
      return await ThreeHost.start_(gl, onFailure);
    } catch (error) {
      // Restore state before propagating the startup failure.
      if (!('nativeGpu' in gl) && !gl.isContextLost()) {
        restoreEngineGlState(gl, null);
      }
      throw error;
    }
  }

  private static async start_(gl: WebGL2RenderingContext | WebGpuSession, onFailure: () => void): Promise<ThreeHost> {
    if (THREE.REVISION !== SUPPORTED_THREE_REVISION) {
      throw new Error(`three.js r${THREE.REVISION} is installed, r${SUPPORTED_THREE_REVISION} is needed`);
    }
    // The engine's colors are ready for the screen. Without this, THREE.Color would convert hex values.
    THREE.ColorManagement.enabled = false;

    const layer = 'nativeGpu' in gl ? gl : null;
    // three.js sets the size of its canvas, and that would clear ours.
    const canvas = Object.assign(new EventTarget(), { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, style: {}, setAttribute: () => undefined });
    const shared = { canvas: canvas as unknown as HTMLCanvasElement, antialias: true, depth: true, stencil: false, alpha: false };
    const renderer = new THREE.WebGPURenderer(
      layer
        ? { ...shared, antialias: false, device: layer.device, context: layer.context }
        : ({ ...shared, forceWebGL: true, context: gl } as unknown as ConstructorParameters<typeof THREE.WebGPURenderer>[0])
    );

    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    await renderer.init();
    if (Boolean((renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) !== Boolean(layer)) {
      throw new Error('three.js did not start on the graphics API that the engine uses');
    }
    if (layer) {
      configureWebGpu(renderer);
      // Our layer already reports GPU errors, once each.
      renderer.onError = () => undefined;
    } else if (!('nativeGpu' in gl)) {
      restoreEngineGlState(gl, null);
    }

    const host = new ThreeHost(gl, renderer, onFailure);

    await host.checkShapes_();

    return host;
  }

  /**
   * Fails when a shader of the lines, labels or surfaces does not build. Their callers draw with three.js whenever it
   * runs and have nothing to fall back on, so without these it must not run. The other layers check their own.
   */
  private async checkShapes_(): Promise<void> {
    const { surfaces, lines, sprites } = this;
    const identity = new THREE.Matrix4().toArray() as unknown as mat4;
    const view: ThreeView = { projection: identity, view: identity, pane: null, stage: 'check' };

    for (const layer of [surfaces, lines, sprites]) {
      layer.requestOneOfEach();
      layer.finish();
    }
    // three.js waits with requestAnimationFrame, which does not run in a hidden tab. The start must not hang there.
    const isTooSlow = new Promise<void>((resolve) => setTimeout(resolve, CHECK_WAIT_MS));

    try {
      await Promise.race([Promise.all([this.compile(surfaces.scene, view), this.compile(this.overlay_, view)]), isTooSlow]);
    } finally {
      surfaces.reset();
      lines.reset();
      sprites.reset();
      this.overlayOrder_.reset();
    }
  }

  /** Draws the scene on top of what the engine has drawn so far. Does nothing after a failure or a lost context. */
  render(scene: THREE.Scene, view: ThreeView): void {
    if (this.hasFailed_ || this.context_.isContextLost()) {
      return;
    }
    try {
      this.draw_(scene, view);
    } catch (error) {
      this.fail(error);
    }
  }

  /** A required shader or extension failed. Stop the scene and offer backend recovery once. */
  fail(error: unknown): void {
    if (!this.hasFailed_ && !this.context_.isContextLost()) {
      this.hasFailed_ = true;
      // eslint-disable-next-line no-console
      console.warn('Three.js stopped working. Reload to restart rendering.', error);
      this.onFailure_();
    }
  }

  private draw_(scene: THREE.Scene, view: ThreeView): void {
    const { session_: layer, renderer } = this;
    const target = view.nativeTarget ?? null;

    this.share_(view);
    this.setCamera_(view);
    if (!target) {
      this.canvas_.pane(view.pane, this.width_, this.height_);
    }
    this.depth.update(view.isFlatMap ?? false, (view.projection as number[])[15] === 1);
    const draw = () => {
      renderer.setRenderTarget(target ?? this.canvas_.target);
      try {
        renderer.render(scene, this.camera_);
      } finally {
        renderer.setRenderTarget(null);
      }
    };

    if (layer) {
      this.timed_(view.stage, draw);

      return;
    }
    const profiler = FrameProfiler.getInstance();

    profiler.beginGpu(view.stage);
    try {
      resetThreeState(renderer);
      draw();
    } finally {
      this.restoreEngineState_(view.pane);
      profiler.endGpu(view.stage);
    }
  }

  /**
   * Runs three.js code that draws into render targets of its own, with the defaults that three.js code expects.
   * @returns false after the device or context was lost
   */
  use(stage: string, draw: () => void): boolean {
    if (this.hasFailed_ || this.context_.isContextLost()) {
      return false;
    }
    const { session_: layer, renderer } = this;
    const run = () => {
      renderer.setRenderTarget(null);
      renderer.autoClear = true;
      try {
        draw();
      } finally {
        renderer.autoClear = false;
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(null);
      }
    };

    this.syncSize_();
    if (layer) {
      // An effect can read pictures that the engine has just drawn. It does not draw on the canvas, so no canvas resolve is needed.
      this.commands_?.flush();
      this.timed_(stage, run);

      return true;
    }
    const profiler = FrameProfiler.getInstance();

    profiler.beginGpu(stage);
    try {
      resetThreeState(renderer);
      run();
    } finally {
      this.restoreSceneryState_();
      profiler.endGpu(stage);
    }

    return true;
  }

  private restoreSceneryState_(): void {
    this.restoreEngineState_(this.scenery.activeView?.pane ?? null);
  }

  /** Like {@link compile}, for a pass of an effect that has its own camera and render target. */
  compileWith(object: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null): Promise<void> {
    const { renderer } = this;

    try {
      if (!this.isWebGpu) {
        resetThreeState(renderer);
      }
      renderer.setRenderTarget(target);

      return checkShaders(renderer.compileAsync(object, camera));
    } finally {
      renderer.setRenderTarget(null);
      this.restoreSceneryState_();
    }
  }

  /** Copy immediately, before the next pass can overwrite the canvas. Both shared canvases store row zero at the bottom. */
  async readCanvas({ x, y, width, height }: PaneRect): Promise<Uint8Array> {
    this.validateRead_({ x, y, width, height }, this.canvasRect);
    this.syncSize_();
    // Opaque WebGL canvases cannot be copied into RGBA with copyTexSubImage2D.
    const copy = this.session_ ? null : new THREE.CanvasTexture(this.context_.canvas);
    const target = this.canvas_.target ?? new THREE.RenderTarget(this.width_, this.height_, { depthBuffer: false });
    if (copy) {
      copy.generateMipmaps = false;
      copy.minFilter = THREE.NearestFilter;
      target.texture = copy;
    }
    let pending: Promise<Uint8Array> | undefined;
    try {
      this.commands_?.flushCanvas(true);
      this.use('Canvas readback', () => {
        if (copy) {
          this.renderer.initTexture(copy);
        }
        pending = this.renderer.readRenderTargetPixelsAsync(target, x, y, width, height) as Promise<Uint8Array>;
      });
      if (!pending) {
        throw new Error('Canvas readback unavailable');
      }
      const data = await pending;
      if (!(data instanceof Uint8Array) || data.length !== width * height * 4) {
        throw new Error('Invalid canvas readback');
      }
      if (this.session_) {
        // ThreeCanvas presents RGB with alpha 1. The retained target also contains intermediate blend alpha.
        for (let i = 3; i < data.length; i += 4) {
          data[i] = 255;
        }
      }
      return data;
    } finally {
      if (copy) {
        copy.dispose();
        target.dispose();
      }
    }
  }

  /** Sample the active scenery pass before it resolves. Preserve highlights above one. */
  async readScenery(rect: PaneRect, hdr: boolean): Promise<Float32Array> {
    if (!hdr) {
      return Float32Array.from(await this.readCanvas(rect), (value) => value / 255);
    }
    const target = this.scenery.activeView?.nativeTarget;
    if (!target || target.texture.type !== THREE.HalfFloatType) {
      throw new Error('No active HDR scenery target');
    }
    this.validateRead_(rect, target);
    let pending: Promise<ArrayBufferView> | undefined;
    this.use('HDR readback', () => {
      pending = this.renderer.readRenderTargetPixelsAsync(target, rect.x, rect.y, rect.width, rect.height);
    });
    if (!pending) {
      throw new Error('HDR readback unavailable');
    }
    const data = await pending;
    if (!(data instanceof Uint16Array) || data.length !== rect.width * rect.height * 4) {
      throw new Error('Invalid HDR readback');
    }
    return Float32Array.from(data, THREE.DataUtils.fromHalfFloat);
  }

  private validateRead_({ x, y, width, height }: PaneRect, size: Pick<PaneRect, 'width' | 'height'>): void {
    if (![x, y, width, height].every(Number.isInteger) || width <= 0 || height <= 0 || x < 0 || y < 0 || x + width > size.width || y + height > size.height) {
      throw new RangeError('Read outside the picture');
    }
  }

  get canvasRect(): PaneRect {
    return { x: 0, y: 0, width: this.context_.drawingBufferWidth, height: this.context_.drawingBufferHeight };
  }

  /**
   * Draws a scene into an empty picture of its own and reads it. The materials must place their vertices themselves.
   * @returns four bytes per pixel, or null after the device or context was lost. The first row is the top on WebGPU and the bottom on WebGL2.
   */
  async renderAndRead(scene: THREE.Scene, target: THREE.RenderTarget, stage: string): Promise<Uint8Array | null> {
    if (this.context_.isContextLost()) {
      return null;
    }
    const { renderer } = this;
    const draw = () => {
      renderer.setRenderTarget(target);
      renderer.autoClear = true;
      try {
        renderer.render(scene, this.camera_);
      } finally {
        renderer.autoClear = false;
        renderer.setRenderTarget(null);
      }

      return renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height) as Promise<Uint8Array>;
    };

    this.depth.update(false);
    if (this.isWebGpu) {
      return this.timed_(stage, draw);
    }
    let pixels: Promise<Uint8Array>;

    try {
      resetThreeState(renderer);
      pixels = draw();
    } finally {
      // Now, not after the wait: the engine draws in the meantime.
      this.restoreEngineState_(null);
    }

    return pixels;
  }

  /**
   * Prepares the shaders of an object that {@link render} will draw later. The browser compiles them in the background.
   * @param target for {@link renderAndRead}; by default the target of the view
   */
  compile(object: THREE.Object3D, view: ThreeView, target: THREE.RenderTarget | null = view.nativeTarget ?? null): Promise<void> {
    const { session_: layer, renderer } = this;

    this.syncSize_();
    this.commands_?.flush();
    this.setCamera_(view);
    try {
      if (!layer) {
        resetThreeState(renderer);
      }
      renderer.setRenderTarget(target ?? this.canvas_.target);

      return checkShaders(renderer.compileAsync(object, this.camera_));
    } finally {
      renderer.setRenderTarget(null);
      this.restoreEngineState_(view.pane);
    }
  }

  /** Draws the shapes that were requested from {@link surfaces} since the last call. */
  renderSurfaces(view: ThreeView): void {
    const { surfaces } = this;

    if (!this.areSurfacesWarm_) {
      this.areSurfacesWarm_ = true;
      surfaces.requestOneOfEach();
    }
    if (surfaces.isEmpty) {
      return;
    }
    try {
      surfaces.finish();
      this.render(surfaces.scene, view);
    } finally {
      surfaces.reset();
    }
  }

  /** Draws the lines, labels and markers that were requested since the last call. */
  renderOverlay(view: ThreeView): void {
    if (!this.areLinesWarm_) {
      this.areLinesWarm_ = true;
      this.lines.requestOneOfEach();
    }
    if (this.overlayOrder_.isEmpty) {
      return;
    }
    try {
      this.lines.finish();
      this.sprites.finish();
      this.render(this.overlay_, view);
    } finally {
      this.lines.reset();
      this.sprites.reset();
      this.overlayOrder_.reset();
    }
  }

  /** Sets the state that engine code expects, after direct use of {@link renderer}. {@link render} does this itself. */
  private restoreEngineState_(pane: PaneRect | null): void {
    if (!('nativeGpu' in this.context_)) {
      restoreEngineGlState(this.context_, pane);
    }
  }

  /** Inspect actual backend state before the next draw or readback changes it. */
  hasCanvasPane(pane: PaneRect): boolean {
    const target = this.canvas_.target;
    if ('nativeGpu' in this.context_) {
      return !!target?.scissorTest && target.scissor.equals(target.viewport) && target.scissor.equals(new THREE.Vector4(pane.x, pane.y, pane.width, pane.height));
    }
    const gl = this.context_;
    const matches = (box: Int32Array) => box[0] === pane.x && box[1] === pane.y && box[2] === pane.width && box[3] === pane.height;
    return gl.isEnabled(gl.SCISSOR_TEST) && matches(gl.getParameter(gl.SCISSOR_BOX)) && matches(gl.getParameter(gl.VIEWPORT));
  }

  /** Draws test shapes over the current frame and compares the pixels. For the browser test. */
  async check(): Promise<CheckRow[]> {
    const { checkThree } = await import('./three-check');

    return checkThree(this);
  }

  /** Hands over what the engine has drawn so far. */
  private share_({ nativeTarget }: ThreeView): void {
    if (nativeTarget) {
      this.commands_?.flush();
    } else {
      this.commands_?.flushCanvas(false);
      this.requestPresent_();
    }
    this.syncSize_();
  }

  /** The engine resizes the canvas for windows, pixel ratio and screenshots. Follow it, whatever the reason. */
  private syncSize_(): void {
    const { drawingBufferWidth: width, drawingBufferHeight: height } = this.context_;

    if (width === this.width_ && height === this.height_) {
      return;
    }
    this.width_ = width;
    this.height_ = height;
    this.renderer.setSize(width, height, false);
    const target = this.canvas_.target;
    if (target && (target.width !== width || target.height !== height)) {
      this.commands_?.releaseCanvas();
      target.setSize(width, height);
    }
  }

  private setCamera_({ projection, view, isFlatMap }: ThreeView): void {
    const camera = this.camera_;
    const p = camera.projectionMatrix.fromArray(projection as unknown as number[]);

    if (!isFlatMap) {
      keepInDepthRange(p.elements);
    }

    if (this.isWebGpu) {
      const e = p.elements;

      for (let column = 0; column < 16; column += 4) {
        e[column + 1] *= -1; // our canvas is stored bottom row first
        e[column + 2] = (e[column + 2] + e[column + 3]) * 0.5; // clip z from 0 to 1
      }
    }
    camera.projectionMatrixInverse.copy(p).invert();
    camera.matrixWorldInverse.fromArray(view as unknown as number[]);
    camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
  }

  /** Flush pending plugin commands and show the retained picture before a snapshot. */
  present(): void {
    this.presentPending_ = false;
    if (!this.session_ || this.hasFailed_ || this.context_.isContextLost() || !this.context_.drawingBufferWidth || !this.context_.drawingBufferHeight) {
      return;
    }
    this.syncSize_();
    this.commands_?.flushCanvas(true);
    this.canvas_.present();
  }

  /** Coalesce all pane draws, including plugin-only frames. A capture can present early. */
  private requestPresent_(): void {
    if (!this.session_ || this.presentPending_) {
      return;
    }
    this.presentPending_ = true;
    queueMicrotask(() => {
      if (this.presentPending_) {
        this.present();
      }
    });
  }

  get nativeGpu() {
    return this.session_?.nativeGpu ?? null;
  }

  setPane(pane: PaneRect | null): void {
    this.syncSize_();
    this.canvas_.pane(pane, this.width_, this.height_);
    this.restoreEngineState_(pane);
  }

  clearCanvas(pane: PaneRect | null, color: readonly number[] = [0, 0, 0, 1]): void {
    if (this.hasFailed_ || this.context_.isContextLost()) {
      return;
    }
    this.syncSize_();
    if (this.session_) {
      this.commands_?.flushCanvas(false);
      this.requestPresent_();
    } else {
      resetThreeState(this.renderer);
    }
    this.canvas_.pane(pane, this.width_, this.height_);
    try {
      this.canvas_.clear(color, pane);
    } finally {
      this.restoreEngineState_(pane);
    }
  }

  createGpuTimer(): THREE.GPUTimer | null {
    return this.renderer.hasFeature('timestamp-query') && !this.context_.isContextLost() ? new THREE.GPUTimer(this.renderer) : null;
  }

  /** Three.js arbitrates overlapping frame and debug timers on both backends. */
  measurePass<T>(draw: () => T, onTime: (ms: number) => void): T {
    const timer = (this.timer_ ??= this.createGpuTimer());
    if (!timer) {
      return draw();
    }
    timer.begin();
    try {
      return draw();
    } finally {
      void timer
        .end()
        .then((result) => {
          if (result) {
            onTime(result.delta);
          }
        })
        .catch((error) => {
          if (!this.context_.isContextLost()) {
            console.warn('GPU pass timing failed', error);
          }
        });
    }
  }

  private timed_<T>(stage: string, draw: () => T): T {
    const profiler = FrameProfiler.getInstance();
    profiler.beginGpu(stage);
    try {
      return draw();
    } finally {
      profiler.endGpu(stage);
    }
  }
}
