import { isOemObject } from '@app/engine/objects/oem-object';
import type { DrawingSize } from '@app/engine/rendering/graphics-device';

/* eslint-disable max-lines */

import type { EngineSettings } from '@app/engine/core/engine-settings';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
/* eslint-disable camelcase */
/* eslint-disable no-useless-escape */
import { MissileObject } from '@app/engine/objects/MissileObject';
import { BaseObject, GreenwichMeanSiderealTime, Kilometers, KilometersPerSecond, Satellite, Seconds, SpaceObjectType, TemeVec3 } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';
import { CameraType } from '../camera/camera-type';
import { EciArr3, SatCruncherMessageData, SolarBody } from '../core/interfaces';
import { Scene } from '../core/scene';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { CounterStage, CpuStage, FrameProfiler } from '../utils/frame-profiler';
import { ensureVelocityVec3 } from '../utils/space-object-invariants';
import { llaDegToEciWgs84 } from '../utils/transforms';
import { BODY_GLYPH_WORDS, BodyGlyph, DOT_HIDE_BODY_RADII, packBodyGlyphs } from './body-glyph';
import { DepthManager } from './depth-manager';
import { DotEditLog } from './dot-edits';
import { DotStatus } from './dot-style';
import type { DotMode, DotShape, DotView } from './three/dot-types';
import { getDotLayer } from './three/dots';
import { WebGLRenderer } from './webgl-renderer';

declare module '@app/engine/core/interfaces' {
  interface SatShader {
    maxSize: number;
    minSize: number;
  }

  interface SatCruncherMessageData {
    satInSun: Int8Array;
    satInView: Int8Array;
    satPos: Float32Array;
    satVel: Float32Array;
    gmst: number;
  }
}

type PickSurface = DrawingSize & { readonly canvas?: Pick<HTMLCanvasElement, 'clientWidth' | 'clientHeight'> };

/**
 * A square of the GPU picking framebuffer in drawing-buffer pixels, y measured from the
 * BOTTOM (GL convention). `x0`/`y0` are its lower-left corner after edge clamping;
 * `cx`/`cy` are the cursor pixel it was built around, which is NOT the box centre once
 * the box has been clamped against a screen edge.
 */
export interface PickBox {
  x0: number;
  y0: number;
  size: number;
  cx: number;
  cy: number;
}

/**
 * Class representing a manager for dots in a space visualization.
 */
export class DotsManager {
  private pickSurface_?: PickSurface;
  /** Size of the on-demand Three.js ID render target, in drawing-buffer pixels. */
  readonly PICKING_READ_PIXEL_BUFFER_SIZE = 15;

  /**
   * Drawing-buffer pixels per CSS pixel on each axis (settingsManager.canvasPixelRatio, hi-res
   * screenshots). Measured from the canvas's client size only when the drawing buffer changes
   * size (or the picking framebuffer is rebuilt), never per frame, because clientWidth forces a
   * layout when the DOM was written earlier in the frame.
   */
  private pickScaleX_ = 0;
  private pickScaleY_ = 0;
  /** The drawing-buffer size the pick scale was measured for. */
  private pickScaleBufferWidth_ = -1;
  private pickScaleBufferHeight_ = -1;

  /**
   * Distance from Earth's center (km) below which the dots shader rotates a dot by
   * (currentGmst - cruncherGmst) to un-lag worker-updated ground objects. MUST match the
   * `6421.0` literal in the dots vertex shaders (base + symbology); missile positions are
   * pre-expressed in the cruncher frame below this so the shader lands them on their line.
   */
  static readonly MISSILE_GROUND_ROTATION_RADIUS_KM = 6421;

  private settings_: EngineSettings;
  /** When true, renders the picking shader to the screen instead of visual dots */
  debugShowPicking = false;
  /** Report every direct write to the dot buffers here. */
  readonly edits = new DotEditLog();
  /** The shaders are built once, so later changes of these settings have no effect. */
  private dotShape_: DotShape | null = null;

  inSunData: Int8Array;
  inViewData: Int8Array;
  // TODO: Move to settings file
  isReady: boolean;
  cruncherGmst = 0;
  positionData: Float32Array;
  /**
   * Full-precision positions (km) from {@link setPosition}. Near Mars, neighboring 32-bit numbers are up to 16 km apart.
   * An entry counts only while {@link positionData} still holds its rounded value, see {@link exactPosition_}.
   */
  private readonly exactPositions_ = new Map<number, EciArr3>();
  // Polar view sensor uniforms (precomputed on CPU, pushed by plugin)
  sensorEcef: Float32Array = new Float32Array(3);
  ecefToEnu: Float32Array = new Float32Array(9);

  sizeData: Int8Array;
  starIndex1: number;
  starIndex2: number;
  // Start of the planet dots in the object cache
  planetDot1: number;
  // End of the planet dots in the object cache
  planetDot2: number;
  /**
   * Packed BodyGlyph class per dot in [planetDot1, planetDot2), uploaded as `u_bodyGlyph`.
   * All zeros until the catalog populates it, which reads in the shader as "no bodies" -
   * the same safe state the -1/-1 index range gives.
   */
  private bodyGlyphWords_: Int32Array = new Int32Array(BODY_GLYPH_WORDS);
  /** Body name per glyph slot, so `settingsManager.centerBody` can be resolved to a slot. */
  private bodyGlyphNames_: string[] = [];
  velocityData: Float32Array;
  lastUpdateSimTime = 0;

  /** Submit a pane to Three.js. The layer owns both the color and ID passes. */
  draw(matrix: mat4): void {
    const layer = getDotLayer();

    if (!layer) {
      return;
    }
    if (!this.isReady || !settingsManager.cruncherReady || !matrix || !this.positionData || !this.sizeData) {
      layer.forget();

      return;
    }
    const { colorData, pickableData } = ServiceLocator.getColorSchemeManager();
    const isCapturing = ServiceLocator.getRenderer().isCapturing;
    const viewports = ServiceLocator.getViewportManager();
    const pane = viewports?.activePane ?? null;
    const view = this.createDotView_(matrix, pane, isCapturing);
    const [firstBody, lastBody] = this.bodyRange_();

    for (const id of this.exactPositions_.keys()) {
      this.exactPosition_(id);
    }
    const isDrawn = layer.draw(
      {
        positions: this.positionData,
        exactPositions: this.exactPositions_,
        colors: colorData,
        pickable: pickableData,
        status: this.sizeData,
        edits: this.edits,
        firstBody,
        lastBody,
        glyphWords: this.bodyGlyphWords_,
      },
      view,
      (this.dotShape_ ??= DotsManager.createDotShape_(this.settings_.satShader)),
      pane ? viewports.frame : null,
      !isCapturing && !settingsManager.isDisableGpuPicking,
      this.debugShowPicking
    );

    if (isDrawn) {
      FrameProfiler.getInstance().addCounter(CounterStage.dots, view.count);
    }
  }

  /** The settings hold most of these as text for the shaders. */
  private static createDotShape_(satShader: EngineSettings['satShader']): DotShape {
    return {
      starSize: Number(satShader.starSize),
      distanceBeforeGrow: Number(satShader.distanceBeforeGrow),
      depthPullFactor: Number(satShader.depthPullFactor),
      depthPullMaxKm: Number(satShader.depthPullMaxKm),
      blurFactor1: Number(satShader.blurFactor1),
      blurFactor2: Number(satShader.blurFactor2),
    };
  }

  private createDotView_(matrix: mat4, pane: DotView['pane'], isCapturing: boolean): DotView {
    const camera = ServiceLocator.getMainCamera();
    const { satShader } = this.settings_;
    const modes: Partial<Record<CameraType, DotMode>> = { [CameraType.FLAT_MAP]: 'flat', [CameraType.POLAR_VIEW]: 'polar' };
    const mode = modes[camera.cameraType] ?? 'globe';
    const hasStars = this.starIndex2 > this.starIndex1;
    const isPlanetarium = camera.cameraType === CameraType.PLANETARIUM;
    // A capture (e.g. a simulated telescope image) needs the regular dots, not those of the view it borrows
    const sizes = (isCapturing ? null : camera.dotSizesOverride) ?? {
      opacity: 1,
      minSize: isPlanetarium ? satShader.minSizePlanetarium : (camera.satShaderSizes.minSize ?? satShader.minSize),
      maxSize: isPlanetarium ? satShader.maxSizePlanetarium : (camera.satShaderSizes.maxSize ?? satShader.maxSize),
      starMinSize: isPlanetarium ? satShader.minSizePlanetarium : satShader.starMinSize,
    };

    return {
      mode,
      matrix,
      pane,
      // The flat views start from the plain positions.
      offset: mode === 'globe' ? (Scene.getInstance().worldShift ?? [0, 0, 0]) : [0, 0, 0],
      camera: camera.getCamPos(),
      positionGmst: this.cruncherGmst,
      gmst: ServiceLocator.getTimeManager().gmst,
      depthFactor: DepthManager.getConfig().logDepthBufFC,
      flatCenterX: camera.flatMapPanX,
      zoom: mode === 'polar' ? camera.polarViewZoom : camera.flatMapZoom,
      sensorEcef: this.sensorEcef,
      ecefToEnu: this.ecefToEnu,
      minSize: Number(sizes.minSize),
      maxSize: Number(sizes.maxSize),
      starMinSize: Number(sizes.starMinSize),
      opacity: sizes.opacity ?? 1,
      pickSize: Number(settingsManager.pickingDotSize),
      style: satShader.dotStyle,
      hasMarkers: satShader.isStatusMarkers,
      hasGlyphs: DotsManager.isSolarSystemView_(),
      firstStar: hasStars ? this.starIndex1 : -1,
      lastStar: hasStars ? this.starIndex2 : -1,
      hidden: this.hiddenBodyDotIndex_(),
      // During a catalog swap the settings may already count the new catalog.
      count: Math.min(settingsManager.dotsOnScreen, Math.floor(this.positionData.length / 3)),
    };
  }

  /** First and last dot of the solar-system bodies, or -1 twice */
  private bodyRange_(): [number, number] {
    const { planetDot1: first, planetDot2: end } = this;

    return Number.isInteger(first) && Number.isInteger(end) && end > first ? [first, end - 1] : [-1, -1];
  }
  /**
   * True when the view is about the solar system rather than Earth orbit.
   *
   * This is the ONE condition behind the body glyphs, their 1.4x sprite, the matching
   * pick-size floor, and the big-dot status the dots are drawn at - they all describe the same
   * thing, so they must all key off the same test or they disagree.
   *
   * It used to be camera RANGE (`> SOLAR_SYSTEM_SCALE_KM`), which made the glyphs vanish the
   * moment you zoomed in: from the Sun view, closing to 4e7 km flipped every glyph back to a
   * plain dot even though the planets there are still far under a pixel and the icon is the
   * only thing marking them. Range answers "how zoomed in am I", not "can I see the body
   * itself" - and the latter is already handled per-body and much better, by
   * `PlanetMoon.updateDotVisibility_` hiding a dot outright once its mesh is on screen, and by
   * the center body never drawing its own glyph (see `centerBodyGlyphSlot_`).
   *
   * `maxZoomDistance > 2e6` is the same marker the color schemes use to blank Earth-orbit
   * traffic (`ColorSchemeManager.getColorIfHiddenAtSolarSystemScale_`); the center-body test
   * is belt and braces for a view that set one without the other.
   */
  private static isSolarSystemView_(): boolean {
    return settingsManager.maxZoomDistance > (2e6 as Kilometers) || (settingsManager.centerBody !== SolarBody.Earth && settingsManager.centerBody !== SolarBody.Moon);
  }

  /**
   * Records what each dot in the body block is, in catalog order starting at `planetDot1`.
   * Called once by the catalog loader after the block is built.
   *
   * The names come along because the dot the center body would draw has to be suppressed, and
   * `settingsManager.centerBody` names it rather than indexing it.
   */
  setBodyGlyphs(bodies: readonly { name: string; glyph: BodyGlyph }[]): void {
    this.bodyGlyphNames_ = bodies.map((body) => body.name);
    this.bodyGlyphWords_ = packBodyGlyphs(bodies.map((body) => body.glyph));
  }

  /**
   * Catalog index of the one dot the shaders must drop entirely, or -1 when there is none.
   *
   * That is the center body, and only while its own mesh is doing the job. The dot sits at the
   * mesh's exact center, so once the mesh is more than about a pixel wide the dot is a marker
   * for something you are already looking at: on a planet the sphere's depth buries it, but a
   * probe framed at 84 m is thin booms and the dot showed straight through the gaps.
   *
   * Zoomed back out the mesh shrinks to nothing and the center body needs its marker like
   * every other body, so this returns -1 again and the dot (and its glyph) come back. Same
   * `radius * DOT_HIDE_BODY_RADII` rule the moons use, so a body cannot be hidden by one and
   * shown by the other.
   *
   * An ABSOLUTE index, not a slot within the body block. The shaders compare it to
   * `gl_VertexID`, which is never negative, so the -1 "nothing hidden" case cannot match
   * anything. Handing them a slot instead was a real bug: slots are also -1 for every vertex
   * OUTSIDE the block, so the moment nothing was hidden the cull took every star, satellite
   * and marker in the catalog with it - visible as "the stars disappear when you zoom out".
   */
  private hiddenBodyDotIndex_(): number {
    const slot = this.bodyGlyphNames_.indexOf(settingsManager.centerBody);

    if (slot === -1 || !Number.isInteger(this.planetDot1)) {
      return -1;
    }

    // The center body sits at the origin of the shifted world the dots are drawn in, so the
    // camera's own position in that frame IS the range to it.
    const camPos = ServiceLocator.getMainCamera()?.getCamPos();
    // Earth is its own class and reports only RADIUS; every other body prefers the zoom-floor
    // radius, which is the longest axis for an irregular shape and the mesh for a probe.
    const body = ServiceLocator.getScene()?.getBodyById(settingsManager.centerBody) as { zoomFloorRadiusKm?: number; RADIUS?: number } | null;
    const radiusKm = body?.zoomFloorRadiusKm ?? body?.RADIUS ?? 0;

    if (!camPos || radiusKm <= 0) {
      return -1;
    }

    return Math.hypot(camPos[0], camPos[1], camPos[2]) <= radiusKm * DOT_HIDE_BODY_RADII ? this.planetDot1 + slot : -1;
  }

  /** The cursor-centred pick square in drawing-buffer pixels, measured from the bottom.
   *
   * `cx`/`cy` are the cursor itself inside that box, which stays put when the box is
   * clamped against a screen edge - the decoder needs it to find the hit nearest the
   * actual cursor rather than the box centre.
   */
  getPickBox(surface: PickSurface, mouseX: number, mouseY: number, side: number = this.PICKING_READ_PIXEL_BUFFER_SIZE): PickBox {
    const width = surface.drawingBufferWidth;
    const height = surface.drawingBufferHeight;
    // A canvas smaller than the box (unit tests, tiny embeds) would push readPixels out of range
    const size = Math.max(1, Math.min(side, width, height));
    const half = size >> 1;

    if (this.pickSurface_ !== surface || this.pickScaleBufferWidth_ !== width || this.pickScaleBufferHeight_ !== height || this.pickScaleX_ <= 0) {
      this.measurePickScale_(surface);
    }
    /*
     * mouseX/mouseY are CSS pixels from the canvas's top-left corner; the picking buffer is
     * drawing-buffer pixels with row 0 at the BOTTOM. CSS pixel column k covers [k, k + 1), so
     * floor (not round) picks the pixel the cursor is in, and CSS row k from the top is GL row
     * height - 1 - k. Clamping keeps a cursor on the last column or row (or a hair outside the
     * canvas) inside the buffer, and therefore inside its own box.
     */
    const cx = Math.max(0, Math.min(width - 1, Math.floor(mouseX * this.pickScaleX_)));
    const cy = Math.max(0, Math.min(height - 1, height - 1 - Math.floor(mouseY * this.pickScaleY_)));

    return {
      x0: Math.max(0, Math.min(width - size, cx - half)),
      y0: Math.max(0, Math.min(height - size, cy - half)),
      size,
      cx,
      cy,
    };
  }

  /**
   * Measures drawing-buffer pixels per CSS pixel from the canvas's client size. A canvas with no
   * layout (hidden, OffscreenCanvas, unit tests) maps 1:1 and is measured again on the next call.
   */
  private measurePickScale_(surface: PickSurface): void {
    this.pickSurface_ = surface;
    const canvas = surface.canvas;
    const cssWidth = canvas?.clientWidth ?? 0;
    const cssHeight = canvas?.clientHeight ?? 0;
    const isMeasured = cssWidth > 0 && cssHeight > 0;

    this.pickScaleX_ = isMeasured ? surface.drawingBufferWidth / cssWidth : 1;
    this.pickScaleY_ = isMeasured ? surface.drawingBufferHeight / cssHeight : 1;
    this.pickScaleBufferWidth_ = isMeasured ? surface.drawingBufferWidth : -1;
    this.pickScaleBufferHeight_ = isMeasured ? surface.drawingBufferHeight : -1;
  }

  /**
   * Stores the position of one dot (km, ECI) in full precision. Use this instead of writing to {@link positionData}
   * for anything far from Earth.
   * @returns false when there are no positions yet or the index is past their end.
   */
  setPosition(i: number, x: number, y: number, z: number): boolean {
    const posData = this.positionData;
    const idx = i * 3;

    if (!posData || idx + 2 >= posData.length) {
      return false;
    }
    posData[idx] = x;
    posData[idx + 1] = y;
    posData[idx + 2] = z;
    this.exactPositions_.set(i, [x, y, z] as EciArr3);

    return true;
  }

  /** The full-precision position, or null (and forgotten) when something else has written the slot since. */
  private exactPosition_(i: number): EciArr3 | null {
    const exact = this.exactPositions_.get(i);

    if (!exact) {
      return null;
    }
    const posData = this.positionData;
    const idx = i * 3;

    if (posData && posData[idx] === Math.fround(exact[0]) && posData[idx + 1] === Math.fround(exact[1]) && posData[idx + 2] === Math.fround(exact[2])) {
      return exact;
    }
    this.exactPositions_.delete(i);

    return null;
  }

  /**
   * Returns the current position of the dot at the specified index.
   * @param i - The index of the dot.
   * @returns An object containing the x, y, and z coordinates of the dot's position.
   */
  getCurrentPosition(i: number) {
    const posData = this.positionData;

    // positionData is nulled during catalog swap while highPerformanceRender keeps firing (Public #1462)
    if (!posData) {
      return { x: <Kilometers>0, y: <Kilometers>0, z: <Kilometers>0 };
    }

    const [x, y, z] = this.exactPosition_(i) ?? [posData[i * 3], posData[i * 3 + 1], posData[i * 3 + 2]];

    return { x: <Kilometers>x, y: <Kilometers>y, z: <Kilometers>z };
  }

  getPositionArray(i: number): EciArr3 {
    const posData = this.positionData;
    const idx = i * 3;

    // positionData is nulled during catalog swap; callers (line manager, scene offset, etc.) treat origin as a safe default
    if (!posData || idx + 2 >= posData.length) {
      return [0, 0, 0] as EciArr3;
    }

    const [x, y, z] = this.exactPosition_(i) ?? [posData[idx], posData[idx + 1], posData[idx + 2]];

    return [x, y, z] as EciArr3;
  }

  /**
   * The ON-SCREEN ECI position of an object's dot: {@link getPositionArray} with
   * the vertex shader's ground rotation already applied. Below
   * {@link DotsManager.MISSILE_GROUND_ROTATION_RADIUS_KM} the shader rotates the
   * stored position by (currentGmst - cruncherGmst); a missile's positionData is
   * pre-expressed in the cruncher frame precisely so that rotation lands the dot
   * on its line. CPU consumers that must line up with the rendered dot rather than
   * the stored value - the camera follow, the world-shift that centers the selected
   * object, the mesh, the orbit-line head - go through this so they all agree with
   * the pixels. Above the radius the shader does not rotate, so this returns the
   * stored value unchanged.
   */
  getRenderedPositionArray(i: number): EciArr3 {
    const pos = this.getPositionArray(i);

    if (Math.hypot(pos[0], pos[1], pos[2]) >= DotsManager.MISSILE_GROUND_ROTATION_RADIUS_KM) {
      return pos;
    }

    const currentGmst = ServiceLocator.getTimeManager().gmst;
    const cruncherGmst = this.cruncherGmst ?? currentGmst;
    const d = currentGmst - cruncherGmst;
    const cosD = Math.cos(d);
    const sinD = Math.sin(d);

    return [pos[0] * cosD - pos[1] * sinD, pos[0] * sinD + pos[1] * cosD, pos[2]] as EciArr3;
  }

  /**
   * Returns the ID of the satellite closest to the given ECI coordinates.
   * @param eci - The ECI coordinates to search for.
   * @param maxDots - The maximum number of satellites to search through.
   * @returns The ID of the closest satellite, or null if no satellite is found within 100km.
   */
  getIdFromEci(eci: { x: number; y: number; z: number }, maxDots?: number): number | null {
    const posData = this.positionData;

    if (!posData) {
      return null;
    }

    // positionData is xyz-packed (length = 3 * numSats). When the caller omits maxDots,
    // the loop bound must be sat count, not buffer length, or we read past the end.
    const satCount = Math.floor(posData.length / 3);
    const effectiveMaxDots = typeof maxDots === 'number' ? Math.min(maxDots, satCount) : satCount;
    const possibleMatches: { id: number; distance: number }[] = [];

    // loop through all the satellites
    for (let id = 0; id < effectiveMaxDots; id++) {
      const x = posData[id * 3];
      const y = posData[id * 3 + 1];
      const z = posData[id * 3 + 2];

      if (x > eci.x - 100 && x < eci.x + 100 && y > eci.y - 100 && y < eci.y + 100 && z > eci.z - 100 && z < eci.z + 100) {
        // if within 1km of the satellite, return it
        if (Math.sqrt((x - eci.x) ** 2 + (y - eci.y) ** 2 + (z - eci.z) ** 2) < 1) {
          return id;
        }

        // otherwise, add it to the list of possible matches
        possibleMatches.push({ id, distance: Math.sqrt((x - eci.x) ** 2 + (y - eci.y) ** 2 + (z - eci.z) ** 2) });
      }
    }

    // if there are possible matches, return the closest one
    if (possibleMatches.length > 0) {
      possibleMatches.sort((a, b) => a.distance - b.distance);

      return possibleMatches[0].id;
    }

    return null;
  }

  /**
   * Returns the inSunData array if it exists, otherwise returns an empty Int8Array.
   * @returns {Int8Array} The inSunData array or an empty Int8Array.
   */
  getSatInSun(): Int8Array {
    return this.inSunData ? this.inSunData : new Int8Array();
  }

  /**
   * Returns an Int8Array containing the satellites in view.
   * If there are no satellites in view, an empty Int8Array is returned.
   * @returns {Int8Array} An Int8Array containing the satellites in view.
   */
  getSatInView(): Int8Array {
    return this.inViewData ? this.inViewData : new Int8Array();
  }

  /**
   * Returns the velocity data if it exists, otherwise returns an empty Float32Array.
   * @returns {Float32Array} The velocity data or an empty Float32Array.
   */
  getSatVel(): Float32Array {
    return this.velocityData ? this.velocityData : new Float32Array();
  }

  /**
   * Initializes the dots manager with the given user settings.
   * @param settings - The user settings to use for initialization.
   */
  init(settings: EngineSettings) {
    this.settings_ = settings;

    this.dotShape_ = null;

    EventBus.getInstance().on(EventBusEvent.update, this.update.bind(this));
    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, this.interpolatePositionsOfOemSatellites.bind(this));
  }

  initBuffers() {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    this.updateSizeBuffer(catalogManagerInstance.objectCache.length);
  }

  /** Drop cached views before object identifiers are reused. */
  resetForCatalogSwap(): void {
    getDotLayer()?.forget();
    this.isReady = false;
    // Force updateCruncherBuffers to allocate new typed arrays
    this.positionData = undefined as unknown as Float32Array;
    this.velocityData = undefined as unknown as Float32Array;
    this.inViewData = undefined as unknown as Int8Array;
    this.inSunData = undefined as unknown as Int8Array;
  }
  diagnosePicking(): string {
    return JSON.stringify({ backend: 'three', ready: this.isReady, canPick: getDotLayer()?.canPick ?? false, count: this.positionData?.length / 3 });
  }

  /**
   * Resets the inSunData array to all zeros.
   */
  resetSatInSun(): void {
    if (!this.inSunData) {
      return;
    }

    this.inSunData = new Int8Array(this.inSunData.length);
    this.inSunData.fill(0);
  }

  /**
   * Resets the inViewData array to all zeroes.
   */
  resetSatInView(): void {
    if (!this.inViewData) {
      return;
    }

    this.inViewData = new Int8Array(this.inViewData.length);
    this.inViewData.fill(0);
  }

  /**
   * Updates the position, velocity, in-view and in-sun data buffers with the data received from the SatCruncher worker.
   * @param mData The data received from the SatCruncher worker.
   */
  updateCruncherBuffers(mData: SatCruncherMessageData) {
    // During a multi-frame offscreen capture the capture loop hand-propagates
    // positionData per frame; applying a cruncher message here would overwrite
    // those positions (and FOV/sun state) mid-exposure. Drop the message — the
    // cruncher keeps sending and the next message after captureEnd lands normally.
    if (ServiceLocator.getRenderer()?.isCapturing) {
      return;
    }

    // Main-thread time copying worker results (100k+ element typed arrays) —
    // arrives between frames and competes with the render loop, so it is
    // profiled per occurrence rather than per frame
    const profiler = FrameProfiler.getInstance();

    profiler.beginCpu(CpuStage.cruncherMsg);
    try {
      this.applyCruncherBuffers_(mData);
    } finally {
      profiler.endCpu(CpuStage.cruncherMsg);
    }
  }

  private applyCruncherBuffers_(mData: SatCruncherMessageData) {
    if (typeof mData.gmst === 'number') {
      this.cruncherGmst = mData.gmst;
    }

    if (mData.satPos) {
      if (!this.positionData || this.positionData.length !== mData.satPos.length) {
        this.positionData = new Float32Array(mData.satPos);
        this.isReady = true;
      } else {
        this.positionData.set(mData.satPos, 0);
      }
    }

    if (mData.satVel) {
      if (!this.velocityData || this.velocityData.length !== mData.satVel.length) {
        this.velocityData = new Float32Array(mData.satVel);
      } else {
        this.velocityData.set(mData.satVel, 0);
      }
    }

    /*
     * The worker does not propagate OEM objects, so the copy above zeroes their slots until the next frame.
     * Re-apply them now: a search, hover or pick between this message and the frame read (0, 0, 0) and showed
     * the mission as "Decayed" (its search row then ignored clicks).
     */
    if (mData.satPos || mData.satVel) {
      this.interpolatePositionsOfOemSatellites();
    }

    if (mData.satInView?.length > 0) {
      if (!this.inViewData || this.inViewData.length !== mData.satInView.length) {
        this.inViewData = new Int8Array(mData.satInView);
      } else {
        this.inViewData.set(mData.satInView, 0);
      }
    }

    if (mData.satInSun?.length > 0) {
      if (!this.inSunData || this.inSunData.length !== mData.satInSun.length) {
        this.inSunData = new Int8Array(mData.satInSun);
      } else {
        this.inSunData.set(mData.satInSun, 0);
      }
    }
  }

  /**
   * Updates the position and velocity of a satellite object based on the data stored in the `positionData` and `velocityData` arrays.
   * @param object The satellite object to update.
   * @param i The index of the satellite in the `positionData` and `velocityData` arrays.
   */
  updatePosVel(object: BaseObject, i: number): void {
    if (!this.velocityData || !this.positionData) {
      return;
    }

    const spaceObject = object as unknown as {
      id?: number;
      name?: string;
      type?: number;
      velocity: TemeVec3<KilometersPerSecond>;
      position: TemeVec3;
    };

    // Static objects (stars, ground objects, sensors) carry a cruncher-computed position but
    // no velocity — their satVel slots stay zero and they have no `velocity` member to mutate.
    // Skip the velocity work for them; still write position so hover/info paths can read it.
    if (!object.isStatic()) {
      // Guard for issue #834 — telemeters when prior velocity was structurally invalid.
      ensureVelocityVec3(spaceObject, 'DotsManager.updatePosVel');

      const isChanged =
        spaceObject.velocity.x !== this.velocityData[i * 3] || spaceObject.velocity.y !== this.velocityData[i * 3 + 1] || spaceObject.velocity.z !== this.velocityData[i * 3 + 2];

      spaceObject.velocity.x = (this.velocityData[i * 3] as KilometersPerSecond) || (0 as KilometersPerSecond);
      spaceObject.velocity.y = (this.velocityData[i * 3 + 1] as KilometersPerSecond) || (0 as KilometersPerSecond);
      spaceObject.velocity.z = (this.velocityData[i * 3 + 2] as KilometersPerSecond) || (0 as KilometersPerSecond);

      // Missiles have their own mutable totalVelocity that needs smoothing
      // Other SpaceObjects use a computed getter that auto-calculates from velocity
      if (object.type === SpaceObjectType.BALLISTIC_MISSILE) {
        const missile = object as MissileObject;
        const newVel = Math.sqrt(missile.velocity.x ** 2 + missile.velocity.y ** 2 + missile.velocity.z ** 2);

        if (missile.totalVelocity === 0) {
          missile.totalVelocity = newVel;
        } else if (isChanged) {
          missile.totalVelocity = missile.totalVelocity * 0.9 + newVel * 0.1;
        }
      }
    }

    spaceObject.position = this.getCurrentPosition(i);
  }

  /**
   * Updates the position buffer for the dots manager. This method interpolates the position of the satellites
   * based on their velocity and updates the position buffer accordingly. It also updates the position of active missiles.
   */
  update(): void {
    // Don't update positions until positionCruncher finishes its first loop and creates data in position and velocity data arrays
    if (!this.positionData || !this.velocityData) {
      return;
    }

    const renderer = ServiceLocator.getRenderer();
    const simTime = ServiceLocator.getTimeManager().simulationTimeObj.getTime();

    // TODO: Decouple OEM logic from TLE logic

    const isInterpolationFrame = renderer.dtAdjusted > settingsManager.minimumDrawDt || Math.abs(this.lastUpdateSimTime - simTime) > 1000;

    if (!settingsManager.lowPerf && isInterpolationFrame) {
      if ((settingsManager.centerBody === SolarBody.Earth || settingsManager.centerBody === SolarBody.Moon) && !settingsManager.isSkipTleInterpolation) {
        this.interpolatePositionsOfTleSatellites_(renderer);
      }
    }

    /*
     * The selected primary and secondary are recomputed on the main thread every frame, after the cloud-wide
     * interpolation so the exact state is not pushed forward by one extra dt. This runs while paused as well:
     * after a time jump the next cruncher message still carries pre-jump positions and would otherwise
     * overwrite the slots until the worker catches up (1-2 s), which showed a wrong primary-secondary line,
     * secondary covariance bubble and dot. Every other dot stays on the worker.
     */
    if (!settingsManager.lowPerf) {
      this.updateSelectedPositionsOnMainThread_(isInterpolationFrame);
    }

    this.interpolatePositionsOfOemSatellites();
    this.interpolatePositionsOfMissiles_();

    this.lastUpdateSimTime = simTime;
  }

  /**
   * Overwrite the selected primary's and secondary's position/velocity slots with a main-thread propagation at
   * the current simulation time. Only these two objects are recomputed (one SGP4 call each); the rest of the
   * cloud stays on the position cruncher.
   * @param isInterpolationFrame - true when the legacy dt gate passed; OEM primaries are only advanced then,
   * since their history update is not meant to run on every paused frame.
   */
  private updateSelectedPositionsOnMainThread_(isInterpolationFrame: boolean): void {
    const focus = FocusTarget.getInstance();
    const catalogManager = ServiceLocator.getCatalogManager();
    const simTimeObj = ServiceLocator.getTimeManager().simulationTimeObj;
    const primaryId = focus.primaryId;
    const secondaryId = focus.secondaryId;

    if (primaryId > -1) {
      const obj = catalogManager.objectCache[primaryId];

      if (obj instanceof Satellite) {
        this.writeSatelliteStateFromSgp4_(obj, simTimeObj);
      } else if (isOemObject(obj) && isInterpolationFrame) {
        // WARN: Necessary for orbit history
        const pv = obj.updatePosAndVel((simTimeObj.getTime() / 1000) as Seconds);

        if (pv) {
          this.writeSlot_(Number(obj.id), pv[0], pv[1], pv[2], pv[3], pv[4], pv[5]);
        }
      }
    }

    if (secondaryId > -1 && secondaryId !== primaryId) {
      const obj = catalogManager.objectCache[secondaryId];

      if (obj instanceof Satellite) {
        this.writeSatelliteStateFromSgp4_(obj, simTimeObj);
      }
    }
  }

  private writeSatelliteStateFromSgp4_(sat: Satellite, simTimeObj: Date): void {
    const pv = sat.eci(simTimeObj);

    if (!pv) {
      return;
    }

    this.writeSlot_(Number(sat.id), pv.position.x, pv.position.y, pv.position.z, pv.velocity.x, pv.velocity.y, pv.velocity.z);
  }

  private writeSlot_(id: number, px: number, py: number, pz: number, vx: number, vy: number, vz: number): void {
    const i3 = id * 3;

    if (i3 + 2 >= this.positionData.length || i3 + 2 >= this.velocityData.length) {
      return;
    }

    this.setPosition(id, px, py, pz);
    this.velocityData[i3] = vx;
    this.velocityData[i3 + 1] = vy;
    this.velocityData[i3 + 2] = vz;
  }

  /**
   * Recompute every active missile's position from its trajectory each frame.
   *
   * Missiles live past `orbitalSats` in the catalog, so the per-frame TLE velocity
   * extrapolation skips them and the position cruncher only refreshes them at ~1 Hz
   * - which makes the dot stair-step once per second. Like OEM satellites, missiles
   * instead get an exact position here every frame, interpolated between the
   * 1-second trajectory samples so the dot glides smoothly.
   *
   * The position MUST sit on the trajectory line. That line is an Earth-fixed (ECEF)
   * strip the shader rotates to ECI by the current GMST, with one vertex per 1 Hz
   * sample (`MissileObject.getOrbitPath`), so the dot lerps in ECI between the two
   * adjacent sample vertices that bracket the current time.
   *
   * Frame subtlety: the dots shader rotates any dot below
   * {@link DotsManager.MISSILE_GROUND_ROTATION_RADIUS_KM} by (currentGmst - cruncherGmst)
   * to un-lag worker-updated ground objects. During its low-altitude boost a missile is
   * inside that band, so we must express its position in the CRUNCHER frame (like every
   * other worker-updated ground object); the shader's rotation then lands it back at the
   * current frame, on the line. Above the band the shader leaves it alone, so the current
   * frame is used. Without this, the main-thread (current-frame) position is double-rotated
   * and the dot drifts off the line during the first minutes of flight, snapping back on
   * each ~1 Hz cruncher update.
   */
  private interpolatePositionsOfMissiles_() {
    if (!this.positionData) {
      return;
    }

    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const missileSats = catalogManagerInstance.missileSats;
    const missileSet = catalogManagerInstance.missileSet;

    if (!missileSats || missileSet.length === 0) {
      return;
    }

    const nowMs = ServiceLocator.getTimeManager().simulationTimeObj.getTime();
    // Match the shader's frames exactly: u_currentGmst = timeManager.gmst, u_gmst = cruncherGmst.
    const currentGmst = ServiceLocator.getTimeManager().gmst as GreenwichMeanSiderealTime;
    const cruncherGmst = (this.cruncherGmst ?? currentGmst) as GreenwichMeanSiderealTime;

    // The missile reservation is the contiguous objectCache block ending at `missileSats`
    // (missileSet.length === maxMissiles gives its size). Read each slot from objectCache by id
    // rather than from missileSet[k]: some load paths (mass raid, scenario restore) REPLACE
    // objectCache[id] with a freshly constructed MissileObject, which leaves missileSet[k]
    // pointing at the stale, inactive placeholder. Indexing objectCache keeps us on the
    // authoritative object; the `active` early-out still skips idle slots with just a boolean read.
    const missileStartId = missileSats - missileSet.length;
    const objectCache = catalogManagerInstance.objectCache;

    for (let k = 0; k < missileSet.length; k++) {
      const id = missileStartId + k;
      const obj = objectCache[id] as MissileObject;

      if (!obj.active || obj.altList.length === 0) {
        continue;
      }

      if (!obj.isVisibleNow()) {
        // MIRV child before separation: it rides on top of the bus, so hide it by
        // parking the dot at the origin (the shader discards positions < 100 km from
        // Earth's center). Rewinding past separation re-hides it automatically.
        this.positionData[id * 3] = 0;
        this.positionData[id * 3 + 1] = 0;
        this.positionData[id * 3 + 2] = 0;
        continue;
      }

      this.writeMissilePosition_(id, obj, nowMs, currentGmst, cruncherGmst);
    }
  }

  /** Write one missile's interpolated dot position into positionData (see interpolatePositionsOfMissiles_). */
  private writeMissilePosition_(id: number, obj: MissileObject, nowMs: number, currentGmst: GreenwichMeanSiderealTime, cruncherGmst: GreenwichMeanSiderealTime): void {
    const lastIdx = obj.altList.length - 1;
    const elapsedSec = Math.max(0, Math.min((nowMs - obj.startTime) / 1000, lastIdx));
    const i0 = Math.min(Math.floor(elapsedSec), Math.max(0, lastIdx - 1));
    const i1 = Math.min(i0 + 1, lastIdx);
    const frac = elapsedSec - i0;

    const toEci = (idx: number, g: GreenwichMeanSiderealTime) => llaDegToEciWgs84(obj.latList[idx], obj.lonList[idx], obj.altList[idx], g);

    // Current-frame position first; its magnitude (invariant under the Earth-rotation
    // choice) decides whether the shader will apply the ground rotation.
    let v0 = toEci(i0, currentGmst);
    let v1 = toEci(i1, currentGmst);
    let px = v0.x + (v1.x - v0.x) * frac;
    let py = v0.y + (v1.y - v0.y) * frac;
    let pz = v0.z + (v1.z - v0.z) * frac;

    if (Math.hypot(px, py, pz) < DotsManager.MISSILE_GROUND_ROTATION_RADIUS_KM) {
      // Inside the shader's ground band: pre-express in the cruncher frame so the
      // shader's (currentGmst - cruncherGmst) rotation lands it back on the line.
      v0 = toEci(i0, cruncherGmst);
      v1 = toEci(i1, cruncherGmst);
      px = v0.x + (v1.x - v0.x) * frac;
      py = v0.y + (v1.y - v0.y) * frac;
      pz = v0.z + (v1.z - v0.z) * frac;
    }

    this.positionData[id * 3] = px;
    this.positionData[id * 3 + 1] = py;
    this.positionData[id * 3 + 2] = pz;
  }

  /**
   * Returns the DotStatus code for a dot (stored in the size buffer). Any
   * status >= DotStatus.Big renders at star size; the fragment shader uses the
   * exact code to draw identification markers (selected wins over searched).
   */
  getSize(i: number): number {
    // Check if the index is the selected satellite
    const selectedSat = FocusTarget.getInstance().primaryId;

    if (i === selectedSat) {
      return DotStatus.Selected;
    }

    // Check if the index is part of lastSearchResults
    if (settingsManager.lastSearchResults.includes(i)) {
      return DotStatus.Searched;
    }

    if (this.highlightedDots_.has(i)) {
      return DotStatus.Big;
    }

    // Stars use distance-based sizing (size 0) — at 3e10 km they naturally get u_minSize

    if (this.isBodyDotBig_(i)) {
      return DotStatus.Big; // Big dot for planets, but no marker
    }

    // Default size for other satellites
    return DotStatus.None;
  }

  /**
   * Whether dot `i` is a solar-system body that should render at the fixed big-dot size.
   *
   * The ONE definition of that rule. It used to live only inside {@link getSize}, which is the
   * un-hover path, while {@link updateSizeBuffer} - the rebuild path - reset the whole buffer
   * to `None` and never wrote `Big` back. So a body's glyph grew the first time the cursor
   * left it and shrank again on the next search, deselect or right-click "clear screen", which
   * is exactly the size flicker that looked like a glyph bug.
   */
  private isBodyDotBig_(i: number): boolean {
    return (
      i >= this.planetDot1 &&
      i < this.planetDot2 &&
      // TODO: This is hacky. We need better logic for determining when to show planet dots
      (settingsManager.maxZoomDistance > (2e6 as Kilometers) || (settingsManager.centerBody !== SolarBody.Earth && settingsManager.centerBody !== SolarBody.Moon))
    );
  }

  /** Dots drawn at the large size on request (embed API highlight). Searched and selected statuses still win. */
  private readonly highlightedDots_ = new Set<number>();

  /** Draw one dot at the large size (or back to its normal size) and refresh the GPU size buffer. */
  setDotHighlighted(id: number, isHighlighted: boolean): void {
    if (isHighlighted ? this.highlightedDots_.has(id) : !this.highlightedDots_.delete(id)) {
      return;
    }
    if (isHighlighted) {
      this.highlightedDots_.add(id);
    }
    if (this.sizeData && id < this.sizeData.length) {
      this.updateSizeBuffer(this.sizeData.length);
    }
  }

  /** Bulk setDotHighlighted: applies every change, then refreshes the GPU size buffer once. */
  setDotsHighlighted(changes: [id: number, isHighlighted: boolean][]): void {
    let changed = false;

    for (const [id, isHighlighted] of changes) {
      if (isHighlighted ? !this.highlightedDots_.has(id) : this.highlightedDots_.has(id)) {
        if (isHighlighted) {
          this.highlightedDots_.add(id);
        } else {
          this.highlightedDots_.delete(id);
        }
        changed = true;
      }
    }
    if (changed && this.sizeData) {
      this.updateSizeBuffer(this.sizeData.length);
    }
  }

  /**
   * Updates the size buffer used for rendering the dots.
   * @param bufferLen The length of the buffer.
   */
  updateSizeBuffer(bufferLen: number = 3) {
    if (this.sizeData?.length !== bufferLen) {
      this.sizeData = new Int8Array(bufferLen);
    }

    // Reset everything to 0 (distance-based sizing).
    // Stars stay at 0 — at 3e10 km they naturally get u_minSize in the shader.
    for (let i = 0; i < bufferLen; i++) {
      this.sizeData[i] = DotStatus.None;
    }

    /*
     * Solar-system bodies render at the fixed big-dot size so their glyph is legible from
     * across the solar system. This has to agree with getSize(), which is what the un-hover
     * path writes back — if it does not, a body changes size the moment either path runs.
     */
    if (Number.isInteger(this.planetDot1) && Number.isInteger(this.planetDot2)) {
      const bodyEnd = Math.min(this.planetDot2, bufferLen);

      for (let i = this.planetDot1; i < bodyEnd; i++) {
        if (this.isBodyDotBig_(i)) {
          this.sizeData[i] = DotStatus.Big;
        }
      }
    }

    /*
     * Satellites that are currently being searched render at star size (the
     * vertex shaders treat any status >= 0.5 as "big") and the fragment shader
     * draws a search ring around them. Selected is written last so it wins if
     * the selected object is also in the search results.
     */
    for (const highlighted of this.highlightedDots_) {
      if (highlighted < bufferLen) {
        this.sizeData[highlighted] = DotStatus.Big;
      }
    }
    for (const lastSearchResult of settingsManager.lastSearchResults) {
      this.sizeData[lastSearchResult] = DotStatus.Searched;
    }

    const selectedSat = FocusTarget.getInstance().primaryId;

    if (Number(selectedSat) > -1) {
      this.sizeData[Number(selectedSat)] = DotStatus.Selected;
    }

    this.edits.onStatusChanged();
  }

  /**
   * Updates the velocities of the dots based on the renderer's time delta and the current position data.
   * @param renderer - The WebGL renderer used to calculate the time delta.
   */
  private interpolatePositionsOfTleSatellites_(renderer: WebGLRenderer) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const orbitalSats3 = catalogManagerInstance.orbitalSats * 3;

    for (let i = 0; i < orbitalSats3; i++) {
      this.positionData[i] += this.velocityData[i] * renderer.dtAdjusted;
    }
  }

  interpolatePositionsOfOemSatellites() {
    // Don't update positions until positionCruncher finishes its first loop and creates data in position and velocity data arrays
    if (!this.positionData || !this.velocityData) {
      return;
    }

    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const simTime = (ServiceLocator.getTimeManager().simulationTimeObj.getTime() / 1000) as Seconds;

    // Iterate only the occupied OEM slots (usually zero), not all maxOemSatellites reserved
    // placeholder slots. The instanceof check remains as a safety net for a slot that was
    // allocated but not yet assigned (see OemSlotAllocator).
    for (const id of catalogManagerInstance.oemSatelliteIds) {
      const oemSat = catalogManagerInstance.objectCache[id];

      if (!oemSat || !isOemObject(oemSat)) {
        continue;
      }

      const pv = oemSat.updatePosAndVel(simTime);

      if (!pv) {
        continue;
      }

      this.setPosition(Number(oemSat.id), pv[0], pv[1], pv[2]);
      this.velocityData[Number(oemSat.id) * 3] = pv[3];
      this.velocityData[Number(oemSat.id) * 3 + 1] = pv[4];
      this.velocityData[Number(oemSat.id) * 3 + 2] = pv[5];
    }
  }
}
