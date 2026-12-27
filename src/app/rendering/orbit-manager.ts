import { OemSatellite } from '@app/app/objects/oem-satellite';
import { ModelResolver } from '@app/app/rendering/mesh/model-resolver';
import { getAppThreads } from '@app/app/threads/app-threads';
import { OrbitCruncherThreadManager, OrbitEclipseParams } from '@app/app/threads/orbit-cruncher-thread-manager';
import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { TranslationKey, t7e } from '@app/engine/locales/keys';
import { MissileObject } from '@app/engine/objects/MissileObject';
import type { LinePath } from '@app/engine/rendering/line-manager/line';
import type { LineLayer } from '@app/engine/rendering/three/line-layer';
import { getLineLayer } from '@app/engine/rendering/three/lines';
import { SettingsManager } from '@app/settings/settings';
import { OrbitDrawTypes } from '@app/webworker/orbit-cruncher-messages';
import { BaseObject, Degrees, Kilometers, Satellite, Sun } from '@ootk/src/main';
import { mat4, type vec4 } from 'gl-matrix';
import { Camera } from '../../engine/camera/camera';
import { GetSatType } from '../../engine/core/interfaces';
import { ServiceLocator } from '../../engine/core/service-locator';
import { EventBus } from '../../engine/events/event-bus';
import { EventBusEvent } from '../../engine/events/event-bus-events';
import { rotateEcefToEciZ } from '../../engine/math/orbit-anchor-math';
import { KeyboardComponent } from '../../engine/plugins/components/keyboard/keyboard-component';
import { ColorSchemeManager } from '../../engine/rendering/color-scheme-manager';
import { LineManager } from '../../engine/rendering/line-manager';
import { CounterStage, FrameProfiler } from '../../engine/utils/frame-profiler';
import { HoverManager } from '../ui/hover-manager';

export class OrbitManager {
  /** Element sets larger than this skip the eager per-object orbit build (see changeOrbitBuffersFor). */
  static readonly BULK_ORBIT_THRESHOLD = 32;
  private currentHoverId_ = -1;
  private currentInView_ = <number[]>[];
  private currentSelectId_ = -1;
  readonly glBuffers_ = <WebGLBuffer[]>[];
  private gl_: WebGL2RenderingContext;
  private hoverOrbitBuf_: WebGLBuffer;
  inProgress_ = <boolean[]>[];
  private isInitialized_ = false;
  private lineManagerInstance_: LineManager;
  private secondaryOrbitBuf_: WebGLBuffer;
  private secondarySelectId_ = -1;
  private selectOrbitBuf_: WebGLBuffer;
  private updateAllThrottle_ = 0;
  orbitCache = new Map<number, Float32Array>();

  /**
   * CPU-side mirror of each variable-length GL buffer's byte size, so we can decide
   * between bufferData (realloc) and bufferSubData without calling
   * gl.getBufferParameter(BUFFER_SIZE) - a synchronous query that stalls the CPU/GPU
   * pipeline. Querying it once per missile per frame (2500+) costs ~100ms/frame.
   */
  private readonly bufferByteSizes_ = new Map<number, number>();

  /**
   * The last orbit-path array reference uploaded to each object's GL buffer. The
   * missile/OEM paths are stable cached references (see MissileObject.getOrbitPath)
   * that only change ~1 Hz as the track advances, so an unchanged reference means the
   * GPU buffer is already correct and the whole upload can be skipped.
   */
  private readonly lastUploadedPath_ = new Map<number, Float32Array>();

  /**
   * Float64 anchor of each object's orbit buffer, in the buffer's frame (ECEF
   * when the path is Earth-fixed, ECI otherwise). Orbit buffers store vertices
   * RELATIVE to this anchor - the subtraction happens in float64 BEFORE the
   * float32 GL buffer write, so full orbital magnitudes (~42164 km at GEO,
   * where one float32 ULP is ~4 m) never touch float32. Absolute float32
   * buffers re-rolled that ~4 m rounding every constant-redraw frame, which
   * made zoomed-in ECF orbit and missile lines visibly shiver. The anchor is
   * re-added per frame in writePathToGpu_ via float64-computed uniforms.
   */
  private readonly orbitAnchors_ = new Map<number, [number, number, number]>();

  /** The points of each orbit for three.js, relative to {@link orbitAnchors_} */
  private readonly paths_ = new Map<number, LinePath>();
  /** Not null while three.js draws the orbits of this frame */
  private layer_: LineLayer | null = null;

  private static readonly zeroAnchor_: [number, number, number] = [0, 0, 0];

  /**
   * Per-object overrides for the in-view orbit line color. Objects without an
   * entry keep the global settingsManager.orbitInViewColor. Used by the pro
   * watchlist to draw each list's in-view orbits in that list's color.
   */
  private readonly inViewOrbitColorOverrides_ = new Map<number, [number, number, number, number]>();

  /** Sets (or clears, when null) the in-view orbit line color for one object. */
  setInViewOrbitColor(satId: number, color: [number, number, number, number] | null): void {
    if (color) {
      this.inViewOrbitColorOverrides_.set(satId, color);
    } else {
      this.inViewOrbitColorOverrides_.delete(satId);
    }
  }

  /** Removes every per-object in-view orbit color override. */
  clearInViewOrbitColors(): void {
    this.inViewOrbitColorOverrides_.clear();
  }

  /** Takes new points of an orbit, relative to its anchor. The array may be the same one with new contents. */
  setOrbitPoints(satId: number, points: Float32Array): void {
    const path = this.paths_.get(satId);

    if (path) {
      path.points = points;
      path.version++;
    } else {
      this.paths_.set(satId, { points, version: 0 });
    }
    if (!getLineLayer()) {
      const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;

      gl.bindBuffer(gl.ARRAY_BUFFER, this.getGlBuffer(satId) ?? null);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
    }
  }

  /** Stores the float64 anchor for an object's (anchor-relative) orbit buffer. */
  setOrbitAnchor(satId: number, anchor: [number, number, number]): void {
    this.orbitAnchors_.set(satId, anchor);
  }

  /**
   * Eclipse inputs reused for every orbit request. With constant selected-sat
   * redraw a request goes out nearly every frame, so the Sun vector is only
   * recomputed when sim time has moved more than {@link SUN_REFRESH_MS_} (the
   * Sun moves ~0.04 deg per 5 min, far below what the dimmed arc can show).
   */
  private readonly eclipseParams_: OrbitEclipseParams = { sunEci: [0, 0, 0], isDrawOrbitEclipse: false, orbitEclipseAlpha: 1 };
  private sunEciTimeMs_ = Number.NaN;
  private static readonly SUN_REFRESH_MS_ = 5 * 60 * 1000;

  private getEclipseParams_(simTimeMs: number): OrbitEclipseParams | undefined {
    // A non-finite sim time (mocked clocks, a bad URL date) must never take orbit
    // lines down with it: astronomy-engine throws on an invalid Date. Draw undimmed.
    if (!settingsManager.isDrawOrbitEclipse || !Number.isFinite(simTimeMs)) {
      return undefined;
    }
    const params = this.eclipseParams_;

    if (!(Math.abs(simTimeMs - this.sunEciTimeMs_) <= OrbitManager.SUN_REFRESH_MS_)) {
      let sun: { x: number; y: number; z: number };

      try {
        sun = Sun.eci(new Date(simTimeMs));
      } catch {
        // The dimmed arc is a cue; an orbit request must never fail because of it.
        return undefined;
      }

      params.sunEci[0] = sun.x;
      params.sunEci[1] = sun.y;
      params.sunEci[2] = sun.z;
      this.sunEciTimeMs_ = simTimeMs;
    }
    params.isDrawOrbitEclipse = true;
    params.orbitEclipseAlpha = settingsManager.orbitEclipseAlpha;

    return params;
  }

  /** Re-request the active orbits after an eclipse setting change. */
  orbitEclipseSettingChanged(): void {
    this.reRequestActiveOrbits_();
  }

  /** Push a changed orbitFadeFactor to the orbit cruncher and redraw the visible orbits. */
  orbitFadeSettingChanged(): void {
    this.orbitThreadMgr.sendSettingsUpdate(settingsManager.numberOfEcfOrbitsToDraw, settingsManager.orbitFadeFactor);
    this.reRequestActiveOrbits_();
  }

  /**
   * Tell the orbit worker how many ECF orbits to draw (it keeps its own copy of the count). Throws RangeError unless
   * `count` is a whole number of at least 0.
   */
  setEcfOrbitCount(count: number): void {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`setEcfOrbitCount: count must be a whole number >= 0, got ${String(count)}`);
    }
    this.orbitThreadMgr.sendSettingsUpdate(count);
  }

  orbitThreadMgr = new OrbitCruncherThreadManager(getAppThreads());
  playNextSatellite = null;
  tempTransColor: [number, number, number, number] = [0, 0, 0, 0];

  /**
   * Resets the orbit manager for a catalog swap.
   * Resizes GL buffers to match the new catalog, clears caches,
   * and re-sends INIT to the orbit cruncher worker with updated TLE data.
   */
  resetForCatalogSwap(): void {
    const catalogManager = ServiceLocator.getCatalogManager();
    const gl = this.gl_;
    const newSize = catalogManager.missileSats;

    // Delete excess GL buffers if new catalog is smaller
    while (this.glBuffers_.length > newSize) {
      const buf = this.glBuffers_.pop();

      if (buf) {
        gl.deleteBuffer(buf);
      }
    }

    // Grow the slot table only; buffers for the new ids are allocated when first used
    if (this.glBuffers_.length < newSize) {
      this.glBuffers_.length = OrbitManager.slotCount_(newSize);
    }

    // Clear state
    this.inProgress_ = [];
    this.orbitCache.clear();
    this.bufferByteSizes_.clear();
    this.lastUploadedPath_.clear();
    this.orbitAnchors_.clear();
    this.paths_.clear();
    this.inViewOrbitColorOverrides_.clear();
    this.currentInView_ = [];
    this.currentSelectId_ = -1;
    this.secondarySelectId_ = -1;

    // Re-send object data to the orbit cruncher worker
    const objDataString = OrbitManager.getObjDataString(catalogManager.objectCache);

    this.orbitThreadMgr.sendInit(objDataString, settingsManager.orbitSegments, settingsManager.orbitFadeFactor);
  }

  addInViewOrbit(satId: number): void {
    for (const inViewSatId of this.currentInView_) {
      if (satId === inViewSatId) {
        return;
      }
    }
    this.currentInView_.push(satId);
    this.updateOrbitBuffer(satId);
  }

  clearHoverOrbit(): void {
    this.currentHoverId_ = -1;
    if (!settingsManager.isDrawOrbits || getLineLayer()) {
      return;
    }

    const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.hoverOrbitBuf_);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array((settingsManager.orbitSegments + 1) * 4), gl.DYNAMIC_DRAW);
  }

  clearInViewOrbit(): void {
    if (this.currentInView_.length === 0) {
      return;
    }
    this.currentInView_ = [];
  }

  clearSelectOrbit(isSecondary = false): void {
    const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;

    if (isSecondary) {
      this.secondarySelectId_ = -1;
      if (!this.secondaryOrbitBuf_ || getLineLayer()) {
        return;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.secondaryOrbitBuf_);
    } else {
      this.currentSelectId_ = -1;
      if (!this.selectOrbitBuf_ || getLineLayer()) {
        return;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.selectOrbitBuf_);
    }

    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array((settingsManager.orbitSegments + 1) * 4), gl.DYNAMIC_DRAW);
  }

  draw(
    projectionCameraMatrix: mat4,
    tgtBuffer: WebGLFramebuffer | null,
    hoverManagerInstance: HoverManager,
    colorSchemeManagerInstance: ColorSchemeManager,
    mainCameraInstance: Camera
  ): void {
    if (!this.isInitialized_) {
      return;
    }
    const layer = getLineLayer();

    if (layer) {
      if (settingsManager.isDrawOrbits) {
        this.lineManagerInstance_.setThreeView();
        this.layer_ = layer;
        this.drawAllOrbits_(hoverManagerInstance, colorSchemeManagerInstance, mainCameraInstance);
        this.layer_ = null;
      }
    } else {
      this.drawWithGl_(projectionCameraMatrix, tgtBuffer, hoverManagerInstance, colorSchemeManagerInstance, mainCameraInstance);
    }

    if (settingsManager.enableConstantSelectedSatRedraw) {
      if (FocusTarget.getInstance().primaryId !== -1) {
        this.clearSelectOrbit(false);
        this.setSelectOrbit(FocusTarget.getInstance().primaryId, false);
      }

      if (FocusTarget.getInstance().secondaryId !== -1) {
        this.clearSelectOrbit(true);
        this.setSelectOrbit(FocusTarget.getInstance().secondaryId, true);
      }
    }
  }

  private drawAllOrbits_(hoverManagerInstance: HoverManager, colorSchemeManagerInstance: ColorSchemeManager, mainCameraInstance: Camera): void {
    this.drawGroupObjectOrbit(hoverManagerInstance, colorSchemeManagerInstance);
    this.drawInViewObjectOrbit_(mainCameraInstance);
    this.drawPrimaryObjectOrbit_();
    this.drawSecondaryObjectOrbit_();
    this.drawHoverObjectOrbit_(hoverManagerInstance, colorSchemeManagerInstance);
  }

  private drawWithGl_(
    projectionCameraMatrix: mat4,
    tgtBuffer: WebGLFramebuffer | null,
    hoverManagerInstance: HoverManager,
    colorSchemeManagerInstance: ColorSchemeManager,
    mainCameraInstance: Camera
  ): void {
    const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    gl.useProgram(this.lineManagerInstance_.program);

    if (settingsManager.isDrawOrbits) {
      gl.enable(gl.BLEND);
      if (settingsManager.showOrbitThroughEarth) {
        gl.disable(gl.DEPTH_TEST);
      } else {
        gl.enable(gl.DEPTH_TEST);
      }

      const modelViewMatrix = mat4.create();

      // Default to 1 so no transformation
      mat4.identity(modelViewMatrix);

      this.lineManagerInstance_.setWorldUniforms(modelViewMatrix, projectionCameraMatrix);

      this.drawAllOrbits_(hoverManagerInstance, colorSchemeManagerInstance, mainCameraInstance);
    }

    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
  }

  private isShortcutsRegistered_ = false;

  drawOrbitsSettingChanged(): void {
    // We may have skipped initialization on boot and now need to do it
    if (!this.isInitialized_) {
      this.init(ServiceLocator.getLineManager(), ServiceLocator.getRenderer().gl);
    }
  }

  init(lineManagerInstance: LineManager, gl: WebGL2RenderingContext, orbitWorkerOverride?: Worker): void {
    this.registerShortcuts_();
    if (this.isInitialized_) {
      return;
    } // Only initialize once
    if (!settingsManager.isDrawOrbits || settingsManager.isDisablePropagationWorkers) {
      // Orbit lines are off (or the build runs no propagation workers), so the orbit cruncher is intentionally deferred
      // (drawOrbitsSettingChanged() will start it if the user turns orbits on).
      // Tell the boot gate to skip it - otherwise a registered-but-unstarted
      // worker hangs boot forever (the drawOrbits:false boot-hang bug).
      this.orbitThreadMgr.skipBootGate();

      return;
    }
    if (!settingsManager.colors) {
      this.orbitThreadMgr.skipBootGate();

      return;
    }

    this.lineManagerInstance_ = lineManagerInstance;
    this.gl_ = gl;

    this.tempTransColor = settingsManager.colors.transparent;
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    this.orbitThreadMgr.init(orbitWorkerOverride);

    this.selectOrbitBuf_ = this.gl_.createBuffer();
    this.gl_.bindBuffer(this.gl_.ARRAY_BUFFER, this.selectOrbitBuf_);
    this.gl_.bufferData(this.gl_.ARRAY_BUFFER, new Float32Array((settingsManager.orbitSegments + 1) * 4), this.gl_.DYNAMIC_DRAW);

    this.secondaryOrbitBuf_ = this.gl_.createBuffer();
    this.gl_.bindBuffer(this.gl_.ARRAY_BUFFER, this.secondaryOrbitBuf_);
    this.gl_.bufferData(this.gl_.ARRAY_BUFFER, new Float32Array((settingsManager.orbitSegments + 1) * 4), this.gl_.DYNAMIC_DRAW);

    this.hoverOrbitBuf_ = this.gl_.createBuffer();
    this.gl_.bindBuffer(this.gl_.ARRAY_BUFFER, this.hoverOrbitBuf_);
    this.gl_.bufferData(this.gl_.ARRAY_BUFFER, new Float32Array((settingsManager.orbitSegments + 1) * 4), this.gl_.DYNAMIC_DRAW);

    // One slot per satellite. The GL buffer itself is allocated on first use (getGlBuffer):
    // creating tens of thousands of buffers up front cost about 1 s of boot for orbits nobody draws.
    this.glBuffers_.length = OrbitManager.slotCount_(catalogManagerInstance.missileSats);

    const objDataString = OrbitManager.getObjDataString(ServiceLocator.getCatalogManager().objectCache);

    this.orbitThreadMgr.sendInit(objDataString, settingsManager.orbitSegments, settingsManager.orbitFadeFactor);

    this.isInitialized_ = true;

    EventBus.getInstance().on(EventBusEvent.highPerformanceRender, () => {
      this.updateAllVisibleOrbits();
    });

    // Re-request active orbits when time jumps while in ECF mode,
    // because ECF coordinates depend on GMST (Earth rotation)
    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, () => {
      // The dimmed eclipse arc also depends on the Sun direction at the new time.
      if (settingsManager.isOrbitCruncherInEcf || settingsManager.isDrawOrbitEclipse) {
        this.reRequestActiveOrbits_();
      }
    });

    EventBus.getInstance().emit(EventBusEvent.orbitManagerInit);
  }

  /**
   * Register the orbit shortcuts once. Called before the isDrawOrbits early return in init()
   * so Shift+L still works when orbit lines start disabled (#384).
   */
  private registerShortcuts_(): void {
    if (this.isShortcutsRegistered_) {
      return;
    }
    this.isShortcutsRegistered_ = true;

    new KeyboardComponent('OrbitManager', [
      {
        key: 'L',
        // ctrl:false so Ctrl+Shift+L stays free for New Launch; this owns plain Shift+L.
        ctrl: false,
        description: t7e('keyboard.descriptions.toggleOrbits' as TranslationKey),
        callback: () => {
          this.toggleOrbitLines_();
          // The settings menu, when loaded, re-renders its toggles from settingsManager.
          EventBus.getInstance().emit(EventBusEvent.settingsMenuRefresh);
          SettingsManager.preserveSettings();
        },
      },
      {
        key: 'e',
        description: t7e('keyboard.descriptions.toggleEcf' as TranslationKey),
        callback: () => {
          if (ServiceLocator.getMainCamera().cameraType === CameraType.FPS) {
            return;
          }
          this.toggleEciToEcf_();
          // The settings menu, when loaded, re-renders its toggles from settingsManager.
          EventBus.getInstance().emit(EventBusEvent.settingsMenuRefresh);
          SettingsManager.preserveSettings();
        },
      },
    ]).init();
  }

  private toggleOrbitLines_() {
    if (settingsManager.isDrawOrbits && !settingsManager.isDrawTrailingOrbits) {
      // Full orbits → Tails only
      settingsManager.isDrawTrailingOrbits = true;
      this.updateOrbitType();
      ServiceLocator.getUiManager().toast(t7e('toasts.orbitTailsOnly' as TranslationKey), ToastMsgType.normal);
    } else if (settingsManager.isDrawOrbits && settingsManager.isDrawTrailingOrbits) {
      // Tails only → No lines
      settingsManager.isDrawOrbits = false;
      settingsManager.isDrawTrailingOrbits = false;
      this.updateOrbitType();
      ServiceLocator.getUiManager().toast(t7e('toasts.orbitsOff' as TranslationKey), ToastMsgType.standby);
    } else {
      // No lines → Full orbits
      settingsManager.isDrawOrbits = true;
      settingsManager.isDrawTrailingOrbits = false;
      this.drawOrbitsSettingChanged();
      this.updateOrbitType();
      ServiceLocator.getUiManager().toast(t7e('toasts.orbitsOn' as TranslationKey), ToastMsgType.normal);
    }
  }

  private toggleEciToEcf_() {
    settingsManager.isOrbitCruncherInEcf = !settingsManager.isOrbitCruncherInEcf;

    if (settingsManager.isOrbitCruncherInEcf) {
      ServiceLocator.getUiManager().toast(t7e('toasts.orbitsInEcf' as TranslationKey), ToastMsgType.normal);
    } else {
      ServiceLocator.getUiManager().toast(t7e('toasts.orbitsInEci' as TranslationKey), ToastMsgType.standby);
    }

    // Cache is in wrong reference frame — clear and re-request
    this.orbitCache.clear();
    this.lastUploadedPath_.clear();
    this.orbitAnchors_.clear();
    this.paths_.clear();
    this.inProgress_ = [];
    this.reRequestActiveOrbits_();
  }

  private reRequestActiveOrbits_() {
    if (this.currentSelectId_ !== -1) {
      this.updateOrbitBuffer(this.currentSelectId_);
    }
    if (this.secondarySelectId_ !== -1) {
      this.updateOrbitBuffer(this.secondarySelectId_);
    }
    if (this.currentHoverId_ !== -1 && this.currentHoverId_ !== this.currentSelectId_ && this.currentHoverId_ !== this.secondarySelectId_) {
      this.updateOrbitBuffer(this.currentHoverId_);
    }
    for (const satId of this.currentInView_) {
      this.updateOrbitBuffer(satId);
    }
  }

  removeInViewOrbit(satId: number): void {
    let r: number | null = null;

    for (let i = 0; i < this.currentInView_.length; i++) {
      if (satId === this.currentInView_[i]) {
        r = i;
      }
    }
    if (r === null) {
      return;
    }
    this.currentInView_.splice(r, 1);
    this.updateOrbitBuffer(satId);
  }

  setHoverOrbit(satId: number): void {
    this.currentHoverId_ = satId;
    this.updateOrbitBuffer(satId);
  }

  setSelectOrbit(satId: number, isSecondary = false): void {
    if (isSecondary) {
      this.secondarySelectId_ = satId;
    } else {
      this.currentSelectId_ = satId;
    }
    this.updateOrbitBuffer(satId);
  }

  updateAllVisibleOrbits(): void {
    const uiManagerInstance = ServiceLocator.getUiManager();
    const searchManager = uiManagerInstance.searchManager;

    // A held group (Watchlist) keeps its orbits current without the results list being open.
    if ((searchManager?.isResultsOpen || searchManager?.isGroupHighlightHeld) && !settingsManager.disableUI && !settingsManager.lowPerf) {
      const currentSearchSats = uiManagerInstance.searchManager.getLastResultGroup()?.ids;

      if (typeof currentSearchSats !== 'undefined') {
        if (this.updateAllThrottle_ >= currentSearchSats.length) {
          this.updateAllThrottle_ = 0;
        }
        for (let i = 0; this.updateAllThrottle_ < currentSearchSats.length && i < 5; this.updateAllThrottle_++, i++) {
          this.updateOrbitBuffer(currentSearchSats[this.updateAllThrottle_]);
        }
      }
    }
  }

  changeOrbitBufferData(id: number, tle1: string, tle2: string): void {
    const simTime = ServiceLocator.getTimeManager().simulationTimeObj.getTime();

    this.orbitThreadMgr.sendSatelliteUpdate(
      id,
      simTime,
      settingsManager.isOrbitCruncherInEcf,
      ServiceLocator.getMainCamera().cameraType === CameraType.POLAR_VIEW,
      tle1,
      tle2,
      this.getEclipseParams_(simTime)
    );
  }

  /**
   * New elements for a set of objects. A handful (the usual interactive case) builds each orbit now like
   * changeOrbitBufferData; a large set sends the elements in one worker message and builds orbits on demand.
   */
  changeOrbitBuffersFor(ids: number[], tle1s: string[], tle2s: string[]): void {
    if (ids.length <= OrbitManager.BULK_ORBIT_THRESHOLD) {
      for (let k = 0; k < ids.length; k++) {
        this.changeOrbitBufferData(ids[k], tle1s[k], tle2s[k]);
      }

      return;
    }
    this.changeOrbitBufferDataBatch(ids, tle1s, tle2s);
  }

  /** Bulk form of changeOrbitBufferData: new elements for many objects, one worker message, no orbit built yet. */
  changeOrbitBufferDataBatch(ids: number[], tle1s: string[], tle2s: string[]): void {
    this.orbitThreadMgr.sendSatelliteTleBatch(ids, tle1s, tle2s);
  }

  /**
   * @param _missileParams Vestigial. Missiles now build their line from their own
   * trajectory (see the missile branch below), so callers no longer need to forward
   * the lists here; the parameter is kept only for call-site compatibility.
   */
  updateOrbitBuffer(
    id: number,
    _missileParams?: {
      latList: Degrees[];
      lonList: Degrees[];
      altList: Kilometers[];
    }
  ) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    const obj = catalogManagerInstance.getObject(id, GetSatType.EXTRA_ONLY);

    if (!obj) {
      return;
    }
    if (!settingsManager.isDrawOrbits) {
      return;
    }

    if (!this.inProgress_[id] && !obj.isStatic()) {
      const isPolarView = ServiceLocator.getMainCamera().cameraType === CameraType.POLAR_VIEW;
      const simTime = ServiceLocator.getTimeManager().simulationTimeObj.getTime();

      if (obj.isMissile()) {
        // Build the line on the main thread from the object's own trajectory: one
        // vertex per 1 Hz sample instead of the coarse orbitSegments-chord worker
        // path, so it stays smooth up close. The ECI shape is time-invariant and
        // cached on the object, so this is a cheap buffer upload each frame.
        const missile = obj as MissileObject;

        this.setVariableLengthOrbitBuffer_(id, missile.getOrbitPath(), missile.orbitPathAnchor_);
      } else if (obj instanceof OemSatellite) {
        this.setVariableLengthOrbitBuffer_(id, obj.getOrbitPath(), obj.orbitPathAnchor_);
      } else {
        // Then it is a satellite
        this.orbitThreadMgr.sendSatelliteUpdate(Number(id), simTime, settingsManager.isOrbitCruncherInEcf, isPolarView, undefined, undefined, this.getEclipseParams_(simTime));
        this.inProgress_[id] = true;
      }
    }
  }

  private static getObjDataString(objData: BaseObject[]) {
    return JSON.stringify(
      // objectCache has no initializer, so an INIT sent before the catalog
      // populates arrives here as undefined. `objData?.map` would short-circuit
      // and JSON.stringify(undefined) returns the VALUE undefined - which rode
      // postMessage into the worker and blew up JSON.parse there (issue #1420).
      // An empty catalog must serialize to '[]'.
      (objData ?? []).map((obj) => {
        if (obj.isMissile()) {
          return { missile: true };
        }
        // OemSatellite passes isSatellite() but has no tle1/tle2, and a Satellite
        // whose TLE failed to parse ends up with empty tle1/tle2 (the boot-time
        // "Invalid ephemeris type: NaN" ParseError). Either way the orbit cruncher
        // must not receive unusable TLEs — flag it `ignore` so it draws no orbit
        // instead of throwing 'Invalid Object Data' and stalling the whole worker.
        if (!(obj instanceof Satellite) || !obj.tle1 || !obj.tle2) {
          return { ignore: true };
        }

        return {
          tle1: obj.tle1,
          tle2: obj.tle2,
        };
      })
    );
  }

  private static slotCount_(count: number): number {
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  }

  private hasSlot_(satId: number): boolean {
    return satId >= 0 && satId < this.glBuffers_.length;
  }

  /** Returns the orbit line buffer for an object, allocating it on first use. Undefined when the id has no slot. */
  getGlBuffer(satId: number): WebGLBuffer | undefined {
    if (!this.hasSlot_(satId)) {
      return undefined;
    }

    this.glBuffers_[satId] ??= this.allocateBuffer();

    return this.glBuffers_[satId];
  }

  private allocateBuffer(bufferLength = (settingsManager.orbitSegments + 1) * 4): WebGLBuffer {
    const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;
    const buf = gl.createBuffer();

    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(bufferLength), gl.DYNAMIC_DRAW);

    return buf;
  }

  // private isCalculateColorLocked = false;

  private drawGroupObjectOrbit(hoverManagerInstance: HoverManager, colorSchemeManagerInstance: ColorSchemeManager): void {
    const groupManagerInstance = ServiceLocator.getGroupsManager();
    const colorData = colorSchemeManagerInstance.colorData;

    if (groupManagerInstance.selectedGroup !== null && !groupManagerInstance.selectedGroup.isOverlayHidden && !settingsManager.isGroupOverlayDisabled) {
      // One overlay strip per result: colour, ECF flag and anchor mode rarely change between strips, so skip their repeat writes.
      this.lineManagerInstance_.beginOrbitBatch();
      groupManagerInstance.selectedGroup.ids.forEach((id: number) => {
        if (id === hoverManagerInstance.getHoverId() || id === this.currentSelectId_) {
          return;
        } // Skip hover and select objects
        if (!ServiceLocator.getCatalogManager().getObject(id, GetSatType.EXTRA_ONLY)?.active) {
          return;
        } // Skip inactive objects

        if (!OrbitManager.checkColorBuffersValidity_(id, colorData)) {
          return;
        }

        // if color is black, we probably have old data, so recalculate color buffers
        if (
          settingsManager.isShowLeoSats &&
          settingsManager.isShowMeoSats &&
          settingsManager.isShowGeoSats &&
          settingsManager.isShowHeoSats &&
          colorData[id * 4] <= 0 &&
          colorData[id * 4 + 1] <= 0 &&
          colorData[id * 4 + 2] <= 0
        ) {
          // eslint-disable-next-line no-debugger
          // debugger;
          // if (this.isCalculateColorLocked) {
          //   /*
          //    * Prevent unexpected infinite coloring loop!
          //    * TODO: This should be explored more to see if there is a better way to handle this
          //    */
          //   return;
          // }
          // colorSchemeManagerInstance.calculateColorBuffers(true);
          // // Fix: Crued workaround to getting dots to show up when loading with search parameter
          // setTimeout(() => {
          //   colorSchemeManagerInstance.calculateColorBuffers(true);
          //   this.isCalculateColorLocked = true;
          // }, 500);
          // setTimeout(() => {
          //   this.isCalculateColorLocked = false;
          // }, 2000);
        }

        if (colorData[id * 4 + 3] <= 0) {
          return; // Skip transparent objects
          /*
           * Debug: This is useful when all objects are supposed to be visible but groups can filter out objects
           * throw new Error(`color buffer for ${id} isn't visible`);
           */
        }

        this.drawOrbit_(id, [colorData[id * 4], colorData[id * 4 + 1], colorData[id * 4 + 2], colorData[id * 4 + 3] * settingsManager.orbitGroupAlpha]);
      });
      this.lineManagerInstance_.endOrbitBatch();
    }
  }

  private drawHoverObjectOrbit_(hoverManagerInstance: HoverManager, colorSchemeManagerInstance: ColorSchemeManager): void {
    if (settingsManager.isMobileModeEnabled) {
      return;
    } // No hover orbit on mobile

    const hoverId = hoverManagerInstance.getHoverId();

    if (hoverId !== -1 && hoverId !== this.currentSelectId_ && !ServiceLocator.getCatalogManager().getObject(hoverId, GetSatType.EXTRA_ONLY)?.isStatic()) {
      if (!OrbitManager.checkColorBuffersValidity_(hoverId, colorSchemeManagerInstance.colorData)) {
        return;
      }
      this.drawOrbit_(hoverId, settingsManager.orbitHoverColor);
    }
  }

  private static checkColorBuffersValidity_(id: number, colorData: Float32Array): boolean {
    const idIndex = id * 4;

    return (
      OrbitManager.checkColorBufferValidity_(idIndex, colorData) &&
      OrbitManager.checkColorBufferValidity_(idIndex + 1, colorData) &&
      OrbitManager.checkColorBufferValidity_(idIndex + 2, colorData) &&
      OrbitManager.checkColorBufferValidity_(idIndex + 3, colorData)
    );
  }

  private static checkColorBufferValidity_(index: number, colorData: Float32Array): boolean {
    return typeof colorData[index] !== 'undefined';
  }

  private drawInViewObjectOrbit_(mainCameraInstance: Camera): void {
    if (this.currentInView_.length === 0) {
      return;
    }

    // There might be some z-fighting
    if (mainCameraInstance.cameraType === CameraType.PLANETARIUM) {
      this.currentInView_.forEach((id) => this.drawOrbit_(id, settingsManager.orbitPlanetariumColor));

      return;
    }

    this.currentInView_.forEach((id) => {
      this.drawOrbit_(id, this.inViewOrbitColorOverrides_.get(id) ?? settingsManager.orbitInViewColor);
    });
  }

  private drawPrimaryObjectOrbit_() {
    if (this.currentSelectId_ !== -1 && !ServiceLocator.getCatalogManager().getObject(this.currentSelectId_, GetSatType.EXTRA_ONLY)?.isStatic()) {
      this.drawOrbit_(this.currentSelectId_, settingsManager.orbitSelectColor);
    }
  }

  private drawSecondaryObjectOrbit_(): void {
    if (this.secondarySelectId_ !== -1 && !ServiceLocator.getCatalogManager().getObject(this.secondarySelectId_, GetSatType.EXTRA_ONLY)?.isStatic()) {
      this.drawOrbit_(this.secondarySelectId_, settingsManager.orbitSelectColor2);
    }
  }

  /**
   * Upload a variable-length orbit path (OEM satellites and missiles) straight to
   * the object's GL buffer, reallocating only when the vertex count changes. Unlike
   * the fixed orbitSegments satellite path, these are drawn with a per-object vertex
   * count (see writePathToGpu_).
   */
  private setVariableLengthOrbitBuffer_(satId: number, pointsOut: Float32Array, anchor: [number, number, number]): void {
    // The path is anchor-relative (float64 rebase in the path builder); record the
    // anchor so writePathToGpu_ can re-add it via float64-computed uniforms.
    this.orbitAnchors_.set(satId, anchor);

    // The path is a stable cached reference (MissileObject.getOrbitPath /
    // OemSatellite) that only changes ~1 Hz as the track advances. When it is the
    // same reference we uploaded last, the GPU buffer already holds it - skip the
    // whole bind + upload. The per-frame head vertex is patched separately in
    // writePathToGpu_, so freshness is preserved. This turns a per-frame upload for
    // every missile into a ~1 Hz upload.
    if (this.lastUploadedPath_.get(satId) === pointsOut) {
      this.inProgress_[satId] = false;

      return;
    }

    if (getLineLayer()) {
      this.setOrbitPoints(satId, pointsOut);
    } else {
      this.uploadVariableLengthPath_(satId, pointsOut);
    }

    this.lastUploadedPath_.set(satId, pointsOut);

    // Invalidate the alignment cache so alignOrbitSelectedObject reads the
    // fresh GPU data next frame instead of reusing a stale orbit shape.
    this.orbitCache.delete(satId);

    this.inProgress_[satId] = false;
  }

  private uploadVariableLengthPath_(satId: number, pointsOut: Float32Array): void {
    // three.js may start later and then needs the points.
    this.paths_.set(satId, { points: pointsOut, version: 0 });
    const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.getGlBuffer(satId) ?? null);

    // Compare against the CPU-side mirror instead of
    // gl.getBufferParameter(BUFFER_SIZE): that query forces a synchronous CPU/GPU
    // pipeline stall, and doing it once per missile per frame (2500+) costs ~100ms.
    const knownByteSize = this.bufferByteSizes_.get(satId);

    if (knownByteSize === pointsOut.byteLength) {
      // same size - update in place
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, pointsOut);
    } else {
      // reallocate buffer if size has changed (or this is the first upload for this id)
      gl.bufferData(gl.ARRAY_BUFFER, pointsOut, gl.DYNAMIC_DRAW);
      this.bufferByteSizes_.set(satId, pointsOut.byteLength);
    }
  }

  /** Returns the current data from the buffer for the given satId. */
  getBufferData(satId: number): Float32Array | null {
    if (getLineLayer()) {
      return this.hasSlot_(satId) ? (this.paths_.get(satId)?.points.slice() ?? new Float32Array((settingsManager.orbitSegments + 1) * 4)) : null;
    }
    const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;
    const buffer = this.getGlBuffer(satId);

    if (!buffer) {
      return null;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const currentBufferSize = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE);

    // WebGL2 only: getBufferSubData copies buffer data into an ArrayBufferView
    const out = new Float32Array(currentBufferSize / 4);

    gl.getBufferSubData(gl.ARRAY_BUFFER, 0, out);

    return out;
  }

  /** Reusable buffer for the per-frame head-vertex patch to avoid allocation. */
  private static readonly headVertex_ = new Float32Array(4);

  /** The object whose orbit line should be drawn for this id, or null when nothing should be drawn. */
  private getDrawableOrbitObject_(id: number): BaseObject | null {
    // id -1 is "no hover object"
    if (id === -1) {
      return null;
    }
    // colorData is sized to numObjects but glBuffers_ is sized to missileSats,
    // so an id can pass an upstream colorData check yet have no orbit buffer
    // (e.g. FOV markers, or stale picking values). Skip rather than crash the render loop.
    if (this.layer_ ? !this.hasSlot_(id) : !this.getGlBuffer(id)) {
      return null;
    }

    const obj = ServiceLocator.getCatalogManager().getObject(id, GetSatType.EXTRA_ONLY);

    // A MIRV child rides the shared bus track until the vehicles separate, so its
    // line is hidden until then - the ascent shows one trajectory, not N stacked.
    if (!obj || (obj instanceof MissileObject && !obj.isVisibleNow())) {
      return null;
    }

    return obj;
  }

  private drawOrbit_(id: number, color: ArrayLike<number>): void {
    if (this.layer_) {
      this.requestOrbit_(this.layer_, id, color);
    } else {
      this.lineManagerInstance_.setColorUniforms(color as vec4);
      this.writePathToGpu_(id);
    }
  }

  /** Asks three.js to draw an orbit. The counterpart of {@link writePathToGpu_}. */
  private requestOrbit_(layer: LineLayer, id: number, color: ArrayLike<number>): void {
    const obj = this.isHiddenInCloseUp_(id) ? null : this.getDrawableOrbitObject_(id);
    const path = this.paths_.get(id);

    if (!obj || !path) {
      return;
    }
    const isEarthFixed = obj.isMissile() || settingsManager.isOrbitCruncherInEcf;
    const anchor = this.orbitAnchors_.get(id) ?? OrbitManager.zeroAnchor_;
    // The rendered dot position, so that the line starts exactly at the dot. {0,0,0} means not placed yet.
    const position = obj.isStatic() ? null : ServiceLocator.getDotsManager().getRenderedPositionArray(Number(id));
    const head = position && (position[0] !== 0 || position[1] !== 0 || position[2] !== 0) ? position : null;

    FrameProfiler.getInstance().addCounter(CounterStage.orbits, 1);

    if (layer.mode !== 'globe') {
      layer.path(path, { color, offset: anchor, isEarthFixed, isOnTop: settingsManager.showOrbitThroughEarth, head, headOffset: OrbitManager.zeroAnchor_ });

      return;
    }
    const shift = ServiceLocator.getScene().worldShift ?? OrbitManager.zeroAnchor_;
    const gmst = isEarthFixed ? ServiceLocator.getTimeManager().gmst : 0;
    const now = isEarthFixed ? rotateEcefToEciZ(anchor[0], anchor[1], anchor[2], Math.cos(gmst), Math.sin(gmst)) : anchor;

    layer.path(path, {
      color,
      offset: [now[0] + shift[0], now[1] + shift[1], now[2] + shift[2]],
      isEarthFixed,
      isOnTop: settingsManager.showOrbitThroughEarth,
      head,
      headOffset: shift,
    });
  }

  /** A selected demonstration model should not have an orbit running through its close-up. */
  private isHiddenInCloseUp_(id: number): boolean {
    return (
      id === this.currentSelectId_ &&
      ModelResolver.getObjectModelOverride(id) === 'santa-sleigh' &&
      ServiceLocator.getMainCamera().state.camDistBuffer < settingsManager.nearZoomLevel
    );
  }

  private writePathToGpu_(id: number) {
    if (this.isHiddenInCloseUp_(id)) {
      return;
    }
    const obj = this.getDrawableOrbitObject_(id);

    if (!obj) {
      return;
    }

    // Missile lines are stored Earth-fixed (ECEF) and drawn in ECF mode so the
    // shader rotates them to ECI by the live GMST each frame (the track follows the
    // ground); everything else keeps the global ECF setting.
    const isEcfBuffer = obj.isMissile() || settingsManager.isOrbitCruncherInEcf;

    this.lineManagerInstance_.setEcfMode(isEcfBuffer);

    const anchorEciNow = this.applyOrbitAnchor_(id, isEcfBuffer);

    // OEM satellites and missiles carry a variable-length, high-resolution path
    // and are drawn with their own vertex count; everything else uses the fixed
    // orbitSegments buffer.
    const variableLengthPath = obj instanceof OemSatellite || obj instanceof MissileObject ? obj.orbitPathCache_ : null;
    const isBufferBound = !obj.isStatic() && (!variableLengthPath || variableLengthPath.length >= 4) && this.patchHeadVertex_(id, anchorEciNow);

    // Every orbit line drawn passes through here, so this is the one counter site
    FrameProfiler.getInstance().addCounter(CounterStage.orbits, 1);

    const vertexCount = variableLengthPath ? variableLengthPath.length / 4 : settingsManager.orbitSegments + 1;

    this.lineManagerInstance_.setAttribsAndDrawLineStrip(this.getGlBuffer(Number(id)) as WebGLBuffer, vertexCount, isBufferBound);
  }

  /**
   * The buffer's vertices are relative to a float64 anchor (see orbitAnchors_).
   * Rotate the anchor to current ECI here in float64 - the shader then rotates
   * only the SMALL relative vertices in float32 and re-adds the anchor, so the
   * ~4 m float32 rounding of full orbital magnitudes never re-rolls per frame
   * (that re-roll is what made zoomed-in ECF lines shiver).
   */
  private applyOrbitAnchor_(id: number, isEcfBuffer: boolean): [number, number, number] {
    const anchor = this.orbitAnchors_.get(id) ?? OrbitManager.zeroAnchor_;
    let anchorEciNow: [number, number, number] = anchor;

    if (isEcfBuffer) {
      const gmst = ServiceLocator.getTimeManager().gmst;

      anchorEciNow = rotateEcefToEciZ(anchor[0], anchor[1], anchor[2], Math.cos(gmst), Math.sin(gmst));
    }

    const worldShift = ServiceLocator.getScene().worldShift ?? [0, 0, 0];

    this.lineManagerInstance_.setAnchorUniforms([anchorEciNow[0] + worldShift[0], anchorEciNow[1] + worldShift[1], anchorEciNow[2] + worldShift[2]], anchor, anchorEciNow);

    return anchorEciNow;
  }

  /**
   * Patch the line's head (vertex 0) every frame with the object's OWN dot
   * position - the single source of truth shared with the camera follow, world
   * shift, and mesh - so the line start is pixel-identical to the dot. The value
   * is written RELATIVE to the current-ECI anchor (float64 subtraction), and a
   * negative alpha flags the shader to skip the ECEF->ECI rotation for it. This
   * is what alignOrbitSelectedObject used to approximate with a whole-buffer
   * shift + GPU readback; anchored buffers make the head patch exact instead.
   * Returns true when the buffer was left bound.
   */
  private patchHeadVertex_(id: number, anchorEciNow: [number, number, number]): boolean {
    // The RENDERED dot position (dots-shader ground rotation applied below the
    // 6421 km band; identical to the stored value above it, i.e. all satellites).
    const pos = ServiceLocator.getDotsManager().getRenderedPositionArray(Number(id));

    // Skip the {0,0,0} pre-seed (object not yet positioned this frame).
    if (pos[0] === 0 && pos[1] === 0 && pos[2] === 0) {
      return false;
    }

    const buf = OrbitManager.headVertex_;

    buf[0] = pos[0] - anchorEciNow[0];
    buf[1] = pos[1] - anchorEciNow[1];
    buf[2] = pos[2] - anchorEciNow[2];
    buf[3] = -1.0; // negative alpha: current-ECI-relative vertex, no rotation

    const gl = this.gl_ ?? ServiceLocator.getRenderer().gl;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.getGlBuffer(Number(id)) ?? null);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf);

    return true;
  }

  updateOrbitType() {
    this.orbitThreadMgr.sendChangeOrbitType(settingsManager.isDrawTrailingOrbits ? OrbitDrawTypes.TRAIL : OrbitDrawTypes.ORBIT);
  }
}
