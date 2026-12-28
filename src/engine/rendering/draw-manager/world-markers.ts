import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DEG2RAD, Kilometers, llaRad2eci, Radians, Satellite, TemeVec3 } from '@ootk/src/main';
import type { mat4 } from 'gl-matrix';
import { CameraType } from '../../camera/camera-type';
import type { SpriteLayer } from '../three/sprite-layer';
import { getSpriteLayer } from '../three/sprites';

/**
 * ECI position of the "you are here" pin: the WGS84 geodetic point OBSERVER_ALT_KM above the ellipsoid.
 * @param latDeg - Geodetic latitude in degrees
 * @param lonDeg - Longitude in degrees
 * @param gmst - Greenwich mean sidereal time in radians
 */
export const observerMarkerEci = (latDeg: number, lonDeg: number, gmst: number): TemeVec3<Kilometers> =>
  llaRad2eci({ lat: (latDeg * DEG2RAD) as Radians, lon: (lonDeg * DEG2RAD) as Radians, alt: OBSERVER_ALT_KM }, gmst);

/**
 * WorldMarkers — soft, depth-occluded sprites drawn at ECI positions.
 *
 * Three.js depth-tests markers against the scene. The companion uses two markers:
 *
 *  - "You are here": a green map-PIN glyph at settingsManager.observerMarkerLla (lat/lon,
 *    deg). Null → nothing drawn. The companion feeds the GPS observer via the embed bridge.
 *  - Selected-satellite glow: a red pulsing halo around the selected sat in non-ride-along
 *    views, gated by settingsManager.isDrawSelectionGlow. Mirrors the 2D map's live marker.
 *
 * Each marker carries a SHAPE (0 = soft glow disc, 1 = map pin), so one pass renders both.
 * The pulse is a smooth sine (no sawtooth snap) to match the 2D map's smoothed pulse.
 */

const PULSE_PERIOD_MS = 2000;
const SHAPE_GLOW = 0;
const SHAPE_PIN = 1;
// Lift the ground marker a hair above the surface so it depth-tests as "in front" on the
// near side (and behind the globe on the far side) without z-fighting the earth mesh.
const OBSERVER_ALT_KM = 40 as Kilometers;

// Colors: red selection (matches selectedColor / orbitSelectColor), green observer pin
// (matches the 2D map's #2fd6a2 observer).
const SELECTION_RGB: [number, number, number] = [1.0, 0.0, 0.0];
const OBSERVER_RGB: [number, number, number] = [47 / 255, 214 / 255, 162 / 255];

interface MarkerSpec {
  x: number;
  y: number;
  z: number; // ECI km
  size: number; // point size (device px)
  r: number;
  g: number;
  b: number;
  a: number;
  shape: number; // SHAPE_GLOW | SHAPE_PIN
}

export class WorldMarkers {
  private viewport_!: Pick<WebGL2RenderingContext, 'drawingBufferWidth' | 'drawingBufferHeight'>;
  private isLoaded_ = false;
  init(viewport: Pick<WebGL2RenderingContext, 'drawingBufferWidth' | 'drawingBufferHeight'>): void {
    this.viewport_ = viewport;
    this.isLoaded_ = true;
  }

  draw(_pMvCamMatrix: mat4, worldShift: [number, number, number], _targetBuffer: WebGLFramebuffer | null): void {
    if (!this.isLoaded_) {
      return;
    }

    const markers = this.collectMarkers_();

    if (markers.length === 0) {
      return;
    }

    const layer = getSpriteLayer();

    if (layer) {
      this.requestSprites_(layer, markers, worldShift ?? [0, 0, 0]);
    }
  }

  /** Asks three.js for the markers. Like point sprites, they keep their size in pixels in a smaller pane. */
  private requestSprites_(layer: SpriteLayer, markers: MarkerSpec[], shift: [number, number, number]): void {
    const pane = ServiceLocator.getViewportManager()?.activePane;
    const viewWidth = pane?.width ?? this.viewport_.drawingBufferWidth;
    const viewHeight = pane?.height ?? this.viewport_.drawingBufferHeight;

    for (const { x, y, z, size, r, g, b, a, shape } of markers) {
      const sprites = layer.begin({ look: shape === SHAPE_PIN ? 'pin' : 'glow', depth: 'test' });
      const width = size / viewWidth;
      const height = size / viewHeight;

      sprites.anchor(x + shift[0], y + shift[1], z + shift[2], 0);
      sprites.tint(r, g, b, a);
      sprites.quad(-width / 2, -height / 2, width, height);
    }
  }

  private collectMarkers_(): MarkerSpec[] {
    // Smooth 0..1 sine pulse (matches the 2D map's smoothed marker pulse).
    const pulse = 0.5 + 0.5 * Math.sin(((performance.now() % PULSE_PERIOD_MS) / PULSE_PERIOD_MS) * Math.PI * 2.0);

    return [this.selectionGlowMarker_(pulse), this.observerMarker_()].filter((m): m is MarkerSpec => m !== null);
  }

  /** True for the cameras that ride along with a satellite, where the selection glow would sit on top of the view. */
  private isRideAlongCamera_(camType: CameraType | undefined): boolean {
    return camType === CameraType.FIXED_TO_SAT_LVLH || camType === CameraType.FIXED_TO_SAT_ECI || camType === CameraType.SATELLITE_FIRST_PERSON;
  }

  /** Selected-satellite glow (non-ride-along views only), or null when it should not draw. */
  private selectionGlowMarker_(pulse: number): MarkerSpec | null {
    if (!settingsManager.isDrawSelectionGlow) {
      return null;
    }
    if (this.isRideAlongCamera_(ServiceLocator.getMainCamera()?.cameraType)) {
      return null;
    }
    const sel = FocusTarget.getInstance().getPrimaryObject() as Satellite | null;

    if (!sel || !(Number(sel.id) > -1) || !sel.position) {
      return null;
    }

    return {
      x: sel.position.x,
      y: sel.position.y,
      z: sel.position.z,
      size: 26 + 20 * pulse,
      r: SELECTION_RGB[0],
      g: SELECTION_RGB[1],
      b: SELECTION_RGB[2],
      a: 0.35 + 0.35 * pulse,
      shape: SHAPE_GLOW,
    };
  }

  /** "You are here" observer pin on the WGS84 ellipsoid, or null without a finite observer lat/lon. */
  private observerMarker_(): MarkerSpec | null {
    const lla = settingsManager.observerMarkerLla;

    if (!lla || !Number.isFinite(lla.lat) || !Number.isFinite(lla.lon)) {
      return null;
    }
    const eci = observerMarkerEci(lla.lat, lla.lon, ServiceLocator.getTimeManager().gmst);

    return {
      x: eci.x,
      y: eci.y,
      z: eci.z,
      size: 52, // larger: the pin glyph only uses the sprite's top half (tip at centre)
      r: OBSERVER_RGB[0],
      g: OBSERVER_RGB[1],
      b: OBSERVER_RGB[2],
      a: 0.95,
      shape: SHAPE_PIN,
    };
  }
}
