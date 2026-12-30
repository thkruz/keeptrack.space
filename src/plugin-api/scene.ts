/**
 * Plugin API 2.0 scene service and scene commands (v14, P9d).
 *
 * `keepTrackApi.getScene()` returns {@link SceneService}: a frozen read-only view of the sun, the celestial bodies and
 * the frame timing. Everything that changes the scene is a command function below: orbit paths and textures of a
 * body, the search box, the covariance bubbles and the sensor field-of-view meshes. No engine class appears in any
 * signature here; the app's `Scene` stays first-party.
 */
import { SatSelection as HostSatSelection } from '@app/app/ui/sat-selection';
import type { SolarBody } from '@app/engine/core/interfaces';
import type { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import type { ConeMesh } from '@app/engine/rendering/draw-manager/cone-mesh';
import type { FrustumMesh } from '@app/engine/rendering/draw-manager/frustum-mesh';
import type { BaseObject, Degrees, Kilometers, TemeVec3 } from '@ootk/src/main';
import { PluginApiUnavailableError } from './catalog-commands';
import type { ReadonlyVec3Value } from './math-types';

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

/** A position in kilometres (TEME ECI). */
export type ScenePositionKm = Readonly<TemeVec3>;

/** The sun as plugins see it. */
export interface SunView {
  /**
   * Sun position at the current simulation time, TEME ECI km. Brought up to the current simulation time on read.
   * Live typed-readonly reference: the host replaces the object when the time changes and never edits it in place,
   * so a reference you keep is a consistent snapshot. Safe to read every frame.
   */
  readonly eci: ScenePositionKm;
  /**
   * Sun draw position: ECI plus the scene's world shift, updated once per frame. Live typed-readonly reference,
   * safe to read every frame; copy it to keep a value.
   */
  readonly position: ReadonlyVec3Value;
  /** Sun position at `date`, TEME ECI km, as a new array. */
  getEci(date: Date): readonly [number, number, number];
}

/** A planet, dwarf planet, asteroid, moon or deep-space probe the scene draws. */
export interface CelestialBodyView {
  /** The body id (`SolarBody` value, or the probe id for a deep-space satellite). */
  readonly id: string;
  /** The body this one orbits, or null (planets orbit the sun and report null). */
  readonly parentId: string | null;
  /** Radius the camera zoom floor is a multiple of (km): the longest semi-axis for an irregular body. */
  /** Mean radius, km. */
  readonly radiusKm: number;
  readonly zoomFloorRadiusKm: number;
  /** Draw position, updated each frame. Live typed-readonly reference, safe to read every frame. */
  readonly position: ReadonlyVec3Value;
  /** Whether the full orbit path is drawn. */
  readonly isOrbitPathVisible: boolean;
}

/** What `keepTrackApi.getScene()` returns. Wrapped: frozen, `null` prototype, the same object on every call. */
export interface SceneService {
  /** The sun. Same object on every read. */
  readonly sun: SunView;
  /** Mean draw time of the recent frames, ms. */
  readonly averageDrawTime: number;
  /**
   * Offset (km) the current camera pass subtracts from world positions; zero unless a view re-centers the
   * world (planet focus, offscreen capture). Read it each frame: the host swaps the array per camera pass,
   * so a stored reference goes stale.
   */
  readonly worldShift: readonly number[];
  /** A celestial body by id (`SolarBody` value or deep-space probe id), or null when it is not loaded. Earth and the sun are not bodies here. */
  getBody(id: SolarBody | string): CelestialBodyView | null;
  /** Ids of the loaded deep-space probes (pass them to `getBody` or `setBodyOrbitPathVisible`). */
  getDeepSpaceSatelliteIds(): readonly string[];
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

const scene_ = (): Scene | null => ServiceLocator.getScene() ?? null;

const requireScene_ = (fn: string): Scene => {
  const scene = scene_();

  if (!scene) {
    throw new PluginApiUnavailableError(`${fn}: the scene is not built yet`);
  }

  return scene;
};

const ZERO_: ReadonlyVec3Value = Object.freeze([0, 0, 0]) as unknown as ReadonlyVec3Value;
const ZERO_ECI_: ScenePositionKm = Object.freeze({ x: 0 as Kilometers, y: 0 as Kilometers, z: 0 as Kilometers });

const bodyOf_ = (id: unknown): CelestialBody | null => {
  if (typeof id !== 'string' || id === 'Earth' || id === 'Sun') {
    return null;
  }
  const body = scene_()?.getBodyById(id as SolarBody) as unknown;

  return body && typeof (body as Partial<CelestialBody>).drawFullOrbitPath === 'function' ? (body as CelestialBody) : null;
};

const bodyViews_ = new WeakMap<object, CelestialBodyView>();

const bodyView_ = (id: string, body: CelestialBody): CelestialBodyView => {
  let view = bodyViews_.get(body);

  if (!view) {
    view = Object.freeze(
      Object.create(null, {
        id: { enumerable: true, value: id },
        parentId: { enumerable: true, get: () => (body.parentBody as string | undefined) ?? null },
        radiusKm: { enumerable: true, value: body.RADIUS },
        zoomFloorRadiusKm: { enumerable: true, get: () => body.zoomFloorRadiusKm },
        position: { enumerable: true, get: () => body.position as unknown as ReadonlyVec3Value },
        isOrbitPathVisible: { enumerable: true, get: () => body.isDrawOrbitPath === true },
      }) as CelestialBodyView
    );
    bodyViews_.set(body, view);
  }

  return view;
};

const sunView_: SunView = Object.freeze(
  Object.create(null, {
    eci: {
      enumerable: true,
      get: (): ScenePositionKm => {
        // The host updates the sun's ECI position at the start of every frame (Scene.update).
        return scene_()?.sun?.eci ?? ZERO_ECI_;
      },
    },
    position: { enumerable: true, get: (): ReadonlyVec3Value => scene_()?.sun?.position ?? ZERO_ },
    getEci: {
      enumerable: true,
      value: (date: Date): readonly [number, number, number] => {
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
          throw new TypeError('getScene().sun.getEci: date must be a valid Date');
        }
        const eci = requireScene_('getScene().sun.getEci').sun.getEci(date);

        return [eci[0], eci[1], eci[2]];
      },
    },
  }) as SunView
);

const ZERO_SHIFT_: readonly number[] = Object.freeze([0, 0, 0]);

/** The one scene service object; members resolve the scene on each call. */
export const sceneService: SceneService = Object.freeze(
  Object.create(null, {
    sun: { enumerable: true, value: sunView_ },
    averageDrawTime: { enumerable: true, get: () => scene_()?.averageDrawTime ?? 0 },
    worldShift: { enumerable: true, get: (): readonly number[] => scene_()?.worldShift ?? ZERO_SHIFT_ },
    getBody: {
      enumerable: true,
      value: (id: SolarBody | string): CelestialBodyView | null => {
        const body = bodyOf_(id);

        return body ? bodyView_(id, body) : null;
      },
    },
    getDeepSpaceSatelliteIds: { enumerable: true, value: (): readonly string[] => Object.freeze(Object.keys(scene_()?.deepSpaceSatellites ?? {})) },
  }) as SceneService
);

// ---------------------------------------------------------------------------
// Body commands
// ---------------------------------------------------------------------------

const requireBodyId_ = (fn: string, id: unknown): void => {
  if (typeof id !== 'string' || id.length === 0) {
    throw new TypeError(`${fn}: id must be a non-empty string`);
  }
};

/** Show or hide a body's full orbit path. Returns false when the body is not loaded. Throws TypeError for a bad id. */
export function setBodyOrbitPathVisible(id: SolarBody | string, isVisible: boolean): boolean {
  requireBodyId_('setBodyOrbitPathVisible', id);
  // Earth's heliocentric path lives on the Earth object (drawn with the planets from a Sun-centred view).
  const body =
    id === 'Earth' ? ((scene_()?.earth as unknown as Pick<CelestialBody, 'isDrawOrbitPath' | 'drawFullOrbitPath' | 'hideFullOrbitPath'> | undefined) ?? null) : bodyOf_(id);

  if (!body) {
    return false;
  }
  if (isVisible) {
    body.isDrawOrbitPath = true;
    body.drawFullOrbitPath();
  } else {
    body.hideFullOrbitPath();
  }

  return true;
}

/** Draw the Moon's orbit around the Earth (not around the sun). Returns false when the Moon is not loaded. */
export function showMoonOrbitAroundEarth(): boolean {
  const moon = scene_()?.moons?.Moon;

  if (!moon) {
    return false;
  }
  moon.drawFullOrbitPathRelativeToEarth();

  return true;
}

/** Load a body's best texture (when the camera goes to it). Returns false when the body is not loaded. */
export function useHighestQualityBodyTexture(id: SolarBody | string): boolean {
  requireBodyId_('useHighestQualityBodyTexture', id);
  const target = id === 'Earth' ? (scene_()?.earth ?? null) : bodyOf_(id);

  if (!target) {
    return false;
  }
  target.useHighestQualityTexture();

  return true;
}

/** Size of a body's pickable dot (0 hides it). Returns false when the body or its dot is not loaded. RangeError unless size is finite and >= 0. */
export function setBodyDotSize(id: SolarBody | string, size: number): boolean {
  requireBodyId_('setBodyDotSize', id);
  if (!Number.isFinite(size) || size < 0) {
    throw new RangeError(`setBodyDotSize: size must be a finite number >= 0, got ${String(size)}`);
  }
  const target = id === 'Earth' ? ((scene_()?.earth as unknown as CelestialBody | undefined) ?? null) : bodyOf_(id);
  if (!target?.planetObject) {
    return false;
  }
  target.planetObject.setHoverDotSize(size);

  return true;
}

// ---------------------------------------------------------------------------
// Search box and covariance bubbles
// ---------------------------------------------------------------------------

const requireKm_ = (fn: string, name: string, value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${fn}: ${name} must be a finite number >= 0, got ${String(value)}`);
  }

  return value;
};

/** Size of the search box drawn around the primary object, km along u, v, w (all 0 hides it). RangeError for a negative or non-finite size. */
export function setSearchBoxSize(u: number, v: number, w: number): void {
  const fn = 'setSearchBoxSize';

  requireScene_(fn).searchBox.setCubeSize(requireKm_(fn, 'u', u) as Kilometers, requireKm_(fn, 'v', v) as Kilometers, requireKm_(fn, 'w', w) as Kilometers);
}

/** Which selected object a covariance bubble belongs to. */
export type CovarianceBubbleTarget = 'primary' | 'secondary';

/**
 * Radii of the covariance bubble drawn around the primary or secondary object, km (radial, cross-track, in-track).
 * The bubble shows while `isDrawCovarianceEllipsoid` is on; the host creates the Three.js shape when needed. The radii are also kept on the
 * selection (`SatSelection.getInstance().primarySatCovMatrix` or `secondarySatCovMatrix`), the values a reselect rebuilds the bubble from.
 * TypeError for a bad target, RangeError for a radius that is negative or not finite.
 */
export function setCovarianceBubbleRadii(target: CovarianceBubbleTarget, radii: ReadonlyVec3Value): void {
  const fn = 'setCovarianceBubbleRadii';

  if (target !== 'primary' && target !== 'secondary') {
    throw new TypeError(`${fn}: target must be 'primary' or 'secondary'`);
  }
  if (!Array.isArray(radii) && !ArrayBuffer.isView(radii)) {
    throw new TypeError(`${fn}: radii must be three numbers`);
  }
  const value: [number, number, number] = [requireKm_(fn, 'radii[0]', radii[0]), requireKm_(fn, 'radii[1]', radii[1]), requireKm_(fn, 'radii[2]', radii[2])];
  const scene = requireScene_(fn);
  (target === 'primary' ? scene.primaryCovBubble : scene.secondaryCovBubble).setRadii(value);
  // The selection keeps the same radii, so the bubble can be rebuilt after a reselect (`SatSelection.primarySatCovMatrix`).
  if (target === 'primary') {
    HostSatSelection.getInstance().primarySatCovMatrix = value;
  } else {
    HostSatSelection.getInstance().secondarySatCovMatrix = value;
  }
}

// ---------------------------------------------------------------------------
// Sensor field-of-view meshes (cones and frustums attached to an object)
// ---------------------------------------------------------------------------

/** The two field-of-view shapes. */
export type FovMeshShape = 'cone' | 'frustum';

/** RGBA, each 0..1. */
export type FovMeshColor = readonly [number, number, number, number];

/** A field-of-view mesh as plugins see it: a frozen copy taken when you asked. */
export interface FovMeshView {
  readonly shape: FovMeshShape;
  /** Catalog id of the object the mesh is attached to. */
  readonly sourceId: number;
  readonly sourceName: string;
  /** Catalog id of the object the mesh points at, or -1 when it points at the Earth's centre (or a fixed direction). */
  readonly targetId: number;
  readonly targetName: string | null;
  readonly color: FovMeshColor;
  /** Cone half angle (deg); null for a frustum. */
  readonly fieldOfView: number | null;
  /** Frustum angles (deg) and distances (km); null for a cone. */
  readonly horizontalFov: number | null;
  readonly verticalFov: number | null;
  readonly nearDistance: number | null;
  readonly farDistance: number | null;
  readonly rollAngle: number | null;
  /** Direction offsets of a free-pointing frustum (deg); 0 for a cone. */
  readonly azimuthOffset: number;
  readonly elevationOffset: number;
}

/** Which mesh: the source object, its target (-1 or omitted for none) and, for a frustum, its direction offsets. */
export interface FovMeshKey {
  readonly sourceId: number;
  readonly targetId?: number;
  readonly azimuthOffset?: number;
  readonly elevationOffset?: number;
}

export interface FovConeOptions {
  /** Half angle, deg, in (0, 180]. */
  readonly fieldOfView: number;
  readonly color?: FovMeshColor;
  /** Point at this object instead of the Earth's centre. */
  readonly targetId?: number;
}

export interface FovFrustumOptions {
  /** Angles in (0, 180] deg. */
  readonly horizontalFov: number;
  readonly verticalFov: number;
  /** km; near >= 0 and far > near. */
  readonly nearDistance: number;
  readonly farDistance: number;
  readonly color?: FovMeshColor;
  readonly rollAngle?: number;
  readonly targetId?: number;
  readonly azimuthOffset?: number;
  readonly elevationOffset?: number;
}

type AnyFovMesh = ConeMesh | FrustumMesh;

const fovView_ = (shape: FovMeshShape, mesh: AnyFovMesh): FovMeshView => {
  const isFrustum = shape === 'frustum';
  const f = mesh as FrustumMesh;

  return Object.freeze({
    shape,
    sourceId: Number(mesh.obj.id),
    sourceName: mesh.obj.name ?? '',
    targetId: mesh.targetObj ? Number(mesh.targetObj.id) : -1,
    targetName: mesh.targetObj?.name ?? null,
    color: Object.freeze([...mesh.color]) as unknown as FovMeshColor,
    fieldOfView: isFrustum ? null : (mesh as ConeMesh).fieldOfView,
    horizontalFov: isFrustum ? f.horizontalFov : null,
    verticalFov: isFrustum ? f.verticalFov : null,
    nearDistance: isFrustum ? f.nearDistance : null,
    farDistance: isFrustum ? f.farDistance : null,
    rollAngle: isFrustum ? f.rollAngle : null,
    azimuthOffset: isFrustum ? f.azimuthOffset : 0,
    elevationOffset: isFrustum ? f.elevationOffset : 0,
  });
};

const requireShape_ = (fn: string, shape: unknown): FovMeshShape => {
  if (shape !== 'cone' && shape !== 'frustum') {
    throw new TypeError(`${fn}: shape must be 'cone' or 'frustum'`);
  }

  return shape;
};

const requireId_ = (fn: string, name: string, id: unknown): number => {
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) {
    throw new RangeError(`${fn}: ${name} must be an integer >= 0, got ${String(id)}`);
  }

  return id;
};

const requireObject_ = (fn: string, name: string, id: unknown): BaseObject => {
  const obj = ServiceLocator.getCatalogManager()?.getObject(requireId_(fn, name, id)) ?? null;

  if (!obj) {
    throw new RangeError(`${fn}: no object with ${name} ${String(id)}`);
  }

  return obj;
};

const requireColor_ = (fn: string, color: unknown): [number, number, number, number] | undefined => {
  if (typeof color === 'undefined') {
    return undefined;
  }
  if (!Array.isArray(color) || color.length !== 4 || color.some((c) => typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > 1)) {
    throw new RangeError(`${fn}: color must be four numbers in [0, 1]`);
  }

  return [color[0], color[1], color[2], color[3]];
};

const requireAngle_ = (fn: string, name: string, value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 180) {
    throw new RangeError(`${fn}: ${name} must be in (0, 180] degrees, got ${String(value)}`);
  }

  return value;
};

const optionalFinite_ = (fn: string, name: string, value: unknown): number => {
  if (typeof value === 'undefined') {
    return 0;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${fn}: ${name} must be a finite number, got ${String(value)}`);
  }

  return value;
};

const optionalTarget_ = (fn: string, targetId: unknown): number => (typeof targetId === 'undefined' || targetId === -1 ? -1 : requireId_(fn, 'targetId', targetId));

const matches_ = (mesh: AnyFovMesh, sourceId: number, targetId: number, az: number | null, el: number | null): boolean => {
  if (Number(mesh.obj.id) !== sourceId || (mesh.targetObj ? Number(mesh.targetObj.id) : -1) !== targetId) {
    return false;
  }
  if (az === null) {
    return true;
  }
  const f = mesh as FrustumMesh;

  return (f.azimuthOffset || 0) === az && (f.elevationOffset || 0) === (el ?? 0);
};

const findMesh_ = (scene: Scene, shape: FovMeshShape, key: FovMeshKey, fn: string): AnyFovMesh | undefined => {
  const sourceId = requireId_(fn, 'sourceId', key?.sourceId);
  const targetId = optionalTarget_(fn, key.targetId);

  if (shape === 'cone') {
    return scene.coneFactory.meshes.find((m) => matches_(m, sourceId, targetId, null, null));
  }

  return scene.frustumFactory.meshes.find((m) =>
    matches_(m, sourceId, targetId, optionalFinite_(fn, 'azimuthOffset', key.azimuthOffset), optionalFinite_(fn, 'elevationOffset', key.elevationOffset))
  );
};

/** Every field-of-view mesh in the scene (cones first), or only one shape. Frozen copies. */
export function listFovMeshes(shape?: FovMeshShape): readonly FovMeshView[] {
  if (typeof shape !== 'undefined') {
    requireShape_('listFovMeshes', shape);
  }
  const scene = scene_();

  if (!scene) {
    return Object.freeze([]);
  }
  const cones = shape === 'frustum' ? [] : scene.coneFactory.meshes.map((m) => fovView_('cone', m));
  const frustums = shape === 'cone' ? [] : scene.frustumFactory.meshes.map((m) => fovView_('frustum', m));

  return Object.freeze([...cones, ...frustums]);
}

/** The mesh with this key, or null. A frustum also matches on its direction offsets (0 when omitted). */
export function findFovMesh(shape: FovMeshShape, key: FovMeshKey): FovMeshView | null {
  const fn = 'findFovMesh';
  const s = requireShape_(fn, shape);
  const scene = scene_();
  const mesh = scene ? findMesh_(scene, s, key ?? ({} as FovMeshKey), fn) : undefined;

  return mesh ? fovView_(s, mesh) : null;
}

/**
 * Add a cone to object `sourceId`, or change the cone it already has for the same target. With no options the cone
 * uses the defaults from {@link setDefaultFovConeOptions}. Returns the cone. RangeError for an unknown object or an
 * out-of-range option; PluginApiUnavailableError before the scene exists.
 */
export function setFovCone(sourceId: number, options?: FovConeOptions): FovMeshView {
  const fn = 'setFovCone';
  const source = requireObject_(fn, 'sourceId', sourceId);
  const targetId = optionalTarget_(fn, options?.targetId);
  const target = targetId === -1 ? undefined : requireObject_(fn, 'targetId', targetId);
  const scene = requireScene_(fn);
  const factory = scene.coneFactory;
  const existing = factory.meshes.find((m) => matches_(m, Number(source.id), targetId, null, null));

  if (options) {
    const settings = { fieldOfView: requireAngle_(fn, 'fieldOfView', options.fieldOfView) as Degrees, color: requireColor_(fn, options.color), targetObj: target };

    if (existing) {
      existing.editSettings(settings);
    } else {
      factory.generateMesh(source, settings);
    }
  } else if (!existing) {
    if (target) {
      throw new TypeError(`${fn}: a cone with a target needs options`);
    }
    factory.generateMesh(source);
  }
  const mesh = factory.meshes.find((m) => matches_(m, Number(source.id), targetId, null, null));

  if (!mesh) {
    throw new PluginApiUnavailableError(`${fn}: the cone was not created`);
  }

  return fovView_('cone', mesh);
}

/**
 * Add a frustum to object `sourceId`, or change the one it already has with the same target and direction offsets.
 * Returns the frustum. RangeError for an unknown object or an out-of-range option.
 */
export function setFovFrustum(sourceId: number, options: FovFrustumOptions): FovMeshView {
  const fn = 'setFovFrustum';
  const source = requireObject_(fn, 'sourceId', sourceId);

  if (!options || typeof options !== 'object') {
    throw new TypeError(`${fn}: options are required`);
  }
  const targetId = optionalTarget_(fn, options.targetId);
  const target = targetId === -1 ? undefined : requireObject_(fn, 'targetId', targetId);
  const near = requireKm_(fn, 'nearDistance', options.nearDistance);
  const far = requireKm_(fn, 'farDistance', options.farDistance);

  if (far <= near) {
    throw new RangeError(`${fn}: farDistance must be greater than nearDistance`);
  }
  const az = optionalFinite_(fn, 'azimuthOffset', options.azimuthOffset);
  const el = optionalFinite_(fn, 'elevationOffset', options.elevationOffset);
  const settings = {
    horizontalFov: requireAngle_(fn, 'horizontalFov', options.horizontalFov) as Degrees,
    verticalFov: requireAngle_(fn, 'verticalFov', options.verticalFov) as Degrees,
    nearDistance: near as Kilometers,
    farDistance: far as Kilometers,
    color: requireColor_(fn, options.color),
    rollAngle: optionalFinite_(fn, 'rollAngle', options.rollAngle) as Degrees,
    targetObj: target,
    azimuthOffset: az as Degrees,
    elevationOffset: el as Degrees,
  };
  const factory = requireScene_(fn).frustumFactory;
  const find = () => factory.meshes.find((m) => matches_(m, Number(source.id), targetId, az, el));
  const existing = find();

  if (existing) {
    existing.editSettings(settings);
  } else {
    factory.generateMesh(source, settings);
  }
  const mesh = find();

  if (!mesh) {
    throw new PluginApiUnavailableError(`${fn}: the frustum was not created`);
  }

  return fovView_('frustum', mesh);
}

/** Remove the mesh with this key. Returns whether one was removed. */
export function removeFovMesh(shape: FovMeshShape, key: FovMeshKey): boolean {
  const fn = 'removeFovMesh';
  const s = requireShape_(fn, shape);
  const scene = scene_();

  if (!scene) {
    return false;
  }
  const mesh = findMesh_(scene, s, key ?? ({} as FovMeshKey), fn);

  if (!mesh) {
    return false;
  }
  if (s === 'cone') {
    scene.coneFactory.remove(scene.coneFactory.meshes.indexOf(mesh as ConeMesh));
  } else {
    scene.frustumFactory.remove(scene.frustumFactory.meshes.indexOf(mesh as FrustumMesh));
  }

  return true;
}

/** Remove every field-of-view mesh, or every mesh of one shape. Returns how many were removed. */
export function clearFovMeshes(shape?: FovMeshShape): number {
  if (typeof shape !== 'undefined') {
    requireShape_('clearFovMeshes', shape);
  }
  const scene = scene_();
  let count = 0;

  if (!scene) {
    return 0;
  }
  if (shape !== 'frustum') {
    while (scene.coneFactory.meshes.length > 0) {
      scene.coneFactory.remove(0);
      count++;
    }
  }
  if (shape !== 'cone') {
    while (scene.frustumFactory.meshes.length > 0) {
      scene.frustumFactory.remove(0);
      count++;
    }
  }

  return count;
}

/** Default cone used when {@link setFovCone} gets no options (the keyboard shortcut and toggle buttons use it). */
export function setDefaultFovConeOptions(options: Omit<FovConeOptions, 'targetId'>): void {
  const fn = 'setDefaultFovConeOptions';

  requireScene_(fn).coneFactory.editSettings({ fieldOfView: requireAngle_(fn, 'fieldOfView', options?.fieldOfView) as Degrees, color: requireColor_(fn, options.color) });
}

/**
 * Stop drawing the scene while your own full-screen page hides it, so that the graphics chip works for that page only.
 * Time, positions and events go on. Call the returned function when the page closes; the scene is drawn again once every
 * caller has done so. Calling it twice does no harm. The canvas keeps its last picture, so do not leave it in view.
 */
export function coverScene(): () => void {
  const covers = ServiceLocator.getRenderer()?.sceneCovers;

  if (!covers) {
    throw new PluginApiUnavailableError('coverScene: the renderer is not ready');
  }
  const cover = Symbol('cover');

  covers.add(cover);

  return () => {
    covers.delete(cover);
  };
}
