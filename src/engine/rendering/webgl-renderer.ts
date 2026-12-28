import type { EngineSettings } from '@app/engine/core/engine-settings';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { getContainerRoot } from '@engine/core/host';
import { BaseObject, CatalogSource, GreenwichMeanSiderealTime, Kilometers, Milliseconds, Satellite, TemeVec3 } from '@ootk/src/main';
import { mat4, vec2, vec4 } from 'gl-matrix';
import { Camera } from '../camera/camera';
import { CameraType } from '../camera/camera-type';
import { FeatureProviders } from '../core/feature-providers';
import { GetSatType } from '../core/interfaces';
import { GroupType, SatLabelMode } from '../core/leaf-types';
import { Scene } from '../core/scene';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { RADIUS_OF_EARTH } from '../utils/constants';
import { errorManagerInstance } from '../utils/errorManager';
import { CpuStage, FrameProfiler } from '../utils/frame-profiler';
import { getEl } from '../utils/get-el';
import { isThisNode } from '../utils/isThisNode';
import { eciToFlatMapPosition, llaDegToEciWgs84 } from '../utils/transforms';
import { DepthManager } from './depth-manager';
import { PostProcessingManager } from './draw-manager/post-processing';
import { ExclusiveViewSlot } from './exclusive-view';
import { GraphicsStartup, isHighResEarthActive, isHighResEarthFailureSaved, recoveryUrl, rememberHighResEarthFailed, rememberLowGraphics } from './graphics-startup';
import { failGraphicsTrial, hasGraphicsTrialFailed } from './graphics-trial';
import { MeshManager } from './mesh-manager';
import { showFatalError } from './show-fatal-error';
import { createThreeHost, isThreeWanted } from './three/three-backend';
import type { ThreeHost } from './three/three-host';
import { ViewportManager } from './viewport-manager';
import { createWebGpuContext, isWebGpuWanted, rememberWebGpuFailed } from './webgpu/webgpu-backend';
import { asWebGpu } from './webgpu/webgpu-gl-context';

/** Marks in the tab that three.js broke while it drew. */
const THREE_TRIAL = 'three';

export class WebGLRenderer {
  private isRotationEvent_: boolean;
  private satLabelModeLastTime_ = 0;
  private settings_: EngineSettings;
  isContextLost = false;
  private startup_?: GraphicsStartup;
  private booting_ = false;
  private lostDuringBoot_ = false;
  private isResizePendingAfterContextRestore_ = false;
  private contextLostRecoveryTimeoutId_: number | null = null;
  private static readonly CONTEXT_LOST_RECOVERY_TIMEOUT_MS = 5000;

  /** three.js on the same canvas, or null when it is turned off or could not start. */
  threeHost: ThreeHost | null = null;
  private isThreeTried_ = false;
  private isListening_ = false;
  private watchedCanvas_: HTMLCanvasElement | null = null;
  private readonly contextLostListener_ = (e: Event): void => this.onContextLost_(e as WebGLContextEvent);
  private readonly contextRestoredListener_ = (): void => this.onContextRestore_();

  /** A canvas where the renderer draws its output. */
  domElement: HTMLCanvasElement;
  /**
   * The number of milliseconds since the last draw event
   *
   *  Use this for all ui interactions that are agnostic to propagation rate
   */
  dt: Milliseconds;
  /**
   * The number of milliseconds since the last draw event multiplied by propagation rate
   *
   *  Use this for all time calculations involving position and velocity
   */
  dtAdjusted: Milliseconds;
  /**
   * Main source of glContext for rest of the application
   */
  gl: WebGL2RenderingContext;
  isDrawOrbitsAbove: boolean;
  isPostProcessingResizeNeeded: boolean;
  isUpdateTimeThrottle: boolean;
  meshManager = new MeshManager();
  projectionCameraMatrix: mat4;
  /** The same without the sub-pixel offset, while the scenery is drawn with one. Null otherwise. */
  steadyProjectionCameraMatrix: mat4 | null = null;
  postProcessingManager: PostProcessingManager;
  /**
   * Whether the GPU picking buffer should be (re)rendered this frame (WP4).
   * Computed once per render pass from InputManager's pointer/camera-motion gate
   * and read by the picking-FBO clear, the picking-earth draw, and the
   * picking-dots draw so they can all be skipped together when idle.
   */
  shouldRenderPicking = true;
  readonly exclusiveView = new ExclusiveViewSlot();

  sensorPos: { x: number; y: number; z: number; lat: number; lon: number; gmst: GreenwichMeanSiderealTime } | null = null;
  lastResizeTime: number;
  /**
   * True while a plugin is running a multi-frame offscreen capture (e.g. OpticalSimulation).
   * While set, the engine game loop skips its update/draw pass and cruncher position
   * messages are dropped, so the capture owns canvas size, camera, FOV, and time.
   * Bracketed by EventBusEvent.captureStart / captureEnd.
   */
  isCapturing = false;

  static getCanvasInfo(): { vw: number; vh: number } {
    // Using minimum allows the canvas to be full screen without fighting with scrollbars
    const cw = getContainerRoot()?.clientWidth ?? document.documentElement.clientWidth ?? 0;
    const iw = window.innerWidth || 0;
    const vw = Math.min.apply(null, [cw, iw].filter(Boolean));
    const vh = Math.min(getContainerRoot()?.clientHeight ?? document.documentElement.clientHeight ?? 0, window.innerHeight ?? 0);

    return { vw, vh };
  }

  updatePMatrix(): void {
    if (!this.gl) {
      return;
    }

    // Skip projection matrix recalculation while the context is lost — drawingBufferWidth/Height read 0,
    // producing a NaN aspect ratio that propagates into the matrix and floods logs every frame.
    if (this.isContextLost || this.gl.isContextLost?.()) {
      return;
    }

    const mainCamera = ServiceLocator.getMainCamera();

    /*
     * The flat map owns its orthographic projection. Replacing it with a perspective matrix here would
     * leave the wrong one in place between frames, when pointer handlers project and unproject.
     */
    if (mainCamera.cameraType === CameraType.FLAT_MAP) {
      return;
    }

    mainCamera.projectionMatrix = Camera.calculatePMatrix(this.gl, mainCamera);
  }

  private isAltCanvasSize_ = false;

  render(scene: Scene, camera: Camera): void {
    if (this.isContextLost) {
      return;
    }

    let isResized = false;

    if (EventBus.getInstance().methods.altCanvasResize()) {
      // A screenshot can hold the size for several frames; setting it again would only rebuild the same buffers.
      const isAlreadySized = this.isAltCanvasSize_ && this.domElement.width === settingsManager.hiResWidth && this.domElement.height === settingsManager.hiResHeight;

      if (!isAlreadySized) {
        this.resizeCanvas(true);
        this.isAltCanvasSize_ = true;
        isResized = true;
      }
    } else if (this.isAltCanvasSize_) {
      this.resizeCanvas(false);
      this.isAltCanvasSize_ = false;
      isResized = true;
    }

    if (isResized) {
      // resizeCanvas set a full-canvas viewport and a perspective projection.
      // Re-apply the multi-view pass viewport/scissor for the new buffer size,
      // then re-invoke camera.draw so delegates (flat-map, polar-view)
      // recompute their own orthographic projection.
      ViewportManager.getInstance().applyPassViewport(this.gl);
      camera.draw(this.sensorPos);
    }

    // Apply the camera matrix (from the camera being rendered, not the singleton,
    // so multi-viewport passes each compose their own matrix)
    this.projectionCameraMatrix = mat4.mul(mat4.create(), camera.projectionMatrix, camera.matrixWorldInverse);

    // Decide once per frame whether the GPU picking buffer needs redrawing
    // (reads projectionCameraMatrix, just computed, for camera-motion detection).
    this.shouldRenderPicking = ServiceLocator.getInputManager().isPickingRenderNeeded(camera);

    scene.render(this, camera);
  }

  private resetGLState_() {
    const gl = this.gl;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(null);
  }

  private onContextLost_(e: WebGLContextEvent) {
    e.preventDefault(); // allows the context to be restored
    errorManagerInstance.info(t7e('errorMsgs.Rendering.contextLost'));
    this.isContextLost = true;
    this.lostDuringBoot_ = this.booting_;
    // Phones also drop the context of a page in the background; that says nothing about memory.
    if (isHighResEarthActive() && document.visibilityState !== 'hidden') {
      rememberHighResEarthFailed();
    }

    // The browser owns context restoration — there's no API to force it. If `webglcontextrestored`
    // never fires, surface a one-shot prompt so the user knows a refresh is the only path forward.
    if (this.contextLostRecoveryTimeoutId_ !== null) {
      window.clearTimeout(this.contextLostRecoveryTimeoutId_);
    }
    this.contextLostRecoveryTimeoutId_ = window.setTimeout(() => {
      this.contextLostRecoveryTimeoutId_ = null;
      if (this.isContextLost) {
        this.showReloadPrompt_();
        // Emit the error event directly so telemetry's sendErrorData_ fires (warn() only toasts).
        // We avoid errorManagerInstance.error() because it auto-opens a GitHub issue URL, which is
        // too invasive for a "please refresh" prompt triggered by a GPU/driver event.
        EventBus.getInstance().emit(
          EventBusEvent.error,
          new Error(`WebGL context lost (${this.lostDuringBoot_ ? 'startup' : 'runtime'}, last texture: ${this.startup_?.lastUpload ?? 'unknown'})`),
          'WebGLRenderer.onContextLost_'
        );
        errorManagerInstance.warn(t7e('errorMsgs.Rendering.contextLostRefresh'));
      }
    }, WebGLRenderer.CONTEXT_LOST_RECOVERY_TIMEOUT_MS);
  }

  private showReloadPrompt_(): void {
    // Outside the canvas stacking context so boot notifications cannot hide the recovery action.
    const root = document.body;

    if (root.querySelector('.kt-context-recovery')) {
      return;
    }
    const notice = document.createElement('div');
    const button = document.createElement('button');

    notice.className = 'kt-context-recovery';
    notice.setAttribute('role', 'alert');
    notice.textContent = t7e('errorMsgs.Rendering.contextLostRefresh');
    button.type = 'button';
    // With the high resolution Earth on, a plain reload already comes back with the low resolution maps. Try that first.
    if (this.lostDuringBoot_ && !this.startup_?.lowGraphics && !(isHighResEarthActive() && isHighResEarthFailureSaved())) {
      button.textContent = t7e('errorMsgs.Rendering.restartLowGraphics');
      button.addEventListener('click', () => {
        rememberLowGraphics(true);
        globalThis.location.assign(recoveryUrl());
      });
    } else {
      button.textContent = t7e('staleVersion.reload');
      button.addEventListener('click', () => globalThis.location.reload());
    }
    // Keep native button activation, but do not start application shortcuts behind a modal.
    for (const type of ['keydown', 'keypress', 'keyup']) {
      button.addEventListener(type, (event) => event.stopPropagation());
    }
    notice.appendChild(button);
    root.appendChild(notice);
  }

  private onContextRestore_() {
    if (this.contextLostRecoveryTimeoutId_ !== null) {
      window.clearTimeout(this.contextLostRecoveryTimeoutId_);
      this.contextLostRecoveryTimeoutId_ = null;
    }

    // The browser restores the context, but not the scene's programs and buffers.
    // Keep drawing paused when they are stale. Never discard an in-progress session automatically.
    const program = ServiceLocator.getDotsManager()?.programs?.dots?.program;

    if (this.lostDuringBoot_ || (program && !this.gl.isProgram(program))) {
      this.isContextLost = true;
      this.showReloadPrompt_();

      return;
    }

    errorManagerInstance.info(t7e('errorMsgs.Rendering.contextRestored'));
    document.querySelector('.kt-context-recovery')?.remove();
    this.resetGLState_();
    this.isContextLost = false;
    if (this.isResizePendingAfterContextRestore_) {
      this.isResizePendingAfterContextRestore_ = false;
      this.resizeCanvas();
    }
  }

  async glInit(): Promise<WebGL2RenderingContext> {
    // Ensure the canvas is available
    this.domElement = <HTMLCanvasElement>getEl('keeptrack-canvas');

    if (!this.domElement) {
      showFatalError({
        title: t7e('errorMsgs.Fatal.canvasMissingTitle'),
        description: t7e('errorMsgs.Fatal.canvasMissingDescription'),
        recommendations: [t7e('errorMsgs.Fatal.recDisableExtensions'), t7e('errorMsgs.Fatal.recManagedNetwork'), t7e('errorMsgs.Fatal.recDifferentBrowser')],
        technicalDetail: 'document.getElementById("keeptrack-canvas") returned null.',
      });
    }

    this.listenOnce_();

    // Later calls reuse the context and must not wait for anything.
    const isFirstCall = !this.gl;
    let webGpu = asWebGpu(this.gl) ? this.gl : null;

    if (isFirstCall && !isThisNode() && isWebGpuWanted(settingsManager.rendererBackend)) {
      webGpu = await createWebGpuContext(this.domElement, settingsManager.installDirectory, () => this.replaceCanvas_());
      if (webGpu?.isContextLost()) {
        this.replaceCanvas_();
        webGpu = null;
      }
    }
    if (webGpu && !isFirstCall) {
      await this.setUpContext_(webGpu);

      return webGpu;
    }
    if (webGpu) {
      try {
        await this.setUpContext_(webGpu);
        if (!webGpu.isContextLost()) {
          return webGpu;
        }
        // eslint-disable-next-line no-console
        console.warn('The WebGPU device was lost during the setup; using WebGL2');
      } catch (error) {
        // eslint-disable-next-line no-console
        console.warn('WebGPU could not be set up; using WebGL2', error);
      }
      // Nothing else uses the device yet, so the start can go on with WebGL2.
      rememberWebGpuFailed();
      asWebGpu(webGpu)?.device.destroy();
      this.forgetContextLoss_();
      this.replaceCanvas_();
      this.threeHost = null;
      this.isThreeTried_ = false;
    }
    const gl = isThisNode() ? (global.mocks.glMock as WebGL2RenderingContext) : this.createWebGl2_();

    if (!gl) {
      this.failWithoutWebGl2_('canvas.getContext("webgl2") returned null.');
    }
    // Low graphics would not help here: the browser gives a lost context when the graphics driver does not work at all.
    if (gl?.isContextLost?.()) {
      this.failWithoutWebGl2_('The WebGL 2 context was already lost when the browser returned it.');
    }
    try {
      await this.setUpContext_(gl!);
    } catch (error) {
      if (!gl?.isContextLost?.()) {
        throw error;
      }
    }
    // The setup can also end without an error: three.js reports its own failures as "no host".
    if (gl?.isContextLost?.()) {
      this.failWithoutWebGl2_('The WebGL 2 context was lost while KeepTrack set it up.');
    }

    return gl!;
  }

  private createWebGl2_(): WebGL2RenderingContext | null {
    return this.domElement.getContext('webgl2', {
      alpha: false,
      premultipliedAlpha: false,
      desynchronized: false, // Setting to true causes flickering on mobile devices
      // Avoid a multisampled back buffer and its per-frame resolve on phones.
      antialias: !settingsManager.isMobileModeEnabled,
      powerPreference: 'high-performance',
      // Screenshot/ScreenRecorder need post-frame canvas reads; profiles without
      // them (e.g. the companion embed) set false to skip the per-frame copy.
      preserveDrawingBuffer: settingsManager.isPreserveDrawingBuffer ?? true,
      stencil: false,
    });
  }

  /** One clear message instead of a black screen. No reload prompt may follow it. */
  private failWithoutWebGl2_(technicalDetail: string): void {
    this.forgetContextLoss_();
    this.listenToCanvas_(null);
    showFatalError({
      title: t7e('errorMsgs.Fatal.webgl2Title'),
      description: t7e('errorMsgs.Fatal.webgl2Description'),
      recommendations: [
        t7e('errorMsgs.Fatal.recUpdateBrowser'),
        t7e('errorMsgs.Fatal.recHardwareAcceleration'),
        t7e('errorMsgs.Fatal.recGraphicsDrivers'),
        t7e('errorMsgs.Fatal.recDifferentBrowser'),
        t7e('errorMsgs.Fatal.recManagedDevice'),
      ],
      technicalDetail,
    });
  }

  private async setUpContext_(gl: WebGL2RenderingContext): Promise<void> {
    this.listenToCanvas_(this.domElement);
    this.gl = gl;
    this.booting_ = true;
    if (!isThisNode()) {
      this.startup_ = new GraphicsStartup(gl, settingsManager);
    }

    this.resizeCanvas();

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    DepthManager.setupDepthBuffer(gl);
    this.updatePMatrix();

    this.postProcessingManager = new PostProcessingManager();
    this.postProcessingManager.init(gl);

    // Later calls keep the host, and do not try again after a failure.
    if (!this.isThreeTried_ && !isThisNode() && isThreeWanted(settingsManager.isThreeEnabled) && !hasGraphicsTrialFailed(THREE_TRIAL)) {
      this.isThreeTried_ = true;
      this.threeHost = await createThreeHost(gl, () => {
        this.threeHost = null;
        // Lines, orbits and labels made for three.js have no buffers of their own, so they are missing from now on. Only a
        // reload brings them back, and the engine then draws everything from the start.
        failGraphicsTrial(THREE_TRIAL);
        this.showReloadPrompt_();
      });
    }
  }

  /** For events that do not belong to one canvas */
  private listenOnce_(): void {
    if (this.isListening_) {
      return;
    }
    this.isListening_ = true;
    EventBus.getInstance().on(EventBusEvent.resize, () => {
      // Clear any existing resize timer
      clearTimeout(this.lastResizeTime);

      /*
       * Set a new timer to resize the canvas after 100 ms
       * This is to prevent multiple resize events from firing in quick succession
       * and causing performance issues
       */
      this.lastResizeTime = window.setTimeout(() => {
        this.resizeCanvas();
      }, 100);
    });
    EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
      this.booting_ = false;
    });
  }

  /** Follows the canvas in use, once. The loss of a canvas that was replaced must not stop the new one. */
  private listenToCanvas_(canvas: HTMLCanvasElement | null): void {
    if (canvas === this.watchedCanvas_) {
      return;
    }
    this.watchedCanvas_?.removeEventListener?.('webglcontextlost', this.contextLostListener_);
    this.watchedCanvas_?.removeEventListener?.('webglcontextrestored', this.contextRestoredListener_);
    this.watchedCanvas_ = canvas;
    canvas?.addEventListener?.('webglcontextlost', this.contextLostListener_);
    canvas?.addEventListener?.('webglcontextrestored', this.contextRestoredListener_);
  }

  private forgetContextLoss_(): void {
    if (this.contextLostRecoveryTimeoutId_ !== null) {
      window.clearTimeout(this.contextLostRecoveryTimeoutId_);
      this.contextLostRecoveryTimeoutId_ = null;
    }
    document.querySelector('.kt-context-recovery')?.remove();
    this.isContextLost = false;
  }

  /** A canvas that has given out a WebGPU context never gives out a WebGL2 one. */
  private replaceCanvas_(): void {
    const canvas = this.domElement.cloneNode(false) as HTMLCanvasElement;

    this.listenToCanvas_(null);
    this.domElement.replaceWith(canvas);
    this.domElement = canvas;
  }

  // biome-ignore lint/suspicious/useAwait: public boot API returns a Promise; async keeps sync setup throws (ServiceLocator, plugin lookups) surfacing as rejections to awaiting callers
  async init(settings: EngineSettings): Promise<void> {
    this.settings_ = settings;

    ServiceLocator.getHoverManager()?.init();
    this.startWithOrbits();

    // Reinitialize the canvas on mobile rotation
    window.addEventListener('orientationchange', () => {
      this.isRotationEvent_ = true;
    });

    ServiceLocator.getScene().earth.init();
  }

  /**
   * Calculates and displays the orbits and labels of satellites above the current camera view.
   * This method is only called when camera type is astronomy or planetarium,
   * or when watchlist satellites are in view.
   *
   * @remarks
   * - If the scene is not yet redrawn with a new camera, the method sets a flag to draw the orbits above once the scene is redrawn.
   * - If the satellite label mode is off or the camera type is not planetarium and there are no satellites in the watchlist in view,
   *   the method clears the satellite mini boxes and returns.
   * - If the current sensor's latitude is null, the method returns.
   * - If the minimum time between satellite labels has not elapsed since the last label update, the method returns.
   * - The method clears the in-view orbits and initializes a counter for the labels.
   * - The method retrieves the DOM element for the satellite mini boxes.
   * - If the camera type is planetarium, the method iterates over the orbital satellites in the catalog and adds their orbits and labels.
   * - If the camera type is not planetarium, the method iterates over the satellites in the watchlist and adds their labels.
   * - The method updates the flag indicating that the satellite mini boxes are in use and records the current time as the last label update time.
   * - If the camera type is not astronomy, planetarium, or there are no satellites in the watchlist in view, the method resets the sensor position and the flag to draw orbits
   *   above.
   * - If the satellite label mode is off or the camera type is not planetarium and there are no satellites in the watchlist in view,
   *   the method clears the satellite mini boxes and returns.
   */
  // eslint-disable-next-line max-statements
  orbitsAbove() {
    const timeManagerInstance = ServiceLocator.getTimeManager();
    const sensorManagerInstance = ServiceLocator.getSensorManager();
    const watchedObjects = FeatureProviders.watchedObjects;
    const cameraType = ServiceLocator.getMainCamera().cameraType;
    const labelMode = settingsManager.satLabelMode;
    const hasWatchlistSats = (watchedObjects?.entries.length ?? 0) > 0;

    const shouldEnter =
      cameraType === CameraType.ASTRONOMY ||
      cameraType === CameraType.PLANETARIUM ||
      cameraType === CameraType.FLAT_MAP ||
      watchedObjects?.hasAnyInView() ||
      (labelMode !== SatLabelMode.OFF && hasWatchlistSats);

    if (!shouldEnter) {
      this.sensorPos = null;
      this.isDrawOrbitsAbove = false;
      ServiceLocator.getSatLabelManager()?.updateLabels([], []);

      return;
    }

    // Calculate sensor position (not needed for FLAT_MAP or ALL label mode)
    if (cameraType === CameraType.FLAT_MAP || labelMode === SatLabelMode.ALL) {
      this.sensorPos = null;
    } else {
      // Catch race condition where sensor has been reset but camera hasn't been updated
      try {
        this.sensorPos = sensorManagerInstance.calculateSensorPos(timeManagerInstance.simulationTimeObj, sensorManagerInstance.currentSensors);
      } catch {
        errorManagerInstance.debug('Sensor not found, clearing orbits above!');
        this.sensorPos = null;
        ServiceLocator.getOrbitManager().clearInViewOrbit();
        ServiceLocator.getSatLabelManager()?.updateLabels([], []);

        return;
      }
    }

    if (!this.isDrawOrbitsAbove) {
      /*
       * Don't do this until the scene is redrawn with a new camera or thousands of satellites will
       * appear to be in the field of view
       */
      this.isDrawOrbitsAbove = true;

      return;
    }

    // Check if labels should be cleared
    // FOV_ONLY is NOT cleared here — the inner FOV_ONLY code path checks inViewData
    // directly and naturally produces an empty set when nothing is in view.
    const shouldClearLabels =
      labelMode === SatLabelMode.OFF ||
      (cameraType !== CameraType.PLANETARIUM &&
        cameraType !== CameraType.FLAT_MAP &&
        labelMode !== SatLabelMode.ALL &&
        labelMode !== SatLabelMode.FOV_ONLY &&
        !watchedObjects?.hasAnyInView());

    if (shouldClearLabels) {
      ServiceLocator.getSatLabelManager()?.updateLabels([], []);

      return;
    }

    // Sensor lat check — skip for FLAT_MAP and ALL label mode (no sensor needed)
    if (cameraType !== CameraType.FLAT_MAP && labelMode !== SatLabelMode.ALL && sensorManagerInstance?.currentSensors[0]?.lat === null) {
      return;
    }

    // Rate limiting
    if (timeManagerInstance.realTime - this.satLabelModeLastTime_ < settingsManager.minTimeBetweenSatLabels) {
      return;
    }

    const orbitManagerInstance = ServiceLocator.getOrbitManager();

    orbitManagerInstance.clearInViewOrbit();

    const visibleSatIds: number[] = [];
    const labelTexts: string[] = [];
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const colorData = ServiceLocator.getColorSchemeManager().colorData;

    // Skip FOV check for PLANETARIUM, FLAT_MAP, or ALL label mode
    const skipFovCheck = cameraType === CameraType.PLANETARIUM || cameraType === CameraType.FLAT_MAP || labelMode === SatLabelMode.ALL;

    if (skipFovCheck) {
      watchedObjects?.entries.forEach(({ id }) => {
        if (visibleSatIds.length >= settingsManager.maxLabels) {
          return;
        }
        // Hide label when dot is fully transparent (filter, FOV fade, etc.)
        if (colorData.length > id * 4 + 3 && colorData[id * 4 + 3] <= 0) {
          return;
        }
        const obj = catalogManagerInstance.getObject(id, GetSatType.POSITION_ONLY);

        if (!obj?.isSatellite()) {
          return;
        }
        const sat = <Satellite>obj;

        visibleSatIds.push(id);
        labelTexts.push(sat.source === CatalogSource.VIMPEL ? `JSC${sat.altId}` : sat.sccNum);
      });
    } else {
      // FOV_ONLY: check inViewData
      const dotsManagerInstance = ServiceLocator.getDotsManager();

      if (!dotsManagerInstance.inViewData) {
        return;
      }

      watchedObjects?.entries.forEach(({ id }) => {
        const obj = catalogManagerInstance.getObject(id, GetSatType.POSITION_ONLY) as Satellite;

        if (dotsManagerInstance.inViewData[id] === 0) {
          return;
        }
        // Hide label when dot is fully transparent (filter, FOV fade, etc.)
        if (colorData.length > id * 4 + 3 && colorData[id * 4 + 3] <= 0) {
          return;
        }
        const satScreenPositionArray = this.getScreenCoords(obj);

        if (satScreenPositionArray.error) {
          return;
        }
        if (typeof satScreenPositionArray.x === 'undefined' || typeof satScreenPositionArray.y === 'undefined') {
          return;
        }
        if (satScreenPositionArray.x > window.innerWidth || satScreenPositionArray.y > window.innerHeight) {
          return;
        }

        // Draw Orbits
        if (!settingsManager.isShowSatNameNotOrbit) {
          orbitManagerInstance.addInViewOrbit(id);
        }

        visibleSatIds.push(id);
        labelTexts.push(obj.source === CatalogSource.VIMPEL ? `JSC${obj.altId}` : obj.sccNum);
      });
    }

    // Update GPU label manager with visible satellite data
    ServiceLocator.getSatLabelManager()?.updateLabels(visibleSatIds, labelTexts);

    this.satLabelModeLastTime_ = timeManagerInstance.realTime;
  }

  private static isOnScreen_(pos: { x: number; y: number; z: number }, isFlatMap: boolean): boolean {
    const isInsideViewport = pos.x >= 0 && pos.y >= 0;

    return isFlatMap ? isInsideViewport : isInsideViewport && pos.z >= 0 && pos.z <= 1;
  }

  private static getGroundPosition_(obj: BaseObject): TemeVec3 | null {
    const { lat, lon, alt } = obj as unknown as { lat?: number; lon?: number; alt?: number };

    if (typeof lat !== 'number' || typeof lon !== 'number') {
      return null;
    }

    return llaDegToEciWgs84(lat, lon, alt ?? 0, ServiceLocator.getTimeManager().gmst);
  }

  getScreenCoords(obj: BaseObject): {
    x: number;
    y: number;
    z: number;
    error: boolean;
  } {
    const mainCamera = ServiceLocator.getMainCamera();

    const pMatrix = mainCamera.projectionMatrix;
    const camMatrix = mainCamera.matrixWorldInverse;
    const screenPos = { x: 0, y: 0, z: 0, error: false };

    try {
      const objWithPos = obj as unknown as { position: TemeVec3 };
      // Sensors and other ground objects that the cruncher never positioned only know their geodetic location
      const pos = objWithPos.position ?? WebGLRenderer.getGroundPosition_(obj);

      if (!pos) {
        throw new Error(`No Position for Sat ${obj.id}`);
      }

      // We need to account for Scene.getInstance().worldShift and modify x, y, z accordingly
      // Work on local copies: writing the shift back into obj.position corrupts catalog objects
      // (it accumulates every call whenever worldShift is non-zero).
      // The flat-map shaders do not apply it
      const isFlatMap = mainCamera.cameraType === CameraType.FLAT_MAP;
      const worldShift = isFlatMap ? [0, 0, 0] : Scene.getInstance().worldShift;
      let px = (pos.x as number) + worldShift[0];
      let py = (pos.y as number) + worldShift[1];
      let pz = (pos.z as number) + worldShift[2];

      // In flat map mode, convert ECI to flat map coordinates (must match the shader)
      if (isFlatMap) {
        const eciDist = Math.sqrt(px * px + py * py + pz * pz);

        if (eciDist > 1e7) {
          screenPos.error = true;

          return screenPos;
        }
        [px, py, pz] = eciToFlatMapPosition(px, py, pz, ServiceLocator.getTimeManager().gmst, RADIUS_OF_EARTH, mainCamera.flatMapPanX);
      }

      const posVec4 = <[number, number, number, number]>vec4.fromValues(px, py, pz, 1);

      vec4.transformMat4(posVec4, posVec4, camMatrix);
      vec4.transformMat4(posVec4, posVec4, pMatrix);

      screenPos.x = posVec4[0] / posVec4[3];
      screenPos.y = posVec4[1] / posVec4[3];
      screenPos.z = posVec4[2] / posVec4[3];

      screenPos.x = (screenPos.x + 1) * 0.5 * window.innerWidth;
      screenPos.y = (-screenPos.y + 1) * 0.5 * window.innerHeight;

      // In flat map (ortho) mode the z check is meaningless: the ortho projection maps
      // the tiny positive z (altitude above the map plane) to a slightly negative NDC z,
      // which would always fail the z >= 0 test meant for perspective projections.
      screenPos.error = !WebGLRenderer.isOnScreen_(screenPos, isFlatMap);
    } catch {
      screenPos.error = true;
    }

    return screenPos;
  }

  resizeCanvas(isForcedResize = false) {
    const gl = this.gl;

    if (this.deferResizeIfContextLost_()) {
      return;
    }

    if (!gl.canvas) {
      // We lost the canvas - try to get it again
      this.glInit();

      return;
    }

    const { vw, vh } = WebGLRenderer.getCanvasInfo();

    /*
     * A hidden container (display:none, e.g. a parked embed iframe) reports 0 x 0. Keep the last good
     * size instead of collapsing the canvas, which nothing would grow back once it is shown again.
     */
    if (vw <= 0 || vh <= 0) {
      return;
    }
    /*
     * Backing-store scale (settingsManager.canvasPixelRatio): 1 = historical
     * CSS-pixel rendering; 0 = auto min(devicePixelRatio, 2); >1 used as-is
     * (clamped to 3). High-DPR phones render at native resolution instead of
     * upscaling a 1/2–1/3 size buffer. CSS size is pinned so layout never moves.
     */
    const ratio = Math.min(WebGLRenderer.getBackingScale_(), (this.startup_?.maxBufferSize ?? Infinity) / Math.max(1, vw, vh));
    const bw = Math.round(vw * ratio);
    const bh = Math.round(vh * ratio);

    if (!this.applyCanvasSize_(isForcedResize, vw, vh, bw, bh, ratio)) {
      return;
    }

    gl.viewport(0, 0, this.domElement.width, this.domElement.height);
    this.updatePMatrix();
    this.isPostProcessingResizeNeeded = true;

    this.resizeDependentResources_();
  }

  /** Skip GPU resource (re)creation while the WebGL context is lost; replay once it's restored. */
  private deferResizeIfContextLost_(): boolean {
    if (this.isContextLost || this.gl?.isContextLost?.()) {
      this.isResizePendingAfterContextRestore_ = true;

      return true;
    }

    return false;
  }

  /** Returns false when the resize must be abandoned (mobile keyboard). */
  private applyCanvasSize_(isForcedResize: boolean, vw: number, vh: number, bw: number, bh: number, ratio: number): boolean {
    // If taking a screenshot then resize no matter what to get high resolution
    if (!isForcedResize && (this.gl.canvas.width !== bw || this.gl.canvas.height !== bh)) {
      return this.resizeToContainer_(vw, vh, bw, bh, ratio);
    }
    if (isForcedResize) {
      this.resizeToHiRes_(vw, vh);
    }

    return true;
  }

  /** Backing-store scale from settingsManager.canvasPixelRatio (see resizeCanvas). */
  private static getBackingScale_(): number {
    const configuredRatio = settingsManager.canvasPixelRatio ?? 1;

    return configuredRatio === 0 ? Math.min(window.devicePixelRatio || 1, 2) : Math.min(Math.max(configuredRatio, 1), 3);
  }

  /**
   * Resize the canvas to the container when auto resize is on. Returns false when the change
   * looks like a mobile keyboard and the whole resize must be abandoned.
   */
  private resizeToContainer_(vw: number, vh: number, bw: number, bh: number, ratio: number): boolean {
    // If not autoresizing then don't do anything to the canvas
    if (!settingsManager.isAutoResizeCanvas) {
      return true;
    }

    /*
     * If this is a cellphone avoid the keyboard forcing resizes but
     * always resize on rotation
     */
    const oldWidth = this.domElement.width;
    const oldHeight = this.domElement.height;
    /*
     * Changes more than 35% of height but not due to rotation are likely the keyboard! Ignore them
     * but make sure we have set this at least once to trigger
     */
    const isKeyboardOut = Math.abs((bw - oldWidth) / oldWidth) < 0.35 && Math.abs((bh - oldHeight) / oldHeight) > 0.35;

    if (!settingsManager.isMobileModeEnabled || !isKeyboardOut || this.isRotationEvent_ || !ServiceLocator.getMainCamera().projectionMatrix) {
      this.setCanvasSize(bh, bw);
      if (ratio !== 1) {
        this.domElement.style.width = `${vw}px`;
        this.domElement.style.height = `${vh}px`;
      }
      this.isRotationEvent_ = false;

      return true;
    }

    // No Canvas Change
    return false;
  }

  private resizeToHiRes_(vw: number, vh: number): void {
    if (!settingsManager.hiResHeight || !settingsManager.hiResWidth) {
      settingsManager.hiResHeight = vh;
      settingsManager.hiResWidth = vw;
    }
    this.setCanvasSize(settingsManager.hiResHeight, settingsManager.hiResWidth);
  }

  private resizeDependentResources_(): void {
    // Resize the GPU picker framebuffer to match the new canvas size. Wrap in try/catch
    // so a transient GL failure (observed during driver hiccups) only defers the resize
    // until context restore instead of aborting the rest of the resize path.
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    if (dotsManagerInstance.isReady) {
      try {
        dotsManagerInstance.resizePickingFramebuffer();
      } catch (error) {
        errorManagerInstance.warn(t7e('errorMsgs.Rendering.pickingResizeFailed').replace('{error}', error instanceof Error ? error.message : String(error)));
        this.isResizePendingAfterContextRestore_ = true;
      }
    }

    /*
     * Reallocate the godrays FBO attachments at the new drawing-buffer size. This
     * used to be a FULL godrays re-init (geometry + shader recompile) on every
     * resize — expensive, and a single transient failure (GL hiccup mid-resize,
     * common on mobile during boot when the viewport settles repeatedly) nulled
     * godrays permanently and corrupted the whole background pass. resize() only
     * touches the texture/renderbuffer storage; there is nothing to recompile.
     */
    const scene = ServiceLocator.getScene();

    try {
      scene.godrays?.resize();
    } catch (error) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.godraysResizeFailed').replace('{error}', error instanceof Error ? error.message : String(error)));
    }

    // The scenery target's attachments follow the drawing-buffer size too (it also re-checks on every frame it starts).
    try {
      scene.sceneryTarget?.resize();
    } catch {
      // A failed reallocation leaves the target unallocated; the next frame retries or falls back to the plain path.
    }
  }

  /**
   * Update the primary selected satellite
   */
  private updatePrimarySatellite_() {
    const sceneInstance = Scene.getInstance();
    const primaryId = FocusTarget.getInstance().primaryId;

    if (primaryId !== -1) {
      const timeManagerInstance = ServiceLocator.getTimeManager();
      const primarySat = ServiceLocator.getCatalogManager().getObject(primaryId, GetSatType.POSITION_ONLY) as Satellite | MissileObject;
      // Use the RENDERED dot position (ground rotation applied), not the raw stored
      // positionData. For a low-altitude missile the two differ by the shader's
      // (currentGmst - cruncherGmst) rotation; following the raw value centered the
      // camera off the dot during boost and snapped back once the missile climbed
      // past the ground-rotation radius. getRenderedPositionArray is a no-op above
      // that radius, so satellites are unaffected.
      const renderedPos = ServiceLocator.getDotsManager().getRenderedPositionArray(primaryId);
      const satelliteOffset = renderedPos.map((coord) => -coord);

      // Keep the followed object's .position on the rendered dot so snapToSat aims
      // the camera where the pixels are (POSITION_ONLY seeded it with the raw value).
      if (primarySat.isMissile()) {
        primarySat.position = { x: renderedPos[0] as Kilometers, y: renderedPos[1] as Kilometers, z: renderedPos[2] as Kilometers };
      }

      // Route through the base+resolve path (NOT a raw worldShift write): the
      // mesh position baked below must use the resolved shift, which is [0,0,0]
      // when the main camera is in a 2D mode with a world-shift override
      sceneInstance.setWorldShiftBase(satelliteOffset as [number, number, number]);

      this.meshManager.update(timeManagerInstance.selectedDate, primarySat as Satellite);
      ServiceLocator.getMainCamera().snapToSat(primarySat, timeManagerInstance.simulationTimeObj);
      if (primarySat.isMissile()) {
        ServiceLocator.getOrbitManager().setSelectOrbit(primarySat.id);
      }

      /*
       * NOTE: the old alignOrbitSelectedObject whole-buffer shift (a GPU readback
       * plus CPU rewrite per frame) is gone: orbit buffers are anchor-relative and
       * OrbitManager.writePathToGpu_ patches the head vertex onto the rendered dot
       * every frame, so the line inherently matches the dot in every camera mode.
       */

      sceneInstance.searchBox.update(primarySat, timeManagerInstance.selectedDate);

      sceneInstance.primaryCovBubble.update(primarySat);
    } else {
      sceneInstance.searchBox.update(null);

      // Update mesh for deep-space satellite when centered (no satellite selected)
      const deepSpaceSat = sceneInstance.centeredProbe;

      if (deepSpaceSat) {
        // Re-anchor the frame's world shift to the probe BEFORE baking the mesh
        // matrix (same contract as the selected-satellite path above). Scene.update
        // computes the shift before the probe's position steps, and that position
        // only steps once per second (celestial-body 1000 ms reuse gate) by ~40 km
        // (Earth's orbital motion dominates the relative rate), so baking against
        // the stale shift left the mesh ~40 km off-origin for one frame per step -
        // a 1 Hz blink at close zoom.
        // Not while a flight leaves the probe: the base is then the destination, and the held shift is already fresh.
        if (!sceneInstance.isHeldOnPreviousBody) {
          sceneInstance.setWorldShiftBase([-deepSpaceSat.position[0], -deepSpaceSat.position[1], -deepSpaceSat.position[2]]);
        }
        this.meshManager.updateForBody(deepSpaceSat.position, deepSpaceSat.getModelName());
      }
    }
  }

  private updateSecondarySatellite_() {
    const secondaryId = FocusTarget.getInstance().secondaryId;

    if (secondaryId === -1) {
      return;
    }

    // Fetch with POSITION_ONLY so the position is current (same as primary)
    const secondarySat = ServiceLocator.getCatalogManager().getObject(secondaryId, GetSatType.POSITION_ONLY);

    if (!secondarySat) {
      return;
    }

    ServiceLocator.getScene().secondaryCovBubble.update(secondarySat);
  }

  setCanvasSize(height: number, width: number) {
    this.domElement.width = width;
    this.domElement.height = height;
  }

  setCursor(cursor: 'default' | 'pointer' | 'grab' | 'grabbing') {
    this.domElement.style.cursor = cursor;
  }

  // biome-ignore lint/suspicious/useAwait: fire-and-forget from init(); async keeps sync throws in group/color setup as rejections rather than propagating into the caller
  async startWithOrbits(): Promise<void> {
    if (this.settings_.startWithOrbitsDisplayed) {
      const groupsManagerInstance = ServiceLocator.getGroupsManager();
      const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();

      // All Orbits
      groupsManagerInstance.groupList.debris = groupsManagerInstance.createGroup(GroupType.ALL, '', 'AllSats');
      groupsManagerInstance.selectGroup(groupsManagerInstance.groupList.debris);
      colorSchemeManagerInstance.calculateColorBuffers(true); // force color recalc
      groupsManagerInstance.groupList.debris.updateOrbits();
      this.settings_.isOrbitOverlayVisible = true;
    }
  }

  update(): void {
    this.validateProjectionMatrix_();
    const timeManagerInstance = ServiceLocator.getTimeManager();
    const profiler = FrameProfiler.getInstance();

    profiler.beginCpu(CpuStage.primarySat);
    this.updatePrimarySatellite_();
    profiler.endCpu(CpuStage.primarySat);
    this.updateSecondarySatellite_();
    profiler.beginCpu(CpuStage.camera);
    ServiceLocator.getMainCamera().update(this.dt);
    profiler.endCpu(CpuStage.camera);
    // Update secondary viewports (rects + camera state) before the projection
    // rebuild so the main camera's viewport-aware aspect ratio is current
    ViewportManager.getInstance().update(this.dt);
    // Rebuild projection matrix after camera update so FOV lerps are reflected immediately
    this.updatePMatrix();

    profiler.beginCpu(CpuStage.sceneUpdate);
    ServiceLocator.getScene().update(timeManagerInstance.simulationTimeObj);
    profiler.endCpu(CpuStage.sceneUpdate);

    profiler.beginCpu(CpuStage.orbitsAbove);
    this.orbitsAbove(); // this.sensorPos is set here for the Camera Manager
    profiler.endCpu(CpuStage.orbitsAbove);

    EventBus.getInstance().emit(EventBusEvent.updateLoop);
  }

  getCurrentViewport(target = vec4.create()): vec4 {
    const gl = this.gl;

    vec4.set(target, 0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);

    return target;
  }

  getDrawingBufferSize(target = vec2.create()): vec2 {
    const gl = this.gl;

    vec2.set(target, gl.drawingBufferWidth, gl.drawingBufferHeight);

    return target;
  }

  getPixelRatio(): number {
    return window.devicePixelRatio;
  }

  getActiveMipmapLevel(): number {
    const gl = this.gl;
    const activeTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const activeTextureLevel = gl.getTexParameter(activeTexture, gl.TEXTURE_MAX_LEVEL);

    return activeTextureLevel;
  }

  getContext(): WebGL2RenderingContext {
    return this.gl;
  }

  private validateProjectionMatrix_() {
    // No valid projection matrix is possible while the context is lost; suppress checks/retries
    // until the restore handler replays resizeCanvas and rebuilds the matrix.
    if (this.isContextLost || this.gl?.isContextLost?.()) {
      return;
    }

    const mainCamera = ServiceLocator.getMainCamera();
    const projectionMatrix = mainCamera.projectionMatrix;

    if (!projectionMatrix) {
      errorManagerInstance.log('projectionMatrix is undefined - retrying');
      this.updatePMatrix();

      return;
    }

    for (let i = 0; i < 16; i++) {
      if (isNaN(projectionMatrix[i])) {
        const fov = mainCamera.fov;
        const aspect = this.gl ? this.gl.drawingBufferWidth / this.gl.drawingBufferHeight : 'no-gl';
        const cameraType = mainCamera.cameraType;

        errorManagerInstance.log(
          `projectionMatrix[${i}] is NaN - fov=${fov}, aspect=${aspect}, cameraType=${cameraType}, ` +
            `matrix=[${Array.from(projectionMatrix)
              .map((v) => (isNaN(v) ? 'NaN' : v.toFixed(4)))
              .join(', ')}]`
        );
        this.updatePMatrix();

        return;
      }
    }

    for (let i = 0; i < 16; i++) {
      if (projectionMatrix[i] !== 0) {
        break;
      }
      if (i === 15) {
        errorManagerInstance.log('projectionMatrix is all zeros - retrying');
        this.updatePMatrix();
      }
    }
  }
}
