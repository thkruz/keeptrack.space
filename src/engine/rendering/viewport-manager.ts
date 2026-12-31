import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { type CanvasSurface, toDrawingBuffer } from '@app/engine/rendering/canvas-point';
import type { DrawingSize } from '@app/engine/rendering/graphics-device';
import { Kilometers, Milliseconds, Satellite } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';
import { Camera } from '../camera/camera';
import { CameraType, isCameraTypeInEdition } from '../camera/camera-type';
import { Scene } from '../core/scene';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { CounterStage, FrameProfiler } from '../utils/frame-profiler';
import { LayoutInsets, Viewport, ViewportLayout } from './viewport';
import type { WebGLRenderer } from './webgl-renderer';

export type { LayoutInsets } from './viewport';
export { Viewport, ViewportLayout } from './viewport';

/**
 * Owns the list of simultaneously rendered cameras and runs the per-viewport
 * render passes (Three.js viewport and scissor on the shared canvas).
 *
 * Viewport 0 always wraps the engine's main camera. In SINGLE layout the render
 * path is byte-for-byte the legacy one (no scissor, null camera.viewport).
 */
export class ViewportManager {
  private static instance_: ViewportManager | null = null;

  static readonly SPLIT_FRACTION_MIN = 0.15;
  static readonly SPLIT_FRACTION_MAX = 0.85;
  /** Gap between split panes in px (the DOM divider renders on top of it). */
  private static readonly DIVIDER_GAP_PX_ = 2;
  private static readonly PIP_WIDTH_FRACTION_ = 0.28;
  private static readonly PIP_MIN_WIDTH_PX_ = 240;
  private static readonly PIP_ASPECT_ = 16 / 9;
  private static readonly PIP_MARGIN_PX_ = 12;

  private layout_: ViewportLayout = ViewportLayout.SINGLE;
  private splitFraction_ = 0.5;
  private viewports_: Viewport[] = [];
  private activePass_: Viewport | null = null;
  private frame_ = 0;
  private hoveredViewport_: Viewport | null = null;
  private capturedViewport_: Viewport | null = null;
  private focusedViewportId_ = 'main';

  insets: LayoutInsets = { left: 0, right: 0, bottom: 0, top: 0 };

  static getInstance(): ViewportManager {
    ViewportManager.instance_ ??= new ViewportManager();

    return ViewportManager.instance_;
  }

  /** Returns to single layout and drops all state (used by tests and teardown). */
  reset(): void {
    this.trimPanes_(1);
    this.layout_ = ViewportLayout.SINGLE;
    this.splitFraction_ = 0.5;
    this.insets = { left: 0, right: 0, bottom: 0, top: 0 };
    this.viewports_ = [];
    this.activePass_ = null;
    this.hoveredViewport_ = null;
    this.capturedViewport_ = null;
    this.focusedViewportId_ = 'main';
  }

  // ── Input routing ─────────────────────────────────────────────────────────

  get focusedViewportId(): string {
    return this.focusedViewportId_;
  }

  /**
   * Camera that should receive pointer input at the given canvas coordinates
   * (y from TOP). While a drag is captured the capturing pane keeps receiving
   * input even when the cursor crosses into another pane.
   */
  cameraForInput(canvasX: number, canvasY: number): Camera {
    if (this.capturedViewport_) {
      return this.capturedViewport_.camera;
    }

    const surface = ServiceLocator.getRenderer()?.graphics;

    if (!surface || !this.isMultiViewActive()) {
      return this.getMainViewport()?.camera ?? ServiceLocator.getMainCamera();
    }

    this.hoveredViewport_ = this.viewportAtPointer_(canvasX, canvasY, surface);

    return this.hoveredViewport_?.camera ?? ServiceLocator.getMainCamera();
  }

  /** Camera for input events without fresh coordinates (wheel, buttons): captured, then hovered, then main. */
  getInputCamera(): Camera {
    return this.capturedViewport_?.camera ?? this.hoveredViewport_?.camera ?? this.getMainViewport()?.camera ?? ServiceLocator.getMainCamera();
  }

  /** Starts a pointer capture on the pane under the cursor (mousedown) and focuses it. */
  beginInputCapture(canvasX: number, canvasY: number): void {
    const surface = ServiceLocator.getRenderer()?.graphics;

    if (!surface || !this.isMultiViewActive()) {
      this.capturedViewport_ = this.getMainViewport();

      return;
    }

    this.capturedViewport_ = this.viewportAtPointer_(canvasX, canvasY, surface);
    this.focusedViewportId_ = this.capturedViewport_?.id ?? 'main';
  }

  /** Releases the pointer capture (mouseup). */
  endInputCapture(): void {
    this.capturedViewport_ = null;
  }

  get layout(): ViewportLayout {
    return this.layout_;
  }

  get splitFraction(): number {
    return this.splitFraction_;
  }

  set splitFraction(fraction: number) {
    this.splitFraction_ = Math.min(ViewportManager.SPLIT_FRACTION_MAX, Math.max(ViewportManager.SPLIT_FRACTION_MIN, fraction));
  }

  get viewports(): readonly Viewport[] {
    return this.viewports_;
  }

  getMainViewport(): Viewport | null {
    return this.viewports_[0] ?? null;
  }

  getSecondaryViewport(): Viewport | null {
    return this.viewports_[1] ?? null;
  }

  isMultiViewActive(): boolean {
    return this.layout_ !== ViewportLayout.SINGLE && this.viewports_.length > 1;
  }

  /** Lazily binds viewport 0 to the engine's main camera (idempotent). */
  ensureMainViewport(mainCamera: Camera): Viewport {
    if (this.viewports_.length === 0 || this.viewports_[0].camera !== mainCamera) {
      const others = this.viewports_.slice(1);

      this.viewports_ = [new Viewport('main', mainCamera), ...others];
    }

    return this.viewports_[0];
  }

  /**
   * Switches the multi-view layout. SPLIT_HORIZONTAL and PIP create the
   * secondary camera on demand; SINGLE tears it down (running its mode
   * delegate's onExit so no global override leaks).
   */
  setLayout(layout: ViewportLayout, opts?: { secondaryCameraType?: CameraType }): void {
    if (layout === this.layout_ && !opts?.secondaryCameraType) {
      return;
    }

    const mainCamera = ServiceLocator.getMainCamera();

    this.ensureMainViewport(mainCamera);

    const count = layout === ViewportLayout.QUAD ? 4 : layout === ViewportLayout.SINGLE ? 1 : 2;

    this.trimPanes_(count);
    if (count > 1) {
      const secondary = this.getSecondaryViewport() ?? this.createSecondary_();

      if (layout === ViewportLayout.QUAD) {
        while (this.viewports_.length < count) {
          this.createSecondary_();
        }
      } else if (layout === ViewportLayout.PIP) {
        this.configurePipCamera_(secondary.camera);
      } else if (opts?.secondaryCameraType !== undefined) {
        this.applySecondaryCameraType_(secondary.camera, opts.secondaryCameraType);
      }
    }

    const mainViewport = this.getMainViewport();

    if (mainViewport) {
      mainViewport.camera.viewport = null;
    }

    this.layout_ = layout;
    EventBus.getInstance().emit(EventBusEvent.viewportLayoutChanged, layout);
  }

  /**
   * Per-frame update for secondary cameras (the renderer updates the main one).
   * Runs before updatePMatrix so main.viewport is current for the projection.
   */
  update(dt: Milliseconds): void {
    if (!this.isMultiViewActive()) {
      const mainViewport = this.getMainViewport();

      if (mainViewport) {
        mainViewport.camera.viewport = null;
      }

      return;
    }

    const surface = ServiceLocator.getRenderer()?.graphics;

    if (!surface) {
      return;
    }

    this.updateRects_(surface);

    const mainViewport = this.viewports_[0];

    // In PIP the main pane fills the buffer, so keep the exact single-view projection
    mainViewport.camera.viewport = this.layout_ === ViewportLayout.PIP ? null : { ...mainViewport.rect };

    for (let i = 1; i < this.viewports_.length; i++) {
      const viewport = this.viewports_[i];
      const camera = viewport.camera;

      if (this.layout_ === ViewportLayout.PIP && this.isSatelliteFocusedType_(camera.cameraType)) {
        // A satellite-focused PIP follows the shared selection; hide the pane
        // when nothing is selected (other camera modes stay visible)
        viewport.isVisible = FocusTarget.getInstance().primaryId !== -1;
        if (!viewport.isVisible) {
          continue;
        }
      } else {
        viewport.isVisible = true;
      }

      camera.viewport = { ...viewport.rect };

      // Keep secondary satellite-focused cameras snapped without triggering
      // global side effects (selectedColor, near/far renderer switching)
      const primarySatObj = FocusTarget.getInstance().getPrimaryObject();

      if (primarySatObj && primarySatObj.id !== -1 && this.isSatelliteFocusedType_(camera.cameraType)) {
        const timeManager = ServiceLocator.getTimeManager();

        camera.snapToSat(primarySatObj as Satellite, timeManager.simulationTimeObj, false);
      }

      camera.update(dt);
    }
  }

  /** Goes up with every {@link renderAll}. All panes of a frame have the same number. */
  get frame(): number {
    return this.frame_;
  }

  /**
   * Renders all visible viewports. SINGLE layout takes the legacy path with no
   * GL scissor/viewport changes at all.
   */
  renderAll(renderer: WebGLRenderer, scene: Scene, mainCamera: Camera): void {
    this.frame_++;
    const mainViewport = this.ensureMainViewport(mainCamera);
    const profiler = FrameProfiler.getInstance();

    if (!this.isMultiViewActive()) {
      profiler.addCounter(CounterStage.viewportPasses, 1);
      mainViewport.camera.viewport = null;
      mainViewport.camera.draw(renderer.sensorPos);
      renderer.render(scene, mainViewport.camera);

      return;
    }

    const surface = renderer.graphics!;

    // Clear the whole canvas first so regions outside the panes (insets,
    // layout changes, moved chrome like an undocked sat-info-box) never show
    // stale pixels from previous frames
    renderer.threeHost?.clearCanvas(null);

    try {
      for (const viewport of this.viewports_) {
        if (!viewport.isVisible) {
          continue;
        }

        const camera = viewport.camera;

        profiler.addCounter(CounterStage.viewportPasses, 1);
        this.activePass_ = viewport;
        ServiceLocator.setActiveRenderCamera(camera);
        try {
          this.applyPassViewport(surface, renderer.threeHost);
          // NOTE: Scene.worldShift is intentionally NOT re-resolved per pass.
          // Update-time transforms (Earth model matrix, mesh positions) baked the
          // frame's resolved shift once; every pass must use that same value or
          // draw-time consumers (dot shader offsets, camera eyes) desync from
          // them. 2D projection shaders ignore the offset via their uniforms.

          // Secondary perspective cameras rebuild their projection each pass
          // (the renderer's updatePMatrix only maintains the main camera's).
          // Delegate 2D modes overwrite this in camera.draw().
          if (viewport !== mainViewport) {
            camera.projectionMatrix = Camera.calculatePMatrix(surface, camera);
          }

          camera.draw(renderer.sensorPos);
          renderer.render(scene, camera);
        } finally {
          ServiceLocator.setActiveRenderCamera(null);
          this.activePass_ = null;
        }
      }
    } finally {
      // Restore whole-canvas GL state and main-camera-derived globals for
      // post-draw consumers (picking readback, worker culling, overlays)
      renderer.threeHost?.setPane(null);
      renderer.projectionCameraMatrix = mat4.mul(mat4.create(), mainViewport.camera.projectionMatrix, mainViewport.camera.matrixWorldInverse);
    }
  }

  /** Refresh pane geometry after a capture or a canvas resize. */
  applyPassViewport(surface: DrawingSize, host = ServiceLocator.getRenderer()?.threeHost): void {
    const viewport = this.activePass_;

    if (!viewport) {
      return;
    }

    this.updateRects_(surface);

    const isPipMainPane = this.layout_ === ViewportLayout.PIP && viewport === this.viewports_[0];

    viewport.camera.viewport = isPipMainPane ? null : { ...viewport.rect };

    host?.setPane(viewport.rect);
  }

  /** The pane being drawn, or null when the pass covers the whole canvas. */
  get activePane(): Viewport['rect'] | null {
    return this.activePass_ && this.isMultiViewActive() ? { ...this.activePass_.rect } : null;
  }

  /**
   * True while a secondary (non-main) viewport pass is rendering. The sun and
   * godrays pipeline is only run for the main pane (their screen-space math
   * assumes the full canvas and they are visual garnish in a small pane).
   */
  isSecondaryRenderPass(): boolean {
    return this.activePass_ !== null && this.activePass_ !== this.viewports_[0];
  }

  /**
   * True when any rendered camera (main or secondary) is in the given mode.
   * Plugins use this to keep GPU resources alive while a secondary pane needs
   * them even though the main camera is in a different mode.
   */
  isCameraTypeActive(type: CameraType): boolean {
    if (ServiceLocator.getMainCamera()?.cameraType === type) {
      return true;
    }

    return this.isMultiViewActive() && this.viewports_.some((viewport) => viewport.isVisible && viewport.camera.cameraType === type);
  }

  /** Viewport under a pointer position in CSS pixels (y from TOP). */
  private viewportAtPointer_(canvasX: number, canvasY: number, surface: CanvasSurface): Viewport | null {
    const { x, y } = toDrawingBuffer(surface, canvasX, canvasY);

    return this.viewportAt(x, y, surface);
  }

  /** Viewport under the given drawing-buffer pixel (y from TOP), topmost first. */
  viewportAt(canvasX: number, canvasY: number, surface: DrawingSize): Viewport | null {
    if (!this.isMultiViewActive()) {
      return this.getMainViewport();
    }

    const glY = surface.drawingBufferHeight - 1 - Math.floor(canvasY);

    // Iterate in reverse so overlays (PIP) win over the base pane
    for (let i = this.viewports_.length - 1; i >= 0; i--) {
      const viewport = this.viewports_[i];

      if (!viewport.isVisible) {
        continue;
      }
      const rect = viewport.rect;

      if (canvasX >= rect.x && canvasX < rect.x + rect.width && glY >= rect.y && glY < rect.y + rect.height) {
        return viewport;
      }
    }

    return this.getMainViewport();
  }

  private isSatelliteFocusedType_(type: CameraType): boolean {
    return type === CameraType.FIXED_TO_SAT_ECI || type === CameraType.FIXED_TO_SAT_LVLH || type === CameraType.SATELLITE_FIRST_PERSON;
  }

  private createSecondary_(): Viewport {
    const camera = new Camera();

    // Intentionally NOT calling camera.init(): the secondary camera must not
    // register its own keyboard handlers (input routing owns dispatch).
    camera.state.zoomLevel = settingsManager.initZoomLevel ?? 0.6825;
    camera.state.zoomTarget = camera.state.zoomLevel;

    const id = ['main', 'secondary', 'third', 'fourth'][this.viewports_.length];
    const viewport = new Viewport(id, camera);

    this.viewports_.push(viewport);

    return viewport;
  }

  private configurePipCamera_(camera: Camera): void {
    this.applySecondaryCameraType_(camera, CameraType.FIXED_TO_SAT_LVLH);
  }

  /**
   * Switches the secondary pane's camera mode (Shift+1..9 and the layout menu).
   * Satellite-focused modes get the close-up snap configuration so the pane
   * follows the shared selection. Returns false when there is no secondary pane, or when this edition does
   * not have the mode.
   */
  setSecondaryCameraType(type: CameraType): boolean {
    const secondary = this.getSecondaryViewport();

    if (!secondary || !isCameraTypeInEdition(type)) {
      return false;
    }

    this.applySecondaryCameraType_(secondary.camera, type);

    return true;
  }

  private applySecondaryCameraType_(camera: Camera, type: CameraType): void {
    if (!isCameraTypeInEdition(type)) {
      return;
    }

    camera.cameraType = type;
    if (this.isSatelliteFocusedType_(type)) {
      camera.state.camZoomSnappedOnSat = true;
      camera.state.camAngleSnappedOnSat = false;
      camera.state.ftsRotateReset = true;
      camera.state.camDistBuffer = camera.state.effectiveMinDistanceFromTarget ?? (100 as Kilometers);
    }
  }

  private trimPanes_(count: number): void {
    for (const pane of this.viewports_.splice(count)) {
      pane.camera.deactivateModeDelegate();
    }
    this.capturedViewport_ = null;
    this.hoveredViewport_ = null;
    this.focusedViewportId_ = 'main';
  }

  private updateRects_(surface: DrawingSize): void {
    const bufferWidth = surface.drawingBufferWidth;
    const bufferHeight = surface.drawingBufferHeight;
    const usable = {
      x: Math.round(this.insets.left),
      y: Math.round(this.insets.bottom),
      width: Math.max(1, bufferWidth - Math.round(this.insets.left) - Math.round(this.insets.right)),
      height: Math.max(1, bufferHeight - Math.round(this.insets.bottom) - Math.round(this.insets.top)),
    };
    const mainViewport = this.viewports_[0];
    const secondary = this.viewports_[1];

    switch (this.layout_) {
      case ViewportLayout.QUAD: {
        const left = Math.floor(usable.width / 2);
        const top = Math.floor(usable.height / 2);
        const bottom = usable.height - top;
        const right = usable.width - left;
        const { x, y } = usable;

        mainViewport.rect = { x: x + left, y: y + bottom, width: right, height: top };
        secondary.rect = { x, y, width: left, height: bottom };
        this.viewports_[2].rect = { x, y: y + bottom, width: left, height: top };
        this.viewports_[3].rect = { x: x + left, y, width: right, height: bottom };
        break;
      }
      case ViewportLayout.SPLIT_HORIZONTAL: {
        const gap = ViewportManager.DIVIDER_GAP_PX_;
        const splitX = Math.round(usable.width * this.splitFraction_);

        mainViewport.rect = { x: usable.x, y: usable.y, width: Math.max(1, splitX - gap / 2), height: usable.height };
        if (secondary) {
          const secondaryX = usable.x + splitX + gap / 2;

          secondary.rect = { x: secondaryX, y: usable.y, width: Math.max(1, usable.x + usable.width - secondaryX), height: usable.height };
        }
        break;
      }
      case ViewportLayout.PIP: {
        mainViewport.rect = { x: 0, y: 0, width: bufferWidth, height: bufferHeight };
        if (secondary) {
          const margin = ViewportManager.PIP_MARGIN_PX_;
          const width = Math.round(Math.max(ViewportManager.PIP_MIN_WIDTH_PX_, bufferWidth * ViewportManager.PIP_WIDTH_FRACTION_));
          const height = Math.round(width / ViewportManager.PIP_ASPECT_);
          const x = Math.max(0, bufferWidth - Math.round(this.insets.right) - margin - width);
          const y = Math.max(0, Math.round(this.insets.bottom) + margin);

          secondary.rect = { x, y, width: Math.min(width, bufferWidth), height: Math.min(height, bufferHeight) };
        }
        break;
      }
      default:
        mainViewport.rect = { x: 0, y: 0, width: bufferWidth, height: bufferHeight };
    }
  }
}
