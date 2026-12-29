/**
 * Base class for rendering non-Earth celestial bodies (Moon, Mars, etc.)
 */

import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { EciArr3, rgbaArray, SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { SatMath } from '@app/engine/math/sat-math';
import { Planet } from '@app/engine/objects/planet';
import { BufferGeometry } from '@app/engine/rendering/buffer-geometry';
import { GLSL3 } from '@app/engine/rendering/material';
import { Mesh } from '@app/engine/rendering/mesh';
import { ShaderMaterial } from '@app/engine/rendering/shader-material';
import { SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { glsl } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Satellite, Seconds, SpaceObjectType, TEME, TemeVec3, Vector3D } from '@ootk/src/main';
import { Body, BackdatePosition as backdatePosition, KM_PER_AU } from 'astronomy-engine';
import { mat3, mat4, vec3 } from 'gl-matrix';
import { DOT_HIDE_BODY_RADII } from '../../body-glyph';
import { DepthManager } from '../../depth-manager';
import { GlUtils } from '../../gl-utils';
import { OrbitPathLine } from '../../line-manager/orbit-path';
import { bodyGroundOf } from '../../three/body-ground';
import { bodyPlace, getSceneryLayer } from '../../three/scenery';
import type { SceneryPart, SceneryPicture, SceneryShape } from '../../three/scenery-types';
import { OcclusionProgram } from '../post-processing';
import { RELIEF_NORMAL_GLSL } from '../relief-shading';
import type { SunOccluder } from '../sun';
import { occluderMatrix } from '../sun-three';
import { sampleOrbitPath } from './orbit-path-samples';
import { planetRotation } from './planet-orientation';
import {
  createEmptyTiles,
  SLOPE_GLSL,
  STREAMED_GRAY_MAP_GLSL,
  STREAMED_MAP_GLSL,
  STREAMED_MAP_UNIFORMS,
  STREAMED_SLOPE_GLSL,
  STREAMED_SLOPE_UNIFORMS,
  type StreamedMap,
  type StreamedMapHook,
  streamedMapSource,
  type TileTextures,
} from './streamed-map';
export const PlanetColors = {
  MERCURY: [0.59, 0.4, 0.6, 0.95] as rgbaArray,
  VENUS: [0.69, 0.47, 0.1, 0.95] as rgbaArray,
  EARTH: [0, 0.6, 0.8, 0.95] as rgbaArray,
  MOON: [1.0, 1.0, 1.0, 0.7] as rgbaArray,
  MARS: [0.6, 0.3, 0.1, 0.95] as rgbaArray,
  JUPITER: [0.95, 0.71, 0.64, 0.7] as rgbaArray,
  SATURN: [0.72, 0.65, 0.52, 0.7] as rgbaArray,
  URANUS: [0.67, 0.92, 1, 0.7] as rgbaArray,
  NEPTUNE: [0.48, 0.69, 1, 0.7] as rgbaArray,
  PLUTO: [0.8, 0.7, 0.5, 0.7] as rgbaArray,
  MAKEMAKE: [1.0, 0.8, 0.6, 1.0] as rgbaArray,
  CERES: [0.45, 0.42, 0.38, 0.7] as rgbaArray,
  HAUMEA: [0.85, 0.82, 0.78, 0.7] as rgbaArray,
  ERIS: [0.9, 0.9, 0.92, 0.7] as rgbaArray,
  SEDNA: [0.75, 0.25, 0.15, 0.7] as rgbaArray,
  QUAOAR: [0.6, 0.35, 0.25, 0.7] as rgbaArray,
  ORCUS: [0.55, 0.55, 0.58, 0.7] as rgbaArray,
  GONGGONG: [0.7, 0.3, 0.2, 0.7] as rgbaArray,
  CHARON: [0.6, 0.6, 0.65, 0.7] as rgbaArray,
  // Main-belt asteroids, tinted by spectral class: bright V-type Vesta, bluish B-type Pallas,
  // warm S-type Juno, and Hygiea as dark as its 7% albedo allows while staying visible.
  VESTA: [0.78, 0.74, 0.64, 0.85] as rgbaArray,
  PALLAS: [0.46, 0.48, 0.52, 0.8] as rgbaArray,
  JUNO: [0.62, 0.52, 0.42, 0.8] as rgbaArray,
  HYGIEA: [0.4, 0.39, 0.38, 0.8] as rgbaArray,
  /*
   * Moons, tinted toward how each body actually looks so a dot or an orbit ring reads as
   * that moon rather than as a generic grey marker: Io's sulfur yellow against Europa's
   * pale ice, Titan's orange haze against Enceladus's near-white.
   */
  IO: [0.95, 0.85, 0.45, 0.8] as rgbaArray,
  EUROPA: [0.9, 0.85, 0.78, 0.8] as rgbaArray,
  GANYMEDE: [0.72, 0.68, 0.62, 0.8] as rgbaArray,
  CALLISTO: [0.55, 0.5, 0.45, 0.8] as rgbaArray,
  MIMAS: [0.82, 0.82, 0.84, 0.8] as rgbaArray,
  ENCELADUS: [0.97, 0.98, 1.0, 0.8] as rgbaArray,
  TETHYS: [0.88, 0.89, 0.9, 0.8] as rgbaArray,
  DIONE: [0.85, 0.85, 0.86, 0.8] as rgbaArray,
  RHEA: [0.8, 0.8, 0.82, 0.8] as rgbaArray,
  TITAN: [0.92, 0.66, 0.32, 0.8] as rgbaArray,
  IAPETUS: [0.72, 0.63, 0.5, 0.8] as rgbaArray,
  MIRANDA: [0.75, 0.75, 0.78, 0.8] as rgbaArray,
  ARIEL: [0.8, 0.8, 0.82, 0.8] as rgbaArray,
  UMBRIEL: [0.55, 0.55, 0.58, 0.8] as rgbaArray,
  TITANIA: [0.76, 0.72, 0.68, 0.8] as rgbaArray,
  OBERON: [0.7, 0.64, 0.6, 0.8] as rgbaArray,
  TRITON: [0.9, 0.85, 0.85, 0.8] as rgbaArray,
  // Deep-space satellites
  VOYAGER1: [0.7, 0.85, 1.0, 0.9] as rgbaArray,
  VOYAGER2: [0.85, 0.75, 1.0, 0.9] as rgbaArray,
  PIONEER10: [1.0, 0.85, 0.6, 0.9] as rgbaArray,
  PIONEER11: [1.0, 0.7, 0.55, 0.9] as rgbaArray,
  NEWHORIZONS: [0.7, 1.0, 0.85, 0.9] as rgbaArray,
} as const;

/** How to draw the air of a body, see `planet-atmosphere.ts`. */
export interface PlanetAtmosphereSettings {
  equatorialRadiusKm: number;
  polarRadiusKm: number;
  /** Real pressure scale height, km. */
  scaleHeightKm: number;
  /** How much taller than life the air is drawn. A real one is about a pixel thick in a full-disk view. */
  heightExaggeration: number;
  /** Optical depth looking straight down. Sets how much the air veils the disk and how solid its edge is. */
  verticalOpticalDepth: number;
  /** Color of sunlit air. */
  dayColor: [number, number, number];
  /** Color of the air along the day-night line. */
  twilightColor: [number, number, number];
  /** Color of the thin air past the edge, where little light is lost. Leave out for the day color. */
  edgeColor?: [number, number, number];
  /** How much brighter the air is with the sun behind it. 0.6 when left out. */
  forwardScattering?: number;
}

export abstract class CelestialBody {
  readonly RADIUS: number;
  protected readonly NUM_HEIGHT_SEGS: number;
  protected readonly NUM_WIDTH_SEGS: number;

  /**
   * Radius the camera's surface-zoom floor must clear, km. `RADIUS` is a MEAN radius, so any
   * body with a procedural irregular shape has to report its longest axis instead: at
   * 1.2 x mean, the camera can end up INSIDE the mesh, and since the fragment shader discards
   * every face pointing away from it, the body then renders as a completely empty black frame
   * with no error anywhere. See planets-core.getBodyViewConfig.
   */
  get zoomFloorRadiusKm(): number {
    return this.RADIUS;
  }

  protected gl_: WebGL2RenderingContext;
  protected isLoaded_ = false;
  protected modelViewMatrix_ = null as unknown as mat4;
  protected readonly normalMatrix_ = mat3.create();

  color = PlanetColors.EARTH;
  /** RGB tint applied to the texture in the fragment shader. Default [1,1,1] = no tint. */
  tintColor: [number, number, number] = [1, 1, 1];
  /** Position in EME2000 */
  position = [0, 0, 0] as EciArr3;
  rotation = [0, 0, 0];

  /** Same body-fixed to shifted-world transform as the current surface pass. Borrowed for this frame only. */
  get surfaceMatrix(): Readonly<mat4> | null {
    return this.modelViewMatrix_;
  }
  mesh: Mesh;
  type: SpaceObjectType = SpaceObjectType.TERRESTRIAL_PLANET;
  planetObject: Planet | null = null;
  relativeSatPos: TemeVec3 = { x: 0 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers };

  orbitPathSegments_ = 8192;
  orbitalPeriod: Seconds;
  /** Only meaningful for a body that orbits the Sun. Moons leave this undefined and set the two below. */
  meanDistanceToSun: Kilometers;
  /** The body this one orbits, when that is not the Sun. `PlanetMoon` requires both of these. */
  parentBody?: SolarBody;
  /** Mean orbital radius about `parentBody`, in kilometres. */
  semiMajorAxisKm?: number;
  fullOrbitPath: OrbitPathLine | null = null;
  fullOrbitPathEarthCentered: OrbitPathLine | null = null;
  isDrawOrbitPath: boolean = false;
  svCache: { x: Kilometers; y: Kilometers; z: Kilometers }[] = [];
  lastOrbitCalcTime_: number = 0;

  abstract getName(): SolarBody;
  abstract getTexturePath(): string;

  /**
   * Equirectangular height map for terrain relief shading, or null for none
   * (the default). Must share the color map's UV layout.
   */
  protected getBumpTexturePath_(): string | null {
    return null;
  }

  /** Height in km that a bump-map value of 1.0 represents (before exaggeration). With {@link hasSlopeMap_}: a factor for the slopes. */
  protected readonly reliefHeightKm_: number = 0;

  /** True when {@link getBumpTexturePath_} is a picture of slopes made from real heights, not of heights. */
  protected get hasSlopeMap_(): boolean {
    return false;
  }
  private pendingReliefPath_: string | null = null;
  /** Loaded on approach. Relief shading stays off until the texture arrives. */
  protected bumpTexture_: WebGLTexture | null = null;

  typeToString(): string {
    switch (this.type) {
      case SpaceObjectType.TERRESTRIAL_PLANET:
        return 'Terrestrial Planet';
      case SpaceObjectType.GAS_GIANT:
        return 'Gas Planet';
      case SpaceObjectType.ICE_GIANT:
        return 'Ice Giant';
      case SpaceObjectType.DWARF_PLANET:
        return 'Dwarf Planet';
      case SpaceObjectType.MOON:
        return 'Moon';
      default:
        return 'Planet';
    }
  }

  /** True for bodies whose map can be streamed in more detail; see {@link streamedMapSource}. */
  protected get canStreamMap_(): boolean {
    return false;
  }

  /** True when the tiles are gray and only the picture has color. */
  protected get isStreamedMapGray_(): boolean {
    return false;
  }

  private get colorGlsl_(): string {
    if (!this.canStreamMap_) {
      return 'vec3 surfaceColor(vec2 uv) { return texture(sampler, uv).rgb; }';
    }

    return this.isStreamedMapGray_ ? STREAMED_GRAY_MAP_GLSL : STREAMED_MAP_GLSL;
  }

  private get slopeGlsl_(): string {
    if (!this.hasSlopeMap_) {
      return '';
    }

    return this.canStreamMap_ ? STREAMED_SLOPE_GLSL : SLOPE_GLSL;
  }

  private streamedMap_: StreamedMap | null = null;
  /** The hook that made {@link streamedMap_}; another hook, or none, makes it out of date. */
  private streamedMapHook_: StreamedMapHook | null = null;
  /** Stand-ins while there are no tiles: every sampler of a shader needs a texture. */
  private emptyTiles_: TileTextures | null = null;

  /** The same last step for three.js, by name. */
  protected get surfaceFinish_(): 'plain' | 'jupiter' | 'mars' | 'moon' | 'saturn' {
    return 'plain';
  }

  /** Extra uniforms used by {@link surfaceGlsl_}. */
  protected get surfaceUniforms_(): string[] {
    return [];
  }

  /**
   * Last step of the surface shader, replaceable per body: takes the lit color and returns what is drawn.
   * All directions are unit vectors in scene axes.
   */
  protected get surfaceGlsl_(): string {
    return 'vec3 finishSurface(vec3 lit, vec3 normal, vec3 toCamera, vec3 toSun) { return lit; }';
  }

  /**
   * Build this body's geometry. Overridden by bodies that are not spheres (the Martian
   * moons swap in a procedural irregular shape); everything else gets a UV sphere.
   */
  protected createGeometry_(gl: WebGL2RenderingContext): BufferGeometry | Promise<BufferGeometry> {
    return new SphereGeometry(gl, {
      radius: this.RADIUS,
      widthSegments: this.NUM_HEIGHT_SEGS,
      heightSegments: this.NUM_WIDTH_SEGS,
    });
  }

  async init(gl: WebGL2RenderingContext): Promise<void> {
    try {
      this.gl_ = gl;
      const [geometry, texture] = await Promise.all([this.createGeometry_(gl), GlUtils.initTexture(gl, this.getTexturePath())]);
      const { vert, frag } = this.shaders;
      const material = new ShaderMaterial(gl, {
        uniforms: {
          sampler: null as unknown as WebGLUniformLocation,
          sunPos: null as unknown as WebGLUniformLocation,
          tintColor: null as unknown as WebGLUniformLocation,
          bumpMap: null as unknown as WebGLUniformLocation,
          uReliefScale: null as unknown as WebGLUniformLocation,
          // Slopes need no distances, and an unused uniform is an error on plain WebGL.
          ...(this.hasSlopeMap_ ? {} : { uBodyRadius: null as unknown as WebGLUniformLocation }),
          ...Object.fromEntries(
            [...this.surfaceUniforms_, ...(this.canStreamMap_ ? STREAMED_MAP_UNIFORMS : []), ...(this.canStreamMap_ && this.hasSlopeMap_ ? STREAMED_SLOPE_UNIFORMS : [])].map(
              (name) => [name, null as unknown as WebGLUniformLocation]
            )
          ),
        },
        map: texture,
        vertexShader: vert,
        fragmentShader: frag,
        glslVersion: GLSL3,
      });

      this.mesh = new Mesh(gl, geometry, material, {
        name: this.getName(),
        precision: 'highp',
        disabledUniforms: {
          modelMatrix: true,
          viewMatrix: true,
        },
      });
      this.mesh.geometry.initVao(this.mesh.program);

      EventBus.getInstance().on(EventBusEvent.onLinesCleared, () => {
        this.hideFullOrbitPath();
        if (this.fullOrbitPathEarthCentered) {
          this.fullOrbitPathEarthCentered.isGarbage = true;
        }
      });

      this.isLoaded_ = true;
      this.bumpTexture_ = null;
      this.pendingReliefPath_ = this.getBumpTexturePath_();
    } catch (e) {
      errorManagerInstance.warn(t7e('errorMsgs.Rendering.bodyInitError').replace('{name}', this.getName()), e);
    }
  }

  loadTexture(): void {
    const gl = this.gl_;

    GlUtils.initTexture(gl, this.getTexturePath())
      .then((texture) => {
        this.mesh.material.map = texture;
      })
      .catch((e) => {
        errorManagerInstance.warn(t7e('errorMsgs.Rendering.bodyTextureError').replace('{name}', this.getName()), e);
      });
  }

  /** Non-blocking: the body draws without relief until the height map arrives. */
  private loadBumpTexture_(gl: WebGL2RenderingContext, bumpPath: string): void {
    this.pendingReliefPath_ = null;
    GlUtils.initTexture(gl, bumpPath)
      .then((texture) => {
        this.bumpTexture_ = texture;
      })
      .catch((e) => {
        errorManagerInstance.warn(t7e('errorMsgs.Rendering.bodyTextureError').replace('{name}', this.getName()), e);
      });
  }

  abstract useHighestQualityTexture(): void;

  lastJ2000: J2000 | null = null;
  lastCenterBody: SolarBody | null = null;
  minimumUpdateIntervalSeconds = 600; // 10 minutes

  /** Sim time (ms) of the last actual position recompute; NaN until the first update. */
  private lastPositionUpdateSimMs_ = Number.NaN;
  /**
   * Skip re-interpolating this body's position until the simulation clock advances at least
   * this far. Planets, dwarf planets and deep-space satellites move imperceptibly between
   * frames, so recomputing an identical position every frame is pure waste - most visibly
   * when time is paused (sim time never changes, yet every body re-interpolated per frame).
   * The gate self-disengages at high propagation rates (sim delta exceeds it every frame).
   */
  protected minimumPositionUpdateIntervalMs_ = 1000;

  /**
   * Returns true when the cached `position` is still fresh enough to reuse for `simTime`
   * (skip the recompute). On a miss it records `simTime` as the new reference and returns
   * false so the caller proceeds to recompute.
   */
  /**
   * Override the position-recompute gate, in milliseconds of sim time.
   *
   * Zero means recompute every frame. Worth paying when something small is drawn against
   * this body up close: the gate freezes the position between ticks, so the body lurches
   * by a full tick's motion (~90 km for Mars) each time it expires, and anything stored in
   * absolute float32 - the dot buffer - re-rounds and visibly pops with it.
   */
  setPositionUpdateIntervalMs(intervalMs: number): void {
    this.minimumPositionUpdateIntervalMs_ = intervalMs;
  }

  protected canReusePosition_(simTime: Date): boolean {
    const nowMs = simTime.getTime();
    // The ground of the centered world can fill the view, where a step once a second shows.
    const intervalMs = settingsManager.centerBody === this.getName() ? Math.min(1, this.minimumPositionUpdateIntervalMs_) : this.minimumPositionUpdateIntervalMs_;

    if (!Number.isNaN(this.lastPositionUpdateSimMs_) && Math.abs(nowMs - this.lastPositionUpdateSimMs_) < intervalMs) {
      return true;
    }

    this.lastPositionUpdateSimMs_ = nowMs;

    return false;
  }

  getJ2000(simTime: Date, centerBody = SolarBody.Earth): J2000 | null {
    if (this.lastJ2000 && Math.abs(simTime.getTime() - this.lastJ2000.epoch.posix * 1000) < this.minimumUpdateIntervalSeconds * 1000 && this.lastCenterBody === centerBody) {
      return this.lastJ2000;
    }

    const pos = backdatePosition(simTime, centerBody as unknown as Body, this.getName() as unknown as Body, false);
    const j2000Data = new J2000(
      new EpochUTC((simTime.getTime() / 1000) as Seconds), // convert ms to s
      new Vector3D((pos.x * KM_PER_AU) as Kilometers, (pos.y * KM_PER_AU) as Kilometers, (pos.z * KM_PER_AU) as Kilometers),
      new Vector3D(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond)
    );

    this.lastJ2000 = j2000Data;
    this.lastCenterBody = centerBody;

    return j2000Data;
  }

  getTeme(simTime: Date, centerBody = SolarBody.Earth): TEME | null {
    return this.getJ2000(simTime, centerBody)?.toTEME() ?? null;
  }

  /**
   * Update the position of the celestial body relative to earth based on the simulation time.
   */
  updatePosition(simTime: Date): void {
    if (this.canReusePosition_(simTime)) {
      return;
    }

    const posTeme = this.getTeme(simTime, SolarBody.Sun).position;
    const sunEntity = ServiceLocator.getScene().sun;

    sunEntity.updateEci();
    const sunPos = sunEntity.eci;

    posTeme.x = (posTeme.x + sunPos.x) as Kilometers;
    posTeme.y = (posTeme.y + sunPos.y) as Kilometers;
    posTeme.z = (posTeme.z + sunPos.z) as Kilometers;

    this.position = [posTeme.x, posTeme.y, posTeme.z];

    // Not only for the center body: a planet is also drawn behind its moons.
    this.rotation = planetRotation(this.getName() as unknown as Body, simTime);
  }

  draw(sunPosition: vec3, tgtBuffer: WebGLFramebuffer | null = null) {
    if (!this.isLoaded_) {
      return;
    }
    // Start at roughly one degree of apparent diameter, before terrain is legible.
    if (this.pendingReliefPath_ && ServiceLocator.getMainCamera().getDistFromEntity(this.position) <= 100 * this.RADIUS) {
      this.loadBumpTexture_(this.gl_, this.pendingReliefPath_);
    }
    if (this.drawWithThree_(sunPosition)) {
      return;
    }
    const gl = this.gl_;

    this.mesh.program.use();
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);
    this.setUniforms_(gl, sunPosition);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    if (this.canStreamMap_) {
      this.bindStreamedMap_(gl);
    }
    if (this.bumpTexture_) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.bumpTexture_);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.mesh.material.map);
    gl.bindVertexArray(this.mesh.geometry.vao);
    gl.drawElements(gl.TRIANGLES, this.mesh.geometry.indexLength, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  /** Rings and air: see-through, so drawn once every solid body of the scene is there to show behind them. */
  drawTranslucent(_sunPosition: vec3, _tgtBuffer: WebGLFramebuffer | null = null): void {
    // Most bodies have none.
  }

  /** False when three.js is off or not ready for this body yet. */
  protected drawWithThree_(sunPosition: vec3): boolean {
    const scenery = getSceneryLayer();
    const { sceneryShape: shape } = this.mesh.geometry;

    if (!scenery || !shape || !this.modelViewMatrix_) {
      return false;
    }

    const part = this.sceneryPart_(shape, sunPosition);

    return bodyGroundOf(this.getName())?.(part, scenery) || scenery.add(part);
  }

  /** What three.js needs for this body besides its map and relief. Plain types: this class is part of the public plugin API. */
  protected sceneryExtras_(): {
    /** Shader to use in place of the one for the ground of a body */
    kind?: string;
    rings?: readonly (readonly [number, number, number])[];
    values?: Record<string, number | number[]>;
    pictures?: Record<string, { source: WebGLTexture | null }>;
  } {
    return {};
  }

  private sceneryPart_(shape: SceneryShape, sunPosition: vec3): SceneryPart {
    const extras = this.sceneryExtras_();
    const place = bodyPlace(this.modelViewMatrix_, this.worldOffset, sunPosition);
    const pictures: Record<string, SceneryPicture> = { map: { source: this.mesh.material.map } };
    const hasRelief = this.getBumpTexturePath_() !== null;

    Object.assign(place.values, { tint: this.tintColor });
    if (hasRelief) {
      pictures.relief = { source: this.bumpTexture_ };
      Object.assign(place.values, { reliefScale: this.reliefScale_, radius: this.RADIUS });
    }
    if (this.canStreamMap_) {
      const { color, slopes } = this.currentTiles_(this.gl_);

      pictures.mapTiles = { source: color.images, isLayers: true };
      pictures.mapTable = { source: color.table };
      place.values.mapGutter = color.gutter;
      if (this.hasSlopeMap_) {
        pictures.slopeTiles = { source: slopes.images, isLayers: true };
        pictures.slopeTable = { source: slopes.table };
        Object.assign(place.values, { slopeGutter: slopes.gutter, slopeLayer: slopes.layersUp });
      }
    }
    const relief = this.hasSlopeMap_ ? 'slopes' : 'heights';
    const tiles = this.isStreamedMapGray_ ? 'gray' : 'color';

    return {
      owner: this,
      kind: extras.kind ?? 'body',
      options: { finish: this.surfaceFinish_, relief: hasRelief ? relief : 'none', tiles: this.canStreamMap_ ? tiles : 'none', rings: extras.rings },
      shape,
      ...place,
      values: { ...place.values, ...extras.values },
      pictures: { ...pictures, ...extras.pictures },
    };
  }

  private get reliefScale_(): number {
    return this.bumpTexture_ ? this.reliefHeightKm_ * (settingsManager.terrainReliefExaggeration ?? 2.5) : 0;
  }

  /** The tiles to draw now, after asking for the ones that this view needs. */
  private currentTiles_(gl: WebGL2RenderingContext): { color: TileTextures; slopes: TileTextures & { readonly layersUp: number } } {
    if (this.streamedMapHook_ !== streamedMapSource.hook) {
      this.streamedMapHook_ = streamedMapSource.hook;
      this.streamedMap_ = this.streamedMapHook_?.(gl, this.getName()) ?? null;
    }
    // A second pane shows what is loaded: two views asking in turn would cancel each other's downloads.
    if (this.streamedMap_ && !ServiceLocator.getViewportManager()?.isSecondaryRenderPass()) {
      this.streamedMap_.update({
        projectionCameraMatrix: ServiceLocator.getRenderer().projectionCameraMatrix,
        modelViewMatrix: this.modelViewMatrix_,
        worldOffset: this.worldOffset,
      });
    }
    this.emptyTiles_ ??= createEmptyTiles(gl);

    return { color: this.streamedMap_?.color ?? this.emptyTiles_, slopes: this.streamedMap_?.slopes ?? { ...this.emptyTiles_, layersUp: 0 } };
  }

  private bindStreamedMap_(gl: WebGL2RenderingContext): void {
    const { uniforms } = this.mesh.material;
    const { color, slopes } = this.currentTiles_(gl);

    this.bindTiles_(gl, color, 3);
    gl.uniform1i(uniforms.uMapTiles, 3);
    gl.uniform1i(uniforms.uMapTable, 4);
    gl.uniform1f(uniforms.uMapGutter, color.gutter);
    if (this.hasSlopeMap_) {
      this.bindTiles_(gl, slopes, 5);
      gl.uniform1i(uniforms.uSlopeTiles, 5);
      gl.uniform1i(uniforms.uSlopeTable, 6);
      gl.uniform1f(uniforms.uSlopeGutter, slopes.gutter);
      gl.uniform1f(uniforms.uSlopeLayer, slopes.layersUp);
    }
  }

  /** Tiles go to the given texture unit, their table to the next. */
  private bindTiles_(gl: WebGL2RenderingContext, tiles: TileTextures, unit: number): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tiles.images);
    gl.activeTexture(gl.TEXTURE0 + unit + 1);
    gl.bindTexture(gl.TEXTURE_2D, tiles.table);
  }

  /** What `drawOcclusion` draws, for three.js. False when three.js cannot show it. */
  addOccluder(occluders: SunOccluder[]): boolean {
    if (!this.isLoaded_) {
      return true;
    }
    const shape = this.mesh.geometry.sceneryShape;

    if (!shape) {
      return false;
    }
    occluders.push({ shape: { ...shape, stride: 8 }, matrix: occluderMatrix(this.modelViewMatrix_, this.worldOffset) });

    return true;
  }

  drawOcclusion(pMatrix: mat4, camMatrix: mat4, occlusionPrgm: OcclusionProgram, tgtBuffer: WebGLFramebuffer): void {
    if (!this.isLoaded_) {
      return;
    }
    if (settingsManager.isDisableGodrays) {
      return;
    }

    const gl = this.gl_;
    // Change to the earth shader

    gl.useProgram(occlusionPrgm.program);
    // Change to the main drawing buffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgtBuffer);

    gl.depthMask(true);

    occlusionPrgm.attrSetup(this.mesh.geometry.getCombinedBuffer());

    // Set the uniforms
    occlusionPrgm.uniformSetup(this.modelViewMatrix_, pMatrix, camMatrix, this.worldOffset);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.mesh.geometry.getIndex());
    gl.drawElements(gl.TRIANGLES, this.mesh.geometry.indexLength, gl.UNSIGNED_SHORT, 0);
  }

  protected setUniforms_(gl: WebGL2RenderingContext, sunPosition: vec3) {
    gl.uniformMatrix3fv(this.mesh.material.uniforms.normalMatrix, false, this.normalMatrix_);
    gl.uniformMatrix4fv(this.mesh.material.uniforms.modelViewMatrix, false, this.modelViewMatrix_);
    gl.uniformMatrix4fv(this.mesh.material.uniforms.projectionMatrix, false, ServiceLocator.getRenderer().projectionCameraMatrix);
    gl.uniform3fv(this.mesh.material.uniforms.sunPos, vec3.fromValues(sunPosition[0] * 100, sunPosition[1] * 100, sunPosition[2] * 100));
    gl.uniform3fv(this.mesh.material.uniforms.worldOffset, this.worldOffset);
    gl.uniform1f(this.mesh.material.uniforms.drawPosition, Math.sqrt(this.position[0] ** 2 + this.position[1] ** 2 + this.position[2] ** 2));
    gl.uniform1i(this.mesh.material.uniforms.sampler, 0);
    gl.uniform3fv(this.mesh.material.uniforms.cameraPosition, ServiceLocator.getMainCamera().getForwardVector());
    gl.uniform1f(this.mesh.material.uniforms.logDepthBufFC, DepthManager.getConfig().logDepthBufFC);
    gl.uniform3fv(this.mesh.material.uniforms.tintColor, this.tintColor);
    if (this.mesh.material.uniforms.uReliefScale) {
      gl.uniform1i(this.mesh.material.uniforms.bumpMap, 1);
      gl.uniform1f(this.mesh.material.uniforms.uReliefScale, this.reliefScale_);
      if (!this.hasSlopeMap_) {
        gl.uniform1f(this.mesh.material.uniforms.uBodyRadius, this.RADIUS);
      }
    }
  }

  /** Place and attitude of this frame, for what is drawn around the body. Null before the first update. */
  get worldMatrix(): mat4 | null {
    return this.modelViewMatrix_;
  }

  /** Shift that keeps a selected satellite in the middle of the view. What is drawn around the body needs it too. */
  get worldOffset(): [number, number, number] {
    return [-this.relativeSatPos.x, -this.relativeSatPos.y, -this.relativeSatPos.z];
  }

  update(simTime: Date) {
    if (!this.isLoaded_) {
      return;
    }
    this.updatePosition(simTime);
    this.updateOrbitPathForProximity_();
    this.modelViewMatrix_ = mat4.clone(this.mesh.geometry.localMvMatrix);
    if (!Scene.getInstance().isCenteredOn(this.getName())) {
      const worldShift = Scene.getInstance().worldShift;

      /*
       * Sum in JS doubles, then translate once. Translating by the absolute position and
       * then by the (nearly opposite) world shift is the same arithmetic, but it pushes
       * ~2.5e8 km through a float32 matrix first and only resolves the result to ~30 km -
       * enough to visibly separate a planet from anything drawn against its true position,
       * such as its moons' orbit rings.
       */
      mat4.translate(
        this.modelViewMatrix_,
        this.modelViewMatrix_,
        vec3.fromValues(this.position[0] + worldShift[0], this.position[1] + worldShift[1], this.position[2] + worldShift[2])
      );
    }
    mat4.rotateX(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[0]);
    mat4.rotateY(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[1]);
    mat4.rotateZ(this.modelViewMatrix_, this.modelViewMatrix_, this.rotation[2]);
    mat3.normalFromMat4(this.normalMatrix_, this.modelViewMatrix_);

    this.calculateRelativeSatPos();

    const positionData = ServiceLocator.getDotsManager().positionData;

    if (positionData && this.planetObject?.id) {
      positionData[Number(this.planetObject.id) * 3] = this.position[0];
      positionData[Number(this.planetObject.id) * 3 + 1] = this.position[1];
      positionData[Number(this.planetObject.id) * 3 + 2] = this.position[2];
    }
  }

  /** Last dot visibility written to the GPU buffers, so the writes only happen on a change. */
  protected isDotVisible_: boolean | null = null;
  /** Pickability upload the last write went out against; a newer one means it was clobbered. */
  protected lastPickableGeneration_ = -1;

  /**
   * Minimum on-screen separation from the parent body, in radians, for this body's dot to
   * be shown.
   *
   * Zoomed far enough out the moons collapse onto the planet's own pixel, where their dots
   * are both useless and in the way - clicking Jupiter would hit whichever dot happens to be
   * on top. Below this the dot is hidden AND unpickable.
   */
  protected static readonly DOT_MIN_SEPARATION_RAD_ = 0.02;

  /**
   * The dot stands in for the body only in the range where it is the better marker, and is
   * hidden (and made unpickable) at both ends of that range. Only meaningful for a body
   * drawn as a mesh beside its parent - the catalog moons and Charon, i.e. anything with a
   * `parentBody`/`semiMajorAxisKm` pair. A lone center body's dot is already handled by
   * `DotsManager.hiddenCenterBodySlot_`.
   *
   * Far end: zoomed out the moons collapse onto the planet's own pixel, where their dots are
   * in the way - clicking the planet would select whichever dot won the depth test. Hiding
   * is not enough on its own, because a size-0 dot still owns its pick square; only
   * `a_pickable` clears it.
   *
   * Near end: the dot buffer is a Float32Array of absolute coordinates, and out at Saturn
   * that resolves to no better than ~100 km, which visibly swims against the body it is
   * marking. The mesh is placed in doubles and is already several pixels wide by then, so
   * the dot has nothing left to contribute.
   *
   * The state is reasserted whenever the color scheme re-uploads the pickability buffer.
   * That upload rebuilds every dot from the scheme, which hands all planet dots
   * `Pickable.Yes` unconditionally, so a moon that had gone unpickable silently became
   * clickable again while its dot stayed hidden - you would aim at Jupiter, hit Io, and have
   * nothing on screen explaining why. Comparing the generation costs an integer per body per
   * frame and issues no GPU work unless something actually clobbered the byte.
   */
  protected updateDotVisibility_(): void {
    const planetObject = this.planetObject;
    const parent = this.parentBody ? (ServiceLocator.getScene()?.getBodyById(this.parentBody) as CelestialBody | null) : null;

    // The render loop reaches here before every singleton registers; guard each lookup.
    const camera = ServiceLocator.getMainCamera();

    if (!planetObject || !parent || typeof this.semiMajorAxisKm !== 'number' || !camera) {
      return;
    }

    const cameraDistanceToParent = Math.max(camera.getDistFromEntity(vec3.fromValues(parent.position[0], parent.position[1], parent.position[2])), 1);
    // Small-angle separation between this body's orbit and its parent, as the camera sees it.
    const separationRad = this.semiMajorAxisKm / cameraDistanceToParent;
    const cameraDistanceToBody = Math.max(camera.getDistFromEntity(vec3.fromValues(this.position[0], this.position[1], this.position[2])), 1);
    const nearLimitKm = this.RADIUS * DOT_HIDE_BODY_RADII;
    /*
     * Hysteresis on the near limit: the camera-to-body distance swings by the orbit
     * diameter as the body goes round, so a bare threshold would flicker the dot on and
     * off once per orbit for any view parked near it.
     */
    const nearLimitWithHysteresisKm = this.isDotVisible_ === false ? nearLimitKm * 1.25 : nearLimitKm;
    const isVisible = separationRad >= CelestialBody.DOT_MIN_SEPARATION_RAD_ && cameraDistanceToBody > nearLimitWithHysteresisKm;
    // Undefined until the color scheme registers itself, which is later than the first frames.
    const pickableGeneration = ServiceLocator.getColorSchemeManager()?.pickableUploadGeneration ?? -1;

    if (isVisible === this.isDotVisible_ && pickableGeneration === this.lastPickableGeneration_) {
      return;
    }

    this.isDotVisible_ = isVisible;
    this.lastPickableGeneration_ = pickableGeneration;

    const gl = this.gl_;

    planetObject.setHoverDotSize(gl, isVisible ? 1 : 0);
    planetObject.setPickable(gl, isVisible);
  }

  /** Built when the mesh is made, not with the object: what it holds can depend on what a subclass sets in its constructor. */
  protected get shaders() {
    return {
      frag: glsl`
      uniform sampler2D sampler;
      uniform vec3 sunPos;
      uniform vec3 tintColor;
      uniform sampler2D bumpMap;
      // Height (scene km) of a bump value of 1.0 with exaggeration, or only the exaggeration for slopes; 0 = no relief.
      uniform float uReliefScale;
      ${this.hasSlopeMap_ ? 'in vec3 v_pole;' : 'uniform float uBodyRadius;'}
      in vec2 v_texcoord;
      in vec3 v_normal;
      in vec3 vVertToCamera;
      out vec4 fragColor;

      ${this.hasSlopeMap_ ? '' : RELIEF_NORMAL_GLSL}

      ${this.surfaceGlsl_}

      ${this.colorGlsl_}

      ${this.slopeGlsl_}

      void main(void) {
        vec3 fragToCamera = normalize(vVertToCamera);
        if (dot(fragToCamera, v_normal) < 0.0) {
          discard;
        }
        vec3 lightDirection = sunPos - vec3(0.0,0.0,0.0);
        lightDirection = normalize(lightDirection);
        float lightFromBody = max(dot(v_normal, lightDirection), 0.0) * 1.0;

        if (uReliefScale > 0.0) {
          ${
            this.hasSlopeMap_
              ? `
          vec3 smoothN = normalize(v_normal);
          vec3 east = normalize(cross(v_pole, smoothN) + vec3(1.0e-9));
          vec2 slope = surfaceSlope(v_texcoord) * uReliefScale;
          vec3 reliefN = normalize(smoothN - slope.x * east - slope.y * cross(smoothN, east));`
              : `
          // Bump maps may be non-power-of-two (no mipmaps), so fade relief out
          // as the map is minified instead of letting point samples shimmer.
          vec2 bumpSize = vec2(textureSize(bumpMap, 0));
          float texelsPerPixel = max(fwidth(v_texcoord.x) * bumpSize.x, fwidth(v_texcoord.y) * bumpSize.y);
          float reliefFade = 1.0 - smoothstep(2.0, 6.0, texelsPerPixel);
          // Sphere point rebuilt from the unit normal, not vViewPos: bodies sit far from
          // the origin, where float32 positions step in ~0.03 km and their screen
          // derivatives turn into row-aligned stripes at close zoom.
          vec3 smoothN = normalize(v_normal);
          vec3 reliefN = reliefNormal(smoothN, smoothN * uBodyRadius, v_texcoord, bumpMap, uReliefScale * reliefFade);`
          }
          // Smooth normal still owns the terminator so relief cannot light the night side.
          lightFromBody = max(dot(reliefN, lightDirection), 0.0) * smoothstep(0.0, 0.05, lightFromBody);
        }
        vec3 litTexColor = surfaceColor(v_texcoord) * tintColor * (vec3(0.0025, 0.0025, 0.0025) + lightFromBody);
        fragColor = vec4(finishSurface(litTexColor, normalize(v_normal), fragToCamera, lightDirection), 1.0);
        ${DepthManager.getLogDepthFragCode()}
      }
    `,
      vert: glsl`
      uniform float drawPosition;
      out vec2 v_texcoord;
      out vec3 v_normal;
      out vec3 vVertToCamera;
      ${this.hasSlopeMap_ ? 'out vec3 v_pole;' : ''}
      void main(void) {
        vec4 worldPosition = modelViewMatrix * vec4(position, 1.0);
        worldPosition.xyz += worldOffset;
        vVertToCamera = normalize(vec3(cameraPosition) - worldPosition.xyz);
        v_texcoord = uv;
        v_normal = normalMatrix * normal;
        ${this.hasSlopeMap_ ? 'v_pole = normalMatrix * vec3(0.0, 0.0, 1.0);' : ''}
        gl_Position = projectionMatrix * worldPosition;
        ${DepthManager.getLogDepthVertCode()}
      }
    `,
    };
  }

  /**
   * Camera distance, in body radii, at which this body's own orbit path is fully faded out
   * and fully faded in.
   *
   * An orbit path is enormous compared to the body on it - Mars's is a 2.3e8 km circle - so
   * from close up it stops reading as an orbit and becomes a straight line drawn across the
   * planet you are looking at. Expressed in radii so the same numbers work for a 3389 km
   * planet and an 11 km moon: both start fading when they are about 5 deg wide on screen.
   */
  protected static readonly ORBIT_PATH_FADE_OUT_RADII_ = 50;
  protected static readonly ORBIT_PATH_FADE_IN_RADII_ = 200;

  /** False for bodies whose own path is meaningless from their surface (planets, seen from themselves). */
  protected get isOrbitPathDrawnAsCenterBody_(): boolean {
    return false;
  }

  /** How opaque this body's orbit path should be right now, 0-1, based on camera proximity. */
  protected orbitPathProximityOpacity_(): number {
    const distanceKm = ServiceLocator.getMainCamera().getDistFromEntity(vec3.fromValues(this.position[0], this.position[1], this.position[2]));
    const radii = distanceKm / Math.max(this.RADIUS, 1);
    const span = CelestialBody.ORBIT_PATH_FADE_IN_RADII_ - CelestialBody.ORBIT_PATH_FADE_OUT_RADII_;

    return Math.min(Math.max((radii - CelestialBody.ORBIT_PATH_FADE_OUT_RADII_) / span, 0), 1);
  }

  /**
   * Keep the orbit path in step with the camera: faded by proximity, dropped entirely once
   * it reaches zero, and brought back when the camera pulls away again.
   */
  protected updateOrbitPathForProximity_(): void {
    if (!this.isDrawOrbitPath) {
      return;
    }

    const opacity = this.orbitPathProximityOpacity_();

    if (opacity <= 0) {
      this.suspendFullOrbitPath_();

      return;
    }

    if (settingsManager.centerBody !== this.getName() || this.isOrbitPathDrawnAsCenterBody_) {
      this.drawFullOrbitPath();
    } else if (this.fullOrbitPath?.isGarbage) {
      this.fullOrbitPath.isGarbage = false;
      ServiceLocator.getLineManager().add(this.fullOrbitPath);
    }

    if (this.fullOrbitPath) {
      this.fullOrbitPath.opacity = opacity;
    }
  }

  /**
   * Stop drawing the path without clearing {@link isDrawOrbitPath}, so it returns on its
   * own once the camera backs off. {@link hideFullOrbitPath} is the deliberate, sticky
   * version used when the user leaves this body's system entirely.
   */
  protected suspendFullOrbitPath_(): void {
    if (!this.fullOrbitPath || this.fullOrbitPath.isGarbage) {
      return;
    }

    this.fullOrbitPath.isGarbage = true;
    ServiceLocator.getLineManager().removeLine(this.fullOrbitPath);
  }

  drawFullOrbitPath(): void {
    if (this.fullOrbitPath?.isGarbage === false) {
      return;
    }

    const lineManager = ServiceLocator.getLineManager();

    if (this.fullOrbitPath) {
      this.fullOrbitPath.isGarbage = false;
      lineManager.add(this.fullOrbitPath);

      return;
    }

    const simulationTimeObj = ServiceLocator.getTimeManager().simulationTimeObj;
    const now = (simulationTimeObj.getTime() / 1000) as Seconds; // convert ms to s
    const timeslice = this.orbitalPeriod / this.orbitPathSegments_;
    const orbitPositions: [number, number, number][] = [];

    this.fillOrbitSamples_(now, timeslice);

    for (let i = 0; i < this.orbitPathSegments_; i++) {
      // Outside the ephemeris there is nothing to draw.
      if (!this.svCache[i]) {
        continue;
      }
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

  /** One revolution of heliocentric positions from `now`, kept for as long as the page is open. */
  private fillOrbitSamples_(now: number, timeslice: number): void {
    if (this.svCache.length > 0) {
      return;
    }
    const positionAt = (time: Date) => this.getTeme(time, SolarBody.Sun)?.position;

    // getJ2000 returns a position up to ten minutes old, and one stale anchor bends the curve around it.
    this.lastJ2000 = null;
    const samples = sampleOrbitPath(positionAt, now, timeslice, this.orbitPathSegments_);

    if (samples) {
      this.svCache = samples.map(([x, y, z]) => ({ x: x as Kilometers, y: y as Kilometers, z: z as Kilometers }));

      return;
    }
    for (let i = 0; i < this.orbitPathSegments_; i++) {
      this.svCache[i] = positionAt(new Date((now + i * timeslice) * 1000));
    }
  }

  /**
   * Stops drawing this body's heliocentric orbit path and drops its line, leaving
   * every other line alone (unlike `LineManager.clear()`). The Earth-centered path
   * is untouched: it is drawn on its own by the Draw Lines menu and stays valid
   * with an Earth-centered camera.
   */
  hideFullOrbitPath(): void {
    this.isDrawOrbitPath = false;

    if (!this.fullOrbitPath) {
      return;
    }

    this.fullOrbitPath.isGarbage = true;
    // Pull it out of the manager now instead of waiting for the draw-loop prune:
    // drawFullOrbitPath re-adds this same instance later, so a line left in the
    // array would be queued (and drawn) twice.
    ServiceLocator.getLineManager().removeLine(this.fullOrbitPath);
  }

  drawFullOrbitPathRelativeToEarth(): void {
    const now = (ServiceLocator.getTimeManager().simulationTimeObj.getTime() / 1000) as Seconds; // convert ms to s
    const lineManager = ServiceLocator.getLineManager();
    const timeslice = this.orbitalPeriod / this.orbitPathSegments_;
    const orbitPositions: [number, number, number][] = [];

    for (let i = 0; i < this.orbitPathSegments_; i++) {
      const t = now + i * timeslice;
      const sv = this.getTeme(new Date(t * 1000)).position; // convert s to ms

      if (settingsManager.centerBody === SolarBody.Sun) {
        const sunPos = ServiceLocator.getScene().sun.position;

        sv.x = (sv.x + sunPos[0]) as Kilometers;
        sv.y = (sv.y + sunPos[1]) as Kilometers;
        sv.z = (sv.z + sunPos[2]) as Kilometers;
      } else if (settingsManager.centerBody !== SolarBody.Earth) {
        const centerBodyPlanet = ServiceLocator.getScene().getBodyById(settingsManager.centerBody);

        sv.x = (sv.x + (centerBodyPlanet?.position[0] ?? 0)) as Kilometers;
        sv.y = (sv.y + (centerBodyPlanet?.position[1] ?? 0)) as Kilometers;
        sv.z = (sv.z + (centerBodyPlanet?.position[2] ?? 0)) as Kilometers;
      }

      orbitPositions.push([sv.x as number, sv.y as number, sv.z as number]);
    }

    if (this.fullOrbitPathEarthCentered) {
      this.fullOrbitPathEarthCentered.isGarbage = true;
    }
    this.fullOrbitPathEarthCentered = lineManager.createOrbitPath(orbitPositions, this.color, SolarBody.Earth);
  }

  protected calculateRelativeSatPos() {
    const selectedSatPos = (FocusTarget.getInstance().getPrimaryObject() as Satellite | null)?.position;

    this.relativeSatPos = { x: 0 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers };

    if (selectedSatPos) {
      this.relativeSatPos = SatMath.getPositionFromCenterBody(selectedSatPos, this);
    }
  }
}
