import { FocusTarget } from '@app/engine/core/focus-target';
import type { OemObject } from '@app/engine/objects/oem-object';

/* eslint-disable complexity */
/* eslint-disable newline-before-return */
/* eslint-disable max-lines */
/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { getPluginConfig, settingsManager } from '@app/engine/core/engine-settings';
import { ColorRuleSet } from '@app/engine/core/interfaces';
import { DensityBin } from '@app/engine/core/leaf-types';
import { getDockedIds, isDocked } from '@app/engine/data/docked-vehicles';
import { Planet } from '@app/engine/objects/planet';
import { PositionCruncherOutgoingMsg } from '@app/engine/threads/position-cruncher-outgoing-msg';
import { WebWorkerThreadManager } from '@app/engine/threads/web-worker-thread';
import { waitForCruncher } from '@app/engine/utils/waitForCruncher';
import { CatalogSource, PayloadStatus, Satellite, SpaceObjectType } from '@ootk/src/main';
import { FeatureProviders } from '../core/feature-providers';
import { ColorInformation, Pickable, rgbaArray } from '../core/interfaces';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { BaseObject } from '../ootk/src/objects';
import { getAccountKeyDefault, registerAccountKeyApplier } from '../persistence/account-key-appliers';
import { ColorCruncherThreadManager } from '../threads/color-cruncher-thread-manager';
import { errorManagerInstance } from '../utils/errorManager';
import { CpuStage, FrameProfiler } from '../utils/frame-profiler';
import { getEl, hideEl } from '../utils/get-el';
import { PersistenceManager, StorageKey } from '../utils/persistence-manager';
import { ColorScheme, ColorSchemeColorMap, ColorSchemeParams } from './color-schemes/color-scheme';
import { ConfidenceColorScheme } from './color-schemes/confidence-color-scheme';
import { CountryColorScheme } from './color-schemes/country-color-scheme';
import { GpAgeColorScheme } from './color-schemes/gp-age-color-scheme';
import { MissionColorScheme } from './color-schemes/mission-color-scheme';
import { ObjectTypeColorScheme, ObjectTypeColorSchemeColorMap } from './color-schemes/object-type-color-scheme';
import { OrbitalPlaneDensityColorScheme } from './color-schemes/orbital-plane-density-color-scheme';
import { RcsColorScheme } from './color-schemes/rcs-color-scheme';
import { ReentryRiskColorScheme } from './color-schemes/reentry-risk-color-scheme';
import { SmallSatColorScheme } from './color-schemes/smallsat-color-scheme';
import { SourceColorScheme } from './color-schemes/source-color-scheme';
import { SpatialDensityColorScheme } from './color-schemes/spatial-density-color-scheme';
import { StarlinkColorScheme } from './color-schemes/starlink-color-scheme';
import { SunlightColorScheme } from './color-schemes/sunlight-color-scheme';
import { VelocityColorScheme } from './color-schemes/velocity-color-scheme';
import { VisualMagnitudeColorScheme } from './color-schemes/visual-magnitude-color-scheme';
import { buildColorDataArrays } from './color-worker/color-data-builder';
import { FilterState, SettingsFlags } from './color-worker/color-worker-messages';
import { WebGLRenderer } from './webgl-renderer';
export class ColorSchemeManager {
  // This is where you confiure addon color schemes
  readonly colorSchemeInstances = {
    ObjectTypeColorScheme: new ObjectTypeColorScheme(),
    CountryColorScheme: new CountryColorScheme(),
    RcsColorScheme: new RcsColorScheme(),
    ReentryRiskColorScheme: new ReentryRiskColorScheme(),
    MissionColorScheme: new MissionColorScheme(),
    ConfidenceColorScheme: new ConfidenceColorScheme(),
    OrbitalPlaneDensityColorScheme: new OrbitalPlaneDensityColorScheme(),
    SpatialDensityColorScheme: new SpatialDensityColorScheme(),
    SunlightColorScheme: new SunlightColorScheme(),
    GpAgeColorScheme: new GpAgeColorScheme(),
    SourceColorScheme: new SourceColorScheme(),
    VelocityColorScheme: new VelocityColorScheme(),
    StarlinkColorScheme: new StarlinkColorScheme(),
    SmallSatColorScheme: new SmallSatColorScheme(),
    VisualMagnitudeColorScheme: new VisualMagnitudeColorScheme(),
  };
  private readonly DOTS_PER_CALC = 350;
  private gl_: WebGL2RenderingContext;
  currentColorScheme: ColorScheme = this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(this.colorSchemeInstances)[0];
  /** True while an account scheme this build lacks is shown as the fallback: the fallback is not saved. */
  private isDisplayOnlyApply_ = false;
  lastColorScheme: ColorScheme = this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(this.colorSchemeInstances)[0];
  isUseGroupColorScheme = false;
  colorBuffer: WebGLBuffer | null = null;
  colorBufferOneTime = false;
  // Colors are all 0-255
  colorData = new Float32Array(0);
  /** Clean color data before FOV fade overlay — used to avoid compounding alpha multiplication. */
  private cleanColorData_: Float32Array | null = null;
  /** Per-satellite alpha multiplier overlay (0–1). Applied before GPU upload. */
  private fovFadeAlpha_: Float32Array | null = null;
  colorTheme: ColorSchemeColorMap & ObjectTypeColorSchemeColorMap;
  /**
   * This is the update function that will be used color the dots
   * it should be set to either the colorscheme class's update function or the group update function
   */
  currentColorSchemeUpdate: ColorRuleSet;
  iSensor = 0;
  isReady = false;
  lastDotColored = 0;
  /** Legend classes the user hid, persisted under {@link StorageKey.LEGEND_HIDDEN_FLAGS}. */
  private readonly hiddenLegendFlags_ = new Set<string>();
  objectTypeFlags = {
    starLow: true,
    starMed: true,
    starHi: true,
    inViewAlt: true,
    sensor: true,
    inFOV: true,
  };
  pickableBuffer: WebGLBuffer | null = null;
  pickableBufferOneTime = false;
  pickableData = new Int8Array(0);
  /**
   * Bumped on every upload of {@link pickableData}, including partial updates.
   *
   * Anything that pokes a single dot's pickability outside the color scheme loses that write
   * here, and cannot tell that it did. Watching this counter is how such a caller knows to
   * reassert; see `Planet.setPickable` and `PlanetMoon.updateDotVisibility_`.
   */
  pickableUploadGeneration = 0;
  /**
   * Set on any mutation of {@link colorData}/{@link pickableData}; gates the
   * per-frame GPU re-upload in {@link sendColorBufferToGpu}. In worker mode the
   * update loop re-uploaded the whole ~1 MB buffer every frame even when nothing
   * changed — this skips that on the ~99% of frames with no color change.
   */
  private isColorBufferDirty_ = true;
  /** Selected/hover sats reflected in the last upload, to detect per-frame changes. */
  private lastUploadedSelSat_ = -2;
  private lastUploadedHovSat_ = -2;
  /** Secondary sat reflected in the last upload; its scheme color is restored when it changes. */
  private lastUploadedSecSat_ = -2;
  private hasRegisteredOffsetListener_ = false;

  // ─── Worker Mode ───────────────────────────────────────────────────────
  private colorCruncher_: ColorCruncherThreadManager | null = null;
  private useWorkerMode_ = false;
  private workerReady_ = false; // true once worker has received catalog; useWorkerMode_ can be toggled per-scheme
  private catalogSeqNum_ = 0;
  /** The out-of-group color last sent to the worker (NaN = never sent). */
  private readonly lastSentTransparent_: [number, number, number, number] = [Number.NaN, Number.NaN, Number.NaN, Number.NaN];

  /** Scheme IDs the color worker knows how to compute. Plugin schemes not in this set fall back to main-thread. */
  private static readonly WORKER_SUPPORTED_SCHEMES_ = new Set([
    'ObjectTypeColorScheme',
    'CountryColorScheme',
    'VelocityColorScheme',
    'SunlightColorScheme',
    // RcsColorScheme intentionally excluded: it relies on the estimator
    // cascade (preset → catalog-mining → geometric → vmag-derived) which only
    // runs on the main thread. The worker's `rcsScheme` only reads the raw
    // catalog rcs and would show every object without a published value as
    // Unknown, defeating the point of the estimator. The performance cost of
    // main-thread coloring is acceptable here because recolors are
    // infrequent (scheme change, settings change, sensor change).
    'ConfidenceColorScheme',
    'GpAgeColorScheme',
    'MissionColorScheme',
    'ReentryRiskColorScheme',
    'SpatialDensityColorScheme',
    'OrbitalPlaneDensityColorScheme',
    'SourceColorScheme',
    'StarlinkColorScheme',
    'SmallSatColorScheme',
  ]);

  /**
   * Resets buffer flags and color data so that the next onCruncherReady
   * event re-creates everything for a new catalog.
   */
  resetForCatalogSwap(): void {
    this.colorBufferOneTime = false;
    this.pickableBufferOneTime = false;
    this.colorData = new Float32Array(0);
    this.pickableData = new Int8Array(0);
    this.isColorBufferDirty_ = true;
    this.lastUploadedSelSat_ = -2;
    this.lastUploadedHovSat_ = -2;
    this.lastUploadedSecSat_ = -2;
    this.isReady = false;
    this.lastDotColored = 0;
    // Worker will receive new catalog on next onCruncherReady
    this.useWorkerMode_ = false;
    this.workerReady_ = false;
  }

  calcColorBufsNextCruncher(): void {
    const cruncher = ServiceLocator.getCatalogManager().satCruncherThread?.worker as Worker | null | undefined;

    // Builds without a catalog turn the workers off (isDisablePropagationWorkers), so there is no message to wait for.
    if (!cruncher) {
      this.calculateColorBuffers();

      return;
    }
    waitForCruncher({
      cruncher,
      cb: () => {
        ServiceLocator.getColorSchemeManager().calculateColorBuffers();
      },
      validationFunc: (m: PositionCruncherOutgoingMsg) => !!(m.satInView?.length && m.satInView?.length > 0),
      skipNumber: 2,
      isRunCbOnFailure: true,
      maxRetries: 5,
    });
  }

  calculateColorBuffers(isForceRecolor = false): void {
    // Main-thread coloring loop + GPU upload; a top jank source on weak
    // machines, so it is profiled per occurrence (it does not run every frame)
    const profiler = FrameProfiler.getInstance();

    profiler.beginCpu(CpuStage.colorBuffers);
    try {
      /*
       * These two variables only need to be set once, but we want to make sure they aren't called before the satellites
       * are loaded into catalogManagerInstance. Don't move the buffer data creation into the constructor!
       */
      if (this.pickableData.length === 0 || this.colorData.length === 0) {
        return;
      }

      // Periodic recolors are suppressed during a multi-frame offscreen capture
      // so they cannot overwrite the capture's photometric colors. Forced
      // recolors still run - state restoration after a capture relies on them.
      if (!isForceRecolor && ServiceLocator.getRenderer()?.isCapturing) {
        return;
      }

      // In worker mode, delegate to the color worker instead of running main-thread loop
      if (this.useWorkerMode_ && this.colorCruncher_) {
        if (isForceRecolor) {
          this.sendAllStateToWorker_();
          this.colorCruncher_.sendForceRecolor();
        } else if (this.isTransparentColorStale_()) {
          // UPDATE_SETTINGS schedules a (debounced) worker recolor on its own
          this.forwardSettingsToWorker_();
        }

        return;
      }

      // Revert colorscheme if search box is empty
      this.preValidateColorScheme_(isForceRecolor);

      if (this.isUseGroupColorScheme) {
        // current.updateGroup -> current.update -> settings.default.updateGroupupdateGroup -> default.updateGroup
        this.currentColorSchemeUpdate =
          this.currentColorScheme.updateGroup ??
          this.currentColorScheme.update ??
          this.colorSchemeInstances[settingsManager.defaultColorScheme].updateGroup ??
          Object.values(this.colorSchemeInstances)[0].updateGroup;

        // If the group color scheme is the same as the current color scheme, then we don't need to use the group color scheme
        if (this.currentColorSchemeUpdate === this.currentColorScheme.update) {
          this.isUseGroupColorScheme = false;
        }
      } else {
        // current.update -> settings.default.update -> default.update
        this.currentColorSchemeUpdate =
          this.currentColorScheme.update ?? this.colorSchemeInstances[settingsManager.defaultColorScheme].update ?? Object.values(this.colorSchemeInstances)[0].update;
      }

      // Figure out if we are coloring all of the dots - assume yes initially
      const { firstDotToColor, lastDotToColor } = this.calcFirstAndLastDot_(isForceRecolor);

      // Reset Which Sensor we are coloring before the loop begins
      if (firstDotToColor === 0) {
        this.iSensor = 0;
      }

      // Restore clean (pre-overlay) color data before the scheme loop so that
      // dots NOT recolored in this partial batch start from un-overlaid values.
      // Without this, partial updates compound the overlay on untouched dots.
      if (this.fovFadeAlpha_ && this.cleanColorData_ && this.cleanColorData_.length === this.colorData.length) {
        this.colorData.set(this.cleanColorData_);
      }

      // Lets loop through all the satellites and color them in one by one
      const params = this.calculateParams_();
      const catalogManagerInstance = ServiceLocator.getCatalogManager();

      // Velocity is a special case - we need to know the velocity of each satellite
      if (this.currentColorScheme?.id === VelocityColorScheme.id) {
        // We also need the velocity data if we are trying to colorizing that
        const dotsManagerInstance = ServiceLocator.getDotsManager();
        const satVel: Float32Array | null = this.currentColorScheme?.id === VelocityColorScheme.id ? dotsManagerInstance.getSatVel() : null;

        this.calculateBufferDataVelocity_(firstDotToColor, lastDotToColor, catalogManagerInstance.objectCache, satVel as Float32Array, params);
      } else {
        this.calculateBufferDataLoop_(firstDotToColor, lastDotToColor, catalogManagerInstance.objectCache, params);
      }

      // Save clean copy after loop (before overlay) so setFovFadeAlpha can reapply without compounding
      if (this.fovFadeAlpha_) {
        if (!this.cleanColorData_ || this.cleanColorData_.length !== this.colorData.length) {
          this.cleanColorData_ = new Float32Array(this.colorData.length);
        }
        this.cleanColorData_.set(this.colorData);
      }
      // If we don't do this then every time the color refreshes it will undo any effect being applied outside of this loop
      this.applyFovFadeOverlay_();
      this.setSelectedAndHoverBuffer_();
      // Overlays can also change dots outside the recolored window.
      if (isForceRecolor || this.lastUploadedSelSat_ >= 0 || this.lastUploadedSecSat_ >= 0 || this.lastUploadedHovSat_ >= 0) {
        this.isColorBufferDirty_ = true;
      }
      this.sendColorBufferToGpu(firstDotToColor, lastDotToColor);
    } catch (e) {
      this.currentColorScheme ??= this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(this.colorSchemeInstances)[0];
      this.lastColorScheme = this.currentColorScheme;
      this.isUseGroupColorScheme = false;
      errorManagerInstance.debug(e);
    } finally {
      profiler.endCpu(CpuStage.colorBuffers);
    }
  }

  init(renderer: WebGLRenderer, threadsRegistry?: WebWorkerThreadManager[]): void {
    this.gl_ = renderer.gl;
    this.colorTheme =
      settingsManager.colors ??
      <ColorSchemeColorMap & ObjectTypeColorSchemeColorMap>{
        transparent: [0, 0, 0, 0] as rgbaArray,
        deselected: [0.0, 0.0, 0.0, 0.0] as rgbaArray,
        starLow: [0.0, 0.0, 0.0, 1.0] as rgbaArray,
        starMed: [0.0, 0.0, 0.0, 1.0] as rgbaArray,
        starHi: [0.0, 0.0, 0.0, 1.0] as rgbaArray,
        analyst: [0.0, 0.0, 1.0, 1.0] as rgbaArray,
        facility: [0.0, 0.0, 1.0, 1.0] as rgbaArray,
        missile: [0.0, 0.0, 1.0, 1.0] as rgbaArray,
        missileInview: [0.0, 0.0, 1.0, 1.0] as rgbaArray,
        gradientAmt: 0.0,
        inFOVAlt: [0.0, 0.0, 0.0, 1.0] as rgbaArray,
        inGroup: [0.0, 0.0, 0.0, 1.0] as rgbaArray,
        length: 0,
        marker: [[0.0, 0.0, 0.0, 1.0]] as rgbaArray[],
        version: '0',
        notional: [0.0, 0.0, 0.0, 1.0] as rgbaArray,
      };

    this.loadHiddenLegendFlags_();
    this.resetObjectTypeFlags();
    this.colorBuffer = renderer.gl.createBuffer();
    this.pickableBuffer = renderer.gl.createBuffer();

    /*
     * `DotsManager.buffers` holds a copy of these references, taken once in setColorScheme.
     * Creating fresh buffers here without re-pointing it leaves that copy addressing a buffer
     * nothing reads, which is how per-dot pickability writes went silently nowhere.
     */
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    if (dotsManagerInstance?.buffers) {
      dotsManagerInstance.buffers.color = this.colorBuffer;
      dotsManagerInstance.buffers.pickability = this.pickableBuffer;
    }

    // Initialize color worker if registry is provided
    if (threadsRegistry && !settingsManager.isDisablePropagationWorkers) {
      this.initColorWorker_(threadsRegistry);
    }

    // A profile switch or account sync replaced the stored scheme, dot colours or legend hides: show them now, not on the next load
    registerAccountKeyApplier(StorageKey.COLOR_SCHEME, (raw) => {
      this.pendingRemote_.scheme = { raw };

      return this.applyPendingRemote_;
    });
    registerAccountKeyApplier(StorageKey.LEGEND_HIDDEN_FLAGS, (raw) => {
      this.loadHiddenLegendFlags_(raw);
      this.resetObjectTypeFlags();
      this.pendingRemote_.isLegend = true;

      return this.applyPendingRemote_;
    });
    registerAccountKeyApplier(StorageKey.SETTINGS_DOT_COLORS, (raw) => {
      this.pendingRemote_.isDotColors = this.loadSyncedDotColors_(raw) || this.pendingRemote_.isDotColors;

      return this.applyPendingRemote_;
    });

    // Create the color buffers as soon as the position cruncher is ready
    EventBus.getInstance().on(EventBusEvent.onCruncherReady, (): void => {
      const catalogManagerInstance = ServiceLocator.getCatalogManager();
      const cachedColorScheme = PersistenceManager.getInstance().getItem(StorageKey.COLOR_SCHEME);
      let possibleColorScheme: ColorScheme | null = null;

      /*
       * We don't want to reload a cached group color scheme because we might not have a search
       * this can result in all dots turning black
       */
      if (cachedColorScheme) {
        EventBus.getInstance().emit(EventBusEvent.colorSchemeLayerChange, cachedColorScheme);
        possibleColorScheme = this.colorSchemeInstances[cachedColorScheme === 'CelestrakColorScheme' ? 'ObjectTypeColorScheme' : cachedColorScheme] as ColorScheme;
      }
      this.currentColorScheme = possibleColorScheme ?? this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(this.colorSchemeInstances)[0];
      this.lastColorScheme = this.currentColorScheme;

      // A new or reloaded catalog invalidates anything a scheme derived from the old one
      this.invalidateSchemeCaches_();

      // Generate some buffers
      this.colorData = new Float32Array(catalogManagerInstance.numObjects * 4);
      this.pickableData = new Int8Array(catalogManagerInstance.numObjects);
      this.isColorBufferDirty_ = true;

      // Send catalog data to color worker
      if (this.colorCruncher_?.isReady) {
        this.sendCatalogToWorker_();
        this.sendAllStateToWorker_();
        this.workerReady_ = true;
        this.useWorkerMode_ = ColorSchemeManager.WORKER_SUPPORTED_SCHEMES_.has(this.currentColorScheme?.id);
      }

      this.calculateColorBuffers(true);
      this.isReady = true;

      // This helps keep the inview colors up to date
      if (!this.hasRegisteredOffsetListener_) {
        this.hasRegisteredOffsetListener_ = true;
        EventBus.getInstance().on(EventBusEvent.staticOffsetChange, () => {
          setTimeout(() => {
            if (this.useWorkerMode_) {
              this.colorCruncher_?.sendForceRecolor();
            } else {
              this.calcColorBufsNextCruncher();
            }
          }, 1000);
        });
      }
    });

    // Handle color buffer results from worker
    EventBus.getInstance().on(EventBusEvent.onColorBufferReady, () => {
      if (!this.colorCruncher_) {
        return;
      }

      // During a multi-frame offscreen capture the capture owns colorData
      // (photometric colors); applying a worker result would overwrite them
      // mid-exposure. Drop it - the next result after captureEnd lands normally.
      if (ServiceLocator.getRenderer()?.isCapturing) {
        return;
      }
      const data = this.colorCruncher_.consumeColorData();

      if (data && data.colorData.length === this.colorData.length && data.pickableData.length === this.pickableData.length) {
        this.hideDockedDots_(data.colorData, data.pickableData);
        let first = 0;
        let end = data.pickableData.length;

        // Trim unchanged ends. A few bodies can change pickability even on an idle globe.
        if (
          !this.isColorBufferDirty_ &&
          this.colorBufferOneTime &&
          this.pickableBufferOneTime &&
          !this.fovFadeAlpha_ &&
          !this.objectColorOverrides_.size &&
          !ServiceLocator.getDotsManager()?.edits.colors.size &&
          this.lastUploadedSelSat_ < 0 &&
          this.lastUploadedSecSat_ < 0 &&
          this.lastUploadedHovSat_ < 0
        ) {
          while (first < end && this.matchesWorkerDot_(first, data.colorData, data.pickableData)) {
            first++;
          }
          if (first === end) {
            return;
          }
          while (end > first && this.matchesWorkerDot_(end - 1, data.colorData, data.pickableData)) {
            end--;
          }
        } else {
          this.isColorBufferDirty_ = true;
        }
        this.colorData.set(data.colorData.subarray(first * 4, end * 4), first * 4);
        this.pickableData.set(data.pickableData.subarray(first, end), first);
        // Save clean copy before overlay so setFovFadeAlpha can reapply without compounding
        if (this.fovFadeAlpha_) {
          if (!this.cleanColorData_ || this.cleanColorData_.length !== this.colorData.length) {
            this.cleanColorData_ = new Float32Array(this.colorData.length);
          }
          this.cleanColorData_.set(this.colorData);
        }
        this.applyFovFadeOverlay_();
        this.setSelectedAndHoverBuffer_();
        this.sendColorBufferToGpu(first, end);
      }
    });

    // Forward position cruncher data to color worker
    EventBus.getInstance().on(EventBusEvent.onCruncherMessage, () => {
      if (!this.useWorkerMode_ || !this.colorCruncher_) {
        return;
      }
      const dotsManager = ServiceLocator.getDotsManager();

      this.colorCruncher_.sendDynamicUpdate(dotsManager.inViewData, dotsManager.inSunData, dotsManager.getSatVel(), settingsManager.dotsOnScreen);
    });

    EventBus.getInstance().on(EventBusEvent.layerUpdated, () => {
      if (settingsManager.isDisableSensors) {
        const sensorBox = document.querySelector('.layers-sensor-box')?.parentElement as HTMLElement;
        const inFOVBox = document.querySelector('.layers-inFOV-box')?.parentElement as HTMLElement;

        if (sensorBox) {
          hideEl(sensorBox);
        }

        if (inFOVBox) {
          hideEl(inFOVBox);
        }
      }

      if (settingsManager.isDisableLaunchSites) {
        const launchSiteBox = document.querySelector('.layers-facility-box')?.parentElement as HTMLElement;

        if (launchSiteBox) {
          hideEl(launchSiteBox);
        }
      }

      // Forward updated layer/flag state to worker
      this.forwardObjectTypeFlagsToWorker_();
    });

    // Forward filter changes (from FilterMenuPlugin) to worker
    EventBus.getInstance().on(EventBusEvent.filterChanged, () => {
      if (this.useWorkerMode_ && this.colorCruncher_) {
        this.forwardFiltersToWorker_();
        // Filter menu also bridges isDisableSensors/isDisableLaunchSites,
        // so forward updated settings and flags to the worker too.
        this.forwardSettingsToWorker_();
        this.forwardObjectTypeFlagsToWorker_();
        this.colorCruncher_.sendForceRecolor();
      }
    });

    // Forward sensor changes to worker so isSensorManagerLoaded/sensorType stay current
    EventBus.getInstance().on(EventBusEvent.setSensor, () => {
      if (this.useWorkerMode_ && this.colorCruncher_) {
        this.forwardSettingsToWorker_();
      }
    });
    EventBus.getInstance().on(EventBusEvent.resetSensor, () => {
      if (this.useWorkerMode_ && this.colorCruncher_) {
        this.forwardSettingsToWorker_();
      }
    });

    EventBus.getInstance().on(EventBusEvent.catalogReloaded, () => {
      this.invalidateSchemeCaches_();
    });

    EventBus.getInstance().on(EventBusEvent.update, () => {
      // In worker mode, colors arrive asynchronously via onColorBufferReady
      if (this.useWorkerMode_) {
        // Still need to apply selected/hover overlay each frame for responsiveness
        this.setSelectedAndHoverBuffer_();
        this.sendColorBufferToGpu();

        return;
      }
      /*
       * Update Colors
       * NOTE: We used to skip this when isDragging was true, but its so efficient that doesn't seem necessary anymore
       */
      this.calculateColorBuffers(false); // avoid recalculating ALL colors
    });

    EventBus.getInstance().emit(EventBusEvent.colorSchemeLayerChange, this.currentColorScheme.id);
  }

  isInView(obj: BaseObject) {
    return ServiceLocator.getDotsManager().inViewData?.[Number(obj.id)] === 1 && this.currentColorScheme?.objectTypeFlags.inFOV;
  }
  isInViewOff(obj: BaseObject) {
    return ServiceLocator.getDotsManager().inViewData?.[Number(obj.id)] === 1 && !this.currentColorScheme?.objectTypeFlags.inFOV;
  }
  isOperationalPayloadOff(obj: BaseObject) {
    return (
      settingsManager.filter?.operationalPayloads === false &&
      obj.type === SpaceObjectType.PAYLOAD &&
      (obj as Satellite).status !== PayloadStatus.NONOPERATIONAL &&
      (obj as Satellite).status !== PayloadStatus.UNKNOWN
    );
  }
  isNonOperationalPayloadOff(obj: BaseObject) {
    return (
      settingsManager.filter?.nonOperationalPayloads === false &&
      obj.type === SpaceObjectType.PAYLOAD &&
      ((obj as Satellite).status === PayloadStatus.NONOPERATIONAL || (obj as Satellite).status === PayloadStatus.UNKNOWN)
    );
  }
  isRocketBodyOff(obj: BaseObject) {
    return settingsManager.filter?.rocketBodies === false && obj.type === SpaceObjectType.ROCKET_BODY;
  }
  isDebrisOff(obj: BaseObject) {
    return settingsManager.filter?.debris === false && obj.type === SpaceObjectType.DEBRIS;
  }
  isUnknownTypeOff(obj: BaseObject) {
    return settingsManager.filter?.unknownType === false && obj.type === SpaceObjectType.UNKNOWN;
  }
  isNotionalSatOff(obj: BaseObject) {
    return settingsManager.filter?.notionalSatellites === false && obj.type === SpaceObjectType.NOTIONAL;
  }
  isvLeoSatOff(obj: BaseObject) {
    // OemObject passes isSatellite() but has no apogee — guard so the
    // altitude filter doesn't silently fail open (undefined < N is false).
    return settingsManager.filter?.vLEOSatellites === false && obj instanceof Satellite && obj.apogee < 400;
  }
  isLeoSatOff(obj: BaseObject) {
    return settingsManager.filter?.lEOSatellites === false && obj instanceof Satellite && obj.apogee < 6000 && obj.apogee >= 400;
  }
  isMeoSatOff(obj: BaseObject) {
    return settingsManager.filter?.mEOSatellites === false && obj instanceof Satellite && obj.eccentricity < 0.1 && obj.apogee >= 6000 && obj.apogee < 34786;
  }
  isHeoSatOff(obj: BaseObject) {
    return settingsManager.filter?.hEOSatellites === false && obj instanceof Satellite && obj.eccentricity >= 0.1 && obj.apogee <= 39786;
  }
  isGeoSatOff(obj: BaseObject) {
    return settingsManager.filter?.gEOSatellites === false && obj instanceof Satellite && obj.eccentricity < 0.1 && obj.apogee >= 34786 && obj.apogee < 36786;
  }
  isXGeoSatOff(obj: BaseObject) {
    return settingsManager.filter?.xGEOSatellites === false && obj instanceof Satellite && ((obj.eccentricity < 0.1 && obj.apogee > 36786) || obj.apogee > 39786);
  }
  isUnitedStatesOff(obj: BaseObject) {
    return settingsManager.filter?.unitedStates === false && (obj as Satellite)?.country === 'US';
  }
  isUnitedKingdomOff(obj: BaseObject) {
    return settingsManager.filter?.unitedKingdom === false && (obj as Satellite)?.country === 'UK';
  }
  isFranceOff(obj: BaseObject) {
    return settingsManager.filter?.france === false && (obj as Satellite)?.country === 'F';
  }
  isGermanyOff(obj: BaseObject) {
    return settingsManager.filter?.germany === false && (obj as Satellite)?.country === 'D';
  }
  isJapanOff(obj: BaseObject) {
    return settingsManager.filter?.japan === false && (obj as Satellite)?.country === 'J';
  }
  isChinaOff(obj: BaseObject) {
    return settingsManager.filter?.china === false && (obj as Satellite)?.country === 'CN';
  }
  isIndiaOff(obj: BaseObject) {
    return settingsManager.filter?.india === false && (obj as Satellite)?.country === 'IN';
  }
  isRussiaOff(obj: BaseObject) {
    return settingsManager.filter?.russia === false && (obj as Satellite)?.country === 'RU';
  }
  isUssrOff(obj: BaseObject) {
    return settingsManager.filter?.uSSR === false && (obj as Satellite)?.country === 'SU';
  }
  isSouthKoreaOff(obj: BaseObject) {
    return settingsManager.filter?.southKorea === false && (obj as Satellite)?.country === 'KR';
  }
  isAustraliaOff(obj: BaseObject) {
    return settingsManager.filter?.australia === false && (obj as Satellite)?.country === 'AU';
  }
  isOtherCountriesOff(obj: BaseObject) {
    return settingsManager.filter?.otherCountries === false && !['US', 'UK', 'F', 'D', 'J', 'CN', 'IN', 'RU', 'SU', 'KR', 'AU'].includes((obj as Satellite)?.country);
  }
  isJscVimpelSatOff(obj: BaseObject) {
    return settingsManager.filter?.vimpelSatellites === false && (obj as Satellite)?.source === CatalogSource.VIMPEL;
  }
  isCelestrakSatOff(obj: BaseObject) {
    return settingsManager.filter?.celestrakSatellites === false && (obj as Satellite)?.source === CatalogSource.CELESTRAK;
  }
  isCelestrakSupSatOff(obj: BaseObject) {
    return settingsManager.filter?.celestrakSupSatellites === false && (obj as Satellite)?.source === CatalogSource.CELESTRAK_SUP;
  }
  isSatnogsSatOff(obj: BaseObject) {
    return settingsManager.filter?.satnogsSatellites === false && (obj as Satellite)?.source === CatalogSource.SATNOGS;
  }
  isStarlinkSatOff(obj: BaseObject) {
    return settingsManager.filter?.starlinkSatellites === false && obj.name?.includes('STARLINK');
  }

  reloadColors() {
    this.colorTheme = settingsManager.colors;
  }

  resetObjectTypeFlags() {
    this.objectTypeFlags.starLow = true;
    this.objectTypeFlags.starMed = true;
    this.objectTypeFlags.starHi = true;

    for (const colorScheme in this.colorSchemeInstances) {
      if (Object.hasOwn(this.colorSchemeInstances, colorScheme)) {
        this.colorSchemeInstances[colorScheme].resetObjectTypeFlags();
      }
    }

    this.applyHiddenLegendFlags_();
  }

  /** True when the user hid this legend class (it stays hidden in every scheme that has it). */
  isLegendFlagHidden(flag: string): boolean {
    return this.hiddenLegendFlags_.has(flag);
  }

  /** Records a legend hide/show so it survives scheme switches and reloads. */
  setLegendFlagHidden(flag: string, isHidden: boolean): void {
    if (isHidden) {
      this.hiddenLegendFlags_.add(flag);
    } else {
      this.hiddenLegendFlags_.delete(flag);
    }

    PersistenceManager.getInstance().saveItem(StorageKey.LEGEND_HIDDEN_FLAGS, JSON.stringify([...this.hiddenLegendFlags_]));
  }

  /** What the keys applied in the current batch changed; {@link applyPendingRemote_} shows it once. */
  private pendingRemote_: { scheme: { raw: string | null } | null; isLegend: boolean; isDotColors: boolean } = { scheme: null, isLegend: false, isDotColors: false };

  /**
   * Show an applied colour scheme, dot colours and legend hides in the running app through the same path a menu pick takes
   * (setColorScheme). No stored scheme means the default scheme, shown without being written. Before the catalog is ready
   * nothing is drawn yet, and the onCruncherReady handler reads the stored scheme itself.
   */
  private readonly applyPendingRemote_ = (): void => {
    const { scheme, isLegend, isDotColors } = this.pendingRemote_;

    this.pendingRemote_ = { scheme: null, isLegend: false, isDotColors: false };

    if (!this.isReady || (!scheme && !isLegend && !isDotColors)) {
      return;
    }

    const storedScheme = scheme?.raw ? this.colorSchemeInstances[scheme.raw === 'CelestrakColorScheme' ? 'ObjectTypeColorScheme' : scheme.raw] : null;
    const target = scheme ? (storedScheme ?? this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? this.currentColorScheme) : this.currentColorScheme;

    if (scheme && !storedScheme && target) {
      /*
       * Nothing stored, or the stored scheme is not registered in this build: show the fallback for display only, without
       * writing it over the profile's value (which would upload it). A later pick by the user saves as usual.
       */
      this.isDisplayOnlyApply_ = true;
    }

    if (target) {
      try {
        this.setColorScheme(target as ColorScheme, true);
      } finally {
        this.isDisplayOnlyApply_ = false;
      }
    }
  };

  /**
   * Adopt account-synced dot colours (SETTINGS_DOT_COLORS) as the live colour theme. A value from a
   * different colour-table version is ignored, as at start-up. Returns true when the theme changed.
   */
  private loadSyncedDotColors_(stored: string | null): boolean {
    // No stored colours: the default theme the session booted with
    const raw = stored ?? getAccountKeyDefault(StorageKey.SETTINGS_DOT_COLORS);
    let parsed: unknown = null;

    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      return false;
    }

    if (!parsed || typeof parsed !== 'object' || (parsed as { version?: unknown }).version !== settingsManager.colors?.version) {
      return false;
    }

    settingsManager.colors = parsed as typeof settingsManager.colors;
    this.reloadColors();

    return true;
  }

  private loadHiddenLegendFlags_(stored?: string | null): void {
    this.hiddenLegendFlags_.clear();
    const raw = stored === undefined ? PersistenceManager.getInstance().getItem(StorageKey.LEGEND_HIDDEN_FLAGS) : stored;

    if (!raw) {
      return;
    }

    try {
      const parsed: unknown = JSON.parse(raw);

      if (Array.isArray(parsed)) {
        for (const flag of parsed) {
          if (typeof flag === 'string' && flag.length > 0) {
            this.hiddenLegendFlags_.add(flag);
          }
        }
      }
    } catch {
      errorManagerInstance.debug('Ignoring unreadable legend hidden flags');
    }
  }

  /** Re-applies the user's legend hides to the manager and to every scheme that has the class. */
  private applyHiddenLegendFlags_(): void {
    const managerFlags = this.objectTypeFlags as Record<string, boolean>;

    for (const flag of this.hiddenLegendFlags_) {
      if (Object.hasOwn(managerFlags, flag)) {
        managerFlags[flag] = false;
      }

      for (const colorScheme in this.colorSchemeInstances) {
        if (!Object.hasOwn(this.colorSchemeInstances, colorScheme)) {
          continue;
        }
        const schemeFlags = this.colorSchemeInstances[colorScheme].objectTypeFlags as Record<string, boolean> | undefined;

        if (schemeFlags && Object.hasOwn(schemeFlags, flag)) {
          schemeFlags[flag] = false;
        }
      }
    }
  }

  setColorScheme(scheme: ColorScheme, isForceRecolor?: boolean) {
    try {
      const dotsManagerInstance = ServiceLocator.getDotsManager();
      const uiManagerInstance = ServiceLocator.getUiManager();

      EventBus.getInstance().emit(EventBusEvent.colorSchemeLayerChange, scheme.id);
      uiManagerInstance.colorSchemeChangeAlert(scheme);

      scheme ??= this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(this.colorSchemeInstances)[0];

      if (scheme instanceof ColorScheme) {
        const previousScheme = this.currentColorScheme;

        this.currentColorScheme = this.colorSchemeInstances[scheme.id];
        // The scheme being left keeps no catalog scan (and no references into the catalog) while unselected
        if (previousScheme && previousScheme !== this.currentColorScheme) {
          previousScheme.invalidateCache?.();
        }
        // Selecting a scheme (again) rebuilds whatever it caches from the catalog
        this.currentColorScheme.invalidateCache();
        this.currentColorSchemeUpdate = this.colorSchemeInstances[scheme.id].update;
      } else {
        throw new Error('Color scheme is not a valid color scheme');
      }

      // Toggle worker mode based on whether this scheme is worker-supported
      if (this.workerReady_ && this.colorCruncher_) {
        const isSupported = ColorSchemeManager.WORKER_SUPPORTED_SCHEMES_.has(scheme.id);

        this.useWorkerMode_ = isSupported;
        if (isSupported) {
          this.colorCruncher_.sendSchemeChange(scheme.id, this.isUseGroupColorScheme);
          this.forwardObjectTypeFlagsToWorker_();
          this.forwardParamsToWorker_();
          this.forwardColorThemeToWorker_();
          this.forwardSettingsToWorker_();
        }
      }

      this.calculateColorBuffers(isForceRecolor);
      if (this.colorBuffer && this.pickableBuffer) {
        dotsManagerInstance.buffers.color = this.colorBuffer;
        dotsManagerInstance.buffers.pickability = this.pickableBuffer;
      } else {
        throw new Error('Color or pickable buffer is not initialized');
      }

      /*
       * Save here, not in calculateColorBuffers — worker-mode schemes bail out of that method early. A stored id this
       * build does not know is shown as the fallback for display only, so applying any scheme for real (the fallback
       * included) replaces it.
       */
      const isStoredUnknown = !this.isDisplayOnlyApply_ && this.isStoredSchemeUnknown_();

      if (this.currentColorScheme?.id && (this.lastColorScheme?.id !== this.currentColorScheme?.id || isStoredUnknown)) {
        EventBus.getInstance().emit(EventBusEvent.urlUpdateRequested, false);
        if (!this.isDisplayOnlyApply_) {
          PersistenceManager.getInstance().saveItem(StorageKey.COLOR_SCHEME, this.currentColorScheme.id);
        }
        this.lastColorScheme = this.currentColorScheme;
      }

      EventBus.getInstance().emit(EventBusEvent.colorSchemeChanged, Object.freeze({ id: scheme.id, name: (scheme as { name?: string }).name ?? scheme.constructor.name }));
    } catch (error) {
      // If we can't load the color scheme, just use the default
      errorManagerInstance.log(error);
      this.currentColorSchemeUpdate = this.colorSchemeInstances[settingsManager.defaultColorScheme]?.update ?? Object.values(this.colorSchemeInstances)[0].update;
      this.calculateColorBuffers(isForceRecolor);
    }
  }

  /** True when the stored scheme id is set but not registered in this build. */
  private isStoredSchemeUnknown_(): boolean {
    const storedId = PersistenceManager.getInstance().getItem(StorageKey.COLOR_SCHEME);

    return !!storedId && !this.colorSchemeInstances[storedId];
  }

  setToGroupColorScheme() {
    this.isUseGroupColorScheme = true;
    // Forward to worker
    if (this.useWorkerMode_ && this.colorCruncher_) {
      this.colorCruncher_.sendSchemeChange(this.currentColorScheme.id, true);
      this.forwardGroupToWorker_();
      if (this.isTransparentColorStale_()) {
        this.forwardSettingsToWorker_();
      }
    }
  }

  /** The color worker knows nothing about docking, so blank the docked vehicles in its result. */
  private hideDockedDots_(colors: Float32Array, picking: Int8Array): void {
    for (const id of getDockedIds()) {
      if (id * 4 + 3 < colors.length) {
        colors.fill(0, id * 4, id * 4 + 4);
        picking[id] = Pickable.No;
      }
    }
  }

  private matchesWorkerDot_(id: number, colors: Float32Array, picking: Int8Array): boolean {
    const i = id * 4;

    return (
      picking[id] === this.pickableData[id] &&
      colors[i] === this.colorData[i] &&
      colors[i + 1] === this.colorData[i + 1] &&
      colors[i + 2] === this.colorData[i + 2] &&
      colors[i + 3] === this.colorData[i + 3]
    );
  }

  private getColorIfDisabledSat_(objectData: BaseObject[], i: number): ColorInformation | null {
    const sat = objectData[i] as Satellite;

    // A visiting vehicle docked to a station is folded into the host's dot (#463)
    if (isDocked(sat.id)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }

    // Optimize for the most common cases first

    if (this.isDebrisOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isJscVimpelSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isStarlinkSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isCelestrakSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isCelestrakSupSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isSatnogsSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isUnitedStatesOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isUnitedKingdomOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isFranceOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isGermanyOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isJapanOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isChinaOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isIndiaOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isRussiaOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isUssrOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isSouthKoreaOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isAustraliaOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isOtherCountriesOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isvLeoSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isXGeoSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isLeoSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isOperationalPayloadOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isNonOperationalPayloadOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isRocketBodyOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isUnknownTypeOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isNotionalSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isHeoSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isMeoSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }
    if (this.isGeoSatOff(sat)) {
      return {
        color: [0, 0, 0, 0],
        pickable: Pickable.No,
      };
    }

    return null;
  }

  private calcFirstAndLastDot_(isForceRecolor: boolean) {
    let firstDotToColor = 0;
    let lastDotToColor = settingsManager.dotsOnScreen;
    // If this is the same color scheme then we don't need to recolor everything

    if (!isForceRecolor && this.currentColorScheme === this.lastColorScheme) {
      if (this.lastDotColored < settingsManager.dotsOnScreen) {
        firstDotToColor = this.lastDotColored;
        lastDotToColor = firstDotToColor + (settingsManager.dotsPerColor ?? this.DOTS_PER_CALC);
        if (lastDotToColor > settingsManager.dotsOnScreen) {
          lastDotToColor = settingsManager.dotsOnScreen;
        }
      } else {
        lastDotToColor = settingsManager.dotsPerColor ?? this.DOTS_PER_CALC;
        lastDotToColor = Math.min(lastDotToColor, settingsManager.dotsOnScreen);
      }

      this.lastDotColored = lastDotToColor;
    } else {
      this.lastDotColored = 0;
    }

    return { firstDotToColor, lastDotToColor };
  }

  private calculateBufferDataVelocity_(firstDotToColor: number, lastDotToColor: number, satData: BaseObject[], satVel: Float32Array, params: ColorSchemeParams) {
    for (let i = firstDotToColor; i < lastDotToColor; i++) {
      (satData[i] as unknown as { totalVelocity: number }).totalVelocity = Math.sqrt(
        satVel[i * 3] * satVel[i * 3] + satVel[i * 3 + 1] * satVel[i * 3 + 1] + satVel[i * 3 + 2] * satVel[i * 3 + 2]
      );
      this.calculateBufferData_(i, satData, params);
    }
  }

  private calculateBufferDataLoop_(firstDotToColor: number, lastDotToColor: number, satData: BaseObject[], params: ColorSchemeParams) {
    for (let i = firstDotToColor; i < lastDotToColor; i++) {
      this.calculateBufferData_(i, satData, params);
    }
  }

  /**
   * Blanks Earth-orbit traffic once the view is no longer about Earth orbit.
   *
   * `maxZoomDistance` past 2e6 km is the marker for that: it is only ever set by centering on
   * a body other than Earth or the Moon. From Mars the whole GP catalog is a sub-pixel smear
   * 2e8 km away, so drawing it is noise at best and a click target at worst.
   *
   * This lives here, ahead of the scheme, rather than inside each scheme's own early-exit
   * chain, for two reasons the app has already been bitten by. Only 2 of the 18 schemes had
   * the rule, so switching to Velocity or RCS put all 52,590 satellites back on screen at the
   * Sun view (measured). And where it did exist it sat ABOVE the star check and took the
   * entire 9,096-star sky with it. One rule, one place, and the three exemptions stated once.
   */
  private getColorIfHiddenAtSolarSystemScale_(obj: BaseObject): ColorInformation | null {
    if (settingsManager.maxZoomDistance <= 2e6) {
      return null;
    }

    /*
     * Planets and OEM/deep-space objects are the whole point of these views, and the stars
     * are the backdrop they are seen against - they are camera-anchored to a fixed shell and
     * belong at every scale.
     */
    const oemSource = (obj as OemObject).source ?? '';

    if (obj instanceof Planet || oemSource === 'OEM Import' || oemSource === 'KeepTrack' || obj.isStar()) {
      return null;
    }

    return {
      color: this.colorTheme.deselected,
      pickable: Pickable.No,
    };
  }

  private calculateBufferData_(i: number, satData: BaseObject[], params: ColorSchemeParams) {
    let colors = this.getColorIfHiddenAtSolarSystemScale_(satData[i]) ?? this.getColorIfDisabledSat_(satData, i);

    if (this.isUseGroupColorScheme) {
      colors ??= this.currentColorScheme?.updateGroup(satData[i], params) ?? this.currentColorSchemeUpdate(satData[i], params);
    } else {
      colors ??= this.currentColorScheme?.update(satData[i], params) ?? this.currentColorSchemeUpdate(satData[i], params);
    }

    if (!colors?.color) {
      throw new Error(`Color information is missing for satellite at index ${i}`);
    }

    this.colorData[i * 4] = colors.color[0]; // R
    this.colorData[i * 4 + 1] = colors.color[1]; // G
    this.colorData[i * 4 + 2] = colors.color[2]; // B
    this.colorData[i * 4 + 3] = colors.color[3]; // A
    this.pickableData[i] = colors.pickable;
  }

  private calculateParams_(): ColorSchemeParams {
    const params = {
      year: 0,
      jday: 0,
      orbitDensity: [] as DensityBin[],
      orbitDensityMax: 0,
      orbitalPlaneDensity: [] as number[][],
      orbitalPlaneDensityMax: 0,
    };

    if (this.currentColorScheme) {
      const params_ = this.currentColorScheme.calculateParams();

      if (params_) {
        params.year = params_.year ?? params.year;
        params.jday = params_.jday ?? params.jday;
        params.orbitDensity = params_.orbitDensity ?? params.orbitDensity;
        params.orbitDensityMax = params_.orbitDensityMax ?? params.orbitDensityMax;
        params.orbitalPlaneDensity = params_.orbitalPlaneDensity ?? params.orbitalPlaneDensity;
        params.orbitalPlaneDensityMax = params_.orbitalPlaneDensityMax ?? params.orbitalPlaneDensityMax;
      }
    }

    return params;
  }

  private preValidateColorScheme_(isForceRecolor = false) {
    // Confirm we are using a valid color scheme
    if (!Object.keys(this.colorSchemeInstances).includes(this.currentColorScheme.id)) {
      this.currentColorScheme = this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(this.colorSchemeInstances)[0];
    }

    if (this.isUseGroupColorScheme) {
      const watchlistMenu = getEl('watchlist-menu');
      const watchlistTransform = watchlistMenu?.style.transform ?? '';

      if (
        ServiceLocator.getUiManager().searchManager.getCurrentSearch() === '' &&
        !ServiceLocator.getUiManager().searchManager.isGroupHighlightHeld &&
        watchlistTransform !== 'translateX(0px)' &&
        !FeatureProviders.timeReplay?.isActive()
      ) {
        this.isUseGroupColorScheme = false;
      }
    }

    if (!isForceRecolor) {
      // Verify we are using a valid color scheme
      for (const colorSchemeInstanceKey in this.colorSchemeInstances) {
        if ((this.colorSchemeInstances[colorSchemeInstanceKey] as ColorScheme) === this.currentColorScheme) {
          return;
        }
      }

      this.setColorScheme(this.colorSchemeInstances[settingsManager.defaultColorScheme] ?? Object.values(this.colorSchemeInstances)[0]);
    }
  }

  /**
   * Set or clear the FOV fade alpha overlay.
   * When set, each satellite's alpha is multiplied by the corresponding value before GPU upload.
   */
  setFovFadeAlpha(alpha: Float32Array | null): void {
    const hadOverlay = this.fovFadeAlpha_ !== null;

    this.fovFadeAlpha_ = alpha;

    if (this.colorData.length === 0) {
      return;
    }

    // Restore clean color data before reapplying overlay to avoid compounding
    if (this.cleanColorData_ && this.cleanColorData_.length === this.colorData.length) {
      this.colorData.set(this.cleanColorData_);
    } else if (alpha && !hadOverlay) {
      // First time enabling the overlay with no clean snapshot yet: the current
      // buffer is un-overlaid, so capture it as the base for future reapplies.
      // Without this, rapid partial updates arriving before the next recolor
      // (e.g. the worker's progressive sweep while the sim is paused) would
      // compound the fade and darken everything.
      this.cleanColorData_ = new Float32Array(this.colorData);
    }

    if (!alpha) {
      // Clearing the overlay — discard clean copy
      this.cleanColorData_ = null;
    }

    // Restoring clean data and/or (re)applying the overlay rewrote colorData.
    this.isColorBufferDirty_ = true;
    this.applyFovFadeOverlay_();
    this.setSelectedAndHoverBuffer_();
    this.sendColorBufferToGpu();
  }

  /** Multiply each object's alpha channel by the FOV fade multiplier. */
  private applyFovFadeOverlay_(): void {
    if (!this.fovFadeAlpha_) {
      return;
    }
    const n = Math.min(this.colorData.length / 4, this.fovFadeAlpha_.length);

    for (let i = 0; i < n; i++) {
      this.colorData[i * 4 + 3] *= this.fovFadeAlpha_[i];
    }
    this.isColorBufferDirty_ = true;
  }

  /**
   * Re-upload colorData to the GPU after an external system wrote per-object
   * colors directly (e.g. the optical-simulation capture's photometric pass).
   */
  uploadColorDataToGpu(): void {
    // An external system wrote colorData directly, so force the upload.
    this.isColorBufferDirty_ = true;
    this.sendColorBufferToGpu();
  }

  /**
   * Sends the color buffer to the GPU
   */
  private sendColorBufferToGpu(firstDot = 0, endDot = 0) {
    // Both worker and main-thread updates can supply a changed range.
    const full = this.isColorBufferDirty_ || !this.colorBufferOneTime || !this.pickableBufferOneTime;

    if (!full && endDot <= firstDot) {
      return;
    }

    // Worker replies can still arrive while the scene is waiting for context recovery.
    if (ServiceLocator.getRenderer()?.isContextLost) {
      this.isColorBufferDirty_ = true;

      return;
    }
    const gl = this.gl_;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer);
    // And update it
    if (!this.colorBufferOneTime) {
      gl.bufferData(gl.ARRAY_BUFFER, this.colorData, gl.DYNAMIC_DRAW);
      this.colorBufferOneTime = true;
    } else if (full) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.colorData);
    } else {
      gl.bufferSubData(gl.ARRAY_BUFFER, firstDot * 4 * this.colorData.BYTES_PER_ELEMENT, this.colorData.subarray(firstDot * 4, endDot * 4));
    }

    // Next the buffer for which objects can be picked -- different than what color they are on the pickable frame (that is in the dots class)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pickableBuffer);
    if (!this.pickableBufferOneTime) {
      gl.bufferData(gl.ARRAY_BUFFER, this.pickableData, gl.DYNAMIC_DRAW);
      this.pickableBufferOneTime = true;
    } else if (full) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.pickableData);
    } else {
      gl.bufferSubData(gl.ARRAY_BUFFER, firstDot * this.pickableData.BYTES_PER_ELEMENT, this.pickableData.subarray(firstDot, endDot));
    }
    this.pickableUploadGeneration++;
    ServiceLocator.getDotsManager()?.edits.onColorsReplaced();

    this.isColorBufferDirty_ = false;
  }

  /** Plugin-provided override for selected satellite dot color (e.g. flat map uses red since mesh is hidden). */
  static selectedColorOverride: rgbaArray | null = null;

  /**
   * Dot color for the secondary object: the secondary orbit color
   * (orbitSelectColor2) at full opacity, so the dot, its orbit line, and the
   * primary-to-secondary line read as one object distinct from the red primary.
   */
  static getSecondarySelectedColor(): rgbaArray {
    const orbitColor = settingsManager.orbitSelectColor2 ?? [0.0, 0.4, 1.0, 0.9];

    return [orbitColor[0], orbitColor[1], orbitColor[2], 1.0];
  }

  /**
   * Per-object color overrides (embed API setObjectStyle). Applied after the active scheme has written colorData, in
   * the same per-frame stage as the selected/hover colors, so they survive every scheme update in main-thread and
   * worker mode. Selected, secondary and hover colors still win.
   */
  private readonly objectColorOverrides_ = new Map<number, rgbaArray>();

  /** Pins one object to a color regardless of the active scheme; null removes the override. */
  setObjectColorOverride(id: number, color: rgbaArray | null): void {
    if (color) {
      // Rounded to float32 so the per-frame equality check against colorData (Float32Array) holds once written
      this.objectColorOverrides_.set(id, [Math.fround(color[0]), Math.fround(color[1]), Math.fround(color[2]), Math.fround(color[3])]);
      this.isColorBufferDirty_ = true;

      return;
    }
    if (this.objectColorOverrides_.delete(id)) {
      this.restoreSchemeColor_(id);
      this.isColorBufferDirty_ = true;
    }
  }

  /** Whether an override is pinned for this object. */
  hasObjectColorOverride(id: number): boolean {
    return this.objectColorOverrides_.has(id);
  }

  private applyObjectColorOverrides_(): void {
    if (this.objectColorOverrides_.size === 0) {
      return;
    }
    const dotCount = this.colorData.length / 4;

    for (const [id, color] of this.objectColorOverrides_) {
      if (id < 0 || id >= dotCount) {
        continue;
      }
      const o = id * 4;

      if (this.colorData[o] !== color[0] || this.colorData[o + 1] !== color[1] || this.colorData[o + 2] !== color[2] || this.colorData[o + 3] !== color[3]) {
        this.colorData[o] = color[0];
        this.colorData[o + 1] = color[1];
        this.colorData[o + 2] = color[2];
        this.colorData[o + 3] = color[3];
        this.isColorBufferDirty_ = true;
      }
    }
  }

  private setSelectedAndHoverBuffer_() {
    this.applyObjectColorOverrides_();
    const selSat = FocusTarget.getInstance().primaryId;
    const secSat = FocusTarget.getInstance().secondaryId;
    const hovSatForDirty = ServiceLocator.getHoverManager().hoveringSat;

    this.setSecondaryBuffer_(secSat, selSat);

    // The selected/hover dots are re-written every frame with the same values
    // while the selection is static, so treat only a *change* as a reason to
    // re-upload. hover-manager also does its own targeted upload on hover change;
    // marking dirty here keeps the CPU buffer and GPU consistent for the periodic
    // full upload regardless.
    if (selSat !== this.lastUploadedSelSat_ || hovSatForDirty !== this.lastUploadedHovSat_) {
      this.isColorBufferDirty_ = true;
      this.lastUploadedSelSat_ = selSat;
      this.lastUploadedHovSat_ = hovSatForDirty;
    }

    if (selSat !== -1) {
      // Selected satellites are always one color so forget whatever we just did
      const selSatNum = selSat;

      const color = ColorSchemeManager.selectedColorOverride ?? settingsManager.selectedColor;

      this.colorData[selSatNum * 4] = color[0]; // R
      this.colorData[selSatNum * 4 + 1] = color[1]; // G
      this.colorData[selSatNum * 4 + 2] = color[2]; // B
      this.colorData[selSatNum * 4 + 3] = color[3]; // A
    }

    const hovSat = ServiceLocator.getHoverManager().hoveringSat;

    if (hovSat === -1 || hovSat === selSat) {
      return;
    }
    /*
     * Hover satellites are always one color so forget whatever we just did
     * We check this last so you can hover over the selected satellite
     */
    const hovSatNum = hovSat;

    this.colorData[hovSatNum * 4] = settingsManager.hoverColor[0]; // R
    this.colorData[hovSatNum * 4 + 1] = settingsManager.hoverColor[1]; // G
    this.colorData[hovSatNum * 4 + 2] = settingsManager.hoverColor[2]; // B
    this.colorData[hovSatNum * 4 + 3] = settingsManager.hoverColor[3];
  }

  /**
   * Paint the secondary object's dot with the secondary color. When the
   * secondary changes, the previous one gets its scheme color back right away
   * instead of waiting for the next recolor pass. The primary and the hovered
   * dot are written after this, so both still win over the secondary color.
   */
  private setSecondaryBuffer_(secSat: number, selSat: number): void {
    const dotCount = this.colorData.length / 4;

    if (secSat !== this.lastUploadedSecSat_) {
      const previous = this.lastUploadedSecSat_;

      this.isColorBufferDirty_ = true;
      this.lastUploadedSecSat_ = secSat;

      if (previous >= 0 && previous < dotCount && previous !== selSat) {
        this.restoreSchemeColor_(previous);
      }
    }

    if (secSat < 0 || secSat >= dotCount || secSat === selSat) {
      return;
    }

    const color = ColorSchemeManager.getSecondarySelectedColor();

    this.colorData[secSat * 4] = color[0]; // R
    this.colorData[secSat * 4 + 1] = color[1]; // G
    this.colorData[secSat * 4 + 2] = color[2]; // B
    this.colorData[secSat * 4 + 3] = color[3]; // A
  }

  /** Re-apply the active scheme's color to one dot (used when it stops being the secondary). */
  private restoreSchemeColor_(id: number): void {
    const obj = ServiceLocator.getCatalogManager().getObject(id);

    if (!obj || !this.currentColorScheme) {
      return;
    }

    try {
      const color = this.currentColorScheme.update(obj).color;

      this.colorData[id * 4] = color[0];
      this.colorData[id * 4 + 1] = color[1];
      this.colorData[id * 4 + 2] = color[2];
      this.colorData[id * 4 + 3] = color[3];
    } catch (e) {
      // A scheme that cannot color this object leaves it for the next recolor pass.
      errorManagerInstance.debug(e);
    }
  }

  // ─── Color Worker Integration ────────────────────────────────────────

  private initColorWorker_(threadsRegistry: WebWorkerThreadManager[]): void {
    try {
      this.colorCruncher_ = new ColorCruncherThreadManager(threadsRegistry);
      this.colorCruncher_.init();
    } catch (e) {
      errorManagerInstance.debug(e);
      this.colorCruncher_ = null;
      this.useWorkerMode_ = false;
    }
  }

  private sendCatalogToWorker_(): void {
    if (!this.colorCruncher_) {
      return;
    }
    const catalogManager = ServiceLocator.getCatalogManager();

    this.catalogSeqNum_++;
    const data = buildColorDataArrays(catalogManager.objectCache);

    this.colorCruncher_.sendCatalogData(data, this.catalogSeqNum_);
  }

  /**
   * Re-send catalog metadata (type, status, country, source, …) to the color
   * worker and force a recolor. Use after operations that mutate object
   * properties the worker reads from its typed-array snapshot — for example
   * breakup repurposing an analyst PAYLOAD slot as DEBRIS, which the worker
   * otherwise has no way to learn about until the next catalog reload.
   *
   * No-op in non-worker mode (main-thread schemes re-read objectCache every
   * frame and will pick up the change automatically).
   */
  notifyObjectsChanged(): void {
    // Main-thread schemes may cache values derived from objects; drop them so the next recolor re-reads objectCache.
    this.invalidateSchemeCaches_();

    if (this.useWorkerMode_ && this.colorCruncher_ && this.workerReady_) {
      this.sendCatalogToWorker_();
      this.colorCruncher_.sendForceRecolor();
    }
  }

  /** Drops every scheme's catalog-derived cache (catalog loaded, reloaded or edited in place). */
  private invalidateSchemeCaches_(): void {
    for (const scheme of Object.values(this.colorSchemeInstances)) {
      (scheme as ColorScheme).invalidateCache?.();
    }
  }

  /** Send all current state to the worker — used after catalog init */
  private sendAllStateToWorker_(): void {
    if (!this.colorCruncher_) {
      return;
    }

    // Scheme
    this.colorCruncher_.sendSchemeChange(this.currentColorScheme.id, this.isUseGroupColorScheme);

    // Filters
    this.forwardFiltersToWorker_();

    // Settings
    this.forwardSettingsToWorker_();

    // Object type flags
    this.forwardObjectTypeFlagsToWorker_();

    // Color theme
    this.forwardColorThemeToWorker_();

    // Params (density, year/jday)
    this.forwardParamsToWorker_();

    // Group
    this.forwardGroupToWorker_();

    // Dynamic data (inView, inSun, velocity)
    const dotsManager = ServiceLocator.getDotsManager();

    this.colorCruncher_.sendDynamicUpdate(dotsManager.inViewData, dotsManager.inSunData, dotsManager.getSatVel(), settingsManager.dotsOnScreen);
  }

  private forwardFiltersToWorker_(): void {
    if (!this.colorCruncher_ || !settingsManager.filter) {
      return;
    }

    const f = settingsManager.filter;
    const filter: FilterState = {
      debris: f.debris ?? true,
      operationalPayloads: f.operationalPayloads ?? true,
      nonOperationalPayloads: f.nonOperationalPayloads ?? true,
      rocketBodies: f.rocketBodies ?? true,
      unknownType: f.unknownType ?? true,
      notionalSatellites: f.notionalSatellites ?? true,
      vLEOSatellites: f.vLEOSatellites ?? true,
      lEOSatellites: f.lEOSatellites ?? true,
      mEOSatellites: f.mEOSatellites ?? true,
      hEOSatellites: f.hEOSatellites ?? true,
      gEOSatellites: f.gEOSatellites ?? true,
      xGEOSatellites: f.xGEOSatellites ?? true,
      unitedStates: f.unitedStates ?? true,
      unitedKingdom: f.unitedKingdom ?? true,
      france: f.france ?? true,
      germany: f.germany ?? true,
      japan: f.japan ?? true,
      china: f.china ?? true,
      india: f.india ?? true,
      russia: f.russia ?? true,
      uSSR: f.uSSR ?? true,
      southKorea: f.southKorea ?? true,
      australia: f.australia ?? true,
      otherCountries: f.otherCountries ?? true,
      vimpelSatellites: f.vimpelSatellites ?? true,
      celestrakSatellites: f.celestrakSatellites ?? true,
      celestrakSupSatellites: f.celestrakSupSatellites ?? true,
      satnogsSatellites: f.satnogsSatellites ?? true,
      starlinkSatellites: f.starlinkSatellites ?? true,
    };

    this.colorCruncher_.sendFilterUpdate(filter);
  }

  private forwardSettingsToWorker_(): void {
    if (!this.colorCruncher_) {
      return;
    }

    const sensorManager = ServiceLocator.getSensorManager();
    const catalogManager = ServiceLocator.getCatalogManager();

    const flags: SettingsFlags = {
      cameraType: ServiceLocator.getMainCamera().cameraType,
      isShowPayloads: settingsManager.isShowPayloads,
      isShowRocketBodies: settingsManager.isShowRocketBodies,
      isShowDebris: settingsManager.isShowDebris,
      isDisableLaunchSites: settingsManager.isDisableLaunchSites,
      isDisableSensors: settingsManager.isDisableSensors,
      isSensorManagerLoaded: catalogManager.isSensorManagerLoaded,
      sensorType: sensorManager?.currentSensors?.[0]?.type ?? 0,
      maxZoomDistance: settingsManager.maxZoomDistance,
      isMissileSimulatorEnabled: !!getPluginConfig('MissileSimulatorPlugin')?.enabled,
      transparent: this.copyTransparentColor_(),
    };

    this.colorCruncher_.sendSettingsUpdate(flags);
  }

  /** Copies `settingsManager.colors.transparent` (the out-of-group color) and remembers it as sent. */
  private copyTransparentColor_(): [number, number, number, number] {
    const t = settingsManager.colors?.transparent ?? this.colorTheme?.transparent;
    const sent = this.lastSentTransparent_;

    sent[0] = t?.[0] ?? 0;
    sent[1] = t?.[1] ?? 0;
    sent[2] = t?.[2] ?? 0;
    sent[3] = t?.[3] ?? 0;

    return [sent[0], sent[1], sent[2], sent[3]];
  }

  /**
   * True when `settingsManager.colors.transparent` differs from what the worker last received.
   * Hide Others and Time Machine change that color and then recolor without forcing (Time Machine)
   * or before the worker would otherwise hear about it, so non-forced recolors check it too.
   */
  private isTransparentColorStale_(): boolean {
    const t = settingsManager.colors?.transparent ?? this.colorTheme?.transparent;
    const sent = this.lastSentTransparent_;

    return (t?.[0] ?? 0) !== sent[0] || (t?.[1] ?? 0) !== sent[1] || (t?.[2] ?? 0) !== sent[2] || (t?.[3] ?? 0) !== sent[3];
  }

  private forwardObjectTypeFlagsToWorker_(): void {
    if (!this.colorCruncher_) {
      return;
    }

    // Merge global objectTypeFlags with the current scheme's flags
    const flags = {
      ...this.objectTypeFlags,
      ...this.currentColorScheme?.objectTypeFlags,
    };

    this.colorCruncher_.sendObjectTypeFlags(flags);
  }

  private forwardColorThemeToWorker_(): void {
    if (!this.colorCruncher_) {
      return;
    }

    // Send only array-valued entries from colorTheme
    const theme: Record<string, number[]> = {};

    for (const key in this.colorTheme) {
      if (Array.isArray(this.colorTheme[key])) {
        theme[key] = this.colorTheme[key] as number[];
      }
    }

    // Also include current scheme's unique color theme
    if (this.currentColorScheme?.colorTheme) {
      for (const key in this.currentColorScheme.colorTheme) {
        if (Array.isArray(this.currentColorScheme.colorTheme[key])) {
          theme[key] = this.currentColorScheme.colorTheme[key] as number[];
        }
      }
    }

    this.colorCruncher_.sendColorTheme(theme);
  }

  private forwardParamsToWorker_(): void {
    if (!this.colorCruncher_) {
      return;
    }

    const params = this.calculateParams_();

    this.colorCruncher_.sendParamsUpdate(params);
  }

  private forwardGroupToWorker_(): void {
    if (!this.colorCruncher_) {
      return;
    }

    const groupsManager = ServiceLocator.getGroupsManager();
    const group = groupsManager?.selectedGroup;

    if (group) {
      // Extract object ids from the group
      const ids: number[] = [];

      if (group.ids) {
        for (const id of group.ids) {
          ids.push(Number(id));
        }
      }
      this.colorCruncher_.sendGroupUpdate(ids);
    } else {
      this.colorCruncher_.sendGroupUpdate(null);
    }
  }
}
