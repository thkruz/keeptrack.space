import { ServiceLocator } from '@app/engine/core/service-locator';
import { GLB_VERTEX_LAYOUT } from '@app/engine/rendering/mesh/mesh-layout';
import { MeshRegistry } from '@app/engine/rendering/mesh/mesh-registry';
import { MeshRenderer } from '@app/engine/rendering/mesh/mesh-renderer';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { mat3, mat4 } from 'gl-matrix';
import { vi } from 'vitest';
import { OBJ } from 'webgl-obj-loader';

// A real OBJ vertex layout so MeshRenderer.applyAttributePointers_ runs the genuine
// attribute-binding path (it reads layout.attributeMap[key].{size,type,...}).
const realLayout = () =>
  new OBJ.Layout(OBJ.Layout.POSITION, OBJ.Layout.NORMAL, OBJ.Layout.UV, OBJ.Layout.AMBIENT, OBJ.Layout.DIFFUSE, OBJ.Layout.SPECULAR, OBJ.Layout.SPECULAR_EXPONENT);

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
        mesh: {},
        layout: realLayout(),
        buffers: { vertexBuffer: {}, indexBuffer: {}, indexCount: 3, useUint32Indices: false },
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
  });

  afterEach(() => {
    Object.assign(settingsManager, savedFlags);
    vi.restoreAllMocks();
  });

  describe('flag decal', () => {
    const named = () => vi.spyOn(gl(), 'getUniformLocation').mockImplementation((_p: unknown, name: string) => ({ name }) as never);
    const flagEnabledWrites = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.filter(([loc]) => (loc as { name?: string } | null)?.name === 'uFlagEnabled').map(([, v]) => v);

    it('declares the decal uniforms in the fragment shader', () => {
      const sourceSpy = vi.spyOn(gl(), 'shaderSource');

      const renderer = new MeshRenderer(fakeMeshManager() as never, gl());

      expect(renderer).toBeDefined();
      const sources = sourceSpy.mock.calls.map(([, src]) => src as string);

      expect(sources.some((src) => src.includes('uniform float uFlagEnabled') && src.includes('uFlagEnabled > 0.5'))).toBe(true);
      expect(sources.some((src) => src.includes('out vec3 vModelPos'))).toBe(true);
    });

    it('fetches uniform locations once at init, never per draw', () => {
      const locSpy = named();
      const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
      const afterInit = locSpy.mock.calls.length;

      expect(locSpy.mock.calls.map(([, n]) => n)).toEqual(expect.arrayContaining(['uFlagEnabled', 'uFlagAtlas', 'uFlagCell', 'uDecalDir', 'uDecalHalfSize', 'uFlagAlpha']));
      renderer.draw(mat4.create(), mat4.create());
      renderer.draw(mat4.create(), mat4.create());
      expect(locSpy.mock.calls.length).toBe(afterInit);
    });

    it('writes uFlagEnabled = 0 when the decal is off', () => {
      named();
      const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
      const f1Spy = vi.spyOn(gl(), 'uniform1f');

      renderer.draw(mat4.create(), mat4.create());

      expect(flagEnabledWrites(f1Spy)).toEqual([0]);
    });

    it('writes uFlagEnabled = 1 and the decal uniforms when the manager supplies an atlas', () => {
      named();
      const base = fakeMeshManager();
      const mm = fakeMeshManager({
        prepareFlagDecal: () => ({ atlas: true }),
        decalBasis: { dir: new Float32Array([0, 0, 1]), u: new Float32Array([1, 0, 0]), v: new Float32Array([0, 1, 0]) },
        currentMeshObject: {
          ...base.currentMeshObject,
          model: { ...base.currentMeshObject.model, bounds: { center: new Float32Array([0, 0, 0]), radius: 2 } },
          flag: { objectId: 1, enabled: true, cell: new Float32Array([0, 0, 0.1, 0.1]) },
        },
      });
      const renderer = new MeshRenderer(mm as never, gl());
      const f1Spy = vi.spyOn(gl(), 'uniform1f');
      const v3Spy = vi.spyOn(gl(), 'uniform3fv');

      settingsManager.flagDecalScale = 0.35;
      renderer.draw(mat4.create(), mat4.create());

      expect(flagEnabledWrites(f1Spy)).toEqual([1]);
      // Half size = radius 2 * scale 0.35 = 0.7.
      const half = f1Spy.mock.calls.find(([loc]) => (loc as { name?: string }).name === 'uDecalHalfSize')?.[1] as number;

      expect(half).toBeCloseTo(0.7, 9);
      expect(v3Spy.mock.calls.some(([loc]) => (loc as { name?: string }).name === 'uDecalDir')).toBe(true);
    });
  });

  it('compiles shaders on construction', () => {
    const createShaderSpy = vi.spyOn(gl(), 'createShader');

    const renderer = new MeshRenderer(fakeMeshManager() as never, gl());

    expect(renderer).toBeDefined();
    expect(createShaderSpy).toHaveBeenCalled();
  });

  it('draws the current mesh through the GL pipeline', () => {
    const mm = fakeMeshManager();
    const renderer = new MeshRenderer(mm as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');

    const attribSpy = vi.spyOn(gl(), 'vertexAttribPointer');

    renderer.draw(mat4.create(), mat4.create());

    expect(drawSpy).toHaveBeenCalledWith(gl().TRIANGLES, 3, gl().UNSIGNED_SHORT, 0);
    // The attribute-binding path actually runs now (real GLint locations + real layout).
    expect(attribSpy).toHaveBeenCalled();
    expect(attribSpy.mock.calls[0][2]).toBe(gl().FLOAT);
  });

  it('warns and skips binding when an attribute location is not found (-1)', () => {
    const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
    const attribSpy = vi.spyOn(gl(), 'vertexAttribPointer');

    vi.spyOn(gl(), 'getAttribLocation').mockReturnValue(-1);

    renderer.draw(mat4.create(), mat4.create());

    expect(attribSpy).not.toHaveBeenCalled();
  });

  it('uses the 32-bit index path when the model requests them', () => {
    const mm = fakeMeshManager();

    mm.currentMeshObject.model.buffers.useUint32Indices = true;
    mm.currentMeshObject.model.buffers.indexCount = 70_000;
    const renderer = new MeshRenderer(mm as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');

    renderer.draw(mat4.create(), mat4.create());

    expect(drawSpy).toHaveBeenCalledWith(gl().TRIANGLES, 70_000, gl().UNSIGNED_INT, 0);
  });

  it('skips drawing when UI is disabled, the manager is not ready, or buffers are missing', () => {
    const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');

    settingsManager.disableUI = true;
    renderer.draw(mat4.create(), mat4.create());
    settingsManager.disableUI = false;

    renderer.draw(mat4.create(), mat4.create()); // ready manager → draws
    expect(drawSpy).toHaveBeenCalledTimes(1);

    const notReady = new MeshRenderer(fakeMeshManager({ isReady: false }) as never, gl());

    notReady.draw(mat4.create(), mat4.create());
    expect(drawSpy).toHaveBeenCalledTimes(1);
  });

  it('skips drawing when the camera is beyond the near-zoom level', () => {
    const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');

    settingsManager.nearZoomLevel = -1; // camDistBuffer 0 >= -1 → bail
    renderer.draw(mat4.create(), mat4.create());

    expect(drawSpy).not.toHaveBeenCalled();
  });

  it('skips drawing when drawLess or noMeshManager is set', () => {
    const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');

    settingsManager.isDrawLess = true;
    renderer.draw(mat4.create(), mat4.create());
    settingsManager.isDrawLess = false;
    settingsManager.noMeshManager = true;
    renderer.draw(mat4.create(), mat4.create());

    expect(drawSpy).not.toHaveBeenCalled();
  });

  it('skips drawing while the model buffers are still downloading', () => {
    const mm = fakeMeshManager();

    mm.currentMeshObject.model.buffers = undefined as never;
    const renderer = new MeshRenderer(mm as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');

    renderer.draw(mat4.create(), mat4.create());

    expect(drawSpy).not.toHaveBeenCalled();
  });

  it('skips drawing when no object is selected (id -1 or undefined)', () => {
    const mm = fakeMeshManager();
    const renderer = new MeshRenderer(mm as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');

    mm.currentMeshObject.id = -1;
    renderer.draw(mat4.create(), mat4.create());
    mm.currentMeshObject.id = undefined as never;
    renderer.draw(mat4.create(), mat4.create());

    expect(drawSpy).not.toHaveBeenCalled();
  });

  it('uses the camera zoom distance when a deep-space satellite is the centered body', () => {
    const renderer = new MeshRenderer(fakeMeshManager() as never, gl());
    const drawSpy = vi.spyOn(gl(), 'drawElements');
    const camera = ServiceLocator.getMainCamera();
    const scene = ServiceLocator.getScene();
    const savedCenter = settingsManager.centerBody;
    const savedProbes = scene.deepSpaceSatellites;
    const zoomSpy = vi.spyOn(camera, 'calcDistanceBasedOnZoom').mockReturnValue(5_000_000);

    scene.deepSpaceSatellites = { probe: {} } as never;
    settingsManager.centerBody = 'probe' as never;
    renderer.draw(mat4.create(), mat4.create());

    expect(zoomSpy).toHaveBeenCalled();
    expect(drawSpy).not.toHaveBeenCalled();

    zoomSpy.mockReturnValue(10);
    renderer.draw(mat4.create(), mat4.create());

    expect(drawSpy).toHaveBeenCalledTimes(1);

    // A flight is leaving it: the zoom is already that of a far planet, the camera is still near the probe.
    zoomSpy.mockReturnValue(5_000_000);
    settingsManager.centerBody = savedCenter;
    scene.applyWorldShiftForCamera({ transition: { heldWorldShift: [0, 0, 0], heldBody: 'probe' } } as never);
    const savedView = camera.matrixWorldInverse;

    camera.matrixWorldInverse = mat4.fromTranslation(mat4.create(), [0, 10, 0]);
    renderer.draw(mat4.create(), mat4.create());
    expect(drawSpy).toHaveBeenCalledTimes(2);
    camera.matrixWorldInverse = mat4.fromTranslation(mat4.create(), [0, 5_000_000, 0]);
    renderer.draw(mat4.create(), mat4.create());
    expect(drawSpy).toHaveBeenCalledTimes(2);
    camera.matrixWorldInverse = savedView;
    scene.applyWorldShiftForCamera(null);

    scene.deepSpaceSatellites = savedProbes;
    settingsManager.centerBody = savedCenter;
  });

  it('lights with the body light direction when the manager supplies one, else the earth direction', () => {
    const mm = fakeMeshManager({ lightDirection: [0, 1, 0] });
    const renderer = new MeshRenderer(mm as never, gl());
    const uniformSpy = vi.spyOn(gl(), 'uniform3fv');

    renderer.draw(mat4.create(), mat4.create());

    expect(uniformSpy.mock.calls.some(([, v]) => (v as number[])[1] === 1)).toBe(true);

    uniformSpy.mockClear();
    mm.lightDirection = null as never;
    const earthDir = ServiceLocator.getScene().earth.lightDirection;

    renderer.draw(mat4.create(), mat4.create());

    expect(uniformSpy.mock.calls.some(([, v]) => v === earthDir)).toBe(true);
  });

  it('drawOcclusion runs the occlusion program', () => {
    const mm = fakeMeshManager();
    const renderer = new MeshRenderer(mm as never, gl());
    const occlusionPrgm = {
      program: {},
      attrSetup: vi.fn(),
      uniformSetup: vi.fn(),
      uniform: { uWorldOffset: {} },
      attrOff: vi.fn(),
    };

    renderer.drawOcclusion(mat4.create(), mat4.create(), occlusionPrgm as never, {} as never);

    expect(occlusionPrgm.attrSetup).toHaveBeenCalled();
    expect(occlusionPrgm.uniformSetup).toHaveBeenCalled();
    expect(occlusionPrgm.attrOff).toHaveBeenCalled();
  });

  it('draws GLB color and occlusion passes using its own vertex stride', () => {
    const mm = fakeMeshManager();

    delete (mm.currentMeshObject.model as { mesh?: unknown }).mesh;
    mm.currentMeshObject.model.layout = GLB_VERTEX_LAYOUT as never;
    const renderer = new MeshRenderer(mm as never, gl());
    const draw = vi.spyOn(gl(), 'drawElements');
    const pointers = vi.spyOn(gl(), 'vertexAttribPointer');
    const occlusion = { program: {}, attrSetup: vi.fn(), uniformSetup: vi.fn(), uniform: { uWorldOffset: {} }, attrOff: vi.fn() };

    renderer.draw(mat4.create(), mat4.create());
    renderer.drawOcclusion(mat4.create(), mat4.create(), occlusion as never, {} as never);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(pointers.mock.calls.some((call) => call[4] === 72)).toBe(true);
    expect(occlusion.attrSetup).toHaveBeenCalledWith(mm.currentMeshObject.model.buffers.vertexBuffer, 72);
  });
});
