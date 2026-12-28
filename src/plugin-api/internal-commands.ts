/**
 * First-party-only commands: settings (debug) and the graphics hooks below. Exported from `@keeptrack/plugin-api/internal`, not
 * from the public entry: these settings are not part of the community plugin contract.
 */

import { CameraType } from '@app/engine/camera/camera-type';
import type { Disposable } from '@app/engine/core/disposable';
import { SolarBody } from '@app/engine/core/interfaces';
import type { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { type StreamedMapHook, streamedMapSource } from '@app/engine/rendering/draw-manager/celestial-bodies/streamed-map';
import type { Earth, EarthAtmosphereRenderHook, EarthAtmosphereScenery, EarthAuroraHook, EarthCloudLayerHook, EarthSurfaceScenery } from '@app/engine/rendering/draw-manager/earth';
import { EarthTextureStyle } from '@app/engine/rendering/draw-manager/earth-quality-enums';
import type { EarthSurfaceOverlay } from '@app/engine/rendering/draw-manager/earth-surface-layers';
import { type MilkyWayTextureQuality, type SkyBackgroundHook, SkyBoxSphere } from '@app/engine/rendering/draw-manager/skybox-sphere';
import type { Mesh } from '@app/engine/rendering/mesh';
import type { SceneryTargetHook } from '@app/engine/rendering/scenery-target';
import { asWebGpu, type NativeGpu } from '@app/engine/rendering/webgpu/webgpu-gl-context';
import { settingsManager } from '@app/settings/settings';
import { type mat4, vec3 } from 'gl-matrix';
import type { SwathParams } from './rendering-types';

/** Borrow the centered body's draw transform, including the renderer's orientation and time basis. */
export function centeredBodyMatrix(id: SolarBody) {
  const scene = ServiceLocator.getScene();
  const body = scene?.isCenteredOn(id) ? scene.getBodyById(id) : null;

  return body && 'surfaceMatrix' in body ? body.surfaceMatrix : null;
}

/**
 * Unit vector from a body's center to the sun in body-fixed axes (z north, x at longitude 0), at the simulation time.
 * The same direction the surface pass lights the globe with, also while another view owns the canvas.
 */
export function bodySunDirection(id: SolarBody): [number, number, number] | null {
  const scene = ServiceLocator.getScene();
  const body = scene?.getBodyById(id);

  if (!body || !('updatePosition' in body) || !('rotation' in body)) {
    return null;
  }
  body.updatePosition(ServiceLocator.getTimeManager().simulationTimeObj);
  const { eci } = scene.sun;
  const sun = vec3.fromValues(eci.x - body.position[0], eci.y - body.position[1], eci.z - body.position[2]);

  // The inverse of the draw transform's rotateX, rotateY, rotateZ.
  vec3.rotateX(sun, sun, [0, 0, 0], -body.rotation[0]);
  vec3.rotateY(sun, sun, [0, 0, 0], -body.rotation[1]);
  vec3.rotateZ(sun, sun, [0, 0, 0], -body.rotation[2]);
  vec3.normalize(sun, sun);

  return [sun[0], sun[1], sun[2]];
}

/** Draw the mobile picking debug overlay. */
export function setDebugMobilePicking(isOn: boolean): void {
  if (typeof isOn !== 'boolean') {
    throw new TypeError('setDebugMobilePicking: expected a boolean');
  }
  settingsManager.debugMobilePicking = isOn;
}

/** Draw the dot picking-buffer debug overlay. */
export function setDebugPickingOverlay(isOn: boolean): void {
  if (typeof isOn !== 'boolean') {
    throw new TypeError('setDebugPickingOverlay: expected a boolean');
  }
  ServiceLocator.getDotsManager().debugShowPicking = isOn;
}

/*
 * First-party graphics hooks (earth shader, cloud layer, scenery target, graphics timing, swath). Built-in and Pro
 * graphics plugins install engine hooks through these instead of reaching into the scene. Not part of the community
 * contract: they follow the engine's draw code and can change in any release.
 *
 * Availability: every function tolerates a missing scene (an embed page before load, a unit test). Setters return
 * false and do nothing, queries return the neutral value, actions are no-ops. None allocates per call, so the
 * queries are safe in per-frame code.
 */

/** Vertex and fragment shader for the atmosphere shell plus the draw hook that binds its extra uniforms (null: none). */
export interface EarthAtmosphereProgram {
  readonly vertexShader: string;
  readonly fragmentShader: string;
  readonly hook: EarthAtmosphereRenderHook | null;
  /** The same look for three.js. Without it the engine draws the atmosphere with these shaders. */
  readonly scenery?: EarthAtmosphereScenery;
}

/** The earth surface pieces the high-quality graphics controller swaps: stock shaders (read) and the surface mesh. */
export interface EarthSurfaceHandle {
  readonly shaders: { readonly surfaceVert: string; readonly surfaceFrag: string };
  surfaceMesh: Mesh;
  /** What three.js draws in place of the mesh's shader. Set a new object for every change of the shader. */
  surfaceScenery: EarthSurfaceScenery;
}

export type EarthTextureKind = 'day' | 'night' | 'spec' | 'bump';

const scene_ = (): Scene | null => ServiceLocator.getScene() ?? null;
const earth_ = (): Earth | null => scene_()?.earth ?? null;

/**
 * Draw the Moon at its exact place in every frame instead of moving it every ten minutes, and get that place for any time:
 * TEME km from the Earth's center, for a time in ms since 1970. Null before the Moon exists. A craft close to the Moon
 * would see the ten-minute steps (about 600 km each), and its physics must use the Moon that is drawn.
 */
export function followMoon(): ((ms: number) => [number, number, number]) | null {
  const moon = scene_()?.moons?.[SolarBody.Moon];

  if (!moon) {
    return null;
  }
  moon.minimumUpdateIntervalSeconds = 0;

  return (ms) => {
    const { x, y, z } = moon.getTeme(new Date(ms), SolarBody.Earth).position;

    return [x, y, z];
  };
}

/** True once the scene and its earth exist (graphics plugins install their hooks from then on). */
export function isEarthReady(): boolean {
  return earth_() !== null;
}

/**
 * Install an atmosphere program and build the shell with it. `rebuild: true` replaces an existing shell (a tier
 * change); otherwise the shell is built once, when the GL context and shaders are both ready. False before the
 * earth exists.
 */
export function setEarthAtmosphere(program: EarthAtmosphereProgram, options: { readonly rebuild: boolean }): boolean {
  if (typeof program?.vertexShader !== 'string' || program.vertexShader.length === 0 || typeof program.fragmentShader !== 'string' || program.fragmentShader.length === 0) {
    throw new TypeError('setEarthAtmosphere: vertexShader and fragmentShader must be non-empty strings');
  }
  const earth = earth_();

  if (!earth) {
    return false;
  }
  earth.atmosphereHook = program.hook;
  earth.atmosphereScenery = program.scenery ?? null;
  earth.shaders.atmosphereVert = program.vertexShader;
  earth.shaders.atmosphereFrag = program.fragmentShader;
  if (options.rebuild && earth.atmosphereMesh) {
    earth.rebuildAtmosphereMesh();
  } else {
    earth.buildAtmosphereMesh();
  }

  return true;
}

/** True while a pane other than the main one is being drawn (split view). An effect that keeps a history follows one camera only. */
export const isSecondaryPane = (): boolean => ServiceLocator.getViewportManager()?.isSecondaryRenderPass() ?? false;

/** Fill the earth's single cloud layer slot (null clears it). False before the earth exists. */
export function setEarthCloudLayerHook(hook: EarthCloudLayerHook | null): boolean {
  const earth = earth_();

  if (!earth) {
    return false;
  }
  earth.cloudLayerHook = hook;

  return true;
}

/** Fill the earth's single aurora slot (null brings the built-in shell back). False before the earth exists. */
export function setEarthAuroraHook(hook: EarthAuroraHook | null): boolean {
  const earth = earth_();

  if (!earth) {
    return false;
  }
  earth.auroraHook = hook;

  return true;
}

/** Install (or clear) the scenery target hook (HDR resolve). False before the scene exists. */
export function setSceneryTargetHook(hook: SceneryTargetHook | null): boolean {
  const scene = scene_();

  if (!scene) {
    return false;
  }
  scene.setSceneryTargetHook(hook);

  return true;
}

/** Draw only what a camera would see (no dots, labels, orbits, lines or markers). False before the scene exists. */
export function setSceneryOnly(isSceneryOnly: boolean): boolean {
  const scene = scene_();

  if (!scene) {
    return false;
  }
  scene.isSceneryOnly = isSceneryOnly;

  return true;
}

/** False once the engine gave up on the scenery target (no float format, incomplete framebuffer); true before it exists. */
export function isSceneryTargetUsable(): boolean {
  return scene_()?.sceneryTarget?.isUsable ?? true;
}

/** The main view's WebGL2 context, or null before the renderer exists. */
export function getMainGlContext(): WebGL2RenderingContext | null {
  return ServiceLocator.getRenderer()?.gl ?? null;
}

/**
 * Native WebGPU access for passes WebGL2 cannot express, or null when the app runs on WebGL2. A plugin that uses it must
 * keep a WebGL2 path (or draw nothing) for that case.
 */
export function getNativeGpu(): NativeGpu | null {
  return asWebGpu(getMainGlContext())?.gpu ?? null;
}

/** The main view's WebGL2 context. Throws when the renderer is not built; first-party code that cannot run without a context. */
export function requireMainGl(): WebGL2RenderingContext {
  const gl = getMainGlContext();

  if (!gl) {
    throw new Error('The WebGL renderer is not built yet');
  }

  return gl;
}

/** The main view's canvas element, or null before the renderer exists. */
export function getMainCanvas(): HTMLCanvasElement | null {
  return ServiceLocator.getRenderer()?.domElement ?? null;
}

/** The main view's canvas element. Throws when the renderer is not built. */
export function requireMainCanvas(): HTMLCanvasElement {
  const canvas = getMainCanvas();

  if (!canvas) {
    throw new Error('The WebGL renderer is not built yet');
  }

  return canvas;
}

/**
 * Makes sure the main canvas holds the last drawn picture. Call it right before copying the canvas: a WebGPU canvas is
 * empty again once the browser has shown it. Does nothing on WebGL2, which keeps its picture.
 */
export function presentMainCanvas(): void {
  asWebGpu(getMainGlContext())?.present();
}

/**
 * The main view's pixels (RGBA, bottom row first) as drawn when this is called. WebGL2 waits for the GPU; WebGPU delivers
 * them a moment later.
 */
export async function readMainViewPixels(width: number, height: number): Promise<Uint8Array> {
  const gl = requireMainGl();
  const pixels = new Uint8Array(width * height * 4);
  const webGpu = asWebGpu(gl);

  if (!webGpu) {
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  } else if (!(await webGpu.readPixelsAsync(0, 0, width, height, gl.UNSIGNED_BYTE, pixels))) {
    throw new Error('The main view could not be read');
  }

  return pixels;
}

/** Which graphics API draws the main view. */
export function getGraphicsApiName(): 'webgpu' | 'webgl2' | 'webgl' {
  const gl = getMainGlContext();

  if (asWebGpu(gl)) {
    return 'webgpu';
  }

  return 'WebGL2RenderingContext' in globalThis && gl instanceof WebGL2RenderingContext ? 'webgl2' : 'webgl';
}

/** The framebuffer the post-processing chain draws into this frame, or null. For first-party passes that draw into the main view. */
export function getMainPostProcessingBuffer(): WebGLFramebuffer | null {
  return ServiceLocator.getRenderer()?.postProcessingManager?.curBuffer ?? null;
}

/** The main camera while a first-party plugin steers it (see {@link borrowMainCamera}). */
export interface BorrowedCamera {
  /** Move the scene's floating origin: the inertial point (km) drawn at 0, 0, 0. Call it before the frame is drawn, every frame the point moves. */
  setOrigin(eciKm: readonly [number, number, number]): void;
  /** Things within this distance (km) of the origin move with it. Without it, frame averaging takes them for part of the Earth and they shake. */
  setRiderRadius(km: number): void;
  /** Projection times view, without the sub-pixel offset of frame averaging: for placing labels over the picture. */
  steadyViewProjection(): mat4;
  /** Give the camera back in the default Earth view. */
  release(): void;
}

/** Outside {@link CameraType}, so no engine behavior tied to a camera type applies while a plugin holds the camera. */
const BORROWED_CAMERA_TYPE = 40 as CameraType;

/**
 * Hand the main camera to one first-party plugin that flies its own craft. `aim` writes the view matrix each frame, relative to
 * the origin set with {@link BorrowedCamera.setOrigin} (row 0 right, row 1 forward, row 2 up; km). The engine keeps the projection.
 * Unlike a public camera mode, the origin moves, which is what keeps meter-size objects exact at orbital distances.
 */
export function borrowMainCamera(aim: (viewMatrix: mat4) => void, paneId?: string): BorrowedCamera {
  const camera = paneId === undefined ? ServiceLocator.getMainCamera() : ServiceLocator.getViewportManager()?.viewports.find((pane) => pane.id === paneId)?.camera;

  if (!camera) {
    throw new Error(`Camera pane missing: ${paneId}`);
  }

  camera.registerCameraModeDelegate(BORROWED_CAMERA_TYPE, {
    draw: () => aim(camera.matrixWorldInverse),
    update: () => undefined,
    zoomWheel: () => true,
    handleDrag: () => true,
    onEnter: () => undefined,
    onExit: () => undefined,
  });
  camera.cameraType = BORROWED_CAMERA_TYPE;

  return {
    setOrigin: ([x, y, z]) => {
      camera.worldShiftOverride = [-x, -y, -z];
    },
    setRiderRadius: (km) => {
      camera.riderRadiusKm = km;
    },
    steadyViewProjection: () => {
      const renderer = ServiceLocator.getRenderer();

      return renderer.steadyProjectionCameraMatrix ?? renderer.projectionCameraMatrix;
    },
    release: () => {
      camera.worldShiftOverride = null;
      camera.riderRadiusKm = 0;
      camera.cameraType = CameraType.FIXED_TO_EARTH;
    },
  };
}

/** The writable per-object RGBA colour buffer the dots shader reads. First-party offscreen passes that repaint dots (the exposure simulator); everything else uses the colour commands. */
export function getHostColorData(): Float32Array {
  return ServiceLocator.getColorSchemeManager().colorData;
}

/** Opaque snapshot of the `drawOptionalScenery` listeners (see {@link snapshotOptionalScenery}). */
export interface OptionalScenerySnapshot {
  readonly callbacks: ReadonlySet<unknown>;
  /** @internal */
  readonly handlers: readonly unknown[];
}

/** Snapshot the optional-scenery draw listeners so an offscreen capture can suspend and restore them. */
export function snapshotOptionalScenery(): OptionalScenerySnapshot {
  const handlers = [...(HostEventBus.getInstance().events[EventBusEvent.drawOptionalScenery] ?? [])];

  return { callbacks: new Set(handlers.map((h) => h.cb)), handlers };
}

/** Remove every optional-scenery draw listener (ground mesh, cardinal labels) for the duration of a capture. */
export function suspendOptionalScenery(): void {
  HostEventBus.getInstance().events[EventBusEvent.drawOptionalScenery] = [];
}

/** Drop optional-scenery listeners registered after `snapshot` was taken (a plugin re-registered itself mid-capture). */
export function stripLateOptionalScenery(snapshot: OptionalScenerySnapshot): void {
  const bus = HostEventBus.getInstance();
  const current = bus.events[EventBusEvent.drawOptionalScenery];

  if (current?.length) {
    bus.events[EventBusEvent.drawOptionalScenery] = current.filter((h) => snapshot.callbacks.has(h.cb));
  }
}

/** Restore the snapshot, keeping listeners other code registered during the capture. */
export function restoreOptionalScenery(snapshot: OptionalScenerySnapshot): void {
  const bus = HostEventBus.getInstance();
  const current = bus.events[EventBusEvent.drawOptionalScenery] ?? [];

  bus.events[EventBusEvent.drawOptionalScenery] = [...(snapshot.handlers as typeof current), ...current.filter((h) => !snapshot.callbacks.has(h.cb))];
}

/**
 * Let the clouds fade out near the ground (the default), or keep them at full strength at every camera height.
 * No-op before the earth exists.
 */
export function setCloudAltitudeFade(isOn: boolean): void {
  const earth = earth_();

  if (earth) {
    earth.isCloudAltitudeFade = isOn;
  }
}

let surfaceEarth_: Earth | null = null;
let surfaceHandle_: EarthSurfaceHandle | null = null;

/** Live handle on the earth surface (same object for the same earth), or null before the earth exists. */
export function getEarthSurface(): EarthSurfaceHandle | null {
  const earth = earth_();

  if (!earth) {
    return null;
  }
  if (surfaceEarth_ !== earth || !surfaceHandle_) {
    surfaceEarth_ = earth;
    surfaceHandle_ = {
      get shaders() {
        return earth.shaders;
      },
      get surfaceMesh() {
        return earth.surfaceMesh;
      },
      set surfaceMesh(mesh: Mesh) {
        earth.surfaceMesh = mesh;
      },
      get surfaceScenery() {
        return earth.surfaceScenery;
      },
      set surfaceScenery(scenery: EarthSurfaceScenery) {
        earth.surfaceScenery = scenery;
      },
    };
  }

  return surfaceHandle_;
}

/** Rebuild the earth from the current graphics settings (textures, style). No-op before the earth exists. */
export function reinitEarth(): void {
  earth_()?.init();
}

/** Rebuild the skybox from the current graphics settings. No-op before the scene or renderer exists. */
export function reinitSkybox(): void {
  const skybox = scene_()?.skybox;
  const gl = getMainGlContext();

  if (skybox && gl) {
    skybox.init(gl);
  }
}

/** True when the earth texture of `kind` at `quality` has been downloaded (false before the earth exists). */
export function isEarthTextureLoaded(kind: EarthTextureKind, quality: string): boolean {
  const earth = earth_();

  if (!earth) {
    return false;
  }
  const textures: Record<EarthTextureKind, Record<string, unknown>> = {
    day: earth.textureDay,
    night: earth.textureNight,
    spec: earth.textureSpec,
    bump: earth.textureBump,
  };

  return !!textures[kind]?.[quality];
}

/** Install (or clear) the hook that draws the Milky Way in place of the skybox pictures. Works before the scene exists. */
export function setSkyBackgroundHook(hook: SkyBackgroundHook | null): void {
  SkyBoxSphere.backgroundHook = hook;
}

/** Install (or clear) the hook that streams a planet's or moon's map in detail. Works before the scene exists. */
export function setStreamedMapHook(hook: StreamedMapHook | null): void {
  streamedMapSource.hook = hook;
}

/** True when the Milky Way texture that serves `quality` has been downloaded (false before the skybox exists). */
export function isMilkyWayTextureLoaded(quality: string): boolean {
  const textures = scene_()?.skybox?.textureMilkyWay as Record<string, unknown> | undefined;

  return !!textures?.[SkyBoxSphere.pictureQuality(quality as MilkyWayTextureQuality)];
}

/** Id of the satellite the swath layer follows, -1 when it is off or before the scene exists. */
export function getSwathTargetId(): number {
  return scene_()?.swathFactory?.targetId ?? -1;
}

/** Start (or move) the swath layer to a satellite; id -1 or null params stops it. */
export function setSwathTarget(id: number, params: SwathParams | null): void {
  scene_()?.swathFactory?.setTarget(id, params);
}

/** Change the swath drawing parameters for the current target. */
export function setSwathParams(params: SwathParams): void {
  scene_()?.swathFactory?.setParams(params);
}

/** Rebuild the swath after a global display flag changed. */
export function refreshSwath(): void {
  scene_()?.swathFactory?.refresh();
}

/** Stop the swath layer and drop its geometry. */
export function clearSwath(): void {
  scene_()?.swathFactory?.clear();
}

/**
 * Show (or clear with null) the coverage overlay texture on the earth surface shader, with an optional opacity 0..1.
 * First-party coverage analysis only. Returns false before the earth exists. RangeError for an opacity outside 0..1.
 */
export function setEarthCoverageOverlay(texture: WebGLTexture | null, opacity?: number): boolean {
  if (typeof opacity !== 'undefined' && (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)) {
    throw new RangeError(`setEarthCoverageOverlay: opacity must be in [0, 1], got ${String(opacity)}`);
  }
  const earth = earth_();

  if (!earth) {
    return false;
  }
  if (typeof opacity === 'undefined') {
    earth.setCoverageOverlay(texture, texture !== null);
  } else {
    earth.setCoverageOverlay(texture, texture !== null, opacity);
  }

  return true;
}

/** Switch the earth texture style and reload the current textures (earth look presets). Returns false before the earth exists. */
export function setEarthTextureStyle(style: EarthTextureStyle): boolean {
  if (!Object.values(EarthTextureStyle).includes(style)) {
    throw new TypeError(`setEarthTextureStyle: unknown style ${String(style)}`);
  }
  const earth = earth_();

  if (!earth) {
    return false;
  }
  earth.changeEarthTextureStyle(style);

  return true;
}

/**
 * Add a surface overlay to the earth surface shader (replaces an overlay with the same id). Dispose the result to
 * remove it; it is also removed when the earth is rebuilt. Returns null before the earth exists.
 */
export function registerEarthSurfaceOverlay(overlay: EarthSurfaceOverlay): Disposable | null {
  return earth_()?.registerSurfaceOverlay(overlay) ?? null;
}

/** Render the host scene with the main camera into the current target (first-party offscreen capture passes). */
export function renderHostFrame(): void {
  const scene = scene_();
  const renderer = ServiceLocator.getRenderer();
  const camera = ServiceLocator.getMainCamera();

  if (scene && renderer && camera) {
    renderer.render(scene, camera);
  }
}

/** The earth textures and light direction the earth draws with this frame, for first-party map views. */
export interface EarthMapTextures {
  /** Day texture for the current style and quality, or null while it loads. */
  readonly day: WebGLTexture | null;
  /** Night texture for the current style and quality, or null while it loads. */
  readonly night: WebGLTexture | null;
  /** Political boundaries texture, or null when off. */
  readonly political: WebGLTexture | null;
  /** Direction to the sun. Live typed-readonly reference, updated each frame. */
  readonly lightDirection: ArrayLike<number>;
}

/** The earth's current map textures, or null before the earth exists. */
export function getEarthMapTextures(): EarthMapTextures | null {
  const earth = earth_();

  if (!earth) {
    return null;
  }
  const sm = settingsManager;

  return Object.freeze({
    day: earth.textureDay[sm.earthTextureStyle + sm.earthDayTextureQuality] ?? null,
    night: earth.textureNight[sm.earthTextureStyle + sm.earthNightTextureQuality] ?? null,
    political: earth.politicalTexture,
    lightDirection: earth.lightDirection,
  });
}
