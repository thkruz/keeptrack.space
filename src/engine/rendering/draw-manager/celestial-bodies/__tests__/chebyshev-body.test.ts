/* eslint-disable dot-notation */
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '@ootk/src/main';
import { dotsDouble } from '@test/environment/dots-double';
import { vec3 } from 'gl-matrix';
import { vi } from 'vitest';
import { CelestialBody } from '../celestial-body';
import { ChebyshevBody } from '../chebyshev-body';
import { DeepSpaceSatellite, DeepSpaceSatelliteConfig, loadChebyshevJson } from '../deep-space-satellite';

class TestCheb extends ChebyshevBody {
  readonly RADIUS = 10;
  protected readonly NUM_HEIGHT_SEGS = 4;
  protected readonly NUM_WIDTH_SEGS = 4;
  protected interpolator_ = { interpolate: vi.fn() } as never;

  getName(): SolarBody {
    return SolarBody.Mars;
  }

  getTexturePath(): string {
    return '';
  }

  useHighestQualityTexture(): void {
    // not needed
  }
}

const epoch = new EpochUTC(1000 as Seconds);
const makeJ2000 = () =>
  new J2000(
    epoch,
    new Vector3D(100 as Kilometers, 200 as Kilometers, 300 as Kilometers),
    new Vector3D(1 as KilometersPerSecond, 2 as KilometersPerSecond, 3 as KilometersPerSecond)
  );

describe('ChebyshevBody.draw', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDisablePlanets = false;
  });

  it('skips drawing until loaded and while planets are disabled', () => {
    const body = new TestCheb();
    const base = vi.spyOn(CelestialBody.prototype, 'draw').mockImplementation(() => undefined);

    body.draw(vec3.create());
    body['isLoaded_'] = true;
    settingsManager.isDisablePlanets = true;
    body.draw(vec3.create());

    expect(base).not.toHaveBeenCalled();
  });

  it('delegates to the sphere draw when loaded', () => {
    const body = new TestCheb();
    const base = vi.spyOn(CelestialBody.prototype, 'draw').mockImplementation(() => undefined);
    const sun = vec3.fromValues(1, 2, 3);

    body['isLoaded_'] = true;
    body.draw(sun);

    expect(base).toHaveBeenCalledWith(sun);
  });
});

describe('ChebyshevBody.getJ2000 / getTeme', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const setup = (j2000: J2000 | null) => {
    const body = new TestCheb();
    const sun = { getEci: vi.fn(() => [10, 20, 30]) };
    const getBodyById = vi.fn();

    (body['interpolator_'] as unknown as { interpolate: ReturnType<typeof vi.fn> }).interpolate.mockReturnValue(j2000);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ sun, getBodyById } as never);

    return { body, sun, getBodyById };
  };

  it('returns null outside the ephemeris range', () => {
    const { body } = setup(null);

    expect(body.getJ2000(new Date(1e6), SolarBody.Sun)).toBeNull();
    expect(body.getTeme(new Date(1e6), SolarBody.Sun)).toBeNull();
  });

  it('returns the heliocentric state unchanged for a Sun-centred query', () => {
    const j = makeJ2000();
    const { body } = setup(j);

    expect(body.getJ2000(new Date(1e6), SolarBody.Sun)).toBe(j);
  });

  it.each([SolarBody.Earth, SolarBody.Moon])('adds the sun position for a %s-centred query', (centre) => {
    const { body } = setup(makeJ2000());
    const result = body.getJ2000(new Date(1e6), centre) as J2000;

    expect([result.position.x, result.position.y, result.position.z]).toEqual([110, 220, 330]);
    expect([result.velocity.x, result.velocity.y, result.velocity.z]).toEqual([1, 2, 3]);
  });

  it('subtracts the centre body position for another centre body', () => {
    const { body, getBodyById } = setup(makeJ2000());

    getBodyById.mockReturnValue({ getTeme: () => ({ position: { x: 5, y: 6, z: 7 } }) });
    const result = body.getJ2000(new Date(1e6), SolarBody.Jupiter) as J2000;

    expect(getBodyById).toHaveBeenCalledWith(SolarBody.Jupiter);
    expect([result.position.x, result.position.y, result.position.z]).toEqual([105, 214, 323]);
  });

  it('falls back to the heliocentric state when the centre body is unknown', () => {
    const j = makeJ2000();
    const { body, getBodyById } = setup(j);

    getBodyById.mockReturnValue(null);

    expect(body.getJ2000(new Date(1e6), SolarBody.Jupiter)).toBe(j);
  });

  it('getTeme converts the J2000 state', () => {
    const j = makeJ2000();
    const { body } = setup(j);
    const teme = body.getTeme(new Date(1e6), SolarBody.Sun);

    expect(teme).not.toBeNull();
    expect(teme?.position.magnitude()).toBeCloseTo(j.position.magnitude(), 6);
  });
});

describe('loadChebyshevJson', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const segments = [{ a: 0, b: 10, cx: [1, 2], cy: [3, 4], cz: [5, 6] }];

  it('parses segments from the primary URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(segments) });

    vi.stubGlobal('fetch', fetchMock);
    const result = await loadChebyshevJson('x.json');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('x.json');
    expect(result).toHaveLength(1);
    expect(result[0].a).toBe(0);
    expect(result[0].b).toBe(10);
  });

  it('falls back to the local URL when the primary rejects', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('net'))
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(segments) });

    vi.stubGlobal('fetch', fetchMock);
    await loadChebyshevJson('x.json');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('data/ephemeris/x.json');
  });

  it('throws when both sources fail', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValueOnce({ ok: false, status: 404 });

    vi.stubGlobal('fetch', fetchMock);

    await expect(loadChebyshevJson('x.json')).rejects.toThrow('Failed to load ephemeris: x.json (404)');
  });
});

describe('DeepSpaceSatellite.update', () => {
  const config: DeepSpaceSatelliteConfig = {
    name: 'test-probe',
    color: [1, 1, 1, 1],
    orbitalPeriod: 1e9 as Seconds,
    meanDistanceToSun: 1.5e8 as Kilometers,
    dataFile: 'test-probe.json',
  };

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
  });

  const make = () => {
    const probe = new DeepSpaceSatellite(config);

    probe['isLoaded_'] = true;
    probe.position = [1, 2, 3];
    vi.spyOn(probe, 'updatePosition').mockImplementation(() => undefined);

    return probe;
  };

  it('does nothing before the ephemeris is loaded', () => {
    const probe = make();

    probe['isLoaded_'] = false;
    probe.update(new Date());

    expect(probe.updatePosition).not.toHaveBeenCalled();
  });

  it('draws the orbit path when enabled and not centred, and writes the dot position', () => {
    const probe = make();
    const positionData = new Float32Array(9);
    const draw = vi.spyOn(probe, 'drawFullOrbitPath').mockImplementation(() => undefined);

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dotsDouble({ positionData }) as never);
    probe.isDrawOrbitPath = true;
    probe.planetObject = { id: 1 } as never;
    probe.update(new Date());

    expect(draw).toHaveBeenCalledTimes(1);
    expect(Array.from(positionData.slice(3, 6))).toEqual([1, 2, 3]);
  });

  it('does not draw the orbit path when the path is off', () => {
    const probe = make();
    const draw = vi.spyOn(probe, 'drawFullOrbitPath').mockImplementation(() => undefined);

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dotsDouble({ positionData: null }) as never);
    probe.update(new Date());
    probe.update(new Date());

    expect(draw).not.toHaveBeenCalled();
  });

  it('skips the dot write without a planet object id', () => {
    const probe = make();
    const positionData = new Float32Array(6);

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dotsDouble({ positionData }) as never);
    probe.planetObject = null;
    probe.update(new Date());

    expect(Array.from(positionData)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
