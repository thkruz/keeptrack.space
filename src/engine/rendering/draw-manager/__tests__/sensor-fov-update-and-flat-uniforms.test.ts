/* eslint-disable dot-notation */
import { FeatureProviders } from '@app/engine/core/feature-providers';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SensorFovMesh } from '@app/engine/rendering/draw-manager/sensor-fov-mesh';
import { SensorFovMeshFactory } from '@app/engine/rendering/draw-manager/sensor-fov-mesh-factory';
import { RADIUS_OF_EARTH } from '@app/engine/utils/constants';
import { Degrees, SpaceObjectType } from '@ootk/src/main';
import { defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const withSensor = (over: Record<string, unknown>) => Object.assign(Object.create(Object.getPrototypeOf(defaultSensor)), defaultSensor, over);

describe('SensorFovMeshFactory.updateAll', () => {
  const stubMesh = (id: number, objName: string, type = SpaceObjectType.PHASED_ARRAY_RADAR, maxRng = 5000) => ({
    id,
    sensor: { objName, type, maxRng },
    update: vi.fn(),
  });

  const setup = (meshes: ReturnType<typeof stubMesh>[], active: { objName: string }[], opts: { menuActive?: boolean; stf?: number } = {}) => {
    const factory = new SensorFovMeshFactory();

    factory.meshes = meshes as never;
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: 1.5 } as never);
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({
      getAllActiveSensors: () => active,
      stfSensors: new Array(opts.stf ?? 0).fill({}),
    } as never);
    const overlay = { isActive: () => opts.menuActive ?? true, disable: vi.fn() };

    FeatureProviders.setFieldOfView(overlay);
    FeatureProviders.setSurveillanceFence(overlay);

    return factory;
  };

  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    FeatureProviders.clear();
    vi.restoreAllMocks();
  });

  it('updates a needed mesh whose sensor is active, passing the GMST', () => {
    const mesh = stubMesh(0, 'A');

    setup([mesh], [{ objName: 'A' }]).updateAll();

    expect(mesh.update).toHaveBeenCalledWith(1.5);
  });

  it('skips a mesh whose sensor is no longer active', () => {
    const mesh = stubMesh(0, 'A');

    setup([mesh], [{ objName: 'B' }]).updateAll();

    expect(mesh.update).not.toHaveBeenCalled();
  });

  it('skips every mesh when neither the FOV nor the fence menu is open', () => {
    const mesh = stubMesh(0, 'A');

    setup([mesh], [{ objName: 'A' }], { menuActive: false }).updateAll();

    expect(mesh.update).not.toHaveBeenCalled();
  });

  it('skips a deep-space sensor while several sensors are active', () => {
    const near = stubMesh(0, 'A');
    const deep = stubMesh(1, 'B', SpaceObjectType.PHASED_ARRAY_RADAR, 100001);

    setup([near, deep], [{ objName: 'A' }, { objName: 'B' }]).updateAll();

    expect(near.update).toHaveBeenCalledTimes(1);
    expect(deep.update).not.toHaveBeenCalled();
  });

  it('drops a short-term-fence mesh when no fence sensors remain', () => {
    const stf = stubMesh(0, 'S', SpaceObjectType.SHORT_TERM_FENCE);
    const factory = setup([stf], [{ objName: 'S' }], { stf: 0 });
    const remove = vi.spyOn(factory, 'remove').mockImplementation(() => undefined);

    factory.updateAll();

    expect(remove).toHaveBeenCalledWith(0);
    expect(stf.update).not.toHaveBeenCalled();
  });

  it('keeps updating a short-term-fence mesh while fence sensors exist', () => {
    const stf = stubMesh(0, 'S', SpaceObjectType.SHORT_TERM_FENCE);
    const factory = setup([stf], [{ objName: 'S' }], { stf: 1, menuActive: false });

    factory.updateAll();

    expect(stf.update).toHaveBeenCalledWith(1.5);
  });
});

describe('SensorFovMesh.setFlatMapUniforms_', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  const make = (over: Record<string, unknown>) => {
    const mesh = new SensorFovMesh(withSensor({ lat: 90 as Degrees, lon: 180 as Degrees, minEl: 5, maxEl: 60, minRng: 100, maxRng: 2000, ...over }));
    const gl = { uniform2f: vi.fn(), uniform1f: vi.fn() };

    mesh['gl_'] = gl as never;
    mesh.uniforms_ = {
      u_earthRadius: 'ER',
      u_sensorLatLon: 'LL',
      u_azLimits: 'AZ',
      u_elLimits: 'EL',
      u_rngLimits: 'RNG',
    } as never;

    return { mesh, gl };
  };

  it('uploads the sensor position in radians, the limits and the Earth radius', () => {
    const { mesh, gl } = make({ minAz: 10, maxAz: 100 });

    mesh['setFlatMapUniforms_'](true);

    expect(gl.uniform2f).toHaveBeenCalledWith('LL', Math.PI / 2, Math.PI);
    expect(gl.uniform2f).toHaveBeenCalledWith('AZ', 10, 90);
    expect(gl.uniform2f).toHaveBeenCalledWith('EL', 5, 60);
    expect(gl.uniform2f).toHaveBeenCalledWith('RNG', 100, 2000);
    expect(gl.uniform1f).toHaveBeenCalledWith('ER', RADIUS_OF_EARTH);
  });

  it('caps the elevation at the minimum for a bottom-only footprint', () => {
    const { mesh, gl } = make({ minAz: 10, maxAz: 100 });

    mesh['setFlatMapUniforms_'](false);

    expect(gl.uniform2f).toHaveBeenCalledWith('EL', 5, 5);
  });

  it('reports a full 360 degree azimuth span for a full-circle sensor', () => {
    const { mesh, gl } = make({ minAz: 0, maxAz: 360 });

    mesh['setFlatMapUniforms_'](true);

    expect(gl.uniform2f).toHaveBeenCalledWith('AZ', 0, 360);
  });

  it('wraps an azimuth window that crosses north', () => {
    const { mesh, gl } = make({ minAz: 350, maxAz: 20 });

    mesh['setFlatMapUniforms_'](true);

    expect(gl.uniform2f).toHaveBeenCalledWith('AZ', -10, 30);
  });
});
