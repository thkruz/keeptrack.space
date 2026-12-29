import { OemSatellite } from '@app/app/objects/oem-satellite';
import { ModelResolver } from '@app/app/rendering/mesh/model-resolver';
import { getAppThreads } from '@app/app/threads/app-threads';
import { OrbitCruncherThreadManager, OrbitEclipseParams } from '@app/app/threads/orbit-cruncher-thread-manager';
import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { TranslationKey, t7e } from '@app/engine/locales/keys';
import { sunTeme } from '@app/engine/math/sun-teme';
import { MissileObject } from '@app/engine/objects/MissileObject';
import type { LinePath } from '@app/engine/rendering/line-manager/line';
import type { LineLayer } from '@app/engine/rendering/three/line-layer';
import { getLineLayer } from '@app/engine/rendering/three/lines';
import { SettingsManager } from '@app/settings/settings';
import { OrbitDrawTypes } from '@app/webworker/orbit-cruncher-messages';
import { BaseObject, Degrees, Kilometers, Satellite } from '@ootk/src/main';
import type { mat4 } from 'gl-matrix';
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
  private slotCount_ = 0;
  inProgress_ = <boolean[]>[];
  private isInitialized_ = false;
  private lineManagerInstance_: LineManager;
  private secondarySelectId_ = -1;
  private updateAllThrottle_ = 0;
  orbitCache = new Map<number, Float32Array>();

  /**
   * The simulation times (ms) between which the worker would answer with the same points, for each satellite orbit.
   * The worker starts its samples on a grid of time steps, so the points change only when the time enters a new step.
   */
  private readonly unchangedBetween_ = new Map<number, { from: number; to: number; isEcf: boolean }>();
  /** Goes up when a setting or elements change, so that an answer to an older request does not count as current */
  private orbitGeneration_ = 0;
  /** {@link orbitGeneration_} at the last request of each orbit. The polar view has none: its samples start elsewhere. */
  private readonly requestedIn_ = new Map<number, number>();
  /** Orbits looked at in one call of {@link updateAllVisibleOrbits}, and orbits requested in it at most */
  private static readonly REFRESH_CHECKS_ = 500;
  private static readonly REFRESH_REQUESTS_ = 5;
  /** Julian date of 1970-01-01 */
  private static readonly UNIX_EPOCH_JD_ = 2440587.5;

  /** Missile and OEM paths reuse their arrays until the track changes. */
  private readonly lastVariablePath_ = new Map<number, Float32Array>();

  /**
   * Float64 anchor of each object's orbit buffer, in the buffer's frame (ECEF
   * when the path is Earth-fixed, ECI otherwise). Orbit buffers store vertices
   * RELATIVE to this anchor - the subtraction happens in float64 BEFORE the
   * float32 array write, so full orbital magnitudes (~42164 km at GEO,
   * where one float32 ULP is ~4 m) never touch float32. Absolute float32
   * buffers re-rolled that ~4 m rounding every constant-redraw frame, which
   * made zoomed-in ECF orbit and missile lines visibly shiver. The anchor is
   * re-added per frame in requestOrbit_ via float64-computed uniforms.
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
  }

  /**
   * Remembers how long the points that just arrived stay the same. Without sample times the orbit counts as changed,
   * and the next refresh asks for it again.
   */
  setOrbitSampleTimes(satId: number, sampleJd0: number | undefined, sampleStepMin: number | undefined, isEcf: boolean): void {
    if (sampleJd0 === undefined || sampleStepMin === undefined || !(sampleStepMin > 0) || this.requestedIn_.get(satId) !== this.orbitGeneration_) {
      this.unchangedBetween_.delete(satId);

      return;
    }
    const from = (sampleJd0 - OrbitManager.UNIX_EPOCH_JD_) * 86_400_000;

    this.unchangedBetween_.set(satId, { from, to: from + sampleStepMin * 60_000, isEcf });
  }

  /** Whether the worker would answer with the points that this orbit already has */
  private isOrbitCurrent_(satId: number, simTimeMs: number): boolean {
    const span = this.unchangedBetween_.get(satId);

    return span !== undefined && simTimeMs >= span.from && simTimeMs < span.to && span.isEcf === settingsManager.isOrbitCruncherInEcf && !this.isPolarView_();
  }

  private noteOrbitRequest_(satId: number, isPolarView: boolean): void {
    if (isPolarView) {
      this.requestedIn_.delete(satId);
    } else {
      this.requestedIn_.set(satId, this.orbitGeneration_);
    }
  }

  /** The points of all orbits are out of date, also those that the worker is computing now */
  private invalidateOrbits_(): void {
    this.orbitGeneration_++;
    this.unchangedBetween_.clear();
  }

  private isPolarView_(): boolean {
    return ServiceLocator.getMainCamera().cameraType === CameraType.POLAR_VIEW;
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
        sun = sunTeme(new Date(simTimeMs));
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
    this.invalidateOrbits_();
    this.reRequestActiveOrbits_();
  }

  /** Push a changed orbitFadeFactor to the orbit cruncher and redraw the visible orbits. */
  orbitFadeSettingChanged(): void {
    this.invalidateOrbits_();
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
    this.invalidateOrbits_();
    this.orbitThreadMgr.sendSettingsUpdate(count);
  }

  orbitThreadMgr = new OrbitCruncherThreadManager(getAppThreads());
  playNextSatellite = null;
  tempTransColor: [number, number, number, number] = [0, 0, 0, 0];

  /**
   * Resets the orbit manager for a catalog swap.
   * Resizes the slot range, clears caches,
   * and re-sends INIT to the orbit cruncher worker with updated TLE data.
   */
  resetForCatalogSwap(): void {
    const catalogManager = ServiceLocator.getCatalogManager();

    this.slotCount_ = OrbitManager.normalizeCount_(catalogManager.missileSats);

    // Clear state
    this.inProgress_ = [];
    this.orbitCache.clear();
    this.invalidateOrbits_();
    this.requestedIn_.clear();
    this.lastVariablePath_.clear();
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
  }

  clearInViewOrbit(): void {
    if (this.currentInView_.length === 0) {
      return;
    }
    this.currentInView_ = [];
  }

  clearSelectOrbit(isSecondary = false): void {
    if (isSecondary) {
      this.secondarySelectId_ = -1;
    } else {
      this.currentSelectId_ = -1;
    }
  }

  draw(_projectionCameraMatrix: mat4, hoverManagerInstance: HoverManager, colorSchemeManagerInstance: ColorSchemeManager, mainCameraInstance: Camera): void {
    if (!this.isInitialized_) {
      return;
    }
    const layer = getLineLayer();

    if (layer && settingsManager.isDrawOrbits) {
      this.lineManagerInstance_.setThreeView();
      this.layer_ = layer;
      try {
        this.drawAllOrbits_(hoverManagerInstance, colorSchemeManagerInstance, mainCameraInstance);
      } finally {
        this.layer_ = null;
      }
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

  private isShortcutsRegistered_ = false;

  drawOrbitsSettingChanged(): void {
    // We may have skipped initialization on boot and now need to do it
    if (!this.isInitialized_) {
      this.init(ServiceLocator.getLineManager());
    }
  }

  init(lineManagerInstance: LineManager, orbitWorkerOverride?: Worker): void {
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

    this.tempTransColor = settingsManager.colors.transparent;
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    this.orbitThreadMgr.init(orbitWorkerOverride);

    this.slotCount_ = OrbitManager.normalizeCount_(catalogManagerInstance.missileSats);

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
    this.lastVariablePath_.clear();
    this.orbitAnchors_.clear();
    this.paths_.clear();
    this.invalidateOrbits_();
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
        const simTimeMs = ServiceLocator.getTimeManager().simulationTimeObj.getTime();
        const end = Math.min(this.updateAllThrottle_ + OrbitManager.REFRESH_CHECKS_, currentSearchSats.length);

        for (let requests = 0; this.updateAllThrottle_ < end && requests < OrbitManager.REFRESH_REQUESTS_; this.updateAllThrottle_++) {
          const id = currentSearchSats[this.updateAllThrottle_];

          if (!this.isOrbitCurrent_(id, simTimeMs)) {
            this.updateOrbitBuffer(id);
            requests++;
          }
        }
      }
    }
  }

  changeOrbitBufferData(id: number, tle1: string, tle2: string): void {
    const simTime = ServiceLocator.getTimeManager().simulationTimeObj.getTime();

    this.noteOrbitRequest_(id, this.isPolarView_());
    this.orbitThreadMgr.sendSatelliteUpdate(id, simTime, settingsManager.isOrbitCruncherInEcf, this.isPolarView_(), tle1, tle2, this.getEclipseParams_(simTime));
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
    this.invalidateOrbits_();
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
      const isPolarView = this.isPolarView_();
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
        this.noteOrbitRequest_(Number(id), isPolarView);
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

  private static normalizeCount_(count: number): number {
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  }

  private hasSlot_(satId: number): boolean {
    return satId >= 0 && satId < this.slotCount_;
  }

  private drawGroupObjectOrbit(hoverManagerInstance: HoverManager, colorSchemeManagerInstance: ColorSchemeManager): void {
    const groupManagerInstance = ServiceLocator.getGroupsManager();
    const colorData = colorSchemeManagerInstance.colorData;

    if (groupManagerInstance.selectedGroup !== null && !groupManagerInstance.selectedGroup.isOverlayHidden && !settingsManager.isGroupOverlayDisabled) {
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

  /** Reuse cached paths between track updates. The head follows the rendered dot every frame. */
  private setVariableLengthOrbitBuffer_(satId: number, pointsOut: Float32Array, anchor: [number, number, number]): void {
    this.orbitAnchors_.set(satId, anchor);
    if (this.lastVariablePath_.get(satId) === pointsOut) {
      this.inProgress_[satId] = false;

      return;
    }

    this.setOrbitPoints(satId, pointsOut);

    this.lastVariablePath_.set(satId, pointsOut);

    // Invalidate the alignment cache so alignOrbitSelectedObject reads the
    // fresh points next frame instead of reusing a stale orbit shape.
    this.orbitCache.delete(satId);

    this.inProgress_[satId] = false;
  }

  getBufferData(satId: number): Float32Array | null {
    if (!this.hasSlot_(satId)) {
      return null;
    }

    return this.paths_.get(satId)?.points.slice() ?? new Float32Array((settingsManager.orbitSegments + 1) * 4);
  }

  /** The object whose orbit line should be drawn for this id, or null when nothing should be drawn. */
  private getDrawableOrbitObject_(id: number): BaseObject | null {
    // id -1 is "no hover object"
    if (id === -1) {
      return null;
    }
    // colorData is sized to numObjects but the slot range is limited to missileSats,
    // so an id can pass an upstream colorData check yet have no orbit buffer
    // (e.g. FOV markers, or stale picking values). Skip rather than crash the render loop.
    if (!this.hasSlot_(id)) {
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
    }
  }

  /** Submit anchor-relative vertices and the live dot position to Three.js. */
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

  updateOrbitType() {
    this.invalidateOrbits_();
    this.orbitThreadMgr.sendChangeOrbitType(settingsManager.isDrawTrailingOrbits ? OrbitDrawTypes.TRAIL : OrbitDrawTypes.ORBIT);
  }
}
