import type { Disposable } from '@app/engine/core/disposable';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody, ToastMsgType } from '@app/engine/core/interfaces';
import { t7e } from '@app/engine/locales/keys';
import { RADIUS_OF_EARTH, RADIUS_OF_SUN } from '@app/engine/utils/constants';
import { Milliseconds } from '@ootk/src/main';
import type { mat4 } from 'gl-matrix';
import { Camera } from '../camera/camera';
import type { FlightObstacle } from '../camera/camera-transition';
import { CameraType } from '../camera/camera-type';
import { Engine } from '../engine';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { createRegisteredBodies, RegisteredBodyKind, registeredDustField, SolarSystemDustField } from '../rendering/draw-manager/celestial-bodies/body-registry';
import { CelestialBody } from '../rendering/draw-manager/celestial-bodies/celestial-body';
import { Ceres } from '../rendering/draw-manager/celestial-bodies/ceres';
import { Charon } from '../rendering/draw-manager/celestial-bodies/charon';
import { DeepSpaceSatellite } from '../rendering/draw-manager/celestial-bodies/deep-space-satellite';
import { createDeepSpaceSatellites, loadDeepSpaceSatelliteData } from '../rendering/draw-manager/celestial-bodies/deep-space-satellite-catalog';
import { DwarfPlanet } from '../rendering/draw-manager/celestial-bodies/dwarf-planet';
import { Eris } from '../rendering/draw-manager/celestial-bodies/eris';
import { Gonggong } from '../rendering/draw-manager/celestial-bodies/gonggong';
import { Haumea } from '../rendering/draw-manager/celestial-bodies/haumea';
import { Jupiter } from '../rendering/draw-manager/celestial-bodies/jupiter';
import { Makemake } from '../rendering/draw-manager/celestial-bodies/makemake';
import { Mars } from '../rendering/draw-manager/celestial-bodies/mars';
import { Mercury } from '../rendering/draw-manager/celestial-bodies/mercury';
import { Moon } from '../rendering/draw-manager/celestial-bodies/moon';
import { Neptune } from '../rendering/draw-manager/celestial-bodies/neptune';
import { Orcus } from '../rendering/draw-manager/celestial-bodies/orcus';
import { parentPlanetOf, systemCompanionsOf } from '../rendering/draw-manager/celestial-bodies/planet-moon-systems';
import { Pluto } from '../rendering/draw-manager/celestial-bodies/pluto';
import { Quaoar } from '../rendering/draw-manager/celestial-bodies/quaoar';
import { Saturn } from '../rendering/draw-manager/celestial-bodies/saturn';
import { Sedna } from '../rendering/draw-manager/celestial-bodies/sedna';
import { Uranus } from '../rendering/draw-manager/celestial-bodies/uranus';
import { Venus } from '../rendering/draw-manager/celestial-bodies/venus';
import { ConeMeshFactory } from '../rendering/draw-manager/cone-mesh-factory';
import { CountryLabelManager } from '../rendering/draw-manager/country-label-manager';
import { Box } from '../rendering/draw-manager/cube';
import { Earth } from '../rendering/draw-manager/earth';
import { AtmosphereSettings } from '../rendering/draw-manager/earth-quality-enums';
import { Ellipsoid } from '../rendering/draw-manager/ellipsoid';
import { FrustumMeshFactory } from '../rendering/draw-manager/frustum-mesh-factory';
import { Godrays } from '../rendering/draw-manager/godrays';
import { PoliticalMap } from '../rendering/draw-manager/political-map';
import { SensorFovMeshFactory } from '../rendering/draw-manager/sensor-fov-mesh-factory';
import { SkyBoxSphere } from '../rendering/draw-manager/skybox-sphere';
import type { SunOccluder } from '../rendering/draw-manager/sun';
import { Sun } from '../rendering/draw-manager/sun';
import { SwathMeshFactory } from '../rendering/draw-manager/swath-mesh-factory';
import { WorldMarkers } from '../rendering/draw-manager/world-markers';
import { jitterMatrix, type SceneryFrame } from '../rendering/scenery-reprojection';
import { SceneryTarget, SceneryTargetHook } from '../rendering/scenery-target';
import { getDotLayer } from '../rendering/three/dots';
import type { ThreeView } from '../rendering/three/three-host';
import { WebGLRenderer } from '../rendering/webgl-renderer';
import { errorManagerInstance } from '../utils/errorManager';
import { FrameProfiler, GpuStage } from '../utils/frame-profiler';
import { ServiceLocator } from './service-locator';
export interface SceneParams {
  gl: WebGL2RenderingContext;
  background?: WebGLTexture;
}

const BODY_BUCKETS_ = new Map<SolarBody, 'planets' | 'dwarfPlanets' | 'asteroids'>([
  [SolarBody.Mercury, 'planets'],
  [SolarBody.Venus, 'planets'],
  [SolarBody.Mars, 'planets'],
  [SolarBody.Jupiter, 'planets'],
  [SolarBody.Saturn, 'planets'],
  [SolarBody.Uranus, 'planets'],
  [SolarBody.Neptune, 'planets'],
  [SolarBody.Pluto, 'dwarfPlanets'],
  [SolarBody.Makemake, 'dwarfPlanets'],
  [SolarBody.Ceres, 'dwarfPlanets'],
  [SolarBody.Haumea, 'dwarfPlanets'],
  [SolarBody.Eris, 'dwarfPlanets'],
  [SolarBody.Sedna, 'dwarfPlanets'],
  [SolarBody.Quaoar, 'dwarfPlanets'],
  [SolarBody.Orcus, 'dwarfPlanets'],
  [SolarBody.Gonggong, 'dwarfPlanets'],
  [SolarBody.Charon, 'dwarfPlanets'],
  [SolarBody.Vesta, 'asteroids'],
  [SolarBody.Pallas, 'asteroids'],
  [SolarBody.Juno, 'asteroids'],
  [SolarBody.Hygiea, 'asteroids'],
]);

export class Scene {
  private static instance_: Scene;
  private gl_: WebGL2RenderingContext;
  background: WebGLTexture | null = null;
  skybox: SkyBoxSphere;
  isScene = true;
  earth: Earth;
  planets: {
    [SolarBody.Mars]: Mars;
    [SolarBody.Mercury]: Mercury;
    [SolarBody.Venus]: Venus;
    [SolarBody.Jupiter]: Jupiter;
    [SolarBody.Saturn]: CelestialBody;
    [SolarBody.Uranus]: CelestialBody;
    [SolarBody.Neptune]: CelestialBody;
  };
  /**
   * Earth's Moon plus every moon of another planet. Only the Moon is guaranteed present -
   * the rest come from {@link createPlanetMoons}, which owns the roster.
   */
  moons: { [SolarBody.Moon]: Moon } & Partial<Record<SolarBody, CelestialBody>>;
  dwarfPlanets: {
    [SolarBody.Makemake]?: DwarfPlanet;
    [SolarBody.Pluto]?: DwarfPlanet;
    [SolarBody.Eris]?: DwarfPlanet;
    [SolarBody.Haumea]?: DwarfPlanet;
    [SolarBody.Ceres]?: DwarfPlanet;
    [SolarBody.Sedna]?: DwarfPlanet;
    [SolarBody.Quaoar]?: DwarfPlanet;
    [SolarBody.Orcus]?: DwarfPlanet;
    [SolarBody.Gonggong]?: DwarfPlanet;
    [SolarBody.Charon]?: DwarfPlanet;
  };
  /**
   * Main-belt asteroids rendered as real bodies, with Horizons ephemerides and measured
   * shapes, unlike the procedural cloud in {@link asteroidBelt}. Contributed content - empty
   * in a build that ships none.
   */
  asteroids: Partial<Record<SolarBody, CelestialBody>>;
  deepSpaceSatellites: Record<string, DeepSpaceSatellite>;
  /**
   * The procedural main belt, Hilda group and Jupiter Trojan swarms.
   *
   * Null in a build that ships no dust field, so every use site has to check. That is the
   * point: the belt is contributed content and the scene has to render correctly without it.
   */
  asteroidBelt: SolarSystemDustField | null;
  sun: Sun;
  godrays: Godrays;
  worldMarkers: WorldMarkers;
  /** Country name labels for the political map (borders live in Earth's political texture). */
  countryLabels: CountryLabelManager;
  sensorFovFactory: SensorFovMeshFactory;
  coneFactory: ConeMeshFactory;
  frustumFactory: FrustumMeshFactory;
  swathFactory: SwathMeshFactory;
  /** The pizza box shaped search around a satellite. */
  searchBox: Box;
  frameBuffers = {
    gpuPicking: null as unknown as WebGLFramebuffer,
    godrays: null as unknown as WebGLFramebuffer,
  };
  /**
   * Optional off-screen scenery target (see scenery-target.ts). While the hook is set and enabled,
   * the background, atmosphere and aurora render into a floating-point target that is resolved to the
   * canvas before the dots, labels, orbits and lines. Null (the default) leaves the frame untouched.
   */
  sceneryTargetHook: SceneryTargetHook | null = null;
  sceneryTarget: SceneryTarget | null = null;
  private isSceneryTargetActive_ = false;
  /** The selected satellite's model belongs to the scenery this frame: averaged, exposed and blurred with it. */
  private isModelInScenery_ = false;
  /** The matrices to put back after the scenery was drawn with a sub-pixel offset. */
  private steadyMatrices_: { camera: Camera; projection: mat4; view: mat4 } | null = null;
  updateVisualsBasedOnPerformanceTime_ = 0;
  primaryCovBubble: Ellipsoid;
  secondaryCovBubble: Ellipsoid;
  worldShift = [0, 0, 0];

  /** worldShift before any override is applied; used to re-resolve worldShift per camera pass. */
  private worldShiftBase_: [number, number, number] = [0, 0, 0];
  /** The body a flight has just left, while this frame is still centered on it. */
  private heldBody_: string | null = null;
  private isHeldOnPreviousBody_ = false;

  /**
   * Scene-wide override for worldShift (e.g. offscreen captures that own the whole canvas).
   * Per-view overrides belong on Camera.worldShiftOverride instead.
   */
  worldShiftOverride: [number, number, number] | null = null;
  /**
   * Scene-wide override for gl.clearColor. Per-view overrides belong on
   * Camera.clearColorOverride instead.
   */
  clearColorOverride: [number, number, number, number] | null = null;

  static getInstance(): Scene {
    if (!Scene.instance_) {
      Scene.instance_ = new Scene();
    }

    return Scene.instance_;
  }

  private constructor() {
    //
  }

  init(params: SceneParams): void {
    this.gl_ = params.gl;
    this.wireSettingsListener_();
    this.background = params.background ?? null;

    this.skybox = new SkyBoxSphere();
    this.earth = new Earth();
    this.planets = {
      [SolarBody.Mars]: new Mars(),
      [SolarBody.Mercury]: new Mercury(),
      [SolarBody.Venus]: new Venus(),
      [SolarBody.Jupiter]: new Jupiter(),
      [SolarBody.Saturn]: new Saturn(),
      [SolarBody.Uranus]: new Uranus(),
      [SolarBody.Neptune]: new Neptune(),
    };
    this.dwarfPlanets = {
      [SolarBody.Makemake]: new Makemake(),
      [SolarBody.Pluto]: new Pluto(),
      [SolarBody.Ceres]: new Ceres(),
      [SolarBody.Haumea]: new Haumea(),
      [SolarBody.Eris]: new Eris(),
      [SolarBody.Sedna]: new Sedna(),
      [SolarBody.Quaoar]: new Quaoar(),
      [SolarBody.Orcus]: new Orcus(),
      [SolarBody.Gonggong]: new Gonggong(),
      [SolarBody.Charon]: new Charon(),
    };
    /*
     * Earth's Moon is built here because it predates the planet-moon system and is not part
     * of it; every other moon, and every asteroid, is contributed content (see
     * `body-registry.ts`). Providers registered before the plugins loaded, so whatever this
     * build ships is already known.
     */
    this.moons = { [SolarBody.Moon]: new Moon() };
    Object.assign(this.moons, createRegisteredBodies(RegisteredBodyKind.Moon));
    this.asteroids = createRegisteredBodies(RegisteredBodyKind.Asteroid);
    this.deepSpaceSatellites = createDeepSpaceSatellites();
    this.asteroidBelt = registeredDustField();
    this.sun = new Sun();
    this.godrays = new Godrays();
    this.worldMarkers = new WorldMarkers();
    this.countryLabels = new CountryLabelManager();
    this.searchBox = new Box();
    this.searchBox.setColor([1, 0, 0, 0.3]);
    this.primaryCovBubble = new Ellipsoid([0, 0, 0]);
    this.secondaryCovBubble = new Ellipsoid([0, 0, 0]);
    this.sensorFovFactory = new SensorFovMeshFactory();
    this.coneFactory = new ConeMeshFactory();
    this.frustumFactory = new FrustumMeshFactory();
    this.swathFactory = new SwathMeshFactory();

    EventBus.getInstance().emit(EventBusEvent.SceneReady);
  }

  update(simulationTime: Date) {
    this.sun.updateEci();
    this.updateWorldShift(simulationTime);
    this.sun.update();
    this.earth.update();
    for (const planet of Object.values(this.planets)) {
      planet.update(simulationTime);
    }
    for (const moon of Object.values(this.moons)) {
      moon.update(simulationTime);
    }
    for (const dwarfPlanet of Object.values(this.dwarfPlanets)) {
      dwarfPlanet.update(simulationTime);
    }
    for (const asteroid of Object.values(this.asteroids)) {
      asteroid.update(simulationTime);
    }
    for (const deepSpaceSat of Object.values(this.deepSpaceSatellites)) {
      deepSpaceSat.update(simulationTime);
    }
    this.skybox.update();

    ServiceLocator.getLineManager().update();

    this.sensorFovFactory.updateAll();
    this.coneFactory.updateAll();
    this.frustumFactory.updateAll();
    this.swathFactory.updateAll();
  }

  updateWorldShift(simulationTime?: Date) {
    /*
     * The shift is computed before every body updates, so without this the center body's
     * position is a frame stale while the bodies drawn against the shift use the fresh
     * one. That difference is normally invisible, but a body's position is only
     * recomputed every 1000 ms of sim time - so the stale frame is a full 1000 ms of
     * planetary motion, which for Mars is ~24,000 km. Anything rendered relative to Mars
     * (its moons, their orbit rings and dots) jumped by that much for one frame, once a
     * second. Refreshing the center body first costs nothing: the same cache that caused
     * the problem makes the body's own update later in the frame a no-op.
     */
    if (simulationTime) {
      const centerBodyEntity = this.getBodyById(settingsManager.centerBody);

      if (centerBodyEntity instanceof CelestialBody) {
        centerBodyEntity.updatePosition(simulationTime);
      }
    }

    this.updateWorldShiftBase_();
    this.followLeftBody_(simulationTime);
    this.applyWorldShiftForCamera(ServiceLocator.getMainCamera());
  }

  /** A flight starts from a body that keeps moving: Mars moves tens of km a second as seen from Earth. */
  private followLeftBody_(simulationTime?: Date): void {
    const transition = ServiceLocator.getMainCamera()?.transition;
    const left = transition?.leftBody ? this.getBodyById(transition.leftBody as SolarBody) : null;

    if (!left) {
      return;
    }
    if (simulationTime && left instanceof CelestialBody) {
      left.updatePosition(simulationTime);
    }
    transition.followLeftBody(this.eciOf_(transition.leftBody as SolarBody));
  }

  /** Position from the center of the Earth, km. The `position` of the Sun and the Earth is where they are drawn instead. */
  private eciOf_(body: SolarBody): ArrayLike<number> {
    if (body === SolarBody.Sun) {
      return [this.sun.eci.x, this.sun.eci.y, this.sun.eci.z];
    }

    return body === SolarBody.Earth ? [0, 0, 0] : (this.getBodyById(body)?.position ?? [0, 0, 0]);
  }

  /** The large bodies a flight from `left` to the center body could meet on its way: the Sun, and the planet of a moon. */
  getFlightObstacles(left: string): FlightObstacle[] {
    const ends = [left as SolarBody, settingsManager.centerBody];
    const planets = ends.map((body) => (body === SolarBody.Moon ? SolarBody.Earth : parentPlanetOf(body)));

    return [...new Set([SolarBody.Sun, ...planets])]
      .filter((body): body is SolarBody => body !== null && !ends.includes(body))
      .map((body) => ({ position: this.eciOf_(body), radius: this.radiusOf_(body) }));
  }

  private radiusOf_(body: SolarBody): number {
    if (body === SolarBody.Sun) {
      return RADIUS_OF_SUN;
    }
    if (body === SolarBody.Earth) {
      return RADIUS_OF_EARTH;
    }

    return (this.getBodyById(body) as CelestialBody | null)?.RADIUS ?? 0;
  }

  /**
   * Re-resolves the effective worldShift for the camera about to render.
   * Scene-wide overrides (offscreen captures) win, then the camera's own
   * override (2D modes), then the body a flight has just left (see
   * CameraTransition.heldWorldShift), then the computed base value.
   */
  applyWorldShiftForCamera(camera: Camera | null): void {
    const override = this.worldShiftOverride ?? camera?.worldShiftOverride ?? null;
    const held = override ? null : (camera?.transition?.heldWorldShift ?? null);

    this.isHeldOnPreviousBody_ = held !== null;
    this.heldBody_ = held && camera ? camera.transition.heldBody : null;
    this.worldShift = [...(override ?? held ?? this.worldShiftBase_)];
  }

  /**
   * Whether this frame is drawn with the body at the origin. False for the center body while a flight to it is still
   * near the body it left, so a body must ask this before it skips its own offset.
   */
  isCenteredOn(body: string): boolean {
    return settingsManager.centerBody === body && !this.isHeldOnPreviousBody_;
  }

  /** Whether this frame is drawn around the body a flight has just left. */
  get isHeldOnPreviousBody(): boolean {
    return this.isHeldOnPreviousBody_;
  }

  /** The spacecraft this frame is centered on, which is drawn as a model instead of a globe. */
  get centeredProbe(): DeepSpaceSatellite | null {
    return this.deepSpaceSatellites?.[this.heldBody_ ?? settingsManager.centerBody] ?? null;
  }

  /** The world shift that centers the scene on the center body, whatever a camera overrides it with. */
  get worldShiftBase(): readonly [number, number, number] {
    return this.worldShiftBase_;
  }

  /**
   * Sets the frame's base world shift (satellite tracking writes this every
   * frame) and immediately re-resolves the effective shift for the main
   * camera. Update-time consumers (mesh positions, Earth's model matrix) must
   * bake the SAME value that render passes later read, or panes desync.
   */
  setWorldShiftBase(base: [number, number, number]): void {
    this.worldShiftBase_ = base;
    this.applyWorldShiftForCamera(ServiceLocator.getMainCamera());
  }

  private updateWorldShiftBase_() {
    switch (settingsManager.centerBody) {
      case SolarBody.Sun:
        this.worldShiftBase_ = [this.sun.eci.x, this.sun.eci.y, this.sun.eci.z].map((coord: number) => -coord) as [number, number, number];
        break;
      case SolarBody.Earth:
        this.worldShiftBase_ = [0, 0, 0];
        break;
      default: {
        /*
         * Everything else - planets, dwarf planets, moons, deep-space probes - is just the
         * negated position of whatever getBodyById resolves. This used to be three
         * hand-maintained case lists, and a body missing from them fell through to
         * [0, 0, 0], which draws the entire scene hundreds of millions of kilometers
         * off-screen rather than failing in any way that points at the cause.
         */
        const centerBodyEntity = this.getBodyById(settingsManager.centerBody);

        this.worldShiftBase_ = centerBodyEntity ? ((centerBodyEntity.position as [number, number, number]).map((coord: number) => -coord) as [number, number, number]) : [0, 0, 0];
      }
    }

    // Satellite position is ALWAYS relative to Earth center and selecting a
    // satellite should have changed the centerBody to Earth already
    const primaryFocusId = FocusTarget.getInstance().primaryId;

    if (primaryFocusId !== -1) {
      // Use the RENDERED dot position (ground rotation applied), not the raw stored
      // positionData. For a low-altitude missile the two differ by the dots shader's
      // (currentGmst - cruncherGmst) rotation; centering on the raw value put the
      // selected object off-screen-center during boost and snapped it back once the
      // missile climbed past the ground-rotation radius. No-op above that radius, so
      // satellites are unaffected. This runs per frame and is the authoritative
      // world-shift for the selected object.
      const satelliteOffset = ServiceLocator.getDotsManager()
        .getRenderedPositionArray(primaryFocusId)
        .map((coord) => -coord);

      this.worldShiftBase_ = satelliteOffset as [number, number, number];
    }
  }

  /** Install (or clear) the scenery target hook. A new hook gets a fresh attempt at the target. */
  setSceneryTargetHook(hook: SceneryTargetHook | null): void {
    this.sceneryTargetHook = hook;
    this.sceneryTarget?.reset();
  }

  /** Multiplier the godrays composite applies to the Sun disc this frame (1 when the target is off). */
  get sunHdrBoost(): number {
    return this.isSceneryTargetActive_ ? (this.sceneryTargetHook?.getSettings().sunBoost ?? 1) : 1;
  }

  /** Size the scenery is drawn at: the scenery target's while it is active, else the canvas. */
  get scenerySize(): { width: number; height: number } {
    const plan = this.isSceneryTargetActive_ ? this.sceneryTarget?.plan : null;

    return plan ? { width: plan.width, height: plan.height } : { width: this.gl_.drawingBufferWidth, height: this.gl_.drawingBufferHeight };
  }

  /** Framebuffer the background and atmosphere draw into: the scenery target while it is active, else the canvas (null). */
  private sceneryFramebuffer_(): WebGLFramebuffer | null {
    return this.isSceneryTargetActive_ ? (this.sceneryTarget?.framebuffer ?? null) : null;
  }

  /**
   * Start the scenery target for this pass when a hook wants it and the mode supports it. Disabled for
   * multi-pane layouts (each pane would need its own scissored resolve), for the planetarium and
   * astronomy cameras (no Earth), and whenever a plugin owns the Earth draw (flat map, polar view).
   */
  private beginSceneryTarget_(camera: Camera): boolean {
    const hook = this.sceneryTargetHook;

    this.earth.isHdrSceneTarget = false;
    if (!hook || !hook.isEnabled()) {
      return false;
    }
    if (!this.isSceneryTargetSupported_(camera)) {
      return false;
    }

    this.sceneryTarget ??= new SceneryTarget(this.gl_);
    const clearColor = this.clearColorOverride ?? camera.clearColorOverride ?? [0, 0, 0, 1];

    if (!this.sceneryTarget.begin(hook, clearColor, ServiceLocator.getRenderer()?.isCapturing === true)) {
      this.gl_.bindFramebuffer(this.gl_.FRAMEBUFFER, null);

      return false;
    }
    this.earth.isHdrSceneTarget = true;

    return true;
  }

  /** True when the camera mode and layout can use the scenery target (no Earth-less cameras, no plugin-owned Earth, no multi-pane). */
  private isSceneryTargetSupported_(camera: Camera): boolean {
    if (camera.cameraType === CameraType.PLANETARIUM || camera.cameraType === CameraType.ASTRONOMY) {
      return false;
    }

    return !(EventBus.getInstance().methods.shouldSkipEarthDraw() || ServiceLocator.getViewportManager()?.isMultiViewActive());
  }

  /** Resolve the scenery target (bloom, roll-off, depth copy) to the canvas. No-op when it is not active. */
  private endSceneryTarget_(renderer: WebGLRenderer): void {
    if (!this.isSceneryTargetActive_) {
      return;
    }
    this.restoreSteadyMatrices_(renderer);
    const camera = ServiceLocator.getMainCamera();

    this.sceneryTarget?.setGround(camera.drawnGround);
    camera.drawnGround = null;
    this.isSceneryTargetActive_ = false;
    this.earth.isHdrSceneTarget = false;
    renderer.postProcessingManager.curBuffer = null;
    if (this.sceneryTarget && this.sceneryTargetHook) {
      const profiler = FrameProfiler.getInstance();

      profiler.beginGpu(GpuStage.sceneryResolve);
      this.sceneryTarget.resolve(this.sceneryTargetHook);
      profiler.endGpu(GpuStage.sceneryResolve);
    }
  }

  /** Offset the scenery by a fraction of a pixel when frames are averaged, and tell the target what moves how. */
  private prepareSceneryFrame_(renderer: WebGLRenderer, camera: Camera): void {
    // A frame that threw half way must not leave its offset behind for this one.
    this.restoreSteadyMatrices_(renderer);
    this.isModelInScenery_ = false;
    if (!this.isSceneryTargetActive_ || !this.sceneryTarget) {
      return;
    }
    const { jitter } = this.sceneryTarget;

    this.isModelInScenery_ = jitter !== null && this.isSatelliteModelWanted_(camera) && renderer.meshManager.isDrawable;
    this.sceneryTarget.setFrame(this.describeSceneryFrame_(renderer, camera));
    if (jitter) {
      this.steadyMatrices_ = { camera, projection: camera.projectionMatrix, view: renderer.projectionCameraMatrix };
      camera.projectionMatrix = jitterMatrix(camera.projectionMatrix, ...jitter) as mat4;
      renderer.steadyProjectionCameraMatrix = renderer.projectionCameraMatrix;
      renderer.projectionCameraMatrix = jitterMatrix(renderer.projectionCameraMatrix, ...jitter) as mat4;
    }
  }

  private describeSceneryFrame_(renderer: WebGLRenderer, camera: Camera): SceneryFrame {
    const { meshManager } = renderer;
    const { id, model } = meshManager.currentMeshObject;

    return {
      viewProjection: renderer.projectionCameraMatrix,
      model: this.isModelInScenery_ ? { matrix: meshManager.mvMatrix_, radiusKm: model?.bounds?.radius ?? 0.1, key: `${id}:${model?.name}` } : null,
      body: this.describeCenteredWorld_(camera),
      riderRadiusKm: camera.riderRadiusKm,
      worldShift: [...this.worldShift],
    };
  }

  /** Without this, frames are averaged as if the ground of the centered world moved with the scene, and fine detail pulses. */
  private describeCenteredWorld_(camera: Camera): SceneryFrame['body'] {
    const key = settingsManager.centerBody;

    if (key === SolarBody.Earth) {
      return { matrix: camera.worldShiftOverride ? this.exactEarthMatrix_() : this.earth.modelMatrix, radiusKm: RADIUS_OF_EARTH, key };
    }
    const world = this.getBodyById(key);

    if (!(world instanceof CelestialBody) || !world.worldMatrix) {
      return null;
    }
    const matrix = Array.from(world.worldMatrix);

    // The shaders add this offset after the matrix.
    world.worldOffset.forEach((offset, axis) => {
      matrix[12 + axis] += offset;
    });

    return { matrix, radiusKm: world.RADIUS, key };
  }

  /** The Earth's place in 64 bits. In the 32 bits of its own matrix, ground next to a moving origin is up to half a meter off, differently each frame. */
  private exactEarthMatrix_(): number[] {
    const { gmst } = ServiceLocator.getTimeManager();
    const [c, s] = [Math.cos(gmst), Math.sin(gmst)];

    return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, ...this.worldShift, 1];
  }

  private restoreSteadyMatrices_(renderer: WebGLRenderer): void {
    if (this.steadyMatrices_) {
      this.steadyMatrices_.camera.projectionMatrix = this.steadyMatrices_.projection;
      renderer.projectionCameraMatrix = this.steadyMatrices_.view;
      renderer.steadyProjectionCameraMatrix = null;
      this.steadyMatrices_ = null;
    }
  }

  render(renderer: WebGLRenderer, camera: Camera): void {
    const profiler = FrameProfiler.getInstance();

    profiler.beginGpu(GpuStage.clear);
    this.clear(camera);
    profiler.endGpu(GpuStage.clear);

    this.renderBackground(renderer, camera);
    this.renderOpaque(renderer, camera);
    this.endSceneryTarget_(renderer);

    profiler.beginGpu(GpuStage.overlay);
    renderer.threeHost?.scenery.begin(Scene.threeView_(camera, GpuStage.planets));
    EventBus.getInstance().emit(EventBusEvent.drawOverlay);
    renderer.threeHost?.scenery.finish();
    profiler.endGpu(GpuStage.overlay);

    profiler.beginGpu(GpuStage.transparent);
    this.renderTransparent(renderer, camera);
    profiler.endGpu(GpuStage.transparent);

    profiler.beginGpu(GpuStage.fov);
    this.sensorFovFactory.drawAll(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer as WebGLBuffer);
    this.coneFactory.drawAll(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer as WebGLBuffer);
    this.frustumFactory.drawAll(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer as WebGLBuffer);
    this.swathFactory.drawAll(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer as WebGLBuffer);
    profiler.endGpu(GpuStage.fov);

    renderer.threeHost?.renderSurfaces(Scene.threeView_(camera, GpuStage.surfaces));
  }

  private static threeView_(camera: Camera, stage: string): ThreeView {
    return {
      projection: camera.projectionMatrix,
      view: camera.matrixWorldInverse,
      pane: ServiceLocator.getViewportManager()?.activePane ?? null,
      isFlatMap: camera.cameraType === CameraType.FLAT_MAP,
      stage,
    };
  }

  /** Same view, drawn into the scenery target while it is active. */
  private sceneryView_(camera: Camera, stage: string): ThreeView {
    return { ...Scene.threeView_(camera, stage), target: this.isSceneryTargetActive_ ? (this.sceneryTarget?.engineTarget ?? null) : null };
  }

  averageDrawTime = 0;
  drawTimeArray: number[] = new Array(150).fill(16);

  /** Starts the frame-time history over at 16 ms per frame (60 fps). */
  resetFrameTimeHistory(): void {
    this.drawTimeArray = new Array(150).fill(16);
  }

  /**
   * A graphics or display settings change makes the frame times measured under the old settings stale, so the history
   * starts over. Without this the downgrade cascade would act on those old frames and could switch off a visual the user
   * has just turned on (the Sun, god rays, planets) before any frame of the new settings was measured. The event fires
   * only when a value actually changed, never per frame; a patch that changes nothing keeps the history, because the
   * frames already measured were drawn under those same settings.
   */
  private settingsListener_: Disposable | null = null;

  /** Called by init: a second init replaces the listener instead of stacking another one. */
  private wireSettingsListener_(): void {
    this.settingsListener_?.dispose();
    this.settingsListener_ = EventBus.getInstance().on(EventBusEvent.settingsUpdated, this.onSettingsUpdated_);
  }

  private readonly onSettingsUpdated_ = (group: string): void => {
    if (group === 'graphics' || group === 'display') {
      this.resetFrameTimeHistory();
    }
  };

  /**
   * Set when renderBackground rendered the earth surface for the current pass, so
   * renderOpaque draws only the remaining atmosphere shell instead of a second
   * full earth. Reset at the top of every renderBackground (each viewport pass
   * runs its own background→opaque pair).
   */
  private isEarthSurfaceDrawnInBackground_ = false;

  /** Set when renderBackground drew the solar system, so renderOpaque adds the asteroid belt to the same pass. */
  private isAsteroidBeltDue_ = false;

  renderBackground(renderer: WebGLRenderer, camera: Camera): void {
    this.isEarthSurfaceDrawnInBackground_ = false;
    this.isAsteroidBeltDue_ = false;
    // The flat map and draw-less mode have no scenery, so a model the globe drew there must not count as drawn again.
    this.isModelInScenery_ = false;
    this.trackDrawTime_(renderer);

    this.updateVisualsBasedOnPerformance_();

    const profiler = FrameProfiler.getInstance();

    // Plugin-provided background renderer (e.g. flat map mode)
    profiler.beginGpu(GpuStage.customBackground);
    // A background of a plugin can draw with three.js too.
    renderer.threeHost?.scenery.begin(Scene.threeView_(camera, GpuStage.customBackground));
    const isCustomBackground = EventBus.getInstance().methods.renderCustomBackground();

    renderer.threeHost?.scenery.finish();

    profiler.endGpu(GpuStage.customBackground);
    if (isCustomBackground) {
      return; // Plugin handled background rendering
    }

    // Sun/godrays only render in the main pane; their screen-space compositing
    // assumes the full canvas and produces artifacts in small scissored panes
    const isSecondaryPass = ServiceLocator.getViewportManager()?.isSecondaryRenderPass() ?? false;

    this.isSceneryTargetActive_ = false;
    if (!settingsManager.isDrawLess) {
      profiler.beginGpu(GpuStage.sceneryTarget);
      this.isSceneryTargetActive_ = this.beginSceneryTarget_(camera);
      this.prepareSceneryFrame_(renderer, camera);
      this.godrays?.resize();
      profiler.endGpu(GpuStage.sceneryTarget);
      renderer.postProcessingManager.curBuffer = this.sceneryFramebuffer_();
    }

    if (!settingsManager.isDrawLess) {
      this.drawBackgroundBodies_(renderer, camera, isSecondaryPass);
    }

    // Atmosphere and aurora (renderOpaque) still belong to the scenery target while it is active.
    renderer.postProcessingManager.curBuffer = this.sceneryFramebuffer_();
  }

  /** Record this frame's time (capped at 100 ms) in the 150-sample window and refresh the average. */
  private trackDrawTime_(renderer: WebGLRenderer): void {
    this.drawTimeArray.push(Math.min(100, renderer.dt));
    if (this.drawTimeArray.length > 150) {
      this.drawTimeArray.shift();
    }
    this.averageDrawTime = this.drawTimeArray.reduce((a, b) => a + b, 0) / this.drawTimeArray.length;
  }

  /** Sun, skybox, planets, earth, asteroid belt and optional scenery, in that order. */
  private drawBackgroundBodies_(renderer: WebGLRenderer, camera: Camera, isSecondaryPass: boolean): void {
    const profiler = FrameProfiler.getInstance();
    const scenery = renderer.threeHost?.scenery;

    if (settingsManager.isDrawSun && !isSecondaryPass) {
      this.drawSunChain_(renderer, camera);
    }

    profiler.beginGpu(GpuStage.skybox);
    scenery?.begin(this.sceneryView_(camera, GpuStage.planets));
    this.skybox.render(renderer.postProcessingManager.curBuffer);
    profiler.endGpu(GpuStage.skybox);

    this.drawCenterBodyBackground_(renderer);
    if (scenery) {
      // Before Earth, so that one pass of three.js draws everything. Depth sorts the two out.
      this.drawMoonBackground_(renderer);
    }
    this.drawEarthBackground_(renderer, camera);
    scenery?.finish();
    if (!scenery) {
      this.drawMoonBackground_(renderer);
    }
    this.isAsteroidBeltDue_ = true;

    profiler.beginGpu(GpuStage.scenery);
    // Whoever adds a part must call flush() before the next one draws with its own shaders.
    scenery?.begin(this.sceneryView_(camera, GpuStage.planets));
    EventBus.getInstance().emit(EventBusEvent.drawOptionalScenery);
    scenery?.finish();
    profiler.endGpu(GpuStage.scenery);
  }

  /**
   * Asteroid belt points. After the scenery resolve, because averaging frames smears points into dim streaks while the
   * camera moves: they write no depth, so the average cannot follow them. A planet in front still hides them (the
   * resolve copies the depth), and the dots and orbits draw over them. Nothing is submitted unless the camera is out at
   * interplanetary range.
   */
  private drawAsteroidBelt_(renderer: WebGLRenderer, camera: Camera): void {
    if (!this.isAsteroidBeltDue_) {
      return;
    }
    this.isAsteroidBeltDue_ = false;
    if (this.asteroidBelt) {
      const profiler = FrameProfiler.getInstance();
      const scenery = renderer.threeHost?.scenery;

      profiler.beginGpu(GpuStage.asteroidBelt);
      scenery?.begin(Scene.threeView_(camera, GpuStage.asteroidBelt));
      this.asteroidBelt.draw(
        renderer.projectionCameraMatrix,
        ServiceLocator.getTimeManager().simulationTimeObj,
        this.worldShift as [number, number, number],
        renderer.postProcessingManager.curBuffer
      );
      scenery?.finish();
      profiler.endGpu(GpuStage.asteroidBelt);
    }
  }

  private drawSunChain_(renderer: WebGLRenderer, camera: Camera): void {
    // A dead/never-initialized godrays must degrade to the plain sun path —
    // its stale framebuffer would otherwise swallow the sun entirely.
    const fb = settingsManager.isDisableGodrays || !this.godrays ? null : this.frameBuffers.godrays;

    // Off-screen sun gate: the sun/occlusion/godrays chain only reaches the
    // canvas through the godrays composite, which emits rays solely for an
    // on-screen sun. When godrays are live and the sun projects well outside
    // the viewport the entire chain (a 132k-vert occlusion earth + a 40-tap
    // fullscreen composite) is a visual no-op, so skip it. Only gated on the
    // godrays path; the plain-sun path (fb === null) is already cheap.
    const skipSunChain = fb !== null && !!this.godrays && !this.godrays.isSunPotentiallyVisible(camera.projectionMatrix, camera.matrixWorldInverse);

    if (skipSunChain) {
      // Match the non-skipped path's post-processing target so the skybox /
      // earth draws below composite to the canvas identically.
      renderer.postProcessingManager.curBuffer = this.sceneryFramebuffer_();
    } else {
      this.drawSunAndGodrays_(renderer, camera, fb);
    }
  }

  private drawSunAndGodrays_(renderer: WebGLRenderer, camera: Camera, fb: WebGLFramebuffer | null): void {
    const profiler = FrameProfiler.getInstance();

    if (renderer.threeHost && this.drawSunWithThree_(renderer, camera, fb !== null)) {
      renderer.postProcessingManager.curBuffer = this.sceneryFramebuffer_();

      return;
    }

    // Draw the Sun to the Godrays Frame Buffer (or straight to the scenery target / canvas when godrays are off)
    profiler.beginGpu(GpuStage.sun);
    this.sun.draw(this.earth.lightDirection, fb ?? this.sceneryFramebuffer_());
    profiler.endGpu(GpuStage.sun);

    // Occlusion passes exist ONLY to mask the sun inside the godrays buffer.
    // With godrays off/dead (fb === null) they must not run: binding the
    // missing FBO falls back to the DEFAULT framebuffer and paints black
    // occlusion meshes over the visible scene.
    if (fb) {
      this.drawSunOcclusion_(renderer, camera);
    }

    // Add the godrays effect to the godrays frame buffer and then apply it to the postprocessing buffer two.
    // Null-safe: a throw here used to abort renderBackground before the earth/
    // atmosphere draws below — one godrays failure blanked the atmosphere.
    renderer.postProcessingManager.curBuffer = this.sceneryFramebuffer_();
    profiler.beginGpu(GpuStage.godrays);
    this.godrays?.draw(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer);
    profiler.endGpu(GpuStage.godrays);
  }

  /** False when the engine's own shaders have to draw the Sun. */
  private drawSunWithThree_(renderer: WebGLRenderer, camera: Camera, hasRays: boolean): boolean {
    const view = this.sceneryView_(camera, GpuStage.sun);

    if (!hasRays) {
      return this.sun.drawWithThree(view, this.earth.lightDirection);
    }
    const occluders: SunOccluder[] = [];

    if (!this.sunOccludingBodies_(camera).every((body) => body.addOccluder(occluders))) {
      return false;
    }
    if (this.isSatelliteModelBeforeSun_() && !renderer.meshManager.addOccluder(occluders)) {
      return false;
    }
    const sun = this.sun.surface(this.earth.lightDirection);

    return sun !== null && Boolean(this.godrays?.drawWithThree(view, sun, occluders));
  }

  private drawSunOcclusion_(renderer: WebGLRenderer, camera: Camera): void {
    const profiler = FrameProfiler.getInstance();
    const program = renderer?.postProcessingManager?.programs?.occlusion;

    profiler.beginGpu(GpuStage.occlusion);
    // Black meshes on top of the sun in the godrays frame buffer
    for (const body of this.sunOccludingBodies_(camera)) {
      body.drawOcclusion(camera.projectionMatrix, camera.matrixWorldInverse, program, this.frameBuffers.godrays);
    }
    if (this.isSatelliteModelBeforeSun_()) {
      renderer.meshManager.drawOcclusion(camera.projectionMatrix, camera.matrixWorldInverse, program, this.frameBuffers.godrays);
    }
    profiler.endGpu(GpuStage.occlusion);
  }

  /** The center body, and the Moon when centered on Earth or Earth when centered on the Moon. */
  private sunOccludingBodies_(camera: Camera) {
    const centerBody = ServiceLocator.getScene().getBodyById(settingsManager.centerBody);
    // Astronomy and planetarium hide the center body
    const isHidden = camera.cameraType === CameraType.ASTRONOMY || camera.cameraType === CameraType.PLANETARIUM;
    let companion;

    if (settingsManager.centerBody === SolarBody.Earth) {
      companion = ServiceLocator.getScene().getBodyById(SolarBody.Moon);
    } else if (settingsManager.centerBody === SolarBody.Moon) {
      companion = this.earth;
    }

    return [isHidden || !centerBody?.drawOcclusion ? null : centerBody, companion].filter((body) => body !== null && body !== undefined);
  }

  private isSatelliteModelBeforeSun_(): boolean {
    return (
      !settingsManager.modelsOnSatelliteViewOverride &&
      FocusTarget.getInstance().primaryId > -1 &&
      ServiceLocator.getMainCamera().state.camDistBuffer <= settingsManager.nearZoomLevel
    );
  }

  /** The center body (when it is neither Earth nor the Sun) and the companions that share its neighbourhood. */
  private drawCenterBodyBackground_(renderer: WebGLRenderer): void {
    const profiler = FrameProfiler.getInstance();

    if (settingsManager.isDisablePlanets) {
      return;
    }
    const bodies = new Set<string>([settingsManager.centerBody]);

    if (this.heldBody_) {
      // A flight has just left this one, so it still fills the view.
      bodies.add(this.heldBody_);
    }
    // Earth has its own pass below, and the Sun its own above.
    bodies.delete(SolarBody.Earth);
    bodies.delete(SolarBody.Sun);

    /*
     * Only these bodies are drawn as a mesh; everything else is a dot. That leaves
     * a planet's system looking empty from the inside, so its members draw each other
     * the way Earth and the Moon already do below. In one set, because two moons of the
     * same planet have the same companions.
     */
    for (const body of [...bodies]) {
      for (const companion of systemCompanionsOf(body as SolarBody)) {
        bodies.add(companion);
      }
    }
    if (bodies.size === 0) {
      return;
    }
    profiler.beginGpu(GpuStage.planets);
    for (const body of bodies) {
      this.getBodyById(body as SolarBody)?.draw(this.sun.position, renderer.postProcessingManager.curBuffer);
    }
    // Rings and air last: a moon must show through them.
    for (const body of bodies) {
      const entity = this.getBodyById(body as SolarBody);

      if (entity instanceof CelestialBody) {
        entity.drawTranslucent(this.sun.position, renderer.postProcessingManager.curBuffer);
      }
    }
    profiler.endGpu(GpuStage.planets);
  }

  private get isEarthOrMoonCentered_(): boolean {
    return settingsManager.centerBody === SolarBody.Earth || settingsManager.centerBody === SolarBody.Moon;
  }

  private drawEarthBackground_(renderer: WebGLRenderer, camera: Camera): void {
    const profiler = FrameProfiler.getInstance();

    if (!this.isEarthOrMoonCentered_) {
      return;
    }
    if (settingsManager.isDrawEarth !== false && camera.cameraType !== CameraType.ASTRONOMY && camera.cameraType !== CameraType.PLANETARIUM) {
      /*
       * Surface only (plus depth): the moon draw below and the dots/orbits in
       * renderOpaque depth-test against it. The atmosphere shell is deferred
       * to renderOpaque (drawAtmospherePass) so it blends exactly once per
       * frame — the pipeline historically drew surface AND atmosphere in both
       * passes, paying the full fragment cost twice.
       */
      profiler.beginGpu(GpuStage.earthBackground);
      this.earth.drawSurfacePass(renderer.postProcessingManager.curBuffer);
      profiler.endGpu(GpuStage.earthBackground);
      this.isEarthSurfaceDrawnInBackground_ = true;
    }
  }

  private drawMoonBackground_(renderer: WebGLRenderer): void {
    if (!this.isEarthOrMoonCentered_) {
      return;
    }
    const profiler = FrameProfiler.getInstance();

    profiler.beginGpu(GpuStage.planets);
    this.getBodyById(SolarBody.Moon)?.draw(this.sun.position, renderer.postProcessingManager.curBuffer);
    profiler.endGpu(GpuStage.planets);
  }

  /**
   * Minimum measured GPU busy time (ms/frame) before the downgrade cascade may
   * fire. Below this the GPU is essentially idle, so a sub-30fps frame delta is
   * a presentation cap, not load, and disabling visuals cannot raise it.
   */
  private static readonly GPU_BUSY_DOWNGRADE_THRESHOLD_MS_ = 16;

  private updateVisualsBasedOnPerformance_() {
    if (settingsManager.isDisablePerformanceDowngrade) {
      return;
    }
    if (
      (!settingsManager.isDisablePlanets || !settingsManager.isDisableGodrays || settingsManager.isDrawSun || settingsManager.isDrawAurora || settingsManager.isDrawMilkyWay) &&
      Date.now() - this.updateVisualsBasedOnPerformanceTime_ > 10000 && // Only check every 10 seconds
      !Engine.isFpsAboveLimit(this.averageDrawTime as Milliseconds, 30)
    ) {
      /*
       * A slow frame delta alone is not evidence of GPU load: remote-desktop
       * sessions and OS-level frame caps present at ~30 Hz with an idle GPU
       * (observed: 33.3 ms frames, 2.7 ms GPU busy on an RTX 4090 over RDP),
       * and sacrificing visuals cannot raise a present-capped frame rate.
       * Require measured GPU busy time near the 60 fps budget before
       * downgrading; when timer queries are unsupported (null) keep the
       * legacy frame-delta heuristic.
       */
      const gpuBusyMs = FrameProfiler.getInstance().gpuBusyAvgMs();

      if (gpuBusyMs !== null && gpuBusyMs < Scene.GPU_BUSY_DOWNGRADE_THRESHOLD_MS_) {
        return;
      }

      let isSettingsLeftToDisable = true;
      let disabledFeature: string | null = null;

      while (isSettingsLeftToDisable) {
        if (!settingsManager.isDisableGodrays) {
          settingsManager.isDisableGodrays = true;
          settingsManager.sizeOfSun = 1.65;
          settingsManager.isUseSunTexture = true;
          disabledFeature = 'godrays';
          ServiceLocator.getUiManager().toast(t7e('errorMsgs.Scene.disablingGodrays'), ToastMsgType.caution);
          break;
        }
        if (settingsManager.isDrawAurora) {
          settingsManager.isDrawAurora = false;
          disabledFeature = 'aurora';
          ServiceLocator.getUiManager().toast(t7e('errorMsgs.Scene.disablingAurora'), ToastMsgType.caution);
          break;
        }
        if (settingsManager.isDrawAtmosphere > 0) {
          settingsManager.isDrawAtmosphere = AtmosphereSettings.OFF;
          disabledFeature = 'atmosphere';
          ServiceLocator.getUiManager().toast(t7e('errorMsgs.Scene.disablingAtmosphere'), ToastMsgType.caution);
          break;
        }
        if (!settingsManager.isDisablePlanets) {
          settingsManager.isDisablePlanets = true;
          disabledFeature = 'planets';
          ServiceLocator.getUiManager().toast(t7e('errorMsgs.Scene.disablingMoon'), ToastMsgType.caution);
          break;
        }
        if (settingsManager.isDrawMilkyWay) {
          settingsManager.isDrawMilkyWay = false;
          disabledFeature = 'milkyway';
          ServiceLocator.getUiManager().toast(t7e('errorMsgs.Scene.disablingMilkyWay'), ToastMsgType.caution);
          break;
        }
        if (settingsManager.isDrawSun) {
          settingsManager.isDrawSun = false;
          disabledFeature = 'sun';
          ServiceLocator.getUiManager().toast(t7e('errorMsgs.Scene.disablingSun'), ToastMsgType.caution);
          break;
        }
        isSettingsLeftToDisable = false;
      }

      if (disabledFeature) {
        // Telemetry signal: quantifies how many sessions actually hit degraded mode.
        EventBus.getInstance().emit(EventBusEvent.performanceDowngrade, disabledFeature);
      }

      // Create a timer that has to expire before the next performance check
      this.updateVisualsBasedOnPerformanceTime_ = Date.now();

      // EventBus isolates listener errors and reports them, so no try/catch is needed here.
      EventBus.getInstance().emit(EventBusEvent.settingsMenuRefresh);
    }
  }

  renderOpaque(renderer: WebGLRenderer, camera: Camera): void {
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();
    const orbitManagerInstance = ServiceLocator.getOrbitManager();
    const hoverManagerInstance = ServiceLocator.getHoverManager();
    const profiler = FrameProfiler.getInstance();

    // Political borders/labels share Natural Earth data; drive fetch + rasterization
    // before the Earth binds the political texture this frame.
    if (settingsManager.isDrawPoliticalMap || settingsManager.isDrawPoliticalLabels) {
      profiler.beginGpu(GpuStage.politicalMap);
      PoliticalMap.getInstance().update(this.gl_);
      profiler.endGpu(GpuStage.politicalMap);
    }

    renderer.threeHost?.scenery.begin(this.sceneryView_(camera, GpuStage.planets));
    this.drawEarthOpaque_(renderer, camera);
    renderer.threeHost?.scenery.finish();
    profiler.beginGpu(GpuStage.scenery);
    // Whoever adds a part must call flush() before the next one draws with its own shaders.
    renderer.threeHost?.scenery.begin(this.sceneryView_(camera, GpuStage.scenery));
    EventBus.getInstance().emit(EventBusEvent.drawSceneryModels);
    renderer.threeHost?.scenery.finish();
    profiler.endGpu(GpuStage.scenery);

    const isModelInScenery = this.isModelInScenery_;

    if (isModelInScenery) {
      const view = this.sceneryView_(camera, GpuStage.mesh);

      // Without the target, three.js would draw on the canvas.
      if (!(view.target && renderer.meshManager.drawWithThree(view, 'scenery'))) {
        profiler.beginGpu(GpuStage.mesh);
        renderer.meshManager.draw(camera.projectionMatrix, camera.matrixWorldInverse, this.sceneryFramebuffer_(), 'scenery');
        profiler.endGpu(GpuStage.mesh);
      }
    }

    // Everything above is scenery. Resolve it (bloom, roll-off, depth copy) before the dots, orbits and lines draw to the canvas.
    this.endSceneryTarget_(renderer);
    // Its depth again without the sub-pixel offset, or lines behind thin parts would flicker.
    if (isModelInScenery && !renderer.meshManager.drawWithThree(Scene.threeView_(camera, GpuStage.mesh), 'depth')) {
      renderer.meshManager.draw(camera.projectionMatrix, camera.matrixWorldInverse, null, 'depth');
    }
    this.drawAsteroidBelt_(renderer, camera);

    if (this.isSceneryOnly) {
      if (!isModelInScenery) {
        this.drawSelectedSatModel_(renderer, camera);
      }

      return;
    }

    // Draw Dots (dots + GPU picking are timed inside DotsManager.draw)
    dotsManagerInstance.draw(renderer.projectionCameraMatrix, renderer.postProcessingManager.curBuffer);

    // Draw Satellite Labels (GPU-rendered)
    const satLabelManager = ServiceLocator.getSatLabelManager();

    satLabelManager?.updatePositions();
    profiler.beginGpu(GpuStage.labels);
    satLabelManager?.draw(renderer.projectionCameraMatrix, renderer.postProcessingManager.curBuffer);
    profiler.endGpu(GpuStage.labels);

    profiler.beginGpu(GpuStage.orbits);
    orbitManagerInstance.draw(renderer.projectionCameraMatrix, renderer.postProcessingManager.curBuffer, hoverManagerInstance, colorSchemeManagerInstance, camera);
    profiler.endGpu(GpuStage.orbits);

    profiler.beginGpu(GpuStage.lines);
    ServiceLocator.getLineManager().draw(renderer.projectionCameraMatrix, renderer.postProcessingManager.curBuffer);
    profiler.endGpu(GpuStage.lines);

    // "You are here" + selected-sat glow markers (depth-occluded against the globe).
    // Cheap no-op unless observerMarkerLla / isDrawSelectionGlow are set (both off in OSS).
    profiler.beginGpu(GpuStage.worldMarkers);
    this.worldMarkers.draw(renderer.projectionCameraMatrix, this.worldShift as [number, number, number], renderer.postProcessingManager.curBuffer);
    profiler.endGpu(GpuStage.worldMarkers);

    this.drawCountryLabels_(renderer, camera);
    renderer.threeHost?.renderOverlay(Scene.threeView_(camera, GpuStage.lines));

    if (!isModelInScenery) {
      this.drawSelectedSatModel_(renderer, camera);
    }
  }

  /**
   * Earth for the opaque pass: skipped when a plugin owns it, atmosphere-only in ground view modes, shell-only when the
   * background already drew the surface, full draw otherwise. GPU timing lives inside Earth.draw.
   */
  private drawEarthOpaque_(renderer: WebGLRenderer, camera: Camera): void {
    if (EventBus.getInstance().methods.shouldSkipEarthDraw()) {
      // Earth is drawn by plugin (e.g. 2D quad in renderBackground)
    } else if (settingsManager.isDrawEarth !== false) {
      if (camera.cameraType === CameraType.PLANETARIUM || camera.cameraType === CameraType.ASTRONOMY) {
        this.earth.drawAtmosphereOnly(renderer.postProcessingManager.curBuffer);
      } else if (this.isEarthSurfaceDrawnInBackground_) {
        /*
         * Surface (+depth) already rendered in renderBackground — only the
         * atmosphere shell remains. Intensity 2.0 reproduces the additive
         * brightness of the legacy pipeline, which blended the shell twice
         * (once per pass): dst + src + src === dst + 2·src under SRC_ALPHA/ONE.
         */
        this.earth.drawAtmospherePass(renderer.postProcessingManager.curBuffer, 2.0);
        this.earth.drawAuroraPass(renderer.postProcessingManager.curBuffer);
      } else {
        this.earth.draw(renderer.postProcessingManager.curBuffer);
      }
    }
  }

  /** Draw only what a camera would see: no dots, labels, orbits, lines or markers. */
  isSceneryOnly = false;

  private drawCountryLabels_(renderer: WebGLRenderer, camera: Camera): void {
    // Country name labels (depth-occluded billboards). Only in 3D globe views —
    // 2D projections and ground-view modes don't draw the globe surface here.
    if (
      settingsManager.isDrawPoliticalLabels &&
      settingsManager.isDrawEarth !== false &&
      camera.cameraType !== CameraType.PLANETARIUM &&
      camera.cameraType !== CameraType.ASTRONOMY &&
      !EventBus.getInstance().methods.shouldSkipEarthDraw()
    ) {
      this.countryLabels.update(camera.getDistFromEarth(), performance.now());
      const profiler = FrameProfiler.getInstance();

      profiler.beginGpu(GpuStage.countryLabels);
      this.countryLabels.draw(renderer.projectionCameraMatrix, this.worldShift, ServiceLocator.getTimeManager().gmst, renderer.postProcessingManager.curBuffer);
      profiler.endGpu(GpuStage.countryLabels);
    }
  }

  private drawSelectedSatModel_(renderer: WebGLRenderer, camera: Camera): void {
    const profiler = FrameProfiler.getInstance();

    // Draw Satellite Model if a satellite is selected (or deep-space satellite is centered) and meshManager is loaded
    if (this.isSatelliteModelWanted_(camera)) {
      if (!renderer.postProcessingManager.curBuffer && renderer.meshManager.drawWithThree(Scene.threeView_(camera, GpuStage.mesh))) {
        return;
      }
      profiler.beginGpu(GpuStage.mesh);
      renderer.meshManager.draw(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer);
      profiler.endGpu(GpuStage.mesh);
    }
  }

  private isSatelliteModelWanted_(camera: Camera): boolean {
    const hasSatSelected = FocusTarget.getInstance().primaryId > -1;
    const hasDeepSpaceSatCentered = !!this.centeredProbe;

    if (!(hasSatSelected || hasDeepSpaceSatCentered) || EventBus.getInstance().methods.shouldSkipSatelliteModels()) {
      return false;
    }

    const isCloseEnough = camera.state.camDistBuffer <= settingsManager.nearZoomLevel;

    return !settingsManager.modelsOnSatelliteViewOverride && (isCloseEnough || hasDeepSpaceSatCentered);
  }

  renderTransparent(renderer: WebGLRenderer, camera: Camera): void {
    // Skip 3D transparent objects when plugin requests it (e.g. flat map mode)
    if (this.isSceneryOnly || EventBus.getInstance().methods.shouldSkipTransparentObjects()) {
      return;
    }

    const focus = FocusTarget.getInstance();

    if (focus.primaryId > -1) {
      if (this.searchBox.hasValidPose) {
        this.searchBox.draw(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer);
      }
      if (this.primaryCovBubble.hasValidPose) {
        this.primaryCovBubble.draw(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer);
      }
    }
    if (focus.secondaryId > -1 && this.secondaryCovBubble.hasValidPose) {
      this.secondaryCovBubble.draw(camera.projectionMatrix, camera.matrixWorldInverse, renderer.postProcessingManager.curBuffer);
    }
  }

  clear(camera?: Camera | null): void {
    const gl = this.gl_;
    /*
     * NOTE: clearColor is set here because two different colors are used. If you set it during
     * frameBuffer init then the wrong color will be applied (this can break gpuPicking)
     */

    /*
     * With GPU picking disabled nothing writes OR reads the picking buffer
     * (draws and readPixels are all gated), so skip its per-frame clear — a
     * render-target switch per frame that tiled mobile GPUs pay dearly for.
     * WebGL zero-initializes the attachment, so even a stray read decodes to
     * "no object" (id -1). WP4 also skips the clear on idle frames (no picking
     * draws this frame), leaving the last-rendered buffer intact for readback.
     */
    if (!settingsManager.isDisableGpuPicking && ServiceLocator.getRenderer().shouldRenderPicking && !getDotLayer()?.canPick) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frameBuffers.gpuPicking);
      gl.clearColor(0.0, 0.0, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    if (!settingsManager.isDisableGodrays) {
      // Clear the godrays Frame Buffer
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frameBuffers.godrays);
      gl.clearColor(0.0, 0.0, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    // Switch back to the canvas. Scene-wide override wins, then the camera's own.
    const clearColorOverride = this.clearColorOverride ?? camera?.clearColorOverride ?? null;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (clearColorOverride) {
      gl.clearColor(...clearColorOverride);
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (clearColorOverride) {
      gl.clearColor(0.0, 0.0, 0.0, 1.0);
    }

    /*
     * Only needed when doing post processing - otherwise just stay where we are
     * Setup Initial Frame Buffer for Offscreen Drawing
     * gl.bindFramebuffer(gl.FRAMEBUFFER, postProcessingManager.curBuffer);
     */
  }

  getBodyById(solarBody: SolarBody): CelestialBody | Earth | null {
    if (solarBody === SolarBody.Earth) {
      return this.earth;
    }
    if (solarBody === SolarBody.Sun) {
      return this.sun as unknown as CelestialBody;
    }
    const bucket = BODY_BUCKETS_.get(solarBody);

    if (bucket) {
      return (this[bucket] as Partial<Record<SolarBody, CelestialBody>>)[solarBody] ?? null;
    }

    // Earth's Moon, the nineteen planet moons, then the deep-space probes.
    return (this.moons?.[solarBody] ?? this.deepSpaceSatellites?.[solarBody] ?? null) as CelestialBody | null;
  }

  private async loadPlanetBodies_(): Promise<void> {
    for (const planet of Object.values(this.planets)) {
      planet.init(this.gl_);
    }
    for (const dwarfPlanet of Object.values(this.dwarfPlanets)) {
      dwarfPlanet.init(this.gl_);
    }
    for (const asteroid of Object.values(this.asteroids)) {
      asteroid.init(this.gl_);
    }

    /*
     * Always built, even with the belt currently switched off: the program and buffer are
     * cheap, and this is what lets the setting be toggled live (the population itself is
     * generated by the first draw that actually needs it). Absent entirely in a build
     * that ships no dust field.
     */
    this.asteroidBelt?.init(this.gl_);

    // This doesn't belong under a disable planets flag
    await loadDeepSpaceSatelliteData(this.deepSpaceSatellites);
    for (const deepSpaceSat of Object.values(this.deepSpaceSatellites)) {
      deepSpaceSat.init(this.gl_);
    }
  }

  async loadScene(): Promise<void> {
    try {
      this.earth.init(this.gl_);
      this.worldMarkers.init(this.gl_);
      this.countryLabels.init(this.gl_);
      EventBus.getInstance().emit(EventBusEvent.drawManagerLoadScene);
      await this.sun.init(this.gl_);

      if (!settingsManager.isDisableGodrays) {
        ServiceLocator.getScene().godrays?.init(this.gl_, this.sun);
      }

      if (!settingsManager.isDisablePlanets) {
        await this.loadPlanetBodies_();
      }

      for (const moon of Object.values(this.moons)) {
        moon.init(this.gl_);
      }

      if (!settingsManager.isDisableSearchBox) {
        this.searchBox.init(this.gl_);
      }
      if (!settingsManager.isDisableSkybox) {
        this.skybox.init(this.gl_);
      }
    } catch (error) {
      errorManagerInstance.log(error);
      // Errors aren't showing as toast messages
    }
  }
}
