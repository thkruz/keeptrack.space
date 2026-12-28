/* eslint-disable camelcase */
import { DEG2RAD, EcefVec3, Kilometers, llaRad2ecef, Radians } from '@ootk/src/main';
import type { mat4 } from 'gl-matrix';
import i18next from 'i18next';
import type { SpriteLayer } from '../three/sprite-layer';
import type { SpriteImage } from '../three/sprite-types';
import { getSpriteLayer } from '../three/sprites';
import { PoliticalCountry, PoliticalMap } from './political-map';

/** Atlas texture width; rows grow downward and height rounds up to a power of 2. */
const ATLAS_WIDTH = 2048;
const ATLAS_MAX_HEIGHT = 4096;
const ATLAS_ROW_HEIGHT = 44;
const ATLAS_FONT_PX = 30;
const ATLAS_PAD_X = 8;

const MAX_LABELS = 384;
/** Anchor altitude — floats labels just off the surface so they depth-test cleanly. */
const LABEL_ALT_KM = 20 as Kilometers;
/** View-space pull toward the camera (km) so near-side labels never z-fight the globe. */
const DEPTH_BIAS_KM = 150;
/** Label height as a part of the longer side of the canvas */
const LABEL_SIZE = 0.012;
/** How often the visible-label set is re-evaluated. */
const REBUILD_INTERVAL_MS = 250;

/**
 * Maps camera distance from Earth's center (km) to a Natural Earth zoom level,
 * which MIN_LABEL values are calibrated against (~1.5 shows only the largest
 * countries, ~6.5 shows nearly all).
 */
export const neZoomFromCameraDistance = (distKm: number): number => {
  const zoom = 22.9 - 1.355 * Math.log2(Math.max(distKm, 1));

  return Math.min(Math.max(zoom, 0), 7);
};

interface AtlasEntry {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  aspect: number;
  ecf: [number, number, number];
  minLabel: number;
  labelRank: number;
}

interface AtlasPlacement {
  text: string;
  x: number;
  y: number;
  w: number;
  country: PoliticalCountry;
}

/**
 * Pack the label texts into ATLAS_WIDTH-wide rows (stopping at ATLAS_MAX_HEIGHT) and size the atlas to the next power
 * of two that holds them.
 * @param measure Text width in px at the atlas font
 */
export const packCountryAtlas = (countries: PoliticalCountry[], locale: string, measure: (text: string) => number): { placements: AtlasPlacement[]; height: number } => {
  const placements: AtlasPlacement[] = [];
  let x = 0;
  let y = 0;

  for (const country of countries) {
    const text = country.names?.[locale] ?? country.name;

    if (!text) {
      continue;
    }
    const w = Math.min(Math.ceil(measure(text)) + ATLAS_PAD_X * 2, ATLAS_WIDTH);

    if (x + w > ATLAS_WIDTH) {
      x = 0;
      y += ATLAS_ROW_HEIGHT;
    }
    if (y + ATLAS_ROW_HEIGHT > ATLAS_MAX_HEIGHT) {
      break;
    }
    placements.push({ text, x, y, w, country });
    x += w;
  }

  let height = 2;

  while (height < y + ATLAS_ROW_HEIGHT) {
    height *= 2;
  }

  return { placements, height };
};

/** Texture rectangle and WGS84 Earth-fixed anchor of one packed label. */
export const countryAtlasEntry = ({ x, y, w, country }: AtlasPlacement, height: number): AtlasEntry => {
  const ecf = countryLabelEcf(country.labelLat, country.labelLon);

  return {
    u0: x / ATLAS_WIDTH,
    v0: y / height,
    u1: (x + w) / ATLAS_WIDTH,
    v1: (y + ATLAS_ROW_HEIGHT) / height,
    aspect: w / ATLAS_ROW_HEIGHT,
    ecf: [ecf.x, ecf.y, ecf.z],
    minLabel: country.minLabel,
    labelRank: country.labelRank,
  };
};

/**
 * Earth-fixed anchor of a country label: the WGS84 geodetic point LABEL_ALT_KM above the ellipsoid
 * (the old `lla2eci(..., gmst 0)` put it on the 6371 km sphere, up to ~22 km off the globe).
 * @param latDeg - Geodetic latitude in degrees
 * @param lonDeg - Longitude in degrees
 */
export const countryLabelEcf = (latDeg: number, lonDeg: number): EcefVec3<Kilometers> =>
  llaRad2ecef({ lat: (latDeg * DEG2RAD) as Radians, lon: (lonDeg * DEG2RAD) as Radians, alt: LABEL_ALT_KM });

/**
 * Country name labels for the political map, rendered as GPU billboards.
 *
 * All names for the current dataset + locale are drawn once into a 2D-canvas
 * text atlas (full Unicode via system fonts — CJK/Cyrillic included), then the
 * visible subset is drawn as instanced screen-space quads anchored at each
 * country's Natural Earth label point. Anchors are stored in ECF and rotated by
 * GMST before submission. Labels depth-test against the globe so
 * far-side labels are hidden. Visibility declutters by camera distance using
 * Natural Earth's MIN_LABEL ranking.
 */
export class CountryLabelManager {
  private viewport_: Pick<WebGL2RenderingContext, 'drawingBufferWidth' | 'drawingBufferHeight'> | null = null;
  /** The atlas for three.js, used instead of the texture once it runs */
  private atlasImage_: SpriteImage | null = null;
  private atlasEntries_: AtlasEntry[] = [];
  private atlasRevision_ = -1;
  private atlasLocale_ = '';
  private lastRebuildMs_ = 0;
  private instanceCount_ = 0;
  /** ecf(3) + uv rect(4) + aspect(1) per instance. */
  private readonly instanceData_ = new Float32Array(MAX_LABELS * 8);
  private isReady_ = false;

  init(viewport: Pick<WebGL2RenderingContext, 'drawingBufferWidth' | 'drawingBufferHeight'>): void {
    this.viewport_ = viewport;
    this.isReady_ = true;
  }

  /**
   * Rebuilds the atlas (dataset/locale change) and the visible instance set
   * (camera-distance declutter). Throttled internally; call once per frame.
   */
  update(cameraDistKm: number, nowMs: number): void {
    if (!this.isReady_) {
      return;
    }

    const politicalMap = PoliticalMap.getInstance();
    const countries = politicalMap.labelCountries;

    if (!countries) {
      this.instanceCount_ = 0;

      return;
    }

    const locale = (i18next.language ?? 'en').slice(0, 2);

    if (politicalMap.labelRevision !== this.atlasRevision_ || locale !== this.atlasLocale_ || !this.atlasImage_) {
      this.buildAtlas_(countries, locale);
      this.atlasRevision_ = politicalMap.labelRevision;
      this.atlasLocale_ = locale;
      this.lastRebuildMs_ = 0;
    }

    if (nowMs - this.lastRebuildMs_ < REBUILD_INTERVAL_MS) {
      return;
    }
    this.lastRebuildMs_ = nowMs;

    const zoom = neZoomFromCameraDistance(cameraDistKm);
    let count = 0;

    for (const entry of this.atlasEntries_) {
      if (entry.minLabel > zoom || count >= MAX_LABELS) {
        continue;
      }
      const o = count * 8;

      this.instanceData_[o] = entry.ecf[0];
      this.instanceData_[o + 1] = entry.ecf[1];
      this.instanceData_[o + 2] = entry.ecf[2];
      this.instanceData_[o + 3] = entry.u0;
      this.instanceData_[o + 4] = entry.v0;
      this.instanceData_[o + 5] = entry.u1;
      this.instanceData_[o + 6] = entry.v1;
      this.instanceData_[o + 7] = entry.aspect;
      count++;
    }
    this.instanceCount_ = count;
  }

  draw(_projectionCameraMatrix: mat4, worldShift: number[] | null, gmst: number, _tgtBuffer: WebGLFramebuffer | null): void {
    if (!this.isReady_ || this.instanceCount_ === 0) {
      return;
    }
    const layer = getSpriteLayer();

    if (layer) {
      this.requestSprites_(layer, worldShift ?? [0, 0, 0], gmst);
    }
  }

  private requestSprites_(layer: SpriteLayer, shift: ArrayLike<number>, gmst: number): void {
    if (!this.atlasImage_) {
      return;
    }
    const { drawingBufferWidth: canvasWidth, drawingBufferHeight: canvasHeight } = this.viewport_!;
    const labelHeight = Math.max(canvasWidth, canvasHeight) * LABEL_SIZE;
    const height = labelHeight / canvasHeight;
    const cos = Math.cos(gmst);
    const sin = Math.sin(gmst);
    const sprites = layer.begin({ look: this.atlasImage_, depth: 'test' });

    for (let i = 0; i < this.instanceCount_; i++) {
      const [x, y, z, u0, v0, u1, v1, aspect] = this.instanceData_.subarray(i * 8, i * 8 + 8);
      const width = (labelHeight * aspect) / canvasWidth;

      sprites.anchor(x * cos - y * sin + shift[0], x * sin + y * cos + shift[1], z + shift[2], DEPTH_BIAS_KM);
      sprites.quad(-width / 2, -height / 2, width, height, u0, v0, u1, v1);
    }
  }

  private buildAtlas_(countries: PoliticalCountry[], locale: string): void {
    if (typeof OffscreenCanvas === 'undefined') {
      return;
    }

    const measureCanvas = new OffscreenCanvas(1, 1);
    const measureCtx = measureCanvas.getContext('2d');

    if (!measureCtx) {
      return;
    }

    const font = `bold ${ATLAS_FONT_PX}px Arial, 'Noto Sans', sans-serif`;

    measureCtx.font = font;

    // First pass: measure and pack into rows.
    const { placements, height } = packCountryAtlas(countries, locale, (text) => measureCtx.measureText(text).width);
    const canvas = new OffscreenCanvas(ATLAS_WIDTH, height);
    const ctx = canvas.getContext('2d')!;

    ctx.clearRect(0, 0, ATLAS_WIDTH, height);
    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    this.atlasEntries_ = [];
    for (const placement of placements) {
      const { text, x: px, y: py, w } = placement;
      const cy = py + ATLAS_ROW_HEIGHT / 2;

      ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
      ctx.lineWidth = 5;
      ctx.strokeText(text, px + ATLAS_PAD_X, cy, w - ATLAS_PAD_X * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, px + ATLAS_PAD_X, cy, w - ATLAS_PAD_X * 2);

      this.atlasEntries_.push(countryAtlasEntry(placement, height));
    }

    // Major countries first so the MAX_LABELS cap trims the least important.
    this.atlasEntries_.sort((a, b) => a.labelRank - b.labelRank || a.minLabel - b.minLabel);

    this.atlasImage_ ??= { canvas, minAlpha: 0.05 };
    this.atlasImage_.canvas = canvas;
  }
}
