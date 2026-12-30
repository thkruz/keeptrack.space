import { createMeshModelProvider } from '@app/app/rendering/rendering-hooks';
import { FeatureProviders } from '@app/engine/core/feature-providers';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { MeshManager } from '@app/engine/rendering/mesh-manager';
import { PayloadStatus, SpaceObjectType } from '@ootk/src/main';
import { vi } from 'vitest';

type Internals = {
  meshRegistry_: unknown;
  graphics_: unknown;
  framedModelKey_: string;
  loadMesh_: (name: string) => void;
};

type FakeSat = Record<string, unknown>;

describe('MeshManager.update', () => {
  let mm: MeshManager;
  let registry: { get: ReturnType<typeof vi.fn>; isLoadingOrFailed: ReturnType<typeof vi.fn> };
  let loadSpy: ReturnType<typeof vi.fn>;
  let renderedPos: number[];
  let dtAdjusted: number;
  let camera: { state: { minDistanceFromTarget: number | null; camDistBuffer: number }; fov: number; getAspectRatio: () => number } | null;
  let worldShift: number[];
  const internals = () => mm as unknown as Internals;

  const makeSat = (over: FakeSat = {}): FakeSat => ({
    id: 5,
    type: SpaceObjectType.DEBRIS,
    inclination: 51,
    position: { x: 7000, y: 0, z: 0 },
    country: '',
    isSatellite: () => true,
    isMissile: () => false,
    ...over,
  });

  beforeEach(() => {
    mm = new MeshManager();
    registry = {
      get: vi.fn().mockReturnValue({ id: 1, name: 'sat2', mesh: {}, layout: { stride: 12 }, geometry: { vertices: new Float32Array(9), indices: new Uint16Array([0, 1, 2]) } }),
      isLoadingOrFailed: vi.fn().mockReturnValue(false),
    };
    loadSpy = vi.fn();
    mm.currentMeshObject.model = { id: 1, name: 'sat2', mesh: {} as never };
    internals().meshRegistry_ = registry;
    FeatureProviders.setMeshModel({ ...createMeshModelProvider(), resolveModel: () => 'sat2', isRegisteredModel: () => false });
    internals().loadMesh_ = loadSpy as never;
    renderedPos = [7000, 0, 0];
    dtAdjusted = 2;
    camera = null;
    worldShift = [0, 0, 0];
    settingsManager.meshRotation = { x: 0, y: 0, z: 0 } as never;
    settingsManager.modelsOnSatelliteViewOverride = false;
    settingsManager.meshOverride = null as never;
    vi.spyOn(ServiceLocator, 'getDotsManager').mockImplementation(() => ({ getRenderedPositionArray: () => renderedPos }) as never);
    vi.spyOn(ServiceLocator, 'getScene').mockImplementation(() => ({ earth: { lightDirection: [1, 0, 0] } }) as never);
    vi.spyOn(ServiceLocator, 'getRenderer').mockImplementation(() => ({ dtAdjusted }) as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockImplementation(() => camera as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockImplementation(() => ({ getObject: () => null }) as never);
    vi.spyOn(Scene, 'getInstance').mockImplementation(() => ({ worldShift, sun: { eci: { x: 1e8, y: 0, z: 0 } } }) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores objects that are neither satellites nor missiles', () => {
    mm.lightDirection = [0, 0, 1] as never;
    mm.update(new Date(), makeSat({ isSatellite: () => false }) as never);

    expect(mm.lightDirection).toEqual([0, 0, 1]);
    expect(mm.mvMatrix_).toBeUndefined();
  });

  it('places a satellite at its rendered position plus the world shift and clears the body light direction', () => {
    worldShift = [1, 2, 3];
    renderedPos = [10, 20, 30];
    mm.lightDirection = [0, 0, 1] as never;
    mm.update(new Date(), makeSat() as never);

    expect(mm.lightDirection).toBeNull();
    expect(mm.currentMeshObject.id).toBe(5);
    expect(mm.mvMatrix_[12]).toBeCloseTo(11, 6);
    expect(mm.mvMatrix_[13]).toBeCloseTo(22, 6);
    expect(mm.mvMatrix_[14]).toBeCloseTo(33, 6);
  });

  it('lights a craft far from Earth from the Sun as seen from the craft', () => {
    // As far out as the Sun and level with it: seen from here the Sun is to the left, seen from Earth it is ahead.
    renderedPos = [1e8, 1e8, 0];
    mm.update(new Date(), makeSat() as never);

    expect(Array.from(mm.lightDirection!)).toEqual([0, -1, 0]);
  });

  it('uses the generic model and no flag while no model provider is registered', () => {
    FeatureProviders.setMeshModel(null);
    mm.update(new Date(), makeSat({ country: 'US' }) as never);

    expect(registry.get).toHaveBeenCalledWith('sat2');
    expect(mm.currentMeshObject.flag?.enabled).toBe(false);
  });

  it('asks the provider for the model name of the object', () => {
    const resolveModel = vi.fn().mockReturnValue('iss');

    FeatureProviders.setMeshModel({ ...createMeshModelProvider(), resolveModel });
    mm.update(new Date(), makeSat() as never);

    expect(resolveModel).toHaveBeenCalled();
    expect(registry.get).toHaveBeenCalledWith('iss');
  });

  it('builds a normal matrix from the model-view matrix', () => {
    mm.update(new Date(), makeSat() as never);

    expect(mm.nMatrix_).toHaveLength(9);
    expect(mm.nMatrix_[0]).toBeCloseTo(Math.cos((mm.currentMeshObject.rotation.y * Math.PI) / 180) * Math.cos((mm.currentMeshObject.rotation.z * Math.PI) / 180), 5);
  });

  it('resolves the flag once per object id', () => {
    mm.update(new Date(), makeSat({ country: 'US' }) as never);

    expect(mm.currentMeshObject.flag?.objectId).toBe(5);
    expect(mm.currentMeshObject.flag?.enabled).toBe(true);

    mm.currentMeshObject.flag!.enabled = false;
    mm.update(new Date(), makeSat({ country: 'US' }) as never);

    expect(mm.currentMeshObject.flag?.enabled).toBe(false);
  });

  it('loads a missing mesh only when it is not already loading or failed', () => {
    mm.currentMeshObject.model = { id: 1, name: 'sat2' };
    registry.get.mockReturnValue({ id: 1, name: 'sat2' });
    mm.update(new Date(), makeSat() as never);

    expect(loadSpy).toHaveBeenCalledWith('sat2');

    loadSpy.mockClear();
    registry.isLoadingOrFailed.mockReturnValue(true);
    mm.update(new Date(), makeSat() as never);

    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('does not load anything when the mesh is already present', () => {
    mm.update(new Date(), makeSat() as never);

    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('does not redispatch a loaded GLB without an OBJ mesh object', () => {
    registry.get.mockReturnValue({ id: 1, name: 'sat2', layout: { stride: 12 }, geometry: { vertices: new Float32Array(9), indices: new Uint16Array([0, 1, 2]) } });
    mm.update(new Date(), makeSat() as never);
    mm.update(new Date(), makeSat() as never);

    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('tumbles an unstable satellite using the frame time and its inclination', () => {
    mm.update(new Date(), makeSat() as never);

    expect(mm.currentMeshObject.rotation.z).toBeCloseTo(20, 6);
    expect(mm.currentMeshObject.rotation.y).toBe(51);

    mm.update(new Date(), makeSat() as never);

    expect(mm.currentMeshObject.rotation.z).toBeCloseTo(40, 6);
  });

  it('applies the manual mesh rotation on top of the stored rotation', () => {
    mm.update(new Date(), makeSat() as never);
    const base = Array.from(mm.mvMatrix_);

    mm.currentMeshObject.rotation = { x: 0, y: 0, z: 0 } as never;
    settingsManager.meshRotation = { x: 90, y: 0, z: 0 } as never;
    mm.update(new Date(), makeSat() as never);
    const manual = Array.from(mm.mvMatrix_);

    expect(manual).not.toEqual(base);
    expect(manual[12]).toBeCloseTo(base[12], 6);
  });

  it.each([PayloadStatus.OPERATIONAL, PayloadStatus.UNKNOWN, undefined])('aligns the payload deck to Earth for status %s and ignores previous tumble', (status) => {
    mm.update(new Date(), makeSat() as never);
    expect(mm.currentMeshObject.rotation.z).not.toBe(0);
    worldShift = [-6999, 2, 3];
    mm.update(
      new Date(),
      makeSat({
        type: SpaceObjectType.PAYLOAD,
        status,
        velocity: { x: 6, y: 4, z: 0 },
      }) as never
    );

    expect(Array.from(mm.mvMatrix_.slice(4, 7))).toEqual([1, 0, 0]);
    expect(-mm.mvMatrix_[9]).toBeCloseTo(1, 6);
    expect(Array.from(mm.mvMatrix_.slice(12, 15))).toEqual([1, 2, 3]);
  });

  describe('a craft that orbits another world', () => {
    const own = { position: [0, 0, 1838], velocity: [0, 1.6, 0] };

    it.each([
      ['stable', { type: SpaceObjectType.PAYLOAD, velocity: { x: 6, y: 4, z: 0 } }],
      ['otherwise tumbling', {}],
    ])('points a craft at its own world and leaves it in place (%s)', (_name, over) => {
      worldShift = [-6999, 2, 3];
      settingsManager.meshRotation = { x: 0, y: 0, z: 90 } as never;
      mm.update(new Date(), makeSat({ ...over, aboveOwnWorld: () => own }) as never);

      // The 90 degree manual roll turns the zenith axis onto -X of the model.
      expect(-mm.mvMatrix_[0]).toBeCloseTo(0, 6);
      expect(-mm.mvMatrix_[2]).toBeCloseTo(-1, 6);
      expect(-mm.mvMatrix_[9]).toBeCloseTo(1, 6);
      expect(Array.from(mm.mvMatrix_.slice(12, 15))).toEqual([1, 2, 3]);
      expect(mm.nMatrix_[2]).toBeCloseTo(1, 6);
    });

    it.each([
      ['null', null],
      ['an unusable position', { position: [0, 0, 0], velocity: [1, 0, 0] }],
    ])('points at the Earth when the craft returns %s', (_name, value) => {
      mm.update(new Date(), makeSat({ type: SpaceObjectType.PAYLOAD, velocity: { x: 0, y: 4, z: 0 }, aboveOwnWorld: () => value }) as never);

      expect(Array.from(mm.mvMatrix_.slice(4, 7))).toEqual([1, 0, 0]);
    });
  });

  it('preserves explicit tumble on a retired payload', () => {
    mm.update(new Date(), makeSat({ type: SpaceObjectType.PAYLOAD, status: PayloadStatus.NONOPERATIONAL }) as never);
    expect(mm.currentMeshObject.rotation.z).toBeCloseTo(20, 6);
  });

  it('applies a manual roll after aligning the stable mesh', () => {
    settingsManager.meshRotation = { x: 0, y: 0, z: 90 } as never;
    mm.update(new Date(), makeSat({ isStable: true, velocity: { x: 0, y: 1, z: 0 } }) as never);
    expect(mm.mvMatrix_[0]).toBeCloseTo(1, 6);
    expect(mm.mvMatrix_[12]).toBeCloseTo(7000, 6);
  });

  it('points a missile along its trajectory', () => {
    const misl = makeSat({ isSatellite: () => false, isMissile: () => true, getVelocityDirection: () => ({ x: 0, y: 1, z: 0 }) });

    mm.update(new Date(), misl as never);

    expect(mm.currentMeshObject.rotation.z).toBe(0);
    expect(mm.mvMatrix_[12]).toBeCloseTo(7000 / 1e11, 12);
  });

  it('keeps the translation-only matrix for a missile with no direction', () => {
    const misl = makeSat({ isSatellite: () => false, isMissile: () => true, getVelocityDirection: () => null });

    mm.update(new Date(), misl as never);

    expect(mm.mvMatrix_[12]).toBeCloseTo(7000, 6);
    expect(mm.currentMeshObject.rotation.z).toBe(0);
  });

  describe('camera fit', () => {
    const bounds = { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 0.05 };

    beforeEach(() => {
      mm.currentMeshObject.model = { id: 1, name: 'sat2', mesh: {} as never, bounds: bounds as never };
      registry.get.mockReturnValue(mm.currentMeshObject.model);
      camera = { state: { minDistanceFromTarget: null, camDistBuffer: 0 }, fov: 1, getAspectRatio: () => 1.5 };
    });

    it('raises the camera floor and framing distance once per object and model', () => {
      mm.update(new Date(), makeSat() as never);

      expect(camera!.state.minDistanceFromTarget).toBeGreaterThan(0);
      expect(camera!.state.camDistBuffer).toBeGreaterThan(0);
      expect(internals().framedModelKey_).toBe('5:sat2');

      camera!.state.camDistBuffer = 1e9;
      mm.update(new Date(), makeSat() as never);

      expect(camera!.state.camDistBuffer).toBe(1e9);
    });

    it('does not shrink a larger existing floor', () => {
      camera!.state.minDistanceFromTarget = 1e9;
      mm.update(new Date(), makeSat() as never);

      expect(camera!.state.minDistanceFromTarget).toBe(1e9);
    });

    it('skips fitting when the camera has no state', () => {
      camera = { state: undefined as never, fov: 1, getAspectRatio: () => 1 };
      mm.update(new Date(), makeSat() as never);

      expect(internals().framedModelKey_).toBe('');
    });

    it('skips fitting when the model has no usable radius', () => {
      mm.currentMeshObject.model = { id: 1, name: 'sat2', mesh: {} as never, bounds: { ...bounds, radius: 0 } as never };
      registry.get.mockReturnValue(mm.currentMeshObject.model);
      mm.update(new Date(), makeSat() as never);

      expect(camera!.state.minDistanceFromTarget).toBeNull();
      expect(internals().framedModelKey_).toBe('');
    });

    it('does not raise the framing distance when the camera is already further out', () => {
      camera!.state.camDistBuffer = 1e12;
      mm.update(new Date(), makeSat() as never);

      expect(camera!.state.camDistBuffer).toBe(1e12);
      expect(internals().framedModelKey_).toBe('5:sat2');
    });
  });
});

describe('MeshManager.updateForBody', () => {
  let mm: MeshManager;
  let registry: { get: ReturnType<typeof vi.fn>; isLoadingOrFailed: ReturnType<typeof vi.fn> };
  let loadSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mm = new MeshManager();
    registry = { get: vi.fn().mockReturnValue(undefined), isLoadingOrFailed: vi.fn().mockReturnValue(false) };
    loadSpy = vi.fn();
    (mm as unknown as Internals).meshRegistry_ = registry;
    (mm as unknown as Internals).loadMesh_ = loadSpy as never;
    settingsManager.meshRotation = { x: 0, y: 0, z: 0 } as never;
    vi.spyOn(Scene, 'getInstance').mockImplementation(() => ({ worldShift: [1, 1, 1], sun: { eci: { x: 10, y: 0, z: 0 } } }) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing before the manager is ready', () => {
    mm.updateForBody([1, 2, 3], 'probe');

    expect(mm.currentMeshObject.id).toBe(-1);
    expect(mm.mvMatrix_).toBeUndefined();
  });

  it('lights the body from the sun direction as seen from the body and positions the mesh', () => {
    mm.isReady = true;
    mm.updateForBody([0, 5, 0], 'probe');

    expect(mm.currentMeshObject.id).toBe(0);
    expect(mm.currentMeshObject.inSun).toBe(1);
    expect(mm.currentMeshObject.isRotationStable).toBe(false);
    expect(mm.currentMeshObject.flag?.enabled).toBe(false);
    expect(mm.lightDirection![0]).toBeCloseTo(10 / Math.hypot(10, 5), 6);
    expect(mm.lightDirection![1]).toBeCloseTo(-5 / Math.hypot(10, 5), 6);
    expect(mm.mvMatrix_[12]).toBeCloseTo(1, 6);
    expect(mm.mvMatrix_[13]).toBeCloseTo(6, 6);
    expect(mm.mvMatrix_[14]).toBeCloseTo(1, 6);
    expect(mm.nMatrix_[0]).toBeCloseTo(1, 6);
  });

  it('requests a load for an unloaded model, once', () => {
    mm.isReady = true;
    mm.updateForBody([0, 0, 0], 'probe');

    expect(mm.currentMeshObject.model.name).toBe('probe');
    expect(loadSpy).toHaveBeenCalledWith('probe');

    loadSpy.mockClear();
    registry.isLoadingOrFailed.mockReturnValue(true);
    mm.updateForBody([0, 0, 0], 'probe');

    expect(loadSpy).not.toHaveBeenCalled();
  });

  it('does not load a model whose mesh is already registered', () => {
    mm.isReady = true;
    registry.get.mockReturnValue({ id: 2, name: 'probe', layout: { stride: 12 }, geometry: { vertices: new Float32Array(9), indices: new Uint16Array([0, 1, 2]) } });
    mm.updateForBody([0, 0, 0], 'probe');

    expect(loadSpy).not.toHaveBeenCalled();
    expect(mm.currentMeshObject.model.id).toBe(2);
  });
});
