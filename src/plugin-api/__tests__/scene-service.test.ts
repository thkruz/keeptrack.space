import { SatSelection as HostSatSelection } from '@app/app/ui/sat-selection';
import { ServiceLocator } from '@app/engine/core/service-locator';
import {
  clearFovMeshes,
  findFovMesh,
  keepTrackApi,
  listFovMeshes,
  removeFovMesh,
  setBodyDotSize,
  setBodyOrbitPathVisible,
  setCovarianceBubbleRadii,
  setDefaultFovConeOptions,
  setFovCone,
  setFovFrustum,
  setSearchBoxSize,
  showMoonOrbitAroundEarth,
  useHighestQualityBodyTexture,
} from '@keeptrack/plugin-api';
import { setEarthCoverageOverlay, setEarthTextureStyle } from '@keeptrack/plugin-api/internal';
import { vi } from 'vitest';

interface FakeMesh {
  obj: { id: number; name: string };
  targetObj?: { id: number; name: string };
  color: number[];
  fieldOfView?: number;
  horizontalFov?: number;
  verticalFov?: number;
  nearDistance?: number;
  farDistance?: number;
  rollAngle?: number;
  azimuthOffset?: number;
  elevationOffset?: number;
  editSettings: (s: Record<string, unknown>) => void;
}

const fakeFactory = () => {
  const meshes: FakeMesh[] = [];

  return {
    meshes,
    editSettings: vi.fn(),
    generateMesh: vi.fn((obj: FakeMesh['obj'], settings: Record<string, unknown> = {}) => {
      const mesh: FakeMesh = {
        obj,
        targetObj: settings.targetObj as FakeMesh['obj'] | undefined,
        color: (settings.color as number[]) ?? [0.5, 0.5, 0.5, 0.15],
        fieldOfView: (settings.fieldOfView as number) ?? 3,
        horizontalFov: settings.horizontalFov as number,
        verticalFov: settings.verticalFov as number,
        nearDistance: settings.nearDistance as number,
        farDistance: settings.farDistance as number,
        rollAngle: (settings.rollAngle as number) ?? 0,
        azimuthOffset: (settings.azimuthOffset as number) ?? 0,
        elevationOffset: (settings.elevationOffset as number) ?? 0,
        // Like the engine meshes: an omitted color or target keeps the current one.
        editSettings: vi.fn((s: Record<string, unknown>) => Object.assign(mesh, Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v !== 'undefined')))),
      };

      meshes.push(mesh);
    }),
    remove: vi.fn((i: number) => meshes.splice(i, 1)),
  };
};

const fakeBody = (id: string, parentBody: string | null = null) => ({
  id,
  parentBody,
  RADIUS: 1737,
  zoomFloorRadiusKm: 1800,
  position: [1, 2, 3],
  isDrawOrbitPath: false,
  drawFullOrbitPath: vi.fn(),
  hideFullOrbitPath: vi.fn(),
  useHighestQualityTexture: vi.fn(),
  planetObject: { setHoverDotSize: vi.fn() },
});

let scene: ReturnType<typeof makeScene>;

const makeScene = () => {
  const moon = fakeBody('Moon', 'Earth');
  const probe = fakeBody('JUNO');

  return {
    moon,
    probe,
    sun: { eci: { x: 1, y: 2, z: 3 }, position: [4, 5, 6], getEci: vi.fn(() => [7, 8, 9]), updateEci: vi.fn() },
    earth: { setCoverageOverlay: vi.fn(), changeEarthTextureStyle: vi.fn(), planetObject: { setHoverDotSize: vi.fn() } },
    worldShift: [10, 20, 30],
    averageDrawTime: 12,
    deepSpaceSatellites: { JUNO: probe },
    getBodyById: (id: string) => ({ Moon: moon, JUNO: probe })[id] ?? null,
    coneFactory: fakeFactory(),
    frustumFactory: fakeFactory(),
    searchBox: { setCubeSize: vi.fn() },
    primaryCovBubble: { setRadii: vi.fn() },
    secondaryCovBubble: { setRadii: vi.fn() },
  };
};

const objects: Record<number, { id: number; name: string }> = { 1: { id: 1, name: 'SAT A' }, 2: { id: 2, name: 'SAT B' } };

beforeEach(() => {
  scene = makeScene();
  vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene as never);
  vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: (id: number) => objects[id] ?? null } as never);
  vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl: {} } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('keepTrackApi.getScene() (SceneService)', () => {
  it('is one frozen null-prototype object that hides the scene graph', () => {
    const service = keepTrackApi.getScene();

    expect(keepTrackApi.getScene()).toBe(service);
    expect(Object.isFrozen(service)).toBe(true);
    expect(Object.getPrototypeOf(service)).toBeNull();
    for (const hidden of ['earth', 'coneFactory', 'frustumFactory', 'getBodyById', 'planets', 'moons', 'skybox', 'searchBox', 'primaryCovBubble', 'init', 'update']) {
      expect((service as unknown as Record<string, unknown>)[hidden]).toBeUndefined();
    }
  });

  it('reads the sun, draw time and world shift from the current scene', () => {
    const service = keepTrackApi.getScene();

    expect(service.sun.eci).toBe(scene.sun.eci);
    expect(service.sun.position).toBe(scene.sun.position);
    expect(service.sun.getEci(new Date(0))).toEqual([7, 8, 9]);
    expect(() => service.sun.getEci(new Date(Number.NaN))).toThrow(TypeError);
    expect(scene.sun.updateEci).not.toHaveBeenCalled();
    expect(service.averageDrawTime).toBe(12);
    expect(service.worldShift).toEqual([10, 20, 30]);
  });

  it('returns frozen body views, null for Earth, the sun and unknown ids', () => {
    const service = keepTrackApi.getScene();
    const moon = service.getBody('Moon');

    expect(moon).toMatchObject({ id: 'Moon', parentId: 'Earth', radiusKm: 1737, zoomFloorRadiusKm: 1800, isOrbitPathVisible: false });
    expect(moon?.position).toBe(scene.moon.position);
    expect(Object.isFrozen(moon)).toBe(true);
    expect((moon as unknown as Record<string, unknown>).drawFullOrbitPath).toBeUndefined();
    expect(service.getBody('Earth')).toBeNull();
    expect(service.getBody('Sun')).toBeNull();
    expect(service.getBody('Nowhere')).toBeNull();
    expect(service.getDeepSpaceSatelliteIds()).toEqual(['JUNO']);
  });
});

describe('scene commands', () => {
  it('shows and hides orbit paths and upgrades textures by body id', () => {
    expect(setBodyOrbitPathVisible('Moon', true)).toBe(true);
    expect(scene.moon.drawFullOrbitPath).toHaveBeenCalled();
    expect(keepTrackApi.getScene().getBody('Moon')?.isOrbitPathVisible).toBe(true);
    expect(setBodyOrbitPathVisible('JUNO', false)).toBe(true);
    expect(scene.probe.hideFullOrbitPath).toHaveBeenCalled();
    expect(setBodyOrbitPathVisible('Nowhere', true)).toBe(false);
    expect(useHighestQualityBodyTexture('Moon')).toBe(true);
    expect(scene.moon.useHighestQualityTexture).toHaveBeenCalled();
    expect(typeof showMoonOrbitAroundEarth()).toBe('boolean');
  });

  it('validates dot size, search box and covariance radii', () => {
    expect(setBodyDotSize('Moon', 2)).toBe(true);
    expect(scene.moon.planetObject.setHoverDotSize).toHaveBeenCalledWith({}, 2);
    expect(() => setBodyDotSize('Moon', -1)).toThrow(RangeError);
    setSearchBoxSize(1, 2, 3);
    expect(scene.searchBox.setCubeSize).toHaveBeenCalledWith(1, 2, 3);
    expect(() => setSearchBoxSize(1, Number.NaN, 3)).toThrow(RangeError);
    setCovarianceBubbleRadii('secondary', [4, 5, 6]);
    expect(scene.secondaryCovBubble.setRadii).toHaveBeenCalledWith({}, [4, 5, 6]);
    expect(HostSatSelection.getInstance().secondarySatCovMatrix).toEqual([4, 5, 6]);
    expect(() => setCovarianceBubbleRadii('tertiary' as never, [1, 1, 1])).toThrow(TypeError);
    expect(() => setCovarianceBubbleRadii('primary', [1, -1, 1])).toThrow(RangeError);
  });

  it('adds, updates, finds, lists and removes field-of-view cones', () => {
    const cone = setFovCone(1, { fieldOfView: 10, color: [1, 0, 0, 0.5] });

    expect(cone).toMatchObject({ shape: 'cone', sourceId: 1, sourceName: 'SAT A', targetId: -1, fieldOfView: 10, color: [1, 0, 0, 0.5] });
    expect(Object.isFrozen(cone)).toBe(true);
    setFovCone(1, { fieldOfView: 20 });
    expect(scene.coneFactory.generateMesh).toHaveBeenCalledTimes(1);
    expect(findFovMesh('cone', { sourceId: 1 })?.fieldOfView).toBe(20);
    setFovCone(1, { fieldOfView: 5, targetId: 2 });
    expect(listFovMeshes('cone').map((m) => m.targetId)).toEqual([-1, 2]);
    expect(findFovMesh('cone', { sourceId: 1, targetId: 2 })?.targetName).toBe('SAT B');
    expect(removeFovMesh('cone', { sourceId: 1, targetId: 2 })).toBe(true);
    expect(removeFovMesh('cone', { sourceId: 1, targetId: 2 })).toBe(false);
    expect(clearFovMeshes()).toBe(1);
    expect(listFovMeshes()).toEqual([]);
  });

  it('rejects bad cone and frustum input', () => {
    expect(() => setFovCone(99)).toThrow(RangeError);
    expect(() => setFovCone(1, { fieldOfView: 0 })).toThrow(RangeError);
    expect(() => setFovCone(1, { fieldOfView: 10, color: [2, 0, 0, 1] })).toThrow(RangeError);
    expect(() => setFovFrustum(1, { horizontalFov: 10, verticalFov: 10, nearDistance: 100, farDistance: 50 })).toThrow(RangeError);
    expect(() => findFovMesh('sphere' as never, { sourceId: 1 })).toThrow();
    expect(() => removeFovMesh('cone', { sourceId: -1 })).toThrow(RangeError);
    expect(() => setDefaultFovConeOptions({ fieldOfView: 200 })).toThrow(RangeError);
  });

  it('keys frustums on target and direction offsets', () => {
    const base = { horizontalFov: 10, verticalFov: 5, nearDistance: 0, farDistance: 1000 };

    setFovFrustum(1, base);
    setFovFrustum(1, { ...base, azimuthOffset: 30, elevationOffset: 10 });
    setFovFrustum(1, { ...base, horizontalFov: 20, azimuthOffset: 30, elevationOffset: 10 });
    expect(scene.frustumFactory.generateMesh).toHaveBeenCalledTimes(2);
    expect(findFovMesh('frustum', { sourceId: 1, azimuthOffset: 30, elevationOffset: 10 })?.horizontalFov).toBe(20);
    expect(removeFovMesh('frustum', { sourceId: 1 })).toBe(true);
    expect(listFovMeshes('frustum')).toHaveLength(1);
    setDefaultFovConeOptions({ fieldOfView: 7 });
    expect(scene.coneFactory.editSettings).toHaveBeenCalledWith(expect.objectContaining({ fieldOfView: 7 }));
  });
});

describe('first-party earth hooks (/internal)', () => {
  it('validates the coverage overlay opacity and the texture style', () => {
    expect(setEarthCoverageOverlay(null)).toBe(true);
    expect(scene.earth.setCoverageOverlay).toHaveBeenCalledWith(null, false);
    expect(() => setEarthCoverageOverlay(null, 2)).toThrow(RangeError);
    expect(() => setEarthTextureStyle('nope' as never)).toThrow(TypeError);
  });
});
