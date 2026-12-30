/* eslint-disable dot-notation */
import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Sgp4, Sun } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import type { SurfaceLayer } from '../../three/surface-layer';
import { SwathFanMesh } from '../swath-fan-mesh';
import { SwathMeshFactory, SwathParams } from '../swath-mesh-factory';

const params = (over: Partial<SwathParams> = {}): SwathParams => ({
  fovDeg: 14,
  maxOffNadirDeg: 0,
  minSunElevDeg: 0,
  isDaylightOnly: false,
  ...over,
});

describe('SwathFanMesh.draw', () => {
  const make = (cameraType = CameraType.DEFAULT) => {
    const fan = new SwathFanMesh(1, 0.1, 0, [0.1, 0.2, 0.3, 0.4]);
    fan.init();
    fan.isValid = true;
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType, flatMapPanX: 0, flatMapZoom: 1 } as never);
    const fill = vi.fn();
    return { fan, fill, layer: { fill } as unknown as SurfaceLayer };
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [
      'not loaded',
      (f: SwathFanMesh) => {
        f['isLoaded_'] = false;
      },
    ],
    [
      'no valid triangle yet',
      (f: SwathFanMesh) => {
        f.isValid = false;
      },
    ],
  ])('draws nothing when %s', (_name, arrange) => {
    const { fan, fill, layer } = make();
    arrange(fan);
    fan.draw(layer);
    expect(fill).not.toHaveBeenCalled();
  });

  it('projects the instantaneous cross-track span on the flat map', () => {
    const { fan, fill, layer } = make(CameraType.FLAT_MAP);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: Math.PI / 2 } as never);
    fan['edges_'].set([100, 6378, 0, -100, 6378, 0]);
    fan.draw(layer);
    expect(fill).toHaveBeenCalled();
    const vertices = fill.mock.calls[0][0];
    expect(vertices[0]).toBeCloseTo(-100, 0);
    expect(vertices[3]).toBeCloseTo(100, 0);
    expect(vertices[1]).not.toBe(vertices[7]);
  });

  it('queues one triangle from the current positions', () => {
    const { fan, fill, layer } = make();
    fan.draw(layer);
    expect(fill).toHaveBeenCalledWith(fan.vertices, new Uint16Array([0, 1, 2]), fan.color);
  });
});

describe('SwathMeshFactory.updateAll', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.isDrawSwath = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDrawSwath = false;
  });

  const make = (targetId: number) => {
    const factory = new SwathMeshFactory();
    const update = vi.fn();

    factory.fan = { update } as never;
    factory.targetId = targetId;

    return { factory, update };
  };

  it('updates the fan for an active target while swath drawing is on', () => {
    const { factory, update } = make(3);

    factory.updateAll();

    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'there is no target',
      (f: SwathMeshFactory) => {
        f.targetId = -1;
      },
    ],
    [
      'swath drawing is off',
      () => {
        settingsManager.isDrawSwath = false;
      },
    ],
    [
      'there is no fan',
      (f: SwathMeshFactory) => {
        f.fan = null;
      },
    ],
  ])('does nothing when %s', (_name, arrange) => {
    const { factory, update } = make(3);

    arrange(factory);
    factory.updateAll();

    expect(update).not.toHaveBeenCalled();
  });
});

describe('SwathMeshFactory.ingestSamples_', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const JD0 = 2454730.0;
  const R = 7000;

  it('takes ECEF points as given (anchor added) and flags samples near the Earth centre invalid', () => {
    const factory = new SwathMeshFactory();
    const points = new Float32Array([100, 200, 300, 1, 0, 0, 0, 1]);

    factory['ingestSamples_'](points, [R, 0, 0], JD0, 1, true);

    expect(factory['sampleCount_']).toBe(2);
    expect(Array.from(factory['samplesEcef_'].slice(0, 6))).toEqual([R + 100, 200, 300, R, 0, 0]);
    expect(factory['valid_'][0]).toBe(1);
    expect(factory['valid_'][1]).toBe(1);

    factory['ingestSamples_'](new Float32Array([0, 0, 0, 1]), [0, 0, 0], JD0, 1, true);
    expect(factory['valid_'][0]).toBe(0);
  });

  it('rotates ECI points into the Earth-fixed frame by the sidereal angle', () => {
    const factory = new SwathMeshFactory();
    const points = new Float32Array([R, 0, 0, 1, R, 0, 0, 1]);

    factory['ingestSamples_'](points, [0, 0, 0], JD0, 10, false);

    const gmst0 = Sgp4.gstime(JD0);
    const gmst1 = Sgp4.gstime(JD0 + 10 / 1440);
    const e = factory['samplesEcef_'];

    expect(e[0]).toBeCloseTo(R * Math.cos(gmst0), 3);
    expect(e[1]).toBeCloseTo(-R * Math.sin(gmst0), 3);
    expect(e[3]).toBeCloseTo(R * Math.cos(gmst1), 3);
    expect(e[4]).toBeCloseTo(-R * Math.sin(gmst1), 3);
    expect(e[2]).toBe(0);
  });

  it('stores a unit Sun direction per sample, rotated with the same angle', () => {
    const factory = new SwathMeshFactory();

    vi.spyOn(Sun, 'eci').mockReturnValue({ x: 3e8, y: 0, z: 0 } as never);
    factory['ingestSamples_'](new Float32Array([R, 0, 0, 1]), [0, 0, 0], JD0, 1, false);

    const gmst = Sgp4.gstime(JD0);
    const s = factory['sunEcef_'];

    expect(s[0]).toBeCloseTo(Math.cos(gmst), 6);
    expect(s[1]).toBeCloseTo(-Math.sin(gmst), 6);
    expect(s[2]).toBe(0);
  });

  it('falls back to a +X Sun when the ephemeris throws', () => {
    const factory = new SwathMeshFactory();

    vi.spyOn(Sun, 'eci').mockImplementation(() => {
      throw new Error('out of range');
    });
    factory['ingestSamples_'](new Float32Array([R, 0, 0, 1]), [0, 0, 0], JD0, 1, true);

    const gmst = Sgp4.gstime(JD0);

    expect(factory['sunEcef_'][0]).toBeCloseTo(Math.cos(gmst), 6);
    expect(factory['sunEcef_'][1]).toBeCloseTo(-Math.sin(gmst), 6);
  });

  it('grows the sample buffers to fit a longer point set', () => {
    const factory = new SwathMeshFactory();

    factory['ingestSamples_'](new Float32Array(4 * 5), [0, 0, 0], JD0, 1, true);

    expect(factory['sampleCount_']).toBe(5);
    expect(factory['samplesEcef_'].length).toBe(15);
    expect(factory['valid_'].length).toBe(5);

    factory['ingestSamples_'](new Float32Array(4 * 2), [0, 0, 0], JD0, 1, true);

    expect(factory['sampleCount_']).toBe(2);
    expect(factory['samplesEcef_'].length).toBe(15);
  });
});

const JD_FOR_GUARD = 2454730.0;

describe('SwathMeshFactory.onOrbitPath guards', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('ignores a response without timing information or without parameters', () => {
    const factory = new SwathMeshFactory();
    const ingest = vi.spyOn(factory as never, 'ingestSamples_').mockImplementation(() => undefined);
    const points = new Float32Array(8);

    factory.setTarget(7, params());
    factory.onOrbitPath(7, points, [0, 0, 0], undefined, 1, false);
    factory.onOrbitPath(7, points, [0, 0, 0], JD_FOR_GUARD, undefined, false);
    factory.params = null;
    factory.onOrbitPath(7, points, [0, 0, 0], JD_FOR_GUARD, 1, false);

    expect(ingest).not.toHaveBeenCalled();
  });
});
