import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import type { mat4 } from 'gl-matrix';
import { CameraType } from '../camera/camera-type';
import { FeatureProviders } from '../core/feature-providers';
import { Scene } from '../core/scene';
import { ServiceLocator } from '../core/service-locator';
import { CounterStage, FrameProfiler } from '../utils/frame-profiler';
import { llaDegToEciWgs84 } from '../utils/transforms';
import { writeFlatMapVertices } from './draw-manager/flat-map-vertices';
import type { SpriteLayer } from './three/sprite-layer';
import type { SpriteImage, SpriteWriter } from './three/sprite-types';
import { getSpriteLayer } from './three/sprites';
/* eslint-disable camelcase */
/**
 * Characters available in the glyph atlas.
 * Index 0-9 = digits '0'-'9', 10='J', 11='S', 12='C' (the catalog-number glyphs, indices unchanged), followed by the
 * rest of the uppercase letters, lowercase letters and common punctuation for host object and sensor names.
 */
export const GLYPH_CHARS = `0123456789JSCABDEFGHIKLMNOPQRTUVWXYZabcdefghijklmnopqrstuvwxyz-_.:/()+#&,'!?@%*=<>[]`;
const ATLAS_COLS = 10;
const ATLAS_CELL_SIZE = 64;
const ATLAS_SIZE = ATLAS_CELL_SIZE * ATLAS_COLS; // 640x640
const MAX_CHARS_PER_LABEL = 8; // JSC12345 = 8 chars max
/** Extra (host object, sensor, marker) labels: how many, and the longest text drawn. */
export const MAX_EXTRA_LABELS = 128;
export const MAX_EXTRA_LABEL_CHARS = 32;
/** Extra labels sit this far (km) in front of their anchor in depth so a ground-level anchor is not hidden by the Earth itself. */
const EXTRA_DEPTH_BIAS_KM = 150;
/** Glyph height as a part of the canvas width */
const GLYPH_SIZE = 0.013;
/** Objects closer to the middle of the Earth than this stand on the ground and turn with it. */
const GROUND_LIMIT_KM = 6421;
/** Objects farther away are not on the flat map. */
const FLAT_LIMIT_KM = 1e7;
/** Coordinate of a label whose object has no position yet */
const UNRESOLVED_KM = 1e9;

/** Glyph index for a character; space and unknown characters return -1 (unknown ones become '?' for extra labels). */
export const glyphIndexOf = (ch: string): number => GLYPH_CHARS.indexOf(ch);

/** Text to glyph indices for extra labels, one entry per character (-1 = blank advance). */
export const extraLabelGlyphs = (text: string): number[] => {
  const out: number[] = [];

  for (const ch of text.slice(0, MAX_EXTRA_LABEL_CHARS)) {
    const idx = glyphIndexOf(ch);

    if (ch === ' ') {
      out.push(-1);
    } else {
      out.push(idx !== -1 ? idx : glyphIndexOf('?'));
    }
  }

  return out;
};

/** A label anchored to a catalog object (`satId`) or to a fixed point on the ground (`ground`). */
export interface ExtraLabelSpec {
  /** Unique key; later specs with the same key are dropped. */
  key: string;
  text: string;
  satId?: number;
  ground?: { latDeg: number; lonDeg: number; altKm: number };
  /** RGB 0..1 tint of the glyph fill; default white. */
  color?: [number, number, number];
}

/** Merge label sources in order, dropping repeated keys and labels without an anchor. */
export const composeExtraLabels = (...sources: ExtraLabelSpec[][]): ExtraLabelSpec[] => {
  const seen = new Set<string>();
  const out: ExtraLabelSpec[] = [];

  for (const list of sources) {
    for (const spec of list) {
      if (!spec.text || seen.has(spec.key) || (spec.satId === undefined && !spec.ground)) {
        continue;
      }
      seen.add(spec.key);
      out.push(spec);
      if (out.length >= MAX_EXTRA_LABELS) {
        return out;
      }
    }
  }

  return out;
};

/** One object that gets a scene name label: its catalog id, name and role. */
export interface ObjectLabelEntry {
  satId: number;
  name: string;
  role: 'primary' | 'secondary' | 'watch';
}

/** Shape prefix per role so two chosen objects differ without relying on color: [1] primary, (2) secondary, * watchlist. */
export const OBJECT_LABEL_PREFIX: Record<ObjectLabelEntry['role'], string> = { primary: '[1] ', secondary: '(2) ', watch: '* ' };

/** Label specs for the selected, secondary and watchlist objects (primary and secondary win over a watchlist repeat). */
export const buildObjectLabelSpecs = (entries: ObjectLabelEntry[]): ExtraLabelSpec[] => {
  const colors: Record<ObjectLabelEntry['role'], [number, number, number]> = { primary: [1, 1, 1], secondary: [1, 0.85, 0.2], watch: [0.6, 0.9, 1] };

  return entries
    .filter((e) => e.satId > -1 && e.name)
    .map((e) => ({ key: `object:${e.satId}`, text: `${OBJECT_LABEL_PREFIX[e.role]}${e.name}`, satId: e.satId, color: colors[e.role] }));
};

/**
 * ECI position (km) of a ground point for label placement: Earth-fixed lon rotated by the GMST the
 * position buffer was crunched at (placement subtracts that GMST again, or rotates by the delta on the globe).
 */
export const groundPointEci = (latDeg: number, lonDeg: number, altKm: number, gmst: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] => {
  const eci = llaDegToEciWgs84(latDeg, lonDeg, altKm, gmst);

  out[0] = eci.x;
  out[1] = eci.y;
  out[2] = eci.z;

  return out;
};

/**
 * Renders satellite labels (catalog numbers) as GPU-rendered textured quads
 * using instanced drawing with a glyph atlas texture.
 */
export class SatLabelManager {
  private viewport_: Pick<WebGL2RenderingContext, 'drawingBufferWidth' | 'drawingBufferHeight'>;
  /** The atlas for three.js, drawn when it is first needed */
  private glyphImage_: SpriteImage | null = null;
  private isReady_ = false;

  // CPU-side typed arrays (preallocated)
  private satPositionData_: Float32Array;
  private glyphIndexData_: Float32Array;
  private charOffsetData_: Float32Array;
  private instanceCount_ = 0;
  private maxInstances_: number;

  // Track which satellite IDs are currently labeled and how many glyphs each has
  private labeledSatIds_: number[] = [];
  private labelGlyphCounts_: number[] = [];

  // Extra labels (host objects, sensors, markers) live in their own region after the catalog-number glyphs
  private tintData_: Float32Array;
  private extraStart_ = 0;
  private totalInstances_ = 0;
  private extraCount_ = 0;
  private extraSpecs_: ExtraLabelSpec[] = [];
  private extraGlyphCounts_: number[] = [];
  private hostSpecs_: ExtraLabelSpec[] = [];
  private markerSpecs_: ExtraLabelSpec[] = [];
  private sensorSpecs_: ExtraLabelSpec[] = [];
  private sensorSig_ = '';
  private objectSig_ = '';
  private objectSpecs_: ExtraLabelSpec[] = [];

  init(viewport: Pick<WebGL2RenderingContext, 'drawingBufferWidth' | 'drawingBufferHeight'>, maxLabels: number): void {
    this.viewport_ = viewport;
    this.maxInstances_ = maxLabels * MAX_CHARS_PER_LABEL;
    this.extraStart_ = this.maxInstances_;
    this.totalInstances_ = this.maxInstances_ + MAX_EXTRA_LABELS * MAX_EXTRA_LABEL_CHARS;

    this.satPositionData_ = new Float32Array(this.totalInstances_ * 3);
    this.glyphIndexData_ = new Float32Array(this.totalInstances_);
    this.charOffsetData_ = new Float32Array(this.totalInstances_);
    this.tintData_ = new Float32Array(this.satPositionData_.length).fill(1);

    this.isReady_ = true;
    this.rebuildExtras_();
  }

  /**
   * Updates the set of visible labels. Called from orbitsAbove() when the
   * visible satellite list changes (rate-limited).
   */
  updateLabels(visibleSatIds: number[], labelTexts: string[]): void {
    if (!this.isReady_) {
      return;
    }

    const dotsManager = ServiceLocator.getDotsManager();
    const positionData = dotsManager.positionData;

    if (!positionData) {
      // draw() and updatePositions() key off instanceCount_; without zeroing it,
      // the stale satPositionData_ from before the swap would keep rendering.
      this.labeledSatIds_ = [];
      this.labelGlyphCounts_ = [];
      this.instanceCount_ = 0;

      return;
    }

    this.labeledSatIds_ = [];
    this.labelGlyphCounts_ = [];
    let instanceIdx = 0;

    for (let s = 0; s < visibleSatIds.length && instanceIdx < this.maxInstances_; s++) {
      const satId = visibleSatIds[s];
      const text = labelTexts[s];
      const posBase = satId * 3;

      if (posBase + 2 >= positionData.length) {
        continue;
      }

      const px = positionData[posBase];
      const py = positionData[posBase + 1];
      const pz = positionData[posBase + 2];

      const startIdx = instanceIdx;

      for (let c = 0; c < text.length && instanceIdx < this.maxInstances_; c++) {
        const glyphIdx = GLYPH_CHARS.indexOf(text[c]);

        if (glyphIdx === -1) {
          continue;
        }

        const base = instanceIdx * 3;

        this.satPositionData_[base] = px;
        this.satPositionData_[base + 1] = py;
        this.satPositionData_[base + 2] = pz;
        this.glyphIndexData_[instanceIdx] = glyphIdx;
        this.charOffsetData_[instanceIdx] = c; // character index; spacing is set in writeGlyphs_
        instanceIdx++;
      }

      this.labeledSatIds_.push(satId);
      this.labelGlyphCounts_.push(instanceIdx - startIdx);
    }

    this.instanceCount_ = instanceIdx;
  }

  /**
   * Updates satellite positions each frame (positions interpolate between cruncher updates).
   * This is cheap since we only copy position floats for labeled satellites.
   */
  updatePositions(): void {
    if (!this.isReady_) {
      return;
    }

    this.syncSensorLabels_();
    this.syncObjectLabels_();
    this.updateExtraPositions_();

    if (this.instanceCount_ === 0) {
      return;
    }

    const dotsManager = ServiceLocator.getDotsManager();
    const positionData = dotsManager.positionData;

    if (!positionData) {
      // Stop draw() from rendering stale satPositionData_ until updateLabels rebuilds.
      this.instanceCount_ = 0;

      return;
    }

    let instanceIdx = 0;

    for (let s = 0; s < this.labeledSatIds_.length; s++) {
      const satId = this.labeledSatIds_[s];
      const glyphCount = this.labelGlyphCounts_[s];
      const posBase = satId * 3;

      if (posBase + 2 >= positionData.length) {
        // Stale labeledSatIds_ from before a catalog swap; skip until updateLabels() refreshes
        instanceIdx += glyphCount;
        continue;
      }
      const px = positionData[posBase];
      const py = positionData[posBase + 1];
      const pz = positionData[posBase + 2];

      for (let g = 0; g < glyphCount; g++) {
        const base = instanceIdx * 3;

        this.satPositionData_[base] = px;
        this.satPositionData_[base + 1] = py;
        this.satPositionData_[base + 2] = pz;
        instanceIdx++;
      }
    }
  }

  /** Labels the embed host asks for (host objects and host sensors); replaces the previous set. */
  setHostLabels(specs: ExtraLabelSpec[]): void {
    this.hostSpecs_ = specs;
    this.rebuildExtras_();
  }

  /** Text on fixed ground points (embed marker overlays); replaces the previous set. */
  setMarkerLabels(specs: ExtraLabelSpec[]): void {
    this.markerSpecs_ = specs;
    this.rebuildExtras_();
  }

  /** Number of glyph quads in the extra-label region. */
  get extraGlyphCount(): number {
    return this.extraCount_;
  }

  /** The merged extra label specs currently drawn (test and debug hook). */
  get extraLabels(): readonly ExtraLabelSpec[] {
    return this.extraSpecs_;
  }

  /**
   * Name labels for the selected, secondary and watchlist objects. Cheap per frame: reads three ids and rebuilds the glyph
   * layout only when the set or the setting changes.
   */
  private syncObjectLabels_(): void {
    const entries: ObjectLabelEntry[] = [];

    if (settingsManager.isShowObjectLabels) {
      const objectCache = ServiceLocator.getCatalogManager()?.objectCache ?? [];
      const nameOf = (id: number): string => (objectCache[id] as { name?: string } | undefined)?.name ?? '';
      const primary = FocusTarget.getInstance().primaryId;
      const secondary = FocusTarget.getInstance().secondaryId;
      const watch = FeatureProviders.watchedObjects?.entries ?? [];

      entries.push({ satId: primary, name: nameOf(primary), role: 'primary' });
      entries.push({ satId: secondary, name: nameOf(secondary), role: 'secondary' });
      for (const w of watch) {
        entries.push({ satId: w.id, name: nameOf(w.id), role: 'watch' });
      }
    }
    const sig = entries.map((e) => `${e.role}${e.satId}`).join(';');

    if (sig === this.objectSig_) {
      return;
    }
    this.objectSig_ = sig;
    this.objectSpecs_ = buildObjectLabelSpecs(entries);
    this.rebuildExtras_();
  }

  /** The sensors whose labels follow the global "sensor labels" setting. Rebuilt only when the sensor set or setting changes. */
  private syncSensorLabels_(): void {
    const sensors = settingsManager.isShowSensorLabels ? (ServiceLocator.getSensorManager()?.currentSensors ?? []) : [];
    const sig = sensors.map((sensor) => `${sensor.objName}|${sensor.lat}|${sensor.lon}|${sensor.alt}|${sensor.uiName}`).join(';');

    if (sig === this.sensorSig_) {
      return;
    }
    this.sensorSig_ = sig;
    this.sensorSpecs_ = [];
    for (const sensor of sensors) {
      if (typeof sensor.lat !== 'number' || typeof sensor.lon !== 'number' || !Number.isFinite(sensor.lat) || !Number.isFinite(sensor.lon)) {
        continue;
      }
      this.sensorSpecs_.push({
        key: `sensor:${sensor.objName}`,
        text: sensor.uiName || sensor.name || sensor.objName,
        ground: { latDeg: sensor.lat, lonDeg: sensor.lon, altKm: sensor.alt ?? 0 },
      });
    }
    this.rebuildExtras_();
  }

  /** Re-lay the glyph quads of the extra labels (text, tint, glyph indices). Positions are filled per frame. */
  private rebuildExtras_(): void {
    this.extraSpecs_ = composeExtraLabels(this.hostSpecs_, this.markerSpecs_, this.objectSpecs_, this.sensorSpecs_);
    this.extraGlyphCounts_ = [];
    if (!this.isReady_) {
      return;
    }

    let idx = this.extraStart_;
    const end = this.extraStart_ + MAX_EXTRA_LABELS * MAX_EXTRA_LABEL_CHARS;

    for (const spec of this.extraSpecs_) {
      const glyphs = extraLabelGlyphs(spec.text);
      const [r, g, b] = spec.color ?? [1, 1, 1];
      let count = 0;

      for (let c = 0; c < glyphs.length && idx < end; c++) {
        if (glyphs[c] === -1) {
          continue;
        }
        this.glyphIndexData_[idx] = glyphs[c];
        this.charOffsetData_[idx] = c;
        this.tintData_[idx * 3] = r;
        this.tintData_[idx * 3 + 1] = g;
        this.tintData_[idx * 3 + 2] = b;
        idx++;
        count++;
      }
      this.extraGlyphCounts_.push(count);
    }
    this.extraCount_ = idx - this.extraStart_;
  }

  /** Fill the anchor positions of the extra labels for this frame (same ECI frame the position buffer uses). */
  private updateExtraPositions_(): void {
    if (this.extraCount_ === 0) {
      return;
    }
    const dotsManager = ServiceLocator.getDotsManager();
    const positionData = dotsManager.positionData;
    const gmst = dotsManager.cruncherGmst;
    const tmp: [number, number, number] = [0, 0, 0];
    let idx = this.extraStart_;

    for (let s = 0; s < this.extraSpecs_.length; s++) {
      const count = this.extraGlyphCounts_[s];
      let px = 0;
      let py = 0;
      let pz = 0;
      let valid = false;
      const spec = this.extraSpecs_[s];

      if (spec.ground) {
        groundPointEci(spec.ground.latDeg, spec.ground.lonDeg, spec.ground.altKm, gmst, tmp);
        [px, py, pz] = tmp;
        valid = true;
      } else if (positionData && spec.satId !== undefined && spec.satId * 3 + 2 < positionData.length) {
        const base = spec.satId * 3;

        px = positionData[base];
        py = positionData[base + 1];
        pz = positionData[base + 2];
        valid = Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz);
      }
      for (let g = 0; g < count; g++) {
        const base = idx * 3;

        // Far outside the flat-map range, so an unresolved anchor draws nothing
        this.satPositionData_[base] = valid ? px : UNRESOLVED_KM;
        this.satPositionData_[base + 1] = valid ? py : UNRESOLVED_KM;
        this.satPositionData_[base + 2] = valid ? pz : UNRESOLVED_KM;
        idx++;
      }
    }
  }

  draw(_projectionCameraMatrix: mat4, _tgtBuffer: WebGLFramebuffer | null): void {
    if (!this.isReady_ || (this.instanceCount_ === 0 && this.extraCount_ === 0)) {
      return;
    }

    FrameProfiler.getInstance().addCounter(CounterStage.labelGlyphs, this.instanceCount_ + this.extraCount_);

    const layer = getSpriteLayer();

    if (layer) {
      this.requestSprites_(layer);
    }
  }

  private requestSprites_(layer: SpriteLayer): void {
    const { cameraType } = ServiceLocator.getMainCamera();
    const isFlatMap = cameraType === CameraType.FLAT_MAP;
    const isHiddenByEarth = cameraType === CameraType.PLANETARIUM || cameraType === CameraType.FIXED_TO_EARTH;

    this.glyphImage_ ??= { canvas: SatLabelManager.drawGlyphAtlas_(), minAlpha: 0.1 };
    if (this.instanceCount_ > 0) {
      this.writeGlyphs_(layer.begin({ look: this.glyphImage_, depth: isHiddenByEarth ? 'write' : 'none' }), 0, this.instanceCount_, isFlatMap, 0);
    }
    if (this.extraCount_ > 0) {
      const sprites = layer.begin({ look: this.glyphImage_, depth: isFlatMap ? 'none' : 'write' });

      this.writeGlyphs_(sprites, this.extraStart_, this.extraCount_, isFlatMap, isFlatMap ? 0 : EXTRA_DEPTH_BIAS_KM);
    }
  }

  private writeGlyphs_(sprites: SpriteWriter, first: number, count: number, isFlatMap: boolean, pullKm: number): void {
    const { satPositionData_: positions, tintData_: tints } = this;
    const height = GLYPH_SIZE * (this.viewport_.drawingBufferWidth / this.viewport_.drawingBufferHeight);
    const cell = 1 / ATLAS_COLS;
    const place = this.placement_(isFlatMap);
    let isVisible = false;

    for (let i = first; i < first + count; i++) {
      const o = i * 3;
      const isSameAnchor = i > first && positions[o] === positions[o - 3] && positions[o + 1] === positions[o - 2] && positions[o + 2] === positions[o - 1];

      if (!isSameAnchor) {
        const point = place(positions[o], positions[o + 1], positions[o + 2]);

        isVisible = point !== null;
        if (point) {
          sprites.anchor(point[0], point[1], point[2], pullKm);
        }
      }
      if (!isVisible) {
        continue;
      }
      const u = (this.glyphIndexData_[i] % ATLAS_COLS) * cell;
      const v = Math.floor(this.glyphIndexData_[i] / ATLAS_COLS) * cell;

      sprites.tint(tints[o], tints[o + 1], tints[o + 2], 1);
      sprites.quad(GLYPH_SIZE * (0.8 + this.charOffsetData_[i] * 0.55), height * -0.5, GLYPH_SIZE, height, u, v, u + cell, v + cell);
    }
  }

  /** Returns where an object is drawn in the current view, or null when it is not drawn. The result is reused. */
  private placement_(isFlatMap: boolean): (x: number, y: number, z: number) => ArrayLike<number> | null {
    const out = new Float32Array(3);
    const { cruncherGmst } = ServiceLocator.getDotsManager();

    if (isFlatMap) {
      const { flatMapPanX } = ServiceLocator.getMainCamera();
      const point = new Float32Array(3);

      return (x, y, z) => {
        if (!(Math.hypot(x, y, z) <= FLAT_LIMIT_KM)) {
          return null;
        }
        point[0] = x;
        point[1] = y;
        point[2] = z;

        return writeFlatMapVertices(point, cruncherGmst, flatMapPanX, out);
      };
    }
    const shift = Scene.getInstance().worldShift ?? [0, 0, 0];
    const turn = ServiceLocator.getTimeManager().gmst - cruncherGmst;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);

    return (x, y, z) => {
      const distance = Math.hypot(x, y, z);

      if (!(distance < UNRESOLVED_KM)) {
        return null;
      }
      const isOnGround = distance < GROUND_LIMIT_KM;

      out[0] = (isOnGround ? x * cos - y * sin : x) + shift[0];
      out[1] = (isOnGround ? x * sin + y * cos : y) + shift[1];
      out[2] = z + shift[2];

      return out;
    };
  }

  /**
   * Draws the glyph atlas at runtime using an OffscreenCanvas.
   * Renders every character of GLYPH_CHARS with black outline and white fill.
   */
  private static drawGlyphAtlas_(): OffscreenCanvas {
    const canvas = new OffscreenCanvas(ATLAS_SIZE, ATLAS_SIZE);
    const ctx = canvas.getContext('2d')!;

    ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

    const fontSize = Math.floor(ATLAS_CELL_SIZE * 0.7);

    ctx.font = `bold ${fontSize}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < GLYPH_CHARS.length; i++) {
      const col = i % ATLAS_COLS;
      const row = Math.floor(i / ATLAS_COLS);
      const cx = col * ATLAS_CELL_SIZE + ATLAS_CELL_SIZE / 2;
      const cy = row * ATLAS_CELL_SIZE + ATLAS_CELL_SIZE / 2;

      // Black outline
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round';
      ctx.strokeText(GLYPH_CHARS[i], cx, cy);

      // White fill
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(GLYPH_CHARS[i], cx, cy);
    }

    return canvas;
  }
}
