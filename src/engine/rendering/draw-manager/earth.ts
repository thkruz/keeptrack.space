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

import { CameraType } from '@app/engine/camera/camera-type';
import type { Disposable } from '@app/engine/core/disposable';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { Planet } from '@app/engine/objects/planet';
import { getAccountKeyDefault, registerAccountKeyApplier } from '@app/engine/persistence/account-key-appliers';
import type { BufferAttribute } from '@app/engine/rendering/buffer-attribute';
import type { SunOccluder } from '@app/engine/rendering/draw-manager/sun';
import { GlUtils } from '@app/engine/rendering/gl-utils';
import { GraphicsStartup } from '@app/engine/rendering/graphics-startup';
import { GLSL3 } from '@app/engine/rendering/material';
import { Mesh } from '@app/engine/rendering/mesh';
import { ShaderMaterial } from '@app/engine/rendering/shader-material';
import { SphereEllipsoidRadii, SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { bodyPlace, getSceneryLayer } from '@app/engine/rendering/three/scenery';
import type { SceneryValue } from '@app/engine/rendering/three/scenery-types';
import { ViewportManager } from '@app/engine/rendering/viewport-manager';
import { RADIUS_OF_EARTH, WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
import { glsl } from '@app/engine/utils/development/formatter';
import { FrameProfiler, GpuStage } from '@app/engine/utils/frame-profiler';
import { EpochUTC, ellipsoidRadiusAlong, J2000, Kilometers, KilometersPerSecond, Seconds, Sun, TEME, Vector3D } from '@ootk/src/main';
import { Body, BackdatePosition as backdatePosition, KM_PER_AU } from 'astronomy-engine';
import { mat3, mat4, vec3 } from 'gl-matrix';
import { errorManagerInstance } from '../../utils/errorManager';
import { PersistenceManager, StorageKey } from '../../utils/persistence-manager';
import { DepthManager } from '../depth-manager';
import { OrbitPathLine } from '../line-manager/orbit-path';
import { PlanetColors } from './celestial-bodies/celestial-body';
import { ORBIT_ANCHOR_COUNT, RELATIVE_ORBIT_ANCHOR_COUNT, sampleOrbitPath } from './celestial-bodies/orbit-path-samples';
import { cloudEvolutionPhase, cloudEvolutionValues } from './cloud-evolution';
import { CloudFadeState, isSatelliteLockedCamera, sanitiseCloudMaxOpacity } from './cloud-visibility';
import {
  AtmosphereSettings,
  EarthBumpTextureQuality,
  EarthCloudTextureQuality,
  EarthDayTextureQuality,
  EarthNightTextureQuality,
  EarthSpecTextureQuality,
  EarthTextureStyle,
} from './earth-quality-enums';
import { buildSurfaceLighting, cameraPositionFromView, type EarthEclipse, type EarthSurfaceOverlay, EarthSurfaceOverlayRegistry } from './earth-surface-layers';
import { ECLIPSE_GLSL } from './eclipse-glsl';
import { MoonShadow } from './moon-shadow';
import { NIGHT_AS_DAY_SUN_COSINE } from './night-as-day';
import { PAINTED_CLOUDS_GLSL } from './painted-clouds-glsl';
import { PoliticalMap } from './political-map';
import { politicalMapFade } from './political-map-fade';
import { OcclusionProgram } from './post-processing';
import { RELIEF_NORMAL_GLSL } from './relief-shading';
import { occluderMatrix } from './sun-three';
/**
 * WGS84 ellipsoid for the Earth surface mesh, or a shell at a constant geodetic height above it.
 * The surface, the GPU picking pass and the godray occlusion pass all draw the surface mesh, so
 * they share this geometry; the aurora and atmosphere shells use the same a, b with a height.
 */
export const getEarthEllipsoid = (heightKm = 0): SphereEllipsoidRadii => ({ a: WGS84_A_KM, b: WGS84_B_KM, height: heightKm });

/** Geodetic height of the atmosphere shell: the old sphere was 1.025 x the radius, kept as 2.5 % of a. */
export const EARTH_ATMOSPHERE_HEIGHT_KM = WGS84_A_KM * 0.025;

const NO_OFFSET = [0, 0, 0];

/** How three.js draws the surface */
export interface EarthSurfaceScenery {
  /** Name of a registered look. Null leaves the surface to the shader of the engine. */
  kind: string | null;
  choices?: Readonly<Record<string, string | number | boolean>>;
  /** More numbers for the shader. The names must stay the same. */
  values?: () => Record<string, number | number[]>;
}

/** How three.js draws the atmosphere */
export interface EarthAtmosphereScenery {
  /** Name of a registered look. It must use `choices.isDepthTested`. */
  kind: string;
  choices?: Readonly<Record<string, string | number | boolean>>;
  /**
   * More numbers and pictures. When it exists, everything behind the atmosphere is drawn first, so that it can copy
   * the picture. The target is bound then.
   */
  prepare?(gl: WebGL2RenderingContext, ctx: EarthAtmosphereBindContext): { values: Record<string, number | number[]>; pictures: Record<string, WebGLTexture | null> };
}

/** The Sun in scene axes (TEME, km). `Sun.eci` gives J2000, which is 0.38 degrees away from them in 2027. */
const sunTeme = (time: Date): Vector3D<Kilometers> => {
  const still = new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);

  return new J2000(new EpochUTC((time.getTime() / 1000) as Seconds), Sun.eci(time), still).toTEME().position;
};

const NO_BODY = [0, 0, 0, 0] as const;

/** Per-frame values the engine hands to an {@link EarthAtmosphereRenderHook}. All positions are in the render (inertial, worldShift-translated) frame, in km. */
export interface EarthAtmosphereBindContext {
  /** Unit vector toward the Sun, same frame as the shell vertices after modelViewMatrix. */
  lightDirection: ArrayLike<number>;
  /** Earth center in the render frame. */
  earthCenter: [number, number, number];
  /** Camera position in the render frame. */
  cameraPosition: ArrayLike<number>;
  /** Camera height above the WGS84 surface directly below it (km). */
  cameraAltitudeKm: number;
  /** WGS84 equatorial and polar radii (km). */
  equatorialRadiusKm: number;
  polarRadiusKm: number;
  /**
   * True while the target being drawn into is the floating-point scenery target (see
   * scenery-target.ts): its colour may exceed 1.0, so the shader should write unbounded values and
   * a scene copy must use a float format.
   */
  isHdrTarget: boolean;
  /**
   * Lowest Sun cosine (cosine of the Sun's angle from the local zenith) the atmosphere should treat as
   * lit. 0 means real lighting only. Night-as-day sets it to NIGHT_AS_DAY_SUN_COSINE; the shader then
   * evaluates its per-sample Sun cosine with `nightAsDaySun` (night-as-day.ts), which leaves the lit side as it is.
   */
  minSunCosine: number;
  /** The shadow of the Moon on air and clouds. Missing with "night as day", which hides the shadow. */
  eclipse?: EarthEclipse;
}

/**
 * Optional hook by which the plugin that supplies the atmosphere shaders owns how the shell is
 * drawn. The engine knows nothing about what the shader computes. When a hook is set the engine
 * does not declare or set `uLightDirection` or `uIntensity` (so the scene's legacy 2x intensity
 * compensation never reaches the shader); the hook declares and binds everything it uses.
 */
export interface EarthAtmosphereRenderHook {
  /** Geodetic height of the proxy shell above the WGS84 surface (km). */
  shellHeightKm: number;
  /** Extra uniform names the shader declares (each must be active in the program). */
  uniformNames: string[];
  /** Built-in uniforms to leave undeclared (the shader does not use them). */
  disabledUniforms?: { normalMatrix?: boolean; cameraPosition?: boolean; worldOffset?: boolean };
  /** Called after the program is in use and default blending is set; sets blend state and binds uniforms and textures. */
  bind(gl: WebGL2RenderingContext, uniforms: Record<string, WebGLUniformLocation>, ctx: EarthAtmosphereBindContext): void;
  /** Called after the draw; unbind textures here. The engine restores the default blend function. */
  unbind?(gl: WebGL2RenderingContext): void;
}

/** Per-frame values the engine hands to a plugin that draws its own layer on the Earth. Positions are in the render frame, in km. */
export interface EarthLayerContext {
  gl: WebGL2RenderingContext;
  /** Framebuffer the surface was drawn into (null = canvas). Already bound when `draw` runs. */
  targetFramebuffer: WebGLFramebuffer | null;
  /** projection x view, the matrix the surface shader receives as `projectionMatrix`. */
  projectionMatrix: ArrayLike<number>;
  /** The same without the sub-pixel offset of temporal antialiasing, for a layer that averages its own frames. */
  steadyProjectionMatrix?: ArrayLike<number>;
  /** Earth model matrix: Earth-fixed km to the render frame (GMST rotation and any world shift included). */
  modelMatrix: ArrayLike<number>;
  /** Unit vector toward the Sun in the render frame. */
  lightDirection: ArrayLike<number>;
  /** Camera position in the render frame. */
  cameraPosition: ArrayLike<number>;
  logDepthBufFC: number;
  /** True while drawing into the floating-point scenery target (colour may exceed 1.0). */
  isHdrTarget: boolean;
  /** True for the second pane of a split or picture-in-picture layout, which is drawn after the main one in the same frame. */
  isSecondaryPane: boolean;
  /** The shadow of the Moon on air and clouds. Missing with "night as day", which hides the shadow. */
  eclipse?: EarthEclipse;
}

/** What an {@link EarthCloudLayerHook} gets on top of {@link EarthLayerContext}. */
export interface EarthCloudLayerContext extends EarthLayerContext {
  /** Camera height above the WGS84 surface directly below it (km). */
  cameraAltitudeKm: number;
  /** The coverage texture the painted clouds use (red channel, equirectangular, repeats in u). */
  cloudTexture: WebGLTexture;
  /** The painted clouds' drift: subtract from u. Derived from simulation time. */
  cloudPosition: number;
  /** Simulation time in days since the Unix epoch (input of the cloud evolution function). */
  cloudTimeDays: number;
  /** `settingsManager.cloudEvolutionStrength` (0 = off). */
  cloudEvolutionStrength: number;
  /**
   * Multiply the final cloud opacity (and its ground shadow) by this: the altitude fade while locked on the Earth (none
   * while locked on a satellite) times `settingsManager.cloudMaxOpacity`. See cloud-visibility.ts. 0 = draw nothing.
   */
  cloudOpacity: number;
  /**
   * The political map overlay (RGBA, same uv as the surface; rgb times alpha is added to the surface colour),
   * or null while the political map is off. A cloud layer can use it to keep the borders visible through clouds.
   */
  politicalTexture: WebGLTexture | null;
  /** Strength of the border overlay at this camera altitude (political-map-fade.ts); 0 when the texture is null. */
  politicalFade: number;
}

/**
 * Optional hook by which a plugin draws the aurora, after the atmosphere, in place of the built-in shell. It is asked even
 * while `settingsManager.isDrawAurora` is off, so `isActive()` must check that. The hook owns its GL state and must leave no
 * VAO bound; the engine restores blending off and depth writes on after `draw`.
 *
 * `draw` must call `getSceneryLayer()?.flush()` before it draws without three.js.
 */
export interface EarthAuroraHook {
  /** True when the hook draws the aurora this frame (it replaces the shell). */
  isActive(): boolean;
  draw(ctx: EarthLayerContext): void;
}

/**
 * Optional hook by which a plugin draws its own cloud layer after the surface and its overlays, and
 * before the atmosphere. While `isActive()` is true the surface shader skips its painted clouds and
 * the surface overlays are told no clouds are drawn. The hook owns its GL state and must leave
 * no VAO bound; the engine restores blending off and depth writes on after `draw`.
 *
 * `draw` must call `getSceneryLayer()?.flush()` before it draws without three.js: until then the surface may only be collected.
 */
export interface EarthCloudLayerHook {
  /** True when the hook draws the clouds this frame (it replaces the painted ones). */
  isActive(): boolean;
  /** False while an active hook still loads what it draws with. It is called to draw, but the painted clouds stay. */
  isReady?(): boolean;
  draw(ctx: EarthCloudLayerContext): void;
}

/**
 * Camera height above the WGS84 surface directly below it (along the geocentric direction).
 * Used for the altitude-aware atmosphere; returns the distance itself at the Earth center.
 */
export const getCameraAltitudeAboveEllipsoid = (camPos: ArrayLike<number>): number => {
  const dist = Math.hypot(camPos[0], camPos[1], camPos[2]);

  if (dist === 0) {
    return 0;
  }
  const dir = { x: camPos[0] / dist, y: camPos[1] / dist, z: camPos[2] / dist };

  return dist - ellipsoidRadiusAlong(dir);
};

/**
 * Texture file base (no quality suffix) of the night map to pair with a day style, or null when
 * none ships. Only `earthmap-night*` exists in public/textures, so the alternate map reuses it
 * (same geography) and the flat map has no night side at all.
 */
export const getEarthNightTextureBase = (style: string): string | null => {
  switch (style) {
    case EarthTextureStyle.BLUE_MARBLE:
    case EarthTextureStyle.NADIR:
      return `${EarthTextureStyle.BLUE_MARBLE}-night`;
    default:
      return null;
  }
};

export class Earth {
  private isListeningForRemoteMap_ = false;
  private isCloudUpgradeScheduled_ = false;
  private gl_: WebGL2RenderingContext;
  /** Plugin layers drawn over the surface mesh, before atmosphere and aurora (see earth-surface-layers.ts). */
  private readonly surfaceOverlays_ = new EarthSurfaceOverlayRegistry();
  private glowDirection_ = 1;
  private glowNumber_ = 0;
  private modelViewMatrix_: mat4 = mat4.create();
  private readonly normalMatrix_: mat3 = mat3.create();
  textureDay: Record<string, WebGLTexture> = {
    [settingsManager.earthTextureStyle + EarthDayTextureQuality.POTATO]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthDayTextureQuality.LOW]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthDayTextureQuality.MEDIUM]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthDayTextureQuality.HIGH]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthDayTextureQuality.ULTRA]: <WebGLTexture>(<unknown>null),
  };
  textureNight: Record<string, WebGLTexture> = {
    [settingsManager.earthTextureStyle + EarthNightTextureQuality.POTATO]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthNightTextureQuality.LOW]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthNightTextureQuality.MEDIUM]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthNightTextureQuality.HIGH]: <WebGLTexture>(<unknown>null),
    [settingsManager.earthTextureStyle + EarthNightTextureQuality.ULTRA]: <WebGLTexture>(<unknown>null),
  };
  textureSpec: Record<EarthSpecTextureQuality, WebGLTexture> = {
    [EarthSpecTextureQuality.OFF]: <WebGLTexture>(<unknown>null),
    [EarthSpecTextureQuality.POTATO]: <WebGLTexture>(<unknown>null),
    [EarthSpecTextureQuality.LOW]: <WebGLTexture>(<unknown>null),
    [EarthSpecTextureQuality.MEDIUM]: <WebGLTexture>(<unknown>null),
    [EarthSpecTextureQuality.HIGH]: <WebGLTexture>(<unknown>null),
    [EarthSpecTextureQuality.ULTRA]: <WebGLTexture>(<unknown>null),
  };
  textureBump: Record<EarthBumpTextureQuality, WebGLTexture> = {
    [EarthBumpTextureQuality.OFF]: <WebGLTexture>(<unknown>null),
    [EarthBumpTextureQuality.LOW]: <WebGLTexture>(<unknown>null),
    [EarthBumpTextureQuality.MEDIUM]: <WebGLTexture>(<unknown>null),
    [EarthBumpTextureQuality.HIGH]: <WebGLTexture>(<unknown>null),
  };
  /** Vector-rasterized country borders (Natural Earth GeoJSON, auto-LOD). Null until first rasterization. */
  get politicalTexture(): WebGLTexture | null {
    return PoliticalMap.getInstance().texture;
  }
  textureClouds: Record<EarthCloudTextureQuality, WebGLTexture> = {
    [EarthCloudTextureQuality.OFF]: <WebGLTexture>(<unknown>null),
    [EarthCloudTextureQuality.POTATO]: <WebGLTexture>(<unknown>null),
    [EarthCloudTextureQuality.LOW]: <WebGLTexture>(<unknown>null),
    [EarthCloudTextureQuality.MEDIUM]: <WebGLTexture>(<unknown>null),
    [EarthCloudTextureQuality.HIGH]: <WebGLTexture>(<unknown>null),
    [EarthCloudTextureQuality.ULTRA]: <WebGLTexture>(<unknown>null),
  };
  /**
   * 1x1 placeholder textures, one per surface-shader sampler. Bound when the real texture
   * is missing (feature disabled or load failed). Day uses gray so failure is visible;
   * other channels use transparent so the shader produces a shader-correct "no effect".
   */
  private placeholders_: Record<'day' | 'dayBlack' | 'night' | 'bump' | 'spec' | 'political' | 'clouds' | 'coverage', WebGLTexture | null> = {
    day: null,
    dayBlack: null,
    night: null,
    bump: null,
    spec: null,
    political: null,
    clouds: null,
    coverage: null,
  };
  /** Keys of day textures whose load promise rejected — distinguishes failure from isBlackEarth. */
  private failedDayKeys_ = new Set<string>();
  private vaoOcclusion_: WebGLVertexArrayObject;
  /**
   * Output multiplier for the next atmosphere draw (shader uIntensity). Only
   * {@link drawAtmospherePass} sets it above 1 — to 2.0 — so a single blended
   * shell pass reproduces the additive brightness of the legacy double-draw.
   */
  private atmosphereIntensity_ = 1.0;
  /** Set by the plugin that supplies the atmosphere shaders; null keeps the plain shell draw path. */
  atmosphereHook: EarthAtmosphereRenderHook | null = null;
  /** Set by a plugin that draws its own cloud layer; null keeps the painted clouds in the surface shader. */
  cloudLayerHook: EarthCloudLayerHook | null = null;
  private cloudLayerFailed_ = false;
  /** Set by a plugin that draws its own aurora; null keeps the built-in shell. */
  auroraHook: EarthAuroraHook | null = null;
  /** Set by the scene while the Earth draws into the floating-point scenery target; passed to the atmosphere hook. */
  isHdrSceneTarget = false;
  /** Normalized vector pointing to the sun. */
  lightDirection = <vec3>[0, 0, 0];
  surfaceMesh: Mesh;
  atmosphereMesh: Mesh | null = null;
  /**
   * Procedural aurora shell. Auroral emission occurs at roughly 100-300 km with
   * the bright green band peaking near 110-120 km, so the aurora is drawn on its
   * own translucent shell at that geodetic height above WGS84 (instead of tinting the surface
   * fragments) to leave a visible gap between the globe and the aurora.
   */
  auroraMesh: Mesh | null = null;
  private static readonly AURORA_ALTITUDE_KM_ = 120;
  /**
   * Generic equirectangular coverage overlay. This is an inert engine hook: it does
   * nothing until a plugin (e.g. CoverageAnalysis Pro) creates a single-channel
   * coverage texture and feeds it in via {@link setCoverageOverlay}. The texture's
   * red channel is treated as a normalized 0..1 value the shader maps to a color ramp.
   */
  coverageTexture: WebGLTexture | null = null;
  isDrawCoverageOverlay = false;
  coverageOverlayOpacity = 0.6;
  imageCache: Record<string, HTMLImageElement> = {};
  cloudPosition_: number = 0;
  cloudTimeDays_ = 0;
  /** Cloud opacity multiplier for this frame (cloud-visibility.ts); shared by the painted clouds and a cloud layer hook. */
  cloudOpacity_ = 1;
  /** Border overlay strength for this frame (political-map-fade.ts); shared by every place that draws the borders. */
  politicalFade_ = 1;
  private readonly cloudFade_ = new CloudFadeState();
  /** False keeps the clouds at full strength however low the camera is, for a picture taken by a spacecraft. */
  isCloudAltitudeFade = true;
  RADIUS: number = RADIUS_OF_EARTH;
  position = <vec3>[0, 0, 0];
  planetObject: Planet | null = null;

  private readonly BUMP_SRC_BASE = 'earthbump';
  private readonly SPEC_SRC_BASE = 'earthspec';
  private readonly CLOUDS_SRC_BASE = 'clouds';
  private readonly DEFAULT_RESOLUTION = '1k';
  orbitalPeriod: Seconds = (365.25 * 24 * 3600) as Seconds;
  meanDistanceToSun: Kilometers = 149597870.7 as Kilometers;
  orbitPathSegments_ = 8192;
  svCache: { x: Kilometers; y: Kilometers; z: Kilometers }[] = [];
  fullOrbitPath: OrbitPathLine | null = null;
  color = PlanetColors.EARTH;
  isDrawOrbitPath: boolean = false;
  lastOrbitCalcTime_: number;

  /**
   * This is run once per frame to render the earth.
   *
   * GPU stages are timed here (not at the call site) so the surface and the
   * atmosphere — very different fill-rate costs on weak GPUs — profile
   * separately. When a caller wraps this whole draw in its own GPU stage
   * (renderBackground's gpu:earth-background), these inner hooks are no-ops.
   */
  draw(tgtBuffer: WebGLFramebuffer | null) {
    const profiler = FrameProfiler.getInstance();

    profiler.beginGpu(GpuStage.earth);
    this.drawEarthSurface_(tgtBuffer);
    profiler.endGpu(GpuStage.earth);
    if (settingsManager.isDrawAtmosphere === AtmosphereSettings.ON) {
      profiler.beginGpu(GpuStage.atmosphere);
      this.drawEarthAtmosphere_(tgtBuffer);
      profiler.endGpu(GpuStage.atmosphere);
    }
    this.drawAuroraPass(tgtBuffer);
    // The picking-earth draw is now issued from the gated picking flow in
    // DotsManager.draw (WP4), not here.
  }

  /**
   * Background-pass half of the split earth draw: surface (writes the depth the
   * moon/scenery/orbit layering depends on) + the picking-buffer earth. The
   * atmosphere is deferred to {@link drawAtmospherePass} in the opaque pass so
   * the shell is blended exactly once per frame instead of the historical
   * surface+atmosphere double-draw in both passes.
   */
  drawSurfacePass(tgtBuffer: WebGLFramebuffer | null) {
    const profiler = FrameProfiler.getInstance();

    // Surface only — the picking-earth draw moved to the gated picking flow in
    // DotsManager.draw (WP4), so this GPU stage now measures just the surface
    // (it previously secretly included a second, full Earth draw).
    profiler.beginGpu(GpuStage.earth);
    this.drawEarthSurface_(tgtBuffer);
    profiler.endGpu(GpuStage.earth);
  }

  /**
   * Opaque-pass half of the split earth draw: the atmosphere shell only.
   * `intensity` scales the shader output — the scene passes 2.0 to reproduce the
   * exact additive brightness the old draw-it-twice pipeline produced (additive
   * blending: dst + src + src === dst + 2·src), so the tuned look is unchanged.
   */
  drawAtmospherePass(tgtBuffer: WebGLFramebuffer | null, intensity = 1.0) {
    if (settingsManager.isDrawAtmosphere === AtmosphereSettings.ON) {
      const profiler = FrameProfiler.getInstance();

      profiler.beginGpu(GpuStage.atmosphere);
      this.atmosphereIntensity_ = intensity;
      this.drawEarthAtmosphere_(tgtBuffer);
      this.atmosphereIntensity_ = 1.0;
      profiler.endGpu(GpuStage.atmosphere);
    }
  }

  drawAtmosphereOnly(tgtBuffer: WebGLFramebuffer | null) {
    if (settingsManager.isDrawAtmosphere === AtmosphereSettings.ON) {
      const profiler = FrameProfiler.getInstance();

      profiler.beginGpu(GpuStage.atmosphere);
      this.drawEarthAtmosphere_(tgtBuffer);
      profiler.endGpu(GpuStage.atmosphere);
    }
  }

  /**
   * Draws the aurora shell over the surface. Called from {@link draw} and — on
   * the split background/opaque pipeline — from the scene right after
   * {@link drawAtmospherePass}. Additive blending reproduces the exact look of
   * the legacy in-surface-shader aurora (`rgb += color * intensity * strength`),
   * just parallax-shifted onto the shell.
   */
  drawAuroraPass(tgtBuffer: WebGLFramebuffer | null) {
    if (settingsManager.isEarthGrayScale || this.drawAuroraHook_(tgtBuffer) || !this.auroraMesh || !settingsManager.isDrawAurora) {
      return;
    }

    if (this.drawAuroraWithThree_(this.auroraMesh)) {
      return;
    }
    const gl = this.gl_;

    this.auroraMesh.program.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);

    gl.uniformMatrix4fv(this.auroraMesh.material.uniforms.projectionMatrix, false, ServiceLocator.getRenderer().projectionCameraMatrix);
    gl.uniformMatrix4fv(this.auroraMesh.material.uniforms.modelViewMatrix, false, this.modelViewMatrix_);
    gl.uniformMatrix3fv(this.auroraMesh.material.uniforms.normalMatrix, false, this.normalMatrix_);
    gl.uniform1f(this.auroraMesh.material.uniforms.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);
    gl.uniform1f(this.auroraMesh.material.uniforms.uGlow, this.glowNumber_);
    gl.uniform3fv(this.auroraMesh.material.uniforms.uLightDirection, this.lightDirection);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    // Depth test stays on (surface depth occludes the far side of the shell);
    // no depth writes so dots/orbits drawn later are unaffected.
    gl.depthMask(false);

    gl.bindVertexArray(this.auroraMesh.geometry.vao);
    // Re-assert the index buffer — see the Android VAO-clobber note in drawEarthAtmosphere_.
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.auroraMesh.geometry.getIndex());
    gl.drawElements(gl.TRIANGLES, this.auroraMesh.geometry.indexLength, this.auroraMesh.geometry.indexType, 0);
    gl.bindVertexArray(null);

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  private drawAuroraWithThree_(mesh: Mesh): boolean {
    const scenery = getSceneryLayer();
    const shape = mesh.geometry?.sceneryShape;

    if (!scenery || !shape) {
      return false;
    }
    const place = bodyPlace(this.modelViewMatrix_, NO_OFFSET, this.lightDirection as unknown as vec3);

    return scenery.add({ owner: mesh, kind: 'earthAurora', shape, ...place, values: { ...place.values, glow: this.glowNumber_ } });
  }

  /** Let the plugin draw the aurora. False when there is none, it is off, or it just failed (the shell draws instead). */
  private drawAuroraHook_(tgtBuffer: WebGLFramebuffer | null): boolean {
    const gl = this.gl_;

    if (!this.auroraHook) {
      return false;
    }
    try {
      if (!this.auroraHook.isActive()) {
        return false;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
      this.auroraHook.draw(this.layerContext_(gl, tgtBuffer));

      return true;
    } catch (error) {
      this.auroraHook = null;
      errorManagerInstance.warn('Aurora failed to draw; using the built-in one', error);

      return false;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  /** Where the Earth is this frame: its turn and the scene shift. */
  get modelMatrix(): mat4 {
    return this.modelViewMatrix_;
  }

  private layerContext_(gl: WebGL2RenderingContext, tgtBuffer: WebGLFramebuffer | null): EarthLayerContext {
    return {
      gl,
      targetFramebuffer: tgtBuffer,
      projectionMatrix: ServiceLocator.getRenderer().projectionCameraMatrix,
      steadyProjectionMatrix: ServiceLocator.getRenderer().steadyProjectionCameraMatrix ?? ServiceLocator.getRenderer().projectionCameraMatrix,
      modelMatrix: this.modelViewMatrix_,
      lightDirection: this.lightDirection,
      cameraPosition: cameraPositionFromView(ServiceLocator.getMainCamera().matrixWorldInverse),
      logDepthBufFC: DepthManager.getConfig().logDepthBufFC,
      isHdrTarget: this.isHdrSceneTarget,
      isSecondaryPane: ViewportManager.getInstance().isSecondaryRenderPass(),
      eclipse: this.airEclipse_(),
    };
  }

  private airEclipse_(): EarthEclipse | undefined {
    return settingsManager.isDrawNightAsDay ? undefined : this.moonShadow_;
  }

  /**
   * An account sync replaced the saved map texture: switch to it now through changeEarthTextureStyle,
   * gated like the start-up LAST_MAP restore. Registered once, on the first init with a context.
   */
  private listenForRemoteMap_(): void {
    if (this.isListeningForRemoteMap_) {
      return;
    }
    this.isListeningForRemoteMap_ = true;
    registerAccountKeyApplier(StorageKey.LAST_MAP, (raw) => {
      if (!settingsManager.isLoadLastMap || settingsManager.isDrawLess || settingsManager.disableUI) {
        return;
      }
      // No saved map: the style the session booted with
      const style = (raw ?? getAccountKeyDefault(StorageKey.LAST_MAP)) as EarthTextureStyle | null;

      if (style && style !== settingsManager.earthTextureStyle && Object.values(EarthTextureStyle).includes(style)) {
        this.changeEarthTextureStyle(style);
      }
    });
  }

  changeEarthTextureStyle(style: EarthTextureStyle) {
    settingsManager.earthTextureStyle = style;
    // Reinit the current textures
    this.initTextures_();

    PersistenceManager.getInstance().saveItem(StorageKey.LAST_MAP, style);
  }

  useHighestQualityTexture(): void {
    // Nothing to do here since we always load the highest quality first
  }

  /**
   * Feed the generic coverage overlay. Pass `texture = null` (or `enabled = false`)
   * to turn the overlay off. The overlay owner (a plugin) is responsible for the
   * texture's lifetime; Earth only binds and samples it.
   */
  setCoverageOverlay(texture: WebGLTexture | null, enabled: boolean, opacity?: number): void {
    this.coverageTexture = texture;
    this.isDrawCoverageOverlay = enabled && !!texture;
    if (typeof opacity === 'number') {
      this.coverageOverlayOpacity = opacity;
    }
  }

  /** What `drawOcclusion` draws, for three.js. False when three.js cannot show it. */
  addOccluder(occluders: SunOccluder[]): boolean {
    if (!this.surfaceMesh) {
      return true;
    }
    const shape = this.surfaceMesh.geometry.sceneryShape;

    if (!shape) {
      return false;
    }
    occluders.push({ shape: { ...shape, stride: 8 }, matrix: occluderMatrix(this.modelViewMatrix_) });

    return true;
  }

  /**
   * This is run once per frame to render the earth in godrays buffer.
   */
  drawOcclusion(pMatrix: mat4, camMatrix: mat4, occlusionPrgm: OcclusionProgram, tgtBuffer: WebGLFramebuffer): void {
    if (settingsManager.isDisableGodrays) {
      return;
    }

    const gl = this.gl_;
    // Change to the earth shader

    gl.useProgram(occlusionPrgm.program);
    // Change to the main drawing buffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);

    gl.depthMask(true);

    occlusionPrgm.attrSetup(this.surfaceMesh.geometry.getCombinedBuffer());

    // Set the uniforms
    occlusionPrgm.uniformSetup(this.modelViewMatrix_, pMatrix, camMatrix);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.surfaceMesh.geometry.getIndex());
    gl.drawElements(gl.TRIANGLES, this.surfaceMesh.geometry.indexLength, this.surfaceMesh.geometry.indexType, 0);

    /*
     * DEBUG:
     * occlusionPrgm.attrOff(occlusionPrgm);
     */
  }

  /**
   * This is run once per session to initialize the earth.
   */
  init(gl?: WebGL2RenderingContext): void {
    try {
      if (!gl && !this.gl_) {
        throw new Error('No WebGL context found');
      }
      this.gl_ ??= gl!;
      this.listenForRemoteMap_();

      this.applyDefaultTextureQualities_();

      this.initPlaceholderTexture_();
      this.initTextures_();
      this.scheduleCloudUpgrade_();

      // We only need to make the mesh once
      if (!this.surfaceMesh) {
        this.buildSurfaceMesh_();
      }

      /*
       * Build the atmosphere shell OUTSIDE the `if (!this.surfaceMesh)` guard above:
       * its shaders are supplied by the EarthAtmosphere (Pro) plugin on the one-shot
       * SceneReady event, which — with no EventBus replay — can land AFTER earth.init()
       * has already run once. Re-checking on every init() (buildAtmosphereMesh no-ops
       * until the shaders exist and only builds once) means a late shader install still
       * produces an atmosphere instead of silently never creating the mesh.
       */
      this.buildAtmosphereMesh();
      this.buildAuroraMesh_();
    } catch (error) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.earthInitFailed').replace('{error}', error instanceof Error ? error.message : String(error)), error);
    }
  }

  /**
   * Fill in texture qualities that are still unset. Saved choices and plugins set theirs before this runs, so they win.
   * Do not skip this on a plugin's config: a plugin can be enabled there and absent from the build.
   */
  private applyDefaultTextureQualities_(): void {
    settingsManager.earthBumpTextureQuality ??= EarthBumpTextureQuality.OFF;
    settingsManager.earthSpecTextureQuality ??= EarthSpecTextureQuality.OFF;
    settingsManager.earthDayTextureQuality ??= EarthDayTextureQuality.MEDIUM;
    settingsManager.earthNightTextureQuality ??= EarthNightTextureQuality.MEDIUM;
    settingsManager.earthCloudTextureQuality ??= EarthCloudTextureQuality.MEDIUM;
  }

  /** Build the surface mesh, its VAOs and the lines-cleared hook. Runs once per session. */
  private buildSurfaceMesh_(): void {
    const earthSurfaceGeometry = this.buildEllipsoidGeometry_(0);
    const earthSurfaceMaterial = new ShaderMaterial(this.gl_, {
      uniforms: {
        uIsAmbientLighting: <WebGLUniformLocation>(<unknown>null),
        uZoomLevel: <WebGLUniformLocation>(<unknown>null),
        uisGrayScale: <WebGLUniformLocation>(<unknown>null),
        uCloudPosition: <WebGLUniformLocation>(<unknown>null),
        uCloudPhase: <WebGLUniformLocation>(<unknown>null),
        uCloudEvolution: <WebGLUniformLocation>(<unknown>null),
        uShowGraticule: <WebGLUniformLocation>(<unknown>null),
        uLightDirection: <WebGLUniformLocation>(<unknown>null),
        uDayMap: <WebGLUniformLocation>(<unknown>null),
        uNightMap: <WebGLUniformLocation>(<unknown>null),
        uBumpMap: <WebGLUniformLocation>(<unknown>null),
        uSpecMap: <WebGLUniformLocation>(<unknown>null),
        uPoliticalMap: <WebGLUniformLocation>(<unknown>null),
        uPoliticalFade: <WebGLUniformLocation>(<unknown>null),
        uCloudsMap: <WebGLUniformLocation>(<unknown>null),
        uCoverageMap: <WebGLUniformLocation>(<unknown>null),
        uCoverageEnabled: <WebGLUniformLocation>(<unknown>null),
        uCoverageOpacity: <WebGLUniformLocation>(<unknown>null),
        uCloudOpacity: <WebGLUniformLocation>(<unknown>null),
        uisDrawNightAsDay: <WebGLUniformLocation>(<unknown>null),
        uNightBrightness: <WebGLUniformLocation>(<unknown>null),
        uReliefExaggeration: <WebGLUniformLocation>(<unknown>null),
        uEclipseSun: <WebGLUniformLocation>(<unknown>null),
        uEclipseMoon: <WebGLUniformLocation>(<unknown>null),
      },
      vertexShader: this.shaders.surfaceVert,
      fragmentShader: this.shaders.surfaceFrag,
      glslVersion: GLSL3,
    });

    this.surfaceMesh = new Mesh(this.gl_, earthSurfaceGeometry, earthSurfaceMaterial, {
      name: 'earth',
      precision: 'highp',
      disabledUniforms: {
        modelMatrix: true,
        viewMatrix: true,
        worldOffset: true,
      },
    });

    this.initVaoSurface_();
    this.initVaoOcclusion_();

    EventBus.getInstance().on(EventBusEvent.onLinesCleared, () => {
      this.hideFullOrbitPath();
    });
  }

  /**
   * Build the aurora shell mesh. Idempotent: no-ops until the GL context exists
   * and only ever builds the mesh once. Unlike the atmosphere, the shaders are
   * local to this file, so it can always build on the first init().
   */
  /**
   * WGS84 ellipsoid mesh for the surface (height 0) or a shell at a constant geodetic height.
   * GPU picking and godray occlusion draw the surface mesh, so they follow the same ellipsoid.
   */
  private buildEllipsoidGeometry_(heightKm: number): SphereGeometry {
    return new SphereGeometry(this.gl_, {
      radius: WGS84_A_KM + heightKm,
      ellipsoid: getEarthEllipsoid(heightKm),
      widthSegments: settingsManager.earthNumLatSegs,
      heightSegments: settingsManager.earthNumLonSegs,
    });
  }

  private buildAuroraMesh_(): void {
    if (this.auroraMesh || !this.gl_) {
      return;
    }

    const auroraGeometry = this.buildEllipsoidGeometry_(Earth.AURORA_ALTITUDE_KM_);
    const auroraMaterial = new ShaderMaterial(this.gl_, {
      uniforms: {
        uGlow: <WebGLUniformLocation>(<unknown>null),
        uLightDirection: <WebGLUniformLocation>(<unknown>null),
      },
      vertexShader: this.shaders.auroraVert,
      fragmentShader: this.shaders.auroraFrag,
      glslVersion: GLSL3,
    });

    this.auroraMesh = new Mesh(this.gl_, auroraGeometry, auroraMaterial, {
      name: 'earth-aurora',
      precision: 'highp',
      disabledUniforms: {
        modelMatrix: true,
        viewMatrix: true,
        worldOffset: true,
        cameraPosition: true,
      },
    });

    this.initVaoAurora_();
  }

  /**
   * Build the atmosphere shell mesh from the shaders the EarthAtmosphere plugin
   * installs onto `this.shaders`. Idempotent and order-independent: safe to call
   * from earth.init() AND from the plugin the moment it installs the shaders. It
   * no-ops until both the GL context and non-empty shaders are present, and only
   * ever builds the mesh once.
   */
  buildAtmosphereMesh(): void {
    if (this.atmosphereMesh || !this.gl_) {
      return;
    }
    if (this.shaders.atmosphereFrag === '' || this.shaders.atmosphereVert === '') {
      return;
    }

    const hook = this.atmosphereHook;
    const earthAtmosphereGeometry = this.buildEllipsoidGeometry_(hook?.shellHeightKm ?? EARTH_ATMOSPHERE_HEIGHT_KM);
    const atmosphereUniforms = this.buildAtmosphereUniforms_(hook);

    const earthAtmosphereMaterial = new ShaderMaterial(this.gl_, {
      uniforms: atmosphereUniforms,
      vertexShader: this.shaders.atmosphereVert,
      fragmentShader: this.shaders.atmosphereFrag,
      glslVersion: GLSL3,
    });

    this.atmosphereMesh = new Mesh(this.gl_, earthAtmosphereGeometry, earthAtmosphereMaterial, {
      name: 'earth-atmosphere',
      precision: 'highp',
      disabledUniforms: {
        modelMatrix: true,
        viewMatrix: true,
        ...hook?.disabledUniforms,
      },
    });

    this.initVaoAtmosphere_();
  }

  /** Uniform names the atmosphere shell declares, given the installed hook (if any) and the shader text. */
  private buildAtmosphereUniforms_(hook: EarthAtmosphereRenderHook | null): Record<string, WebGLUniformLocation> {
    const atmosphereUniforms: Record<string, WebGLUniformLocation> = hook
      ? {}
      : {
          uLightDirection: <WebGLUniformLocation>(<unknown>null),
          uIntensity: <WebGLUniformLocation>(<unknown>null),
        };

    hook?.uniformNames.forEach((name) => {
      atmosphereUniforms[name] = <WebGLUniformLocation>(<unknown>null);
    });

    /*
     * The EarthAtmosphere (Pro) plugin only emits `uCameraAltitude` when its
     * isAltitudeAware setting is on. Declare the uniform ONLY when the installed
     * shader actually references it: GlUtils.assignUniforms throws on localhost for
     * any declared-but-inactive uniform, so an unconditional declaration would break
     * the default (non-altitude-aware) atmosphere in dev/e2e.
     */
    if (this.shaders.atmosphereFrag.includes('uCameraAltitude')) {
      atmosphereUniforms.uCameraAltitude = <WebGLUniformLocation>(<unknown>null);
    }

    // A hook-less shell shader may opt in to the night-as-day rule the same way (the engine sets it per frame).
    if (!hook && this.shaders.atmosphereFrag.includes('uMinSunCos')) {
      atmosphereUniforms.uMinSunCos = <WebGLUniformLocation>(<unknown>null);
    }

    return atmosphereUniforms;
  }

  /**
   * Drop the atmosphere shell and build it again from the shaders and hook currently installed.
   * Used when the plugin switches quality tier at runtime.
   */
  rebuildAtmosphereMesh(): void {
    if (this.atmosphereMesh) {
      this.gl_?.deleteVertexArray(this.atmosphereMesh.geometry.vao);
      this.gl_?.deleteProgram(this.atmosphereMesh.program.program);
      this.atmosphereMesh = null;
    }
    this.buildAtmosphereMesh();
  }

  typeToString(): string {
    return 'Terrestrial Planet';
  }

  /**
   * This is run once per frame to update the earth.
   */
  update(): void {
    const gmst = ServiceLocator.getTimeManager().gmst;
    const sunPos = sunTeme(ServiceLocator.getTimeManager().simulationTimeObj);

    if (this.isDrawOrbitPath && settingsManager.centerBody !== SolarBody.Earth && settingsManager.centerBody !== SolarBody.Moon) {
      this.drawFullOrbitPath();
    }

    this.lightDirection = [sunPos.x, sunPos.y, sunPos.z];
    vec3.normalize(<vec3>(<unknown>this.lightDirection), <vec3>(<unknown>this.lightDirection));

    this.modelViewMatrix_ = mat4.copy(mat4.create(), this.surfaceMesh.geometry.localMvMatrix);

    // A camera that brings its own origin moves Earth too, even in a plain Earth view.
    const hasCameraOrigin = !!ServiceLocator.getMainCamera()?.worldShiftOverride;

    if (hasCameraOrigin || !Scene.getInstance().isCenteredOn(SolarBody.Earth) || FocusTarget.getInstance().primaryId !== -1) {
      const worldShift = Scene.getInstance().worldShift;

      mat4.translate(this.modelViewMatrix_, this.modelViewMatrix_, vec3.fromValues(worldShift[0], worldShift[1], worldShift[2]));
    }

    mat4.rotateZ(this.modelViewMatrix_, this.modelViewMatrix_, gmst);
    mat3.normalFromMat4(this.normalMatrix_, this.modelViewMatrix_);

    this.moonShadow_.update(ServiceLocator.getTimeManager().simulationTimeObj);
    this.updateAuroraGlow_();
    this.updateCloudState_();
  }

  /** Pulse the aurora glow between 0 and 1. */
  private updateAuroraGlow_(): void {
    this.glowNumber_ += 0.0025 * this.glowDirection_;
    this.glowDirection_ = this.glowNumber_ > 1 ? -1 : this.glowDirection_;
    this.glowDirection_ = this.glowNumber_ < 0 ? 1 : this.glowDirection_;
  }

  /** Cloud time, position, opacity and the political-map fade for this frame. */
  private updateCloudState_(): void {
    const timeManager = ServiceLocator.getTimeManager();
    // Derive cloud position from simulation time so clouds move correctly during time changes
    const msPerFullRotation = 5 * 24 * 60 * 60 * 1000; // ~10 days for a full texture cycle

    const nowMs = timeManager.simulationTimeObj.getTime();

    this.cloudTimeDays_ = nowMs / 86400000;
    const camera = ServiceLocator.getMainCamera();
    const fade = this.cloudFade_.update(
      performance.now(),
      getCameraAltitudeAboveEllipsoid(camera.getCamPosEarthCentered()),
      isSatelliteLockedCamera(camera.cameraType),
      settingsManager.centerBody === SolarBody.Earth
    );

    this.cloudOpacity_ = (this.isCloudAltitudeFade ? fade : 1) * sanitiseCloudMaxOpacity(settingsManager.cloudMaxOpacity);
    this.politicalFade_ = politicalMapFade(getCameraAltitudeAboveEllipsoid(camera.getCamPosEarthCentered()));
    // With cloud evolution on, the map stays over the regions it was observed in and the sky changes by hiding cloud instead.
    this.cloudPosition_ = (settingsManager.cloudEvolutionStrength ?? 0) > 0 ? 0 : (nowMs % msPerFullRotation) / msPerFullRotation;
  }

  private getSrc_(base: string, resolution: string | undefined, extension = 'jpg'): string {
    if (!settingsManager.installDirectory) {
      throw new Error('settingsManager.installDirectory is undefined');
    }

    return `${settingsManager.installDirectory}textures/${base}${resolution ?? this.DEFAULT_RESOLUTION}.${extension}`;
  }

  getJ2000(simTime: Date, centerBody = SolarBody.Earth): J2000 {
    const pos = backdatePosition(simTime, centerBody as unknown as Body, SolarBody.Earth as unknown as Body, false);

    return new J2000(
      new EpochUTC((simTime.getTime() / 1000) as Seconds), // convert ms to s
      new Vector3D((pos.x * KM_PER_AU) as Kilometers, (pos.y * KM_PER_AU) as Kilometers, (pos.z * KM_PER_AU) as Kilometers),
      new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond)
    );
  }

  getTeme(simTime: Date, centerBody = SolarBody.Earth): TEME {
    // If the center body is earth, return a zero position and velocity in TEME
    // and avoid unnecessary calculations
    if (centerBody === SolarBody.Earth) {
      return new TEME(
        new EpochUTC((simTime.getTime() / 1000) as Seconds), // convert ms to s
        new Vector3D(0 as Kilometers, 0 as Kilometers, 0 as Kilometers),
        new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond)
      );
    }

    return this.getJ2000(simTime, centerBody).toTEME();
  }

  /**
   * Stops drawing Earth's heliocentric orbit path and drops its line, leaving every
   * other line alone (unlike `LineManager.clear()`). Mirrors
   * {@link CelestialBody.hideFullOrbitPath}, except Earth rebuilds the path from
   * scratch next time, so the reference is released here.
   */
  hideFullOrbitPath(): void {
    this.isDrawOrbitPath = false;

    if (!this.fullOrbitPath) {
      return;
    }

    this.fullOrbitPath.isGarbage = true;
    ServiceLocator.getLineManager().removeLine(this.fullOrbitPath);
    this.fullOrbitPath = null;
  }

  drawFullOrbitPath(): void {
    if (this.fullOrbitPath) {
      return;
    }

    const simulationTimeObj = ServiceLocator.getTimeManager().simulationTimeObj;
    const now = (simulationTimeObj.getTime() / 1000) as Seconds; // convert ms to s
    const lineManager = ServiceLocator.getLineManager();
    const timeslice = this.orbitalPeriod / this.orbitPathSegments_;
    const orbitPositions: [number, number, number][] = [];

    if (this.svCache.length === 0) {
      const centerBody = settingsManager.centerBody;
      const anchorCount = centerBody === SolarBody.Sun ? ORBIT_ANCHOR_COUNT : RELATIVE_ORBIT_ANCHOR_COUNT;
      const samples = sampleOrbitPath((time) => this.getTeme(time, centerBody).position, now, timeslice, this.orbitPathSegments_, anchorCount) ?? [];

      this.svCache = samples.map(([x, y, z]) => ({ x: x as Kilometers, y: y as Kilometers, z: z as Kilometers }));
    }

    for (let i = 0; i < this.svCache.length; i++) {
      let x = this.svCache[i].x;
      let y = this.svCache[i].y;
      let z = this.svCache[i].z;

      if (settingsManager.centerBody === SolarBody.Sun) {
        // Do nothing
      } else if (settingsManager.centerBody !== SolarBody.Earth && settingsManager.centerBody !== SolarBody.Moon) {
        const centerBodyPlanet = ServiceLocator.getScene().getBodyById(settingsManager.centerBody);

        x = (x + (centerBodyPlanet?.position[0] ?? 0)) as Kilometers;
        y = (y + (centerBodyPlanet?.position[1] ?? 0)) as Kilometers;
        z = (z + (centerBodyPlanet?.position[2] ?? 0)) as Kilometers;
      }

      orbitPositions.push([x, y, z]);
    }

    this.fullOrbitPath = lineManager.createOrbitPath(orbitPositions, this.color, SolarBody.Sun);
  }

  /**
   * This is run once per frame to render a black earth in the GPU picking buffer.
   */
  /**
   * Draws the black Earth silhouette into the GPU picking FBO so satellites
   * behind the Earth are not pickable. Relocated out of the per-frame surface
   * draw (WP4): now called from the gated picking flow in {@link DotsManager.draw}
   * right before the picking dots, so it is skipped on idle frames along with the
   * dot picking pass, and the surface's own GPU stage no longer secretly includes
   * this second Earth draw.
   */
  drawGpuPickingEarth() {
    // No picking reads ever happen with GPU picking disabled — skip the full
    // earth-sphere draw into the picking FBO (and its two framebuffer switches,
    // which are expensive on tiled mobile GPUs). Also bail before the Earth's GL
    // context/meshes are initialized (the picking flow may run first in tests).
    if (settingsManager.isDisableGpuPicking || !this.gl_ || !this.surfaceMesh) {
      return;
    }
    const gl = this.gl_;
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    // Switch to GPU Picking Shader
    gl.useProgram(dotsManagerInstance.programs.picking.program);
    // Switch to the GPU Picking Frame Buffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, ServiceLocator.getScene().frameBuffers.gpuPicking);

    gl.bindVertexArray(this.vaoOcclusion_);

    // Set ALL picking uniforms — stale values from the previous frame's satellite picking
    // draw caused incorrect occlusion during view transitions and on mobile (no scissor).
    const uniforms = dotsManagerInstance.programs.picking.uniforms;
    const mainCam = ServiceLocator.getMainCamera();

    gl.uniformMatrix4fv(uniforms.u_pMvCamMatrix, false, ServiceLocator.getRenderer().projectionCameraMatrix);

    const isFlatMap = mainCam.cameraType === CameraType.FLAT_MAP;
    const isPolarView = mainCam.cameraType === CameraType.POLAR_VIEW;

    // 2D projections reproject raw ECI in-shader; zero the world offset for them
    gl.uniform3fv(uniforms.worldOffset, isFlatMap || isPolarView ? [0, 0, 0] : (Scene.getInstance().worldShift ?? [0, 0, 0]));

    gl.uniform1i(uniforms.u_flatMapMode, isFlatMap ? 1 : 0);
    gl.uniform1i(uniforms.u_polarViewMode, isPolarView ? 1 : 0);
    gl.uniform1f(uniforms.u_gmst, dotsManagerInstance.cruncherGmst);
    gl.uniform1f(uniforms.u_currentGmst, ServiceLocator.getTimeManager().gmst);
    gl.uniform1f(uniforms.u_earthRadius, RADIUS_OF_EARTH);
    /*
     * This mesh is 66,049 vertices, so its gl_VertexIDs run through the catalog index ranges
     * the shader uses to spot stars and planets. Leaving the dots pass's ranges in place made
     * the shader camera-anchor a whole band of Earth's sphere as if it were the star shell.
     */
    dotsManagerInstance.disableObjectRangeUniformsForMesh(gl, uniforms);

    if (isFlatMap) {
      gl.uniform1f(uniforms.u_flatMapCenterX, mainCam.flatMapPanX);
      gl.uniform1f(uniforms.u_flatMapZoom, mainCam.flatMapZoom);
      gl.uniform1f(uniforms.logDepthBufFC, 0.0);
    } else if (isPolarView) {
      gl.uniform3fv(uniforms.u_sensorEcef, dotsManagerInstance.sensorEcef);
      gl.uniformMatrix3fv(uniforms.u_ecefToEnu, false, dotsManagerInstance.ecefToEnu);
      gl.uniform1f(uniforms.u_polarRadius, RADIUS_OF_EARTH);
      gl.uniform1f(uniforms.u_polarZoom, mainCam.polarViewZoom);
      gl.uniform1f(uniforms.logDepthBufFC, 0.0);
    } else {
      gl.uniform1f(uniforms.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);
    }

    /*
     * no reason to render 100000s of pixels when we're only going to read a small box.
     * MUST be the same box the dots pass scissors to and the read consumes, or the
     * earth silhouette stops occluding part of what gets picked.
     */
    if (!settingsManager.isMobileModeEnabled) {
      const pickBox = dotsManagerInstance.getPickBox(gl, mainCam.state.mouseX, mainCam.state.mouseY);

      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(pickBox.x0, pickBox.y0, pickBox.size, pickBox.size);
    }

    gl.drawElements(gl.TRIANGLES, this.surfaceMesh.geometry.indexLength, this.surfaceMesh.geometry.indexType, 0);

    if (!settingsManager.isMobileModeEnabled) {
      // Restore the active viewport pass's scissor (disables it in single view)
      ViewportManager.getInstance().applyPassScissor(gl);
    }

    gl.bindVertexArray(null);
  }

  /** Add (or replace, by id) a layer drawn over the Earth surface each frame. */
  registerSurfaceOverlay(overlay: EarthSurfaceOverlay): Disposable {
    return this.surfaceOverlays_.register(overlay);
  }

  unregisterSurfaceOverlay(id: string): boolean {
    return this.surfaceOverlays_.unregister(id);
  }

  /**
   * This is run once per frame to render the earth.
   */
  private drawEarthSurface_(tgtBuffer: WebGLFramebuffer | null) {
    const gl = this.gl_;

    if (!this.drawSurfaceWithThree_()) {
      this.drawSurfaceMesh_(gl, tgtBuffer);
    }
    this.drawSurfaceOverlays_(gl, tgtBuffer);
    this.drawCloudLayer_(gl, tgtBuffer);
  }

  private surfaceScenery_: EarthSurfaceScenery = { kind: 'earth' };
  private readonly moonShadow_ = new MoonShadow();

  /** What the surface looks like with three.js. A plugin that changes the surface shader sets its own. */
  get surfaceScenery(): EarthSurfaceScenery {
    return this.surfaceScenery_;
  }

  set surfaceScenery(scenery: EarthSurfaceScenery) {
    if (scenery !== this.surfaceScenery_) {
      getSceneryLayer()?.remove(this.surfaceScenery_);
      this.surfaceScenery_ = scenery;
    }
  }

  /** False when three.js is off or not ready, or a plugin needs the shader of the engine */
  private drawSurfaceWithThree_(): boolean {
    const scenery = getSceneryLayer();
    const { kind, choices, values } = this.surfaceScenery;
    const shape = this.surfaceMesh.geometry?.sceneryShape;

    if (!scenery || !shape) {
      return false;
    }
    if (kind === null) {
      scenery.flush();

      return false;
    }
    const place = bodyPlace(this.modelViewMatrix_, NO_OFFSET, this.lightDirection as unknown as vec3);

    return scenery.add({
      owner: this.surfaceScenery,
      kind,
      options: { choices },
      shape,
      ...place,
      values: { ...place.values, ...this.surfaceValues_(), ...values?.() },
      pictures: Object.fromEntries(Object.entries(this.surfacePictures_()).map(([name, source]) => [name, { source }])),
    });
  }

  /** The numbers of {@link setSurfaceUniforms_} for the three.js shader (three/earth-surface.ts) */
  private surfaceValues_(): Record<string, SceneryValue> {
    const sm = settingsManager;
    const zoom = sm.centerBody === SolarBody.Earth ? (ServiceLocator.getMainCamera().zoomLevel() / 2) ** 0.5 : 1;
    const nearness = Math.min(1, Math.max(0, (1 - zoom) / 2));
    // An empty picture has no clouds, so its shader code can be skipped.
    const isClouds = sm.isDrawCloudsMap && !this.isCloudLayerReplacingPaintedClouds();

    return {
      isLit: Number(sm.isEarthAmbientLighting),
      isNightAsDay: Number(sm.isDrawNightAsDay),
      isGray: Number(sm.isEarthGrayScale),
      hasGrid: Number(sm.isDrawGraticule),
      /** Night lights fade in as the camera comes closer. */
      nightStrength: nearness * nearness * (3 - 2 * nearness) * (sm.earthNightBrightness ?? 1) * (sm.themeNightLightsGain ?? 1),
      reliefScale: sm.terrainReliefExaggeration ?? 2.5,
      cloudOpacity: isClouds ? this.cloudOpacity_ : 0,
      cloudShift: this.cloudPosition_,
      ...cloudEvolutionValues(this.cloudTimeDays_, sm.cloudEvolutionStrength ?? 0),
      borderOpacity: sm.isDrawPoliticalMap ? this.politicalFade_ : 0,
      coverageOpacity: this.isDrawCoverageOverlay ? this.coverageOverlayOpacity : 0,
      eclipseSun: this.moonShadow_.sun,
      eclipseMoon: this.moonShadow_.moon,
    };
  }

  private drawSurfaceMesh_(gl: WebGL2RenderingContext, tgtBuffer: WebGLFramebuffer | null): void {
    this.surfaceMesh.program.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);

    this.setSurfaceUniforms_(gl);
    this.setTextures_(gl);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(true);

    gl.bindVertexArray(this.surfaceMesh.geometry.vao);
    gl.drawElements(gl.TRIANGLES, this.surfaceMesh.geometry.indexLength, this.surfaceMesh.geometry.indexType, 0);
    gl.bindVertexArray(null);

    gl.disable(gl.BLEND);
  }

  /** The cloud texture the layer hook should use, or null when it does not draw this frame (no hook, clouds or ambient lighting off, clouds unloaded, hook idle). */
  private activeCloudLayerTexture_(): WebGLTexture | null {
    const hook = this.cloudLayerHook;

    // Without ambient lighting the ground is unlit, and a separately lit cloud layer would shine white over a black Earth.
    if (!hook || this.cloudLayerFailed_ || !settingsManager.isDrawCloudsMap || !settingsManager.isEarthAmbientLighting) {
      return null;
    }
    const texture = this.textureClouds[settingsManager.earthCloudTextureQuality];

    return texture && hook.isActive() ? texture : null;
  }

  /** True while the cloud layer hook draws the clouds, so the surface shader and overlays skip the painted ones. */
  isCloudLayerReplacingPaintedClouds(): boolean {
    return this.activeCloudLayerTexture_() !== null && (this.cloudLayerHook?.isReady?.() ?? true);
  }

  private drawCloudLayer_(gl: WebGL2RenderingContext, tgtBuffer: WebGLFramebuffer | null): void {
    const texture = this.activeCloudLayerTexture_();

    if (!texture || !this.cloudLayerHook) {
      return;
    }

    try {
      this.cloudLayerHook.draw({
        ...this.layerContext_(gl, tgtBuffer),
        cameraAltitudeKm: getCameraAltitudeAboveEllipsoid(ServiceLocator.getMainCamera().getCamPosEarthCentered()),
        cloudTexture: texture,
        cloudPosition: this.cloudPosition_,
        cloudTimeDays: this.cloudTimeDays_,
        cloudEvolutionStrength: settingsManager.cloudEvolutionStrength ?? 0,
        cloudOpacity: this.cloudOpacity_,
        politicalTexture: this.activePoliticalTexture_(),
        politicalFade: this.politicalFade_,
      });
    } catch (error) {
      // One failure turns the layer off for good: the painted clouds come back on the next frame.
      this.cloudLayerFailed_ = true;
      errorManagerInstance.warn('Earth cloud layer failed to draw; using the painted clouds', error);
    } finally {
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  /** The border overlay for plugins, or null while it is off or faded out at this altitude. */
  private activePoliticalTexture_(): WebGLTexture | null {
    return settingsManager.isDrawPoliticalMap && this.politicalFade_ > 0 ? this.politicalTexture : null;
  }

  /** Surface overlays see the same matrices and lighting values the surface shader just used. */
  private drawSurfaceOverlays_(gl: WebGL2RenderingContext, tgtBuffer: WebGLFramebuffer | null): void {
    if (this.surfaceOverlays_.size === 0) {
      return;
    }
    const camera = ServiceLocator.getMainCamera();
    const isEarthCenterBody = settingsManager.centerBody === SolarBody.Earth;
    const zoom = camera.zoomLevel();

    const manager = ServiceLocator.getViewportManager();
    const panes = manager?.isMultiViewActive() ? manager.viewports.filter((pane) => pane.isVisible) : null;
    const pass = panes?.find((pane) => pane.camera === camera);

    this.surfaceOverlays_.drawAll({
      pane: pass && panes ? { id: pass.id, visible: panes.map(({ id }) => id) } : undefined,
      gl,
      targetFramebuffer: tgtBuffer,
      projectionMatrix: camera.projectionMatrix,
      viewMatrix: camera.matrixWorldInverse,
      projectionViewMatrix: ServiceLocator.getRenderer().projectionCameraMatrix,
      modelMatrix: this.modelViewMatrix_,
      gmst: ServiceLocator.getTimeManager().gmst,
      cameraPosition: cameraPositionFromView(camera.matrixWorldInverse),
      cameraType: camera.cameraType,
      logDepthBufFC: DepthManager.getConfig().logDepthBufFC,
      drawingBufferWidth: pass?.rect.width ?? ServiceLocator.getScene().scenerySize.width,
      drawingBufferHeight: pass?.rect.height ?? ServiceLocator.getScene().scenerySize.height,
      lighting: {
        ...buildSurfaceLighting(settingsManager, this.lightDirection, {
          zoomLevel: isEarthCenterBody ? (zoom / 2) ** (1 / 2) : 1.0,
          cloudOpacity: this.cloudOpacity_,
          isCloudsVisible: settingsManager.isDrawCloudsMap && Boolean(this.textureClouds[settingsManager.earthCloudTextureQuality]) && !this.isCloudLayerReplacingPaintedClouds(),
        }),
        cloudTexture: this.textureClouds[settingsManager.earthCloudTextureQuality] ?? null,
        cloudPosition: this.cloudPosition_,
        cloudTimeDays: this.cloudTimeDays_,
        cloudEvolutionStrength: settingsManager.cloudEvolutionStrength ?? 0,
        politicalTexture: this.activePoliticalTexture_(),
        politicalFade: this.politicalFade_,
        eclipse: this.moonShadow_,
      },
    });
  }

  /** How much closer the depth test sees the atmosphere, in steps of the depth buffer (2^-24) */
  private atmosphereDepthPull_(): number {
    return RADIUS_OF_EARTH * 50 * (1 - ServiceLocator.getMainCamera().zoomLevel());
  }

  private atmosphereScenery_: EarthAtmosphereScenery | null = null;
  /** One part with the depth test and one without */
  private atmosphereOwners_ = [{}, {}];

  /** What the atmosphere looks like with three.js. Null leaves it to the shader of the plugin. */
  set atmosphereScenery(scenery: EarthAtmosphereScenery | null) {
    this.atmosphereOwners_.forEach((owner) => getSceneryLayer()?.remove(owner));
    this.atmosphereOwners_ = [{}, {}];
    this.atmosphereScenery_ = scenery;
  }

  /** False when the engine must draw the atmosphere. What is behind it has been drawn then. */
  private drawAtmosphereWithThree_(gl: WebGL2RenderingContext, tgtBuffer: WebGLFramebuffer | null, isDepthTested: boolean): boolean {
    const layer = getSceneryLayer();
    const scenery = this.atmosphereScenery_;
    const shape = this.atmosphereMesh?.geometry.sceneryShape;

    if (!layer || !scenery || !shape) {
      layer?.flush();

      return false;
    }
    if (scenery.prepare) {
      layer.flush();
      gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    }
    const ctx = this.atmosphereContext_();
    const own = scenery.prepare?.(gl, ctx);
    const place = bodyPlace(this.modelViewMatrix_, NO_OFFSET, this.lightDirection as unknown as vec3);

    return layer.add({
      owner: this.atmosphereOwners_[Number(isDepthTested)],
      kind: scenery.kind,
      options: { choices: { ...scenery.choices, isDepthTested } },
      shape,
      ...place,
      values: {
        ...place.values,
        intensity: this.atmosphereIntensity_,
        depthPull: this.atmosphereDepthPull_() * 2 ** -24,
        cameraAltitude: ctx.cameraAltitudeKm,
        minSunCosine: ctx.minSunCosine ?? 0,
        isHdr: Number(ctx.isHdrTarget),
        eclipseSun: ctx.eclipse?.sun ?? NO_BODY,
        eclipseMoon: ctx.eclipse?.moon ?? NO_BODY,
        ...own?.values,
      },
      pictures: Object.fromEntries(Object.entries(own?.pictures ?? {}).map(([name, source]) => [name, { source }])),
    });
  }

  private drawEarthAtmosphere_(tgtBuffer: WebGLFramebuffer | null) {
    if (!this.atmosphereMesh) {
      return;
    }
    const gl = this.gl_;
    // Avoids the atmosphere showing through the Moon from far away
    const isDepthTested = settingsManager.centerBody !== SolarBody.Earth || ServiceLocator.getMainCamera().calcDistanceBasedOnZoom() >= 2e5;

    if (this.drawAtmosphereWithThree_(gl, tgtBuffer, isDepthTested)) {
      return;
    }
    this.atmosphereMesh.program.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);

    // Set only uniform
    this.setAtmosphereUniforms_(gl);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    this.bindAtmosphereHook_(gl);

    if (isDepthTested) {
      gl.enable(gl.DEPTH_TEST);
    } else {
      gl.disable(gl.DEPTH_TEST);
    }
    gl.depthMask(false); // Disable depth writing

    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(0.0, -this.atmosphereDepthPull_());

    gl.bindVertexArray(this.atmosphereMesh.geometry.vao);
    /*
     * Re-assert our own index buffer inside the VAO before drawing. On Android the atmosphere VAO's
     * ELEMENT_ARRAY_BUFFER binding was observed clobbered by another mesh's index buffer (the sun's
     * 32x32 sphere, ~12 KB), which desynced the bound index buffer from this geometry's indexLength
     * (393216 UINT32 = 1.5 MB) and made every atmosphere draw fail with
     * "glDrawElements: range out of bounds for buffer". Binding it here (VAO-captured state) makes
     * the draw immune to whoever dirtied the VAO between frames.
     */
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.atmosphereMesh.geometry.getIndex());
    gl.drawElements(gl.TRIANGLES, this.atmosphereMesh.geometry.indexLength, this.atmosphereMesh.geometry.indexType, 0);
    gl.bindVertexArray(null);
    this.atmosphereHook?.unbind?.(gl);

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true); // Re-enable depth writing
  }

  /**
   * This is run once per frame to set the uniforms for the earth.
   */
  private setSurfaceUniforms_(gl: WebGL2RenderingContext) {
    gl.uniformMatrix4fv(this.surfaceMesh.material.uniforms.projectionMatrix, false, ServiceLocator.getRenderer().projectionCameraMatrix);
    gl.uniformMatrix4fv(this.surfaceMesh.material.uniforms.modelViewMatrix, false, this.modelViewMatrix_);
    gl.uniformMatrix3fv(this.surfaceMesh.material.uniforms.normalMatrix, false, this.normalMatrix_);
    gl.uniform3fv(this.surfaceMesh.material.uniforms.cameraPosition, ServiceLocator.getMainCamera().getForwardVector());
    gl.uniform1f(this.surfaceMesh.material.uniforms.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);

    gl.uniform1f(this.surfaceMesh.material.uniforms.uIsAmbientLighting, settingsManager.isEarthAmbientLighting ? 1.0 : 0.0);
    const isEarthCenterBody = settingsManager.centerBody === SolarBody.Earth;

    gl.uniform1f(this.surfaceMesh.material.uniforms.uZoomLevel, isEarthCenterBody ? (ServiceLocator.getMainCamera().zoomLevel() / 2) ** (1 / 2) : 1.0);

    // 0 while a plugin cloud layer owns the clouds; otherwise the shared fade times the maximum opacity (cloud-visibility.ts).
    gl.uniform1f(this.surfaceMesh.material.uniforms.uCloudOpacity, this.isCloudLayerReplacingPaintedClouds() ? 0.0 : this.cloudOpacity_);
    gl.uniform1f(this.surfaceMesh.material.uniforms.uisGrayScale, settingsManager.isEarthGrayScale ? 1.0 : 0.0);
    gl.uniform1f(this.surfaceMesh.material.uniforms.uCloudPosition, this.cloudPosition_);
    gl.uniform4fv(this.surfaceMesh.material.uniforms.uCloudPhase, cloudEvolutionPhase(this.cloudTimeDays_));
    gl.uniform1f(this.surfaceMesh.material.uniforms.uCloudEvolution, settingsManager.cloudEvolutionStrength ?? 0);
    gl.uniform3fv(this.surfaceMesh.material.uniforms.uLightDirection, this.lightDirection);
    // The shader measures from the origin of the scene, not from the middle of the Earth.
    const { sun, moon } = this.moonShadow_;
    const x = this.modelViewMatrix_[12];
    const y = this.modelViewMatrix_[13];
    const z = this.modelViewMatrix_[14];

    gl.uniform4f(this.surfaceMesh.material.uniforms.uEclipseSun, sun[0] + x, sun[1] + y, sun[2] + z, sun[3]);
    gl.uniform4f(this.surfaceMesh.material.uniforms.uEclipseMoon, moon[0] + x, moon[1] + y, moon[2] + z, moon[3]);
    this.setSurfaceOptionUniforms_(gl);
  }

  private setSurfaceOptionUniforms_(gl: WebGL2RenderingContext): void {
    gl.uniform1f(this.surfaceMesh.material.uniforms.uisDrawNightAsDay, settingsManager.isDrawNightAsDay ? 1.0 : 0.0);
    gl.uniform1f(this.surfaceMesh.material.uniforms.uNightBrightness, (settingsManager.earthNightBrightness ?? 1.0) * (settingsManager.themeNightLightsGain ?? 1.0));
    gl.uniform1f(this.surfaceMesh.material.uniforms.uReliefExaggeration, settingsManager.terrainReliefExaggeration ?? 2.5);
    gl.uniform1f(this.surfaceMesh.material.uniforms.uShowGraticule, settingsManager.isDrawGraticule ? 1.0 : 0.0);
    gl.uniform1f(this.surfaceMesh.material.uniforms.uCoverageEnabled, this.isDrawCoverageOverlay ? 1.0 : 0.0);
    gl.uniform1f(this.surfaceMesh.material.uniforms.uCoverageOpacity, this.coverageOverlayOpacity);
  }

  /** Let the atmosphere hook (if any) set blend state and bind its uniforms and textures for this frame. */
  private bindAtmosphereHook_(gl: WebGL2RenderingContext): void {
    const hook = this.atmosphereHook;

    if (!hook || !this.atmosphereMesh) {
      return;
    }

    hook.bind(gl, this.atmosphereMesh.material.uniforms, this.atmosphereContext_());
  }

  private atmosphereContext_(): EarthAtmosphereBindContext {
    const mv = this.modelViewMatrix_;
    const camera = ServiceLocator.getMainCamera();

    return {
      lightDirection: this.lightDirection,
      earthCenter: [mv[12], mv[13], mv[14]],
      cameraPosition: camera.getForwardVector(),
      cameraAltitudeKm: getCameraAltitudeAboveEllipsoid(camera.getCamPosEarthCentered()),
      equatorialRadiusKm: WGS84_A_KM,
      polarRadiusKm: WGS84_B_KM,
      isHdrTarget: this.isHdrSceneTarget,
      minSunCosine: settingsManager.isDrawNightAsDay ? NIGHT_AS_DAY_SUN_COSINE : 0,
      eclipse: this.airEclipse_(),
    };
  }

  private setAtmosphereUniforms_(gl: WebGL2RenderingContext) {
    if (!this.atmosphereMesh) {
      return;
    }

    gl.uniformMatrix4fv(this.atmosphereMesh.material.uniforms.projectionMatrix, false, ServiceLocator.getRenderer().projectionCameraMatrix);
    gl.uniformMatrix4fv(this.atmosphereMesh.material.uniforms.modelViewMatrix, false, this.modelViewMatrix_);
    if (this.atmosphereMesh.material.uniforms.normalMatrix) {
      gl.uniformMatrix3fv(this.atmosphereMesh.material.uniforms.normalMatrix, false, this.normalMatrix_);
    }
    if (this.atmosphereMesh.material.uniforms.cameraPosition) {
      gl.uniform3fv(this.atmosphereMesh.material.uniforms.cameraPosition, ServiceLocator.getMainCamera().getForwardVector());
    }
    gl.uniform1f(this.atmosphereMesh.material.uniforms.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);

    // A hook owns its own light and intensity uniforms (see EarthAtmosphereRenderHook).
    if (!this.atmosphereHook) {
      gl.uniform3fv(this.atmosphereMesh.material.uniforms.uLightDirection, this.lightDirection);
      gl.uniform1f(this.atmosphereMesh.material.uniforms.uIntensity, this.atmosphereIntensity_);
      if (this.atmosphereMesh.material.uniforms.uMinSunCos) {
        gl.uniform1f(this.atmosphereMesh.material.uniforms.uMinSunCos, settingsManager.isDrawNightAsDay ? NIGHT_AS_DAY_SUN_COSINE : 0);
      }
    }

    /*
     * Altitude-aware scattering (EarthAtmosphere plugin, isAltitudeAware). The uniform
     * only exists when that shader path is active, so guard on its resolved location —
     * off-path atmosphere meshes never declare it and must not touch it.
     */
    const uCameraAltitude = this.atmosphereMesh.material.uniforms.uCameraAltitude;

    if (uCameraAltitude) {
      const altitudeAboveSurfaceKm = getCameraAltitudeAboveEllipsoid(ServiceLocator.getMainCamera().getCamPosEarthCentered());

      gl.uniform1f(uCameraAltitude, altitudeAboveSurfaceKm);
    }
  }

  private initPlaceholderTexture_(): void {
    if (this.placeholders_.day) {
      return;
    }
    const gl = this.gl_;
    const makePixel = (rgba: [number, number, number, number]): WebGLTexture => {
      const tex = gl.createTexture()!;

      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba));
      gl.bindTexture(gl.TEXTURE_2D, null);

      return tex;
    };
    const transparent: [number, number, number, number] = [0, 0, 0, 0];

    // Day failure: mid-gray so a failed earth texture is visibly degraded.
    this.placeholders_.day = makePixel([96, 96, 96, 255]);
    this.placeholders_.dayBlack = makePixel(transparent);
    this.placeholders_.night = makePixel(transparent);
    this.placeholders_.bump = makePixel(transparent);
    this.placeholders_.spec = makePixel(transparent);
    this.placeholders_.political = makePixel(transparent);
    this.placeholders_.clouds = makePixel(transparent);
    // Coverage: transparent (red channel 0 = zero dwell = nothing drawn)
    this.placeholders_.coverage = makePixel(transparent);
  }

  private loadChannel_(label: string, store: Record<string, WebGLTexture>, key: string, url: string, onSuccess?: () => void, onFail?: () => void): void {
    store[key] = this.gl_.createTexture();
    GlUtils.initTexture(this.gl_, url)
      .then((texture) => {
        store[key] = texture;
        onSuccess?.();
      })
      .catch((err: unknown) => {
        delete store[key];
        onFail?.();
        errorManagerInstance.warn(t7e('errorMsgs.Rendering.textureLoadFailed').replace('{url}', `${label}: ${url}`), err);
      });
  }

  /** Phones start with a small cloud map. Once the app runs, try the large one; the small one stays when that fails. */
  private scheduleCloudUpgrade_(): void {
    if (this.isCloudUpgradeScheduled_) {
      return;
    }
    this.isCloudUpgradeScheduled_ = true;
    EventBus.getInstance().once(EventBusEvent.onKeepTrackReady, () => this.upgradeClouds_());
  }

  private async upgradeClouds_(): Promise<void> {
    const quality = GraphicsStartup.forContext(this.gl_)?.cloudUpgrade;

    if (!quality || this.textureClouds[quality]) {
      return;
    }
    try {
      this.textureClouds[quality] = await GlUtils.initTexture(this.gl_, this.getSrc_(this.CLOUDS_SRC_BASE, quality), { maxImageSize: 4096, isMemoryChecked: true });
      settingsManager.earthCloudTextureQuality = quality;
    } catch (err) {
      errorManagerInstance.debug(`Keeping the low resolution clouds: ${String(err)}`);
    }
  }

  private initTextures_(): void {
    const sm = settingsManager;

    sm.earthTextureStyle ??= EarthTextureStyle.BLUE_MARBLE;

    const dayKey = sm.earthTextureStyle + sm.earthDayTextureQuality;

    if (!this.textureDay[dayKey]) {
      EventBus.getInstance().emit(EventBusEvent.loadingStatus, 'painting');
      this.loadChannel_(
        'day',
        this.textureDay,
        dayKey,
        `${this.getSrc_(sm.earthTextureStyle, sm.earthDayTextureQuality)}`,
        () => this.failedDayKeys_.delete(dayKey),
        () => this.failedDayKeys_.add(dayKey)
      );
    }

    const nightKey = sm.earthTextureStyle + sm.earthNightTextureQuality;

    const nightBase = getEarthNightTextureBase(sm.earthTextureStyle);

    // Styles without a night map (flat) never request one: the 404 raised a toast on every switch.
    if (nightBase && !this.textureNight[nightKey]) {
      this.loadChannel_('night', this.textureNight, nightKey, `${this.getSrc_(nightBase, sm.earthNightTextureQuality)}`);
    }
    if (!this.textureBump[sm.earthBumpTextureQuality] && sm.earthBumpTextureQuality && sm.earthBumpTextureQuality !== EarthBumpTextureQuality.OFF) {
      this.loadChannel_('bump', this.textureBump, sm.earthBumpTextureQuality, `${this.getSrc_(this.BUMP_SRC_BASE, sm.earthBumpTextureQuality)}`);
    }
    if (!this.textureSpec[sm.earthSpecTextureQuality] && sm.earthSpecTextureQuality && sm.earthSpecTextureQuality !== EarthSpecTextureQuality.OFF) {
      this.loadChannel_('spec', this.textureSpec, sm.earthSpecTextureQuality, `${this.getSrc_(this.SPEC_SRC_BASE, sm.earthSpecTextureQuality)}`);
    }
    if (!this.textureClouds[sm.earthCloudTextureQuality] && sm.earthCloudTextureQuality && sm.earthCloudTextureQuality !== EarthCloudTextureQuality.OFF) {
      this.loadChannel_('clouds', this.textureClouds, sm.earthCloudTextureQuality, `${this.getSrc_(this.CLOUDS_SRC_BASE, sm.earthCloudTextureQuality)}`);
    }
  }

  /**
   * This is run once per session to initialize the earth occulsion vao.
   */
  private initVaoOcclusion_() {
    const gl = this.gl_;
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    this.vaoOcclusion_ = gl.createVertexArray();
    gl.bindVertexArray(this.vaoOcclusion_);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.surfaceMesh.geometry.getCombinedBuffer());

    /*
     * gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.pickingBuffers.color);
     * Disable color vertex so that the earth is drawn black
     * TODO: Figure out why this is in the earth class
     */
    gl.disableVertexAttribArray(dotsManagerInstance.programs.picking.attribs.a_color.location); // IMPORTANT!

    // Only Enable Position Attribute
    gl.enableVertexAttribArray(dotsManagerInstance.programs.picking.attribs.a_position.location);
    this.surfaceMesh.geometry.attributes.position.bindToArrayBuffer(gl);
    gl.vertexAttribPointer(dotsManagerInstance.programs.picking.attribs.a_position.location, 3, gl.FLOAT, false, Float32Array.BYTES_PER_ELEMENT * 8, 0);

    // Select the vertex indicies buffer
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.surfaceMesh.geometry.getIndex());

    gl.bindVertexArray(null);
  }

  /**
   * This is run once per session to initialize the earth vao.
   */
  private initVaoSurface_() {
    const gl = this.gl_;

    this.surfaceMesh.geometry.vao = gl.createVertexArray();
    gl.bindVertexArray(this.surfaceMesh.geometry.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.surfaceMesh.geometry.getCombinedBuffer());
    gl.enableVertexAttribArray(this.surfaceMesh.geometry.attributes.position.location);
    this.surfaceMesh.geometry.attributes.position.bindToArrayBuffer(gl);

    gl.enableVertexAttribArray(this.surfaceMesh.geometry.attributes.normal.location);
    this.surfaceMesh.geometry.attributes.normal.bindToArrayBuffer(gl);

    gl.enableVertexAttribArray(this.surfaceMesh.geometry.attributes.uv.location);
    this.surfaceMesh.geometry.attributes.uv.bindToArrayBuffer(gl);

    // Select the vertex indicies buffer
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.surfaceMesh.geometry.getIndex());

    gl.bindVertexArray(null);
  }

  /**
   * Do not run this unless atmosphereMesh is defined
   */
  private initVaoAtmosphere_() {
    const gl = this.gl_;

    this.atmosphereMesh!.geometry.vao = gl.createVertexArray();
    gl.bindVertexArray(this.atmosphereMesh!.geometry.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.atmosphereMesh!.geometry.getCombinedBuffer());
    gl.enableVertexAttribArray(this.atmosphereMesh!.geometry.attributes.position.location);
    this.atmosphereMesh!.geometry.attributes.position.bindToArrayBuffer(gl);

    // A hook shader may not read normal or uv; the mesh drops attributes the program does not use.
    const { normal, uv } = this.atmosphereMesh!.geometry.attributes as Partial<Record<'normal' | 'uv', BufferAttribute>>;

    if (normal) {
      gl.enableVertexAttribArray(normal.location);
      normal.bindToArrayBuffer(gl);
    }

    if (uv) {
      gl.enableVertexAttribArray(uv.location);
      uv.bindToArrayBuffer(gl);
    }

    // Select the vertex indicies buffer
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.atmosphereMesh!.geometry.getIndex());

    gl.bindVertexArray(null);
  }

  /**
   * Do not run this unless auroraMesh is defined
   */
  private initVaoAurora_() {
    const gl = this.gl_;

    this.auroraMesh!.geometry.vao = gl.createVertexArray();
    gl.bindVertexArray(this.auroraMesh!.geometry.vao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.auroraMesh!.geometry.getCombinedBuffer());
    gl.enableVertexAttribArray(this.auroraMesh!.geometry.attributes.position.location);
    this.auroraMesh!.geometry.attributes.position.bindToArrayBuffer(gl);

    gl.enableVertexAttribArray(this.auroraMesh!.geometry.attributes.normal.location);
    this.auroraMesh!.geometry.attributes.normal.bindToArrayBuffer(gl);

    gl.enableVertexAttribArray(this.auroraMesh!.geometry.attributes.uv.location);
    this.auroraMesh!.geometry.attributes.uv.bindToArrayBuffer(gl);

    // Select the vertex indicies buffer
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.auroraMesh!.geometry.getIndex());

    gl.bindVertexArray(null);
  }

  /**
   * This is run once per frame to set the textures for the earth.
   */
  private setTextures_(gl: WebGL2RenderingContext) {
    const { uniforms } = this.surfaceMesh.material;
    const pictures = this.surfacePictures_();
    const samplers = [
      [gl.TEXTURE0, uniforms.uDayMap, pictures.day],
      [gl.TEXTURE1, uniforms.uNightMap, pictures.night],
      [gl.TEXTURE2, uniforms.uBumpMap, pictures.relief],
      [gl.TEXTURE3, uniforms.uSpecMap, pictures.shine],
      [gl.TEXTURE4, uniforms.uPoliticalMap, pictures.borders],
      [gl.TEXTURE5, uniforms.uCloudsMap, pictures.clouds],
      [gl.TEXTURE6, uniforms.uCoverageMap, pictures.coverage],
    ] as const;

    samplers.forEach(([slot, location, picture], unit) => {
      gl.uniform1i(location, unit);
      gl.activeTexture(slot);
      gl.bindTexture(gl.TEXTURE_2D, picture);
    });
    gl.uniform1f(uniforms.uPoliticalFade, this.politicalFade_);
  }

  /** The picture each part of the surface shader reads this frame, in the order of its texture units */
  private surfacePictures_(): Record<'day' | 'night' | 'relief' | 'shine' | 'borders' | 'clouds' | 'coverage', WebGLTexture | null> {
    const sm = settingsManager;
    const none = this.placeholders_;
    const nightKey = sm.earthTextureStyle + sm.earthNightTextureQuality;
    const dayAtNight = this.textureDay[nightKey];
    const night = sm.isDrawNightAsDay ? dayAtNight : this.textureNight[nightKey] || dayAtNight;
    const day = this.textureDay[sm.earthTextureStyle + sm.earthDayTextureQuality];

    return {
      // The gray placeholder also stands in for a map that is not loaded yet or failed to load.
      day: sm.isBlackEarth ? none.dayBlack : day || none.day,
      night: (!sm.isBlackEarth && night) || none.night,
      relief: (sm.isDrawBumpMap && this.textureBump[sm.earthBumpTextureQuality]) || none.bump,
      shine: (sm.isDrawSpecMap && this.textureSpec[sm.earthSpecTextureQuality]) || none.spec,
      // Drawn from GeoJSON; the placeholder until that is done
      borders: (sm.isDrawPoliticalMap && this.politicalTexture) || none.political,
      clouds: (sm.isDrawCloudsMap && this.textureClouds[sm.earthCloudTextureQuality]) || none.clouds,
      // Fed by a plugin
      coverage: (this.isDrawCoverageOverlay && this.coverageTexture) || none.coverage,
    };
  }

  /**
   * The shaders for the earth.
   *
   * NOTE: Keep these at the bottom of the file to ensure proper syntax highlighting.
   */
  shaders = {
    surfaceFrag: glsl`
    uniform float uIsAmbientLighting;
    uniform float uCloudPosition;
    uniform vec4 uCloudPhase;
    uniform float uCloudEvolution;
    uniform vec3 uLightDirection;
    uniform float uShowGraticule;
    uniform float uZoomLevel;
    uniform float uCloudOpacity;
    uniform float uisGrayScale;
    uniform float uisDrawNightAsDay;
    uniform float uNightBrightness;
    uniform float uReliefExaggeration;
    uniform vec4 uEclipseSun;
    uniform vec4 uEclipseMoon;

    in vec2 vUv;
    in vec3 vNormal;
    in vec3 vWorldPos;
    in vec3 vVertToCamera;

    out vec4 fragColor;

    uniform sampler2D uDayMap;
    uniform sampler2D uNightMap;
    uniform sampler2D uBumpMap;
    uniform sampler2D uSpecMap;
    uniform sampler2D uPoliticalMap;
    uniform float uPoliticalFade;
    uniform sampler2D uCloudsMap;
    uniform sampler2D uCoverageMap;
    uniform float uCoverageEnabled;
    uniform float uCoverageOpacity;

    const vec3 directionalLightColor = vec3(1.0, 1.0, 1.0);
    const vec3 ambientLightColor = vec3(0.1, 0.1, 0.1);

    // Maps a normalized 0..1 coverage/dwell value to a blue -> cyan -> yellow -> red ramp.
    vec3 coverageRamp(float t) {
      t = clamp(t, 0.0, 1.0);
      vec3 blue = vec3(0.0, 0.2, 1.0);
      vec3 cyan = vec3(0.0, 0.9, 0.9);
      vec3 yellow = vec3(1.0, 0.9, 0.0);
      vec3 red = vec3(1.0, 0.15, 0.0);
      if (t < 0.33) {
        return mix(blue, cyan, t / 0.33);
      } else if (t < 0.66) {
        return mix(cyan, yellow, (t - 0.33) / 0.33);
      }
      return mix(yellow, red, (t - 0.66) / 0.34);
    }

    // Terrain relief from the bump map (0 = sea level, 1 = ~8.8 km), scaled by
    // uReliefExaggeration (settingsManager.terrainReliefExaggeration; 0 = off).
    const float RELIEF_HEIGHT_KM = 8.8;

    ${RELIEF_NORMAL_GLSL}

    ${PAINTED_CLOUDS_GLSL}

    ${ECLIPSE_GLSL}

    void main(void) {
      float fragToLightAngle = dot( vNormal, uLightDirection ) * 0.5 + 0.5; //Remake -1 > 1 to 0 > 1
      vec3 fragToCamera = normalize(vVertToCamera);
      float NdotV = dot(fragToCamera, vNormal);

      // Discard clearly backfacing fragments
      float edgeWidth = fwidth(NdotV);
      if (NdotV < -edgeWidth) {
        discard;
      }

      // Smooth horizon fade — alpha blends the limb with the sky/atmosphere
      // The wide range (0.06) creates a soft multi-pixel transition at the limb
      float horizonAlpha = smoothstep(0.0, max(edgeWidth * 4.0, 0.06), NdotV);

      // .................................................
      // Diffuse lighting
      float diffuse = 0.0;
      if (uIsAmbientLighting > 0.5) {
        diffuse = max(dot(vNormal, uLightDirection), 0.0);
      }

      //.................................................
      // Relief shading: the sunlit surface uses the terrain normal, while the
      // terminator, night lights and clouds keep the smooth geodetic normal so
      // city lights and cloud shading do not flicker with the terrain.
      float reliefDiffuse = diffuse;
      vec3 reliefN = normalize(vNormal);
      if (uIsAmbientLighting > 0.5) {
        reliefN = reliefNormal(normalize(vNormal), vWorldPos, vUv, uBumpMap, RELIEF_HEIGHT_KM * uReliefExaggeration);
        // Keep relief inside the lit hemisphere so it cannot light the night side.
        reliefDiffuse = max(dot(reliefN, uLightDirection), 0.0) * smoothstep(0.0, 0.05, diffuse);
      }

      //................................................
      // Shadow of the Moon. The night lights keep the plain light: it stands for the height of the Sun.
      float sunLeft = eclipseSunlight(vWorldPos, uEclipseSun, uEclipseMoon);
      reliefDiffuse *= sunLeft;

      //................................................
      // Specular lighting
      vec3 specLightColor = texture(uSpecMap, vUv).rgb * diffuse * sunLeft * 0.03;

      //................................................
      // Final color
      vec3 surfaceColor;

      if (uisDrawNightAsDay < 0.5) {
        vec3 dayColor = (ambientLightColor + directionalLightColor) * reliefDiffuse;
        vec3 dayTexColor = texture(uDayMap, vUv).rgb * dayColor;
        // uNightBrightness gains up the night (city-lights) texture on the unlit side
        // so the dark limb is readable on dim mobile screens (1.0 = stock brightness).
        vec3 nightColor = smoothstep(0.0, 2.0, (1.0 - uZoomLevel)) * texture(uNightMap, vUv).rgb * pow(1.0 - diffuse, 2.0) * uNightBrightness;
        surfaceColor = dayTexColor + nightColor + specLightColor;
      } else {
        // Night-as-day: the real lighting is kept and a virtual Sun 45 degrees above every point's
        // horizon lights what is dark (see night-as-day.ts). The ground takes the stronger of the two,
        // so the lit side is unchanged and the terminator has no seam. Relief uses the virtual sun
        // with the real sun's azimuth so the shading direction stays consistent across the terminator.
        float reliefShade = 1.0;
        vec3 smoothN = normalize(vNormal);
        vec3 sunTangent = uLightDirection - smoothN * dot(smoothN, uLightDirection);
        if (uIsAmbientLighting > 0.5 && dot(sunTangent, sunTangent) > 1.0e-6) {
          vec3 virtualSun = normalize(smoothN + normalize(sunTangent));
          reliefShade = clamp(dot(reliefN, virtualSun) / dot(smoothN, virtualSun), 0.0, 1.6);
        }
        float virtualLight = NIGHT_AS_DAY_SUN_COS * reliefShade;
        vec3 dayColor = (ambientLightColor + directionalLightColor) * max(reliefDiffuse, virtualLight);
        surfaceColor = texture(uDayMap, vUv).rgb * dayColor + specLightColor;
      }

      // ................................................
      // Clouds — alpha-blend over surface (clouds occlude what's beneath)
      // Cloud texture luminance is used as opacity: white = dense cloud, black = clear sky
      vec2 cloudUv = vUv;
      cloudUv.x -= uCloudPosition;
      float cloudDensity = texture(uCloudsMap, cloudUv).r;
      cloudDensity = cloudEvolutionCoverage(uCloudsMap, cloudDirFromUv(cloudUv), cloudDensity, uCloudPhase, uCloudEvolution);

      // Clouds fade out when camera is near the surface (raw zoom 0 = close, 1 = far)
      float cloudOpacity = paintedCloudOpacity(cloudDensity) * uCloudOpacity;

      // Clouds are white when sunlit, dark on the night side
      vec3 litCloudColor = vec3(paintedCloudLight(diffuse * sunLeft, uisDrawNightAsDay));

      // Alpha blend: clouds replace surface proportionally to opacity
      // This naturally masks specular under clouds without double-counting
      fragColor = vec4(mix(surfaceColor, litCloudColor, cloudOpacity), horizonAlpha);

      // Political map — drawn after clouds so boundaries are always visible.
      // Don't multiply by diffuse so boundaries remain visible on the night
      // side and when ambient lighting is off.
      vec4 politicalColor = texture(uPoliticalMap, vUv);
      // Faded out with camera altitude where the texture is too coarse (political-map-fade.ts).
      fragColor.rgb += politicalColor.rgb * politicalColor.a * uPoliticalFade;

      // ...............................................
      // Coverage overlay (generic engine hook fed by a plugin). The red channel
      // holds a normalized 0..1 dwell value; map it to a ramp and blend on top.
      // Inert (zero cost visually) when uCoverageEnabled is off or dwell is 0.
      if (uCoverageEnabled > 0.5) {
        vec2 covSample = texture(uCoverageMap, vUv).rg;
        float dwell = covSample.r;
        if (dwell > 0.0039) { // ~1/255: ignore empty cells
          vec3 covColor = coverageRamp(dwell);
          float covAlpha = uCoverageOpacity * (0.45 + 0.55 * clamp(dwell, 0.0, 1.0));
          fragColor.rgb = mix(fragColor.rgb, covColor, covAlpha);
        } else if (covSample.g > 0.0039) {
          // Optional second category (green channel): cells the feeding plugin excluded
          // by a condition (e.g. Sun elevation). Magenta is distinct from the blue-cyan-
          // yellow-red ramp and readable on day and night sides. R8 textures read g = 0.
          fragColor.rgb = mix(fragColor.rgb, vec3(0.85, 0.35, 0.85), uCoverageOpacity * 0.75);
        }
      }

      // ...............................................

      // Gray scale the color
      if (uisGrayScale > 0.5) {
        float gray = dot(fragColor.rgb, vec3(0.299, 0.587, 0.114));
        fragColor.rgb = vec3(gray);
        fragColor.rgb *= 0.4;
      }

      // ...............................................
      // Graticule (lat/lon grid lines)
      if (uShowGraticule > 0.5) {
        // v is linear in geodetic latitude on the WGS84 mesh, so this is geodetic latitude
        float gLatDeg = (0.5 - vUv.y) * 180.0;
        float gLonDeg = (vUv.x - 0.5) * 360.0;
        float wLat = fwidth(vUv.y) * 180.0;
        float wLon = min(fwidth(vUv.x) * 360.0, 20.0);

        float gSpacing = 15.0;
        float dLat = abs(mod(gLatDeg + gSpacing * 0.5, gSpacing) - gSpacing * 0.5);
        float dLon = abs(mod(gLonDeg + gSpacing * 0.5, gSpacing) - gSpacing * 0.5);

        float lineLat = 1.0 - smoothstep(0.0, wLat * 1.5, dLat);
        float lineLon = 1.0 - smoothstep(0.0, wLon * 1.5, dLon);
        float gLine = max(lineLat, lineLon);

        // Emphasize equator and prime meridian
        gLine = max(gLine, 1.0 - smoothstep(0.0, wLat * 2.5, abs(gLatDeg)));
        gLine = max(gLine, 1.0 - smoothstep(0.0, wLon * 2.5, abs(gLonDeg)));

        fragColor.rgb = mix(fragColor.rgb, vec3(1.0), gLine * 0.15);
      }

      ${DepthManager.getLogDepthFragCode()}
    }
    `,
    surfaceVert: glsl`
    out vec2 vUv;
    out vec3 vNormal;
    out vec3 vWorldPos;
    out vec3 vVertToCamera;

    void main(void) {
        vec4 worldPosition = modelViewMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vNormal = normalMatrix * normal;
        vUv = uv;
        vVertToCamera = normalize(vec3(cameraPosition) - worldPosition.xyz);

        gl_Position = projectionMatrix * worldPosition;

        ${DepthManager.getLogDepthVertCode()}
    }
    `,
    atmosphereVert: '', // Placeholder Only
    atmosphereFrag: '', // Placeholder Only
    auroraVert: glsl`
    out vec2 vUv;
    out vec3 vNormal;

    void main(void) {
        vUv = uv;
        vNormal = normalMatrix * normal;

        vec4 worldPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * worldPosition;

        ${DepthManager.getLogDepthVertCode()}
    }
    `,
    auroraFrag: glsl`
    uniform float uGlow;
    uniform vec3 uLightDirection;

    in vec2 vUv;
    in vec3 vNormal;

    out vec4 fragColor;

    const float latitudeCenter = 67.5; // The latitude at which the Aurora Borealis appears
    const float latitudeMargin = 7.0; // The margin around the center latitude where the Aurora Borealis is visible

    // Function to calculate the intensity of the Aurora Borealis at a given latitude
    float calculateAuroraIntensity(float latitude, float noise) {
      // Aurora should be visible mainly between latitudeCenter - latitudeMargin and latitudeCenter + latitudeMargin
      float intensity = (step(latitudeCenter - (latitudeMargin + noise), latitude) - step(latitudeCenter + (latitudeMargin + noise), latitude)) * 0.5;
      // Smooth intensity from lattitudeCenter outward
      intensity = smoothstep(0.0, 1.0, 1.0 - abs(latitude - latitudeCenter) / (latitudeMargin + noise)) * intensity;
      return intensity;
    }

    void main(void) {
      float latitude = vUv.y * 180.0 - 90.0; // Convert texture coordinate to latitude (-90 to 90)
      float noise = uGlow;

      // Calculate the intensity of the Aurora Borealis at the current latitude
      float auroraIntensity = calculateAuroraIntensity(abs(latitude), noise / 2.0);

      // Only visible on the dark side of the Earth
      float auroraStrength = max(dot(normalize(vNormal), -uLightDirection), 0.0) * (0.75 + (noise / 10.0));
      float alpha = auroraIntensity * auroraStrength;

      // Skip the blend entirely outside the auroral ovals / on the day side
      if (alpha < 0.004) {
        discard;
      }

      vec3 auroraColor = vec3(0.0, 0.8, 0.55 + noise / 20.0); // Color of the Aurora Borealis

      // Additive blend (SRC_ALPHA, ONE) reproduces the legacy surface-shader
      // "rgb += auroraColor * intensity * strength" exactly.
      fragColor = vec4(auroraColor, alpha);

      ${DepthManager.getLogDepthFragCode()}
    }
    `,
  };
}
