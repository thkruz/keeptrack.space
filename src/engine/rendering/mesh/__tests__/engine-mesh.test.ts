import { ServiceLocator } from '@app/engine/core/service-locator';
import { GLB_VERTEX_LAYOUT } from '@app/engine/rendering/mesh/mesh-layout';
import { MeshRegistry } from '@app/engine/rendering/mesh/mesh-registry';
import { MeshRenderer } from '@app/engine/rendering/mesh/mesh-renderer';
import * as models from '@app/engine/rendering/three/models';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { mat3, mat4 } from 'gl-matrix';
import { vi } from 'vitest';

const view = { view: mat4.create() } as never;
const drawSpy = vi.fn(() => true);
describe('MeshRegistry', () => {
  let registry: MeshRegistry;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gl = () => global.mocks.glMock as any;
  const meshModel = (name: string) => ({ name }) as never;

  beforeEach(() => {
    registry = new MeshRegistry();
  });

  it('tries GLB then OBJ once, shares the pending fallback, and caches success', async () => {
    const binary = { supports: () => true, load: vi.fn().mockRejectedValue(new Error('bad GLB')) };
    const legacy = { supports: () => true, load: vi.fn().mockResolvedValue(meshModel('iss')) };

    registry.registerLoader(binary, ['.glb']);
    registry.registerLoader(legacy, ['.obj']);
    const urls = ['/iss.glb?v=1', '/iss.obj'];
    const [a, b] = await Promise.all([registry.load('iss', urls, gl()), registry.load('iss', urls, gl())]);

    expect(a).toBe(b);
    expect(await registry.load('iss', urls, gl())).toBe(a);
    expect(binary.load).toHaveBeenCalledTimes(1);
    expect(legacy.load).toHaveBeenCalledTimes(1);
    expect(registry.isLoadingOrFailed('iss')).toBe(false);
  });

  it('does not request OBJ when GLB succeeds', async () => {
    const binary = { supports: () => true, load: vi.fn().mockResolvedValue(meshModel('iss')) };
    const legacy = { supports: () => true, load: vi.fn() };

    registry.registerLoader(binary, ['.glb']);
    registry.registerLoader(legacy, ['.obj']);
    await registry.load('iss', ['/iss.glb', '/iss.obj'], gl());
    expect(legacy.load).not.toHaveBeenCalled();
  });

  it('returns undefined for an unknown mesh and routes by file extension', async () => {
    expect(registry.get('missing')).toBeUndefined();

    const loader = { supports: () => true, load: vi.fn(() => Promise.resolve(meshModel('teapot'))) };

    registry.registerLoader(loader as never, ['.obj']);

    const mesh = await registry.load('teapot', 'http://x/teapot.obj', gl());

    expect(mesh).toStrictEqual({ name: 'teapot' });
    expect(loader.load).toHaveBeenCalledWith('teapot', 'http://x/teapot.obj', gl());
    expect(registry.get('teapot')).toStrictEqual({ name: 'teapot' });
  });

  it('serves a second load of the same mesh from cache without refetching', async () => {
    const loader = { supports: () => true, load: vi.fn(() => Promise.resolve(meshModel('teapot'))) };

    registry.registerLoader(loader as never, ['.obj']);

    const first = await registry.load('teapot', 'http://x/teapot.obj', gl());
    // A later render frame asks for the same mesh again — it must hit the cache, not the loader.
    const second = await registry.load('teapot', 'http://x/teapot.obj', gl());

    expect(second).toBe(first);
    expect(loader.load).toHaveBeenCalledTimes(1);
  });

  it('throws when no loader is registered for the extension', async () => {
    await expect(registry.load('x', 'http://x/model.fbx', gl())).rejects.toThrow(/No loader/u);
  });

  it('throws when the loader resolves to a null mesh', async () => {
    const loader = { supports: () => true, load: vi.fn(() => Promise.resolve(null)) };

    registry.registerLoader(loader as never, ['.obj']);

    await expect(registry.load('x', 'http://x/bad.obj', gl())).rejects.toThrow(/Failed to load/u);
  });

  it('does not refetch a url after it failed, and keeps rejecting', async () => {
    const loader = { supports: () => true, load: vi.fn(() => Promise.reject(new Error('Failed to fetch'))) };

    registry.registerLoader(loader as never, ['.obj']);

    await expect(registry.load('x', 'http://x/gone.obj', gl())).rejects.toThrow(/Failed to fetch/u);
    // Second call (e.g. the very next render frame) must reject without hitting the loader again.
    await expect(registry.load('x', 'http://x/gone.obj', gl())).rejects.toThrow(/previously failed/u);
    expect(loader.load).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent loads of the same url', async () => {
    let resolveFn: (m: unknown) => void = () => undefined;
    const pending = new Promise((r) => {
      resolveFn = r;
    });
    const loader = { supports: () => true, load: vi.fn(() => pending) };

    registry.registerLoader(loader as never, ['.obj']);

    const p1 = registry.load('dup', 'http://x/dup.obj', gl());
    const p2 = registry.load('dup', 'http://x/dup.obj', gl());

    resolveFn(meshModel('dup'));
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1).toBe(r2);
    expect(loader.load).toHaveBeenCalledTimes(1);
  });
});

describe('MeshRenderer', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gl = () => global.mocks.glMock as any;

  const fakeMeshManager = (over: Record<string, unknown> = {}) => ({
    isReady: true,
    nMatrix_: mat3.create(),
    mvMatrix_: mat4.create(),
    currentMeshObject: {
      id: 1,
      inSun: 1,
      model: {
        layout: GLB_VERTEX_LAYOUT,
        geometry: { vertices: new Float32Array(60), indices: new Uint16Array([0, 1, 2]) },
      },
    },
    prepareFlagDecal: () => null,
    earthshine: { direction: [0, 0, -1], strength: 0, color: [1, 1, 1] },
    ...over,
  });

  let savedFlags: Record<string, unknown>;

  beforeEach(() => {
    setupStandardEnvironment();
    savedFlags = {
      disableUI: settingsManager.disableUI,
      isDrawLess: settingsManager.isDrawLess,
      noMeshManager: settingsManager.noMeshManager,
      nearZoomLevel: settingsManager.nearZoomLevel,
    };
    settingsManager.disableUI = false;
    settingsManager.isDrawLess = false;
    settingsManager.noMeshManager = false;
    settingsManager.nearZoomLevel = 1_000_000;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (ServiceLocator.getMainCamera() as any).state.camDistBuffer = 0;
    // glMock methods are shared vi.fns — reset their call history each test.
    vi.clearAllMocks();
    vi.spyOn(models, 'getModelLayer').mockReturnValue({ draw: drawSpy } as never);
  });

  afterEach(() => {
    Object.assign(settingsManager, savedFlags);
    vi.restoreAllMocks();
  });

  it('submits model geometry to Three without building a legacy program', () => {
    const program = vi.spyOn(gl(), 'createProgram');
    const elements = vi.spyOn(gl(), 'drawElements');
    const mm = fakeMeshManager();
    const renderer = new MeshRenderer(mm as never, gl());
    expect(program).not.toHaveBeenCalled();
    expect(renderer.drawWithThree(view, 'scenery')).toBe(true);
    expect(drawSpy).toHaveBeenCalledWith(expect.objectContaining({ model: mm.currentMeshObject.model, flag: null }), view, 'scenery');
    expect(elements).not.toHaveBeenCalled();
  });
  it('skips missing geometry and invalid selection', () => {
    const mm = fakeMeshManager();
    const renderer = new MeshRenderer(mm as never, gl());
    expect(renderer.isDrawable).toBe(true);
    mm.currentMeshObject.id = -1;
    expect(renderer.isDrawable).toBe(false);
    mm.currentMeshObject.id = 1;
    mm.currentMeshObject.model.geometry.indices = new Uint16Array();
    expect(renderer.drawWithThree(view)).toBe(false);
    expect(drawSpy).not.toHaveBeenCalled();
  });
  it.each(['disableUI', 'isDrawLess', 'noMeshManager'] as const)('respects %s', (key) => {
    settingsManager[key] = true;
    expect(new MeshRenderer(fakeMeshManager() as never, gl()).isDrawable).toBe(false);
  });
  it('requires a ready manager and a close camera', () => {
    expect(new MeshRenderer(fakeMeshManager({ isReady: false }) as never, gl()).isDrawable).toBe(false);
    settingsManager.nearZoomLevel = 0;
    expect(new MeshRenderer(fakeMeshManager() as never, gl()).isDrawable).toBe(false);
  });
  it('supplies local light and keeps ambient shading in eclipse', () => {
    const lightDirection = [0, 1, 0];
    const mm = fakeMeshManager({ lightDirection });
    const renderer = new MeshRenderer(mm as never, gl());
    renderer.drawWithThree(view);
    expect(drawSpy).toHaveBeenCalledWith(expect.objectContaining({ sun: lightDirection, sunModel: new Float32Array(lightDirection) }), view, 'canvas');
    mm.currentMeshObject.inSun = 0;
    renderer.drawWithThree(view);
    expect(drawSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sunModel: null, earthshine: mm.earthshine }), view, 'canvas');
  });
  it('uses the camera zoom distance when a deep-space satellite is the centered body', () => {
    const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
    const camera = ServiceLocator.getMainCamera();
    const scene = ServiceLocator.getScene();
    const savedCenter = settingsManager.centerBody;
    const savedProbes = scene.deepSpaceSatellites;
    const zoomSpy = vi.spyOn(camera, 'calcDistanceBasedOnZoom').mockReturnValue(5_000_000);

    scene.deepSpaceSatellites = { probe: {} } as never;
    settingsManager.centerBody = 'probe' as never;
    renderer.drawWithThree(view);

    expect(zoomSpy).toHaveBeenCalled();
    expect(drawSpy).not.toHaveBeenCalled();

    zoomSpy.mockReturnValue(10);
    renderer.drawWithThree(view);

    expect(drawSpy).toHaveBeenCalledTimes(1);

    // A flight is leaving it: the zoom is already that of a far planet, the camera is still near the probe.
    zoomSpy.mockReturnValue(5_000_000);
    settingsManager.centerBody = savedCenter;
    scene.applyWorldShiftForCamera({ transition: { heldWorldShift: [0, 0, 0], heldBody: 'probe' } } as never);
    const savedView = camera.matrixWorldInverse;

    camera.matrixWorldInverse = mat4.fromTranslation(mat4.create(), [0, 10, 0]);
    renderer.drawWithThree(view);
    expect(drawSpy).toHaveBeenCalledTimes(2);
    camera.matrixWorldInverse = mat4.fromTranslation(mat4.create(), [0, 5_000_000, 0]);
    renderer.drawWithThree(view);
    expect(drawSpy).toHaveBeenCalledTimes(2);
    camera.matrixWorldInverse = savedView;
    scene.applyWorldShiftForCamera(null);

    scene.deepSpaceSatellites = savedProbes;
    settingsManager.centerBody = savedCenter;
  });
});
