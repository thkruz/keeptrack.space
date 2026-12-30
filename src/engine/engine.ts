import { settingsManager } from '@app/engine/core/engine-settings';
import { Milliseconds } from '@ootk/src/main';
import { SoundManager } from './audio/sound-manager';
import { Camera } from './camera/camera';
import { CameraType } from './camera/camera-type';
import { Container } from './core/container';
import { Singletons } from './core/interfaces';
import { Scene } from './core/scene';
import { ServiceLocator } from './core/service-locator';
import { TimeManager } from './core/time-manager';
import { EventBus } from './events/event-bus';
import { EventBusEvent } from './events/event-bus-events';
import { InputManager } from './input/input-manager';
import { ViewportManager } from './rendering/viewport-manager';
import { WebGLRenderer } from './rendering/webgl-renderer';
import { PosCruncherMsgType } from './threads/position-cruncher-messages';
import { errorManagerInstance, isOpaqueWindowError } from './utils/errorManager';
import { CpuStage, FrameProfiler } from './utils/frame-profiler';
import { isThisNode } from './utils/isThisNode';
import { recordCameraWorkerSend } from './utils/rotation-recorder';
import { installStaleChunkHandler } from './utils/stale-chunk-handler';

export interface Application {
  isReady: boolean;
}

export class Engine {
  private static readonly CAMERA_DATA_SEND_INTERVAL_ = 200; // ms — matches worker propagation interval

  private isRunning_ = false;
  private isReady_ = false;

  private readonly application_: Application;
  private isPaused: boolean = false;
  /** Render parking: the rAF chain is cancelled (not just skipped), so a hidden iframe costs no CPU. */
  private isSuspended_ = false;
  private rafId_ = 0;
  private isUpdateTimeThrottle_: boolean;
  private lastFrameTime_ = <Milliseconds>0;
  private lastCameraDataSendTime_ = 0;

  // Core engine systems
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: Camera;
  readonly inputManager: InputManager;
  readonly eventBus: EventBus;
  readonly timeManager: TimeManager;
  readonly soundManager: SoundManager;

  constructor(application: Application) {
    // Initialize core engine systems
    this.application_ = application;
    this.eventBus = EventBus.getInstance();
    this.renderer = new WebGLRenderer();
    this.scene = Scene.getInstance();
    this.camera = new Camera();
    this.timeManager = new TimeManager();
    this.inputManager = new InputManager();
    // Reuse existing SoundManager if already registered (e.g., test environments)
    const existingSoundManager = Container.getInstance().get<SoundManager>(Singletons.SoundManager);

    this.soundManager = existingSoundManager ?? new SoundManager();

    Container.getInstance().registerSingleton(Singletons.TimeManager, this.timeManager);
    Container.getInstance().registerSingleton(Singletons.WebGLRenderer, this.renderer);
    Container.getInstance().registerSingleton(Singletons.MeshManager, this.renderer.meshManager);
    Container.getInstance().registerSingleton(Singletons.Scene, this.scene);
    Container.getInstance().registerSingleton(Singletons.InputManager, this.inputManager);
    Container.getInstance().registerSingleton(Singletons.MainCamera, this.camera);
    Container.getInstance().registerSingleton(Singletons.ViewportManager, ViewportManager.getInstance());
    if (!existingSoundManager) {
      Container.getInstance().registerSingleton(Singletons.SoundManager, this.soundManager);
    }
  }

  init() {
    this.addErrorTrap_();

    this.eventBus.init();
    this.camera.init();
    this.timeManager.init();
    this.soundManager.init();

    this.isReady_ = true;
  }

  private addErrorTrap_() {
    // A lazy chunk that no longer exists (tab opened before a deploy): prompt for a reload instead of failing silently.
    installStaleChunkHandler();

    window.addEventListener('error', (e: ErrorEvent) => {
      if (!settingsManager.isGlobalErrorTrapOn) {
        return;
      }
      if (isThisNode()) {
        throw e.error;
      }
      errorManagerInstance.reportEvent({
        error: e.error,
        funcName: 'Global Error Trapper',
        message: e.message,
        source: e.filename,
        line: e.lineno,
        col: e.colno,
        isCrossOrigin: isOpaqueWindowError(e),
      });
    });

    window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
      if (!settingsManager.isGlobalErrorTrapOn) {
        return;
      }
      if (isThisNode()) {
        throw e.reason;
      }
      errorManagerInstance.reportEvent({
        error: e.reason,
        funcName: 'Unhandled Promise Rejection',
        isUnhandledRejection: true,
      });
    });
  }

  run() {
    if (!this.isReady_) {
      throw new Error('KeepTrack is not ready');
    }

    if (this.isRunning_) {
      throw new Error('KeepTrack is already running');
    }

    this.gameLoop_();

    // Main game loop
    this.isRunning_ = true;
  }

  private gameLoop_(timestamp = 0 as Milliseconds): void {
    if (this.isSuspended_) {
      this.rafId_ = 0;

      return;
    }
    this.rafId_ = requestAnimationFrame(this.gameLoop_.bind(this));
    // Skip this refresh; the next frame covers its time as well.
    if (!this.renderer.startFrame()) {
      return;
    }
    const dt = <Milliseconds>(timestamp - this.lastFrameTime_);

    this.lastFrameTime_ = timestamp;

    // Stand down while a plugin runs a multi-frame offscreen capture — the capture
    // drives renderer.update()/render() itself and owns camera, FOV, and time state.
    if (!this.isPaused && !this.renderer.isCapturing && !this.renderer.isContextLost && this.application_.isReady) {
      this.update_(dt); // Do any per frame calculations
      this.draw_(dt);
    }
  }

  private update_(dt = <Milliseconds>0) {
    const profiler = FrameProfiler.getInstance();

    profiler.frameStart(dt);

    this.renderer.dt = dt;
    this.renderer.dtAdjusted = <Milliseconds>(Math.min(this.renderer.dt / 1000.0, 0.1) * this.timeManager.propRate);

    this.timeManager.update();
    // Update official time for everyone else
    this.timeManager.setNow(<Milliseconds>Date.now());
    if (!this.isUpdateTimeThrottle_) {
      this.isUpdateTimeThrottle_ = true;
      this.timeManager.setSelectedDate(this.timeManager.simulationTimeObj);
      setTimeout(() => {
        this.isUpdateTimeThrottle_ = false;
      }, 500);
    }

    profiler.beginCpu(CpuStage.updateEvent);
    this.eventBus.emit(EventBusEvent.update, dt);
    profiler.endCpu(CpuStage.updateEvent);

    profiler.beginCpu(CpuStage.rendererUpdate);
    if (!this.renderer.exclusiveView?.active) {
      this.renderer.update();
    }
    profiler.endCpu(CpuStage.rendererUpdate);
  }

  private draw_(dt = <Milliseconds>0) {
    const profiler = FrameProfiler.getInstance();

    profiler.beginCpu(CpuStage.drawSubmit);
    // Whole-frame GPU busy monitor (always on; feeds the performance-downgrade gate)
    profiler.monitorFrameGpuBegin();
    // A first-party whole-canvas view replaces the viewport passes and all post-draw picking.
    // The engine still owns frame scheduling, time propagation and update events.
    const exclusive = this.renderer.exclusiveView;

    if (exclusive?.active) {
      exclusive.render(this.renderer.graphics!, this.timeManager.simulationTimeObj);
      profiler.monitorFrameGpuEnd();
      profiler.endCpu(CpuStage.drawSubmit);
      profiler.frameEnd();

      return;
    }
    // Nobody sees the scene behind a full-screen page. Time, positions and events go on, so it is right when it comes back.
    if (this.renderer.sceneCovers.size === 0) {
      ViewportManager.getInstance().renderAll(this.renderer, this.scene, this.camera);
    }
    profiler.monitorFrameGpuEnd();
    profiler.endCpu(CpuStage.drawSubmit);

    this.sendCameraDataToWorker_();

    // Post-draw plugin/UI work (DOM writes, orbit refreshes) — a common
    // main-thread cost that is invisible to the GPU stages
    profiler.beginCpu(CpuStage.endOfDraw);
    if (Engine.isFpsAboveLimit(dt, 5) && !settingsManager.lowPerf && !settingsManager.isDragging && !settingsManager.isDemoModeOn) {
      this.eventBus.emit(EventBusEvent.highPerformanceRender, dt);
    }

    this.eventBus.emit(EventBusEvent.endOfDraw, dt);
    profiler.endCpu(CpuStage.endOfDraw);

    profiler.frameEnd();
  }

  /**
   * Sends camera VP matrix and ECI position to the position cruncher worker
   * for off-screen/occluded satellite throttling. Throttled to avoid flooding
   * the worker message queue.
   */
  private sendCameraDataToWorker_(): void {
    const now = performance.now();

    if (now - this.lastCameraDataSendTime_ < Engine.CAMERA_DATA_SEND_INTERVAL_) {
      return;
    }
    this.lastCameraDataSendTime_ = now;

    let catalogManager;

    try {
      catalogManager = ServiceLocator.getCatalogManager();
    } catch {
      return; // CatalogManager not yet registered
    }

    if (!catalogManager?.satCruncherThread?.worker) {
      return;
    }

    const sendStarted = recordCameraWorkerSend ? performance.now() : 0;
    const mainCamera = ServiceLocator.getMainCamera();
    const isFlatOrPolar = mainCamera.cameraType === CameraType.FLAT_MAP || mainCamera.cameraType === CameraType.POLAR_VIEW;
    // Culling against one camera would hide dots in the other viewport(s)
    const isMultiView = ViewportManager.getInstance().isMultiViewActive();
    const camPos = mainCamera.getCamPosEarthCentered();

    catalogManager.satCruncherThread.worker.postMessage({
      typ: PosCruncherMsgType.CAMERA_DATA,
      vpMatrix: new Float32Array(this.renderer.projectionCameraMatrix),
      camPosEci: new Float32Array([camPos[0], camPos[1], camPos[2]]),
      isFrustumCullingEnabled: !isFlatOrPolar && !isMultiView,
    });
    recordCameraWorkerSend?.(sendStarted, performance.now());
  }

  pause() {
    this.isPaused = true;
  }

  resume() {
    this.isPaused = false;
  }

  stop() {
    this.isRunning_ = false;
  }

  get isSuspended(): boolean {
    return this.isSuspended_;
  }

  /**
   * Park the render/update loop: cancels the pending animation frame so nothing runs until resumeLoop().
   * Simulation time is derived from the wall clock and offsets, so it stays correct across a suspend.
   */
  suspendLoop(): void {
    if (this.isSuspended_) {
      return;
    }
    this.isSuspended_ = true;
    if (this.rafId_) {
      cancelAnimationFrame(this.rafId_);
      this.rafId_ = 0;
    }
  }

  /** Restart a suspended loop: refreshes the clock, forces a canvas resize and schedules a redraw. */
  resumeLoop(): void {
    if (!this.isSuspended_) {
      return;
    }
    this.isSuspended_ = false;
    if (!this.isRunning_ || this.rafId_) {
      return;
    }
    this.lastFrameTime_ = <Milliseconds>performance.now();
    this.timeManager.setNow(<Milliseconds>Date.now());
    // The iframe may have been resized while parked; resizeCanvas also rebuilds the projection matrix.
    this.renderer.resizeCanvas(true);
    this.rafId_ = requestAnimationFrame(this.gameLoop_.bind(this));
  }

  /** Check if the FPS is above a certain threshold */
  static isFpsAboveLimit(dt: Milliseconds, minimumFps: number): boolean {
    return this.getFps_(dt) > minimumFps;
  }

  private static getFps_(dt: Milliseconds): number {
    return 1000 / dt;
  }
}
