/* eslint-disable dot-notation */

import { settingsManager } from '@app/engine/core/engine-settings';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Kilometers } from '@ootk/src/main';
import { dotsDouble } from '@test/environment/dots-double';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';
import { GalileanMoon } from '../galilean-moon';

const IO_SPEC = {
  name: SolarBody.Io,
  key: 'io' as const,
  radiusKm: 1821.6,
  semiMajorAxisKm: 421800,
  orbitalPeriodSec: 152853,
  color: [1, 1, 0, 1] as [number, number, number, number],
  texture: 'io',
  highQualityTier: '16k',
};

const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

const makeParent = () => ({
  position: [1e8, 2e8, 3e7] as [number, number, number],
  setPositionUpdateIntervalMs: vi.fn(),
  updatePosition: vi.fn(),
});

describe('GalileanMoon parent-centric position (jupiterMoonsAt memo)', () => {
  it('places Io at about its orbital radius from Jupiter', () => {
    const io = new GalileanMoon(IO_SPEC);
    const pos = io['parentCentricPositionJ2000'](new Date(T0));
    const radius = Math.hypot(pos[0], pos[1], pos[2]);

    expect(radius).toBeGreaterThan(IO_SPEC.semiMajorAxisKm * 0.95);
    expect(radius).toBeLessThan(IO_SPEC.semiMajorAxisKm * 1.05);
  });

  it('returns the identical value for the same instant and a moved value for a later one', () => {
    const io = new GalileanMoon(IO_SPEC);
    const a = io['parentCentricPositionJ2000'](new Date(T0));
    const b = io['parentCentricPositionJ2000'](new Date(T0));
    const c = io['parentCentricPositionJ2000'](new Date(T0 + 3600 * 1000));

    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it('serves each Galilean moon from the same memoised sample', () => {
    const io = new GalileanMoon(IO_SPEC);
    const europa = new GalileanMoon({ ...IO_SPEC, name: SolarBody.Europa, key: 'europa' });
    const date = new Date(T0 + 777);

    expect(io['parentCentricPositionJ2000'](date)).not.toEqual(europa['parentCentricPositionJ2000'](date));
  });
});

describe('PlanetMoon.updatePosition', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing without a parent body in the scene', () => {
    const io = new GalileanMoon(IO_SPEC);

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => null } as never);
    io.position = [1, 2, 3];
    io.updatePosition(new Date(T0));

    expect(io.position).toEqual([1, 2, 3]);
  });

  it('puts the moon at the parent plus a rotated offset of the right length', () => {
    const io = new GalileanMoon(IO_SPEC);
    const parent = makeParent();

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => parent } as never);
    io.updatePosition(new Date(T0));

    expect(parent.setPositionUpdateIntervalMs).toHaveBeenCalledWith(0);
    expect(parent.updatePosition).toHaveBeenCalled();
    const offset = Math.hypot(io.position[0] - parent.position[0], io.position[1] - parent.position[1], io.position[2] - parent.position[2]);

    expect(offset).toBeGreaterThan(IO_SPEC.semiMajorAxisKm * 0.95);
    expect(offset).toBeLessThan(IO_SPEC.semiMajorAxisKm * 1.05);
  });
});

describe('PlanetMoon.update', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
  });

  const make = (positionData: Float32Array | null) => {
    const io = new GalileanMoon(IO_SPEC);
    const parent = makeParent();

    io['isLoaded_'] = true;
    io['geometry_'] = { localMvMatrix: mat4.create() } as never;
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => parent } as never);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-1e8, -2e8, -3e7], isCenteredOn: (body: string) => settingsManager.centerBody === body } as never);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dotsDouble({ positionData }) as never);
    vi.spyOn(io as never, 'calculateRelativeSatPos').mockImplementation(() => undefined);
    const dot = vi.spyOn(io as never, 'updateDotVisibility_').mockImplementation(() => undefined);
    const proximity = vi.spyOn(io as never, 'updateOrbitPathForProximity_').mockImplementation(() => undefined);

    return { io, parent, dot, proximity };
  };

  it('does nothing before load', () => {
    const { io, proximity } = make(null);

    io['isLoaded_'] = false;
    io.update(new Date(T0));

    expect(proximity).not.toHaveBeenCalled();
  });

  it('does nothing without a parent', () => {
    const { io, proximity } = make(null);

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => null } as never);
    io.update(new Date(T0));

    expect(proximity).not.toHaveBeenCalled();
  });

  it('builds the model view matrix, shifting by the parent draw offset when not centred', () => {
    const { io, dot, proximity } = make(null);

    settingsManager.centerBody = SolarBody.Earth;
    io.update(new Date(T0));

    expect(proximity).toHaveBeenCalled();
    expect(dot).toHaveBeenCalled();
    // translation = (parent + worldShift) + (moon - parent) = moon + worldShift
    const mv = io['modelViewMatrix_'];

    expect(mv[12]).toBeCloseTo(io.position[0] - 1e8, 0);
    expect(mv[13]).toBeCloseTo(io.position[1] - 2e8, 0);
    expect(mv[14]).toBeCloseTo(io.position[2] - 3e7, 0);
  });

  it('leaves the translation at the origin for the centre body and writes the dot position', () => {
    const positionData = new Float32Array(12);
    const { io } = make(positionData);

    settingsManager.centerBody = SolarBody.Io;
    io.planetObject = { id: 3 } as never;
    io.update(new Date(T0));

    expect(io['modelViewMatrix_'][12]).toBeCloseTo(0, 6);
    expect(positionData[9]).toBeCloseTo(io.position[0], -3);
    expect(positionData[10]).toBeCloseTo(io.position[1], -3);
  });

  it('skips the dot write when the moon has no planet object', () => {
    const positionData = new Float32Array(6);
    const { io } = make(positionData);

    io.planetObject = null;
    io.update(new Date(T0));

    expect(Array.from(positionData)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

describe('PlanetMoon.drawFullOrbitPath', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const make = (simMs: number) => {
    const io = new GalileanMoon(IO_SPEC);
    const parent = makeParent();
    const lineManager = {
      add: vi.fn(),
      createOrbitPath: vi.fn(() => ({ isGarbage: false, updateData: vi.fn() })),
    };
    let nowMs = simMs;

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => parent } as never);
    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(lineManager as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ simulationTimeObj: { getTime: () => nowMs } } as never);

    return { io, lineManager, setNow: (ms: number) => (nowMs = ms) };
  };

  it('does nothing without a parent', () => {
    const { io, lineManager } = make(T0);

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => null } as never);
    io.drawFullOrbitPath();

    expect(lineManager.createOrbitPath).not.toHaveBeenCalled();
  });

  it('creates the ring once, parented to Jupiter, with one point per segment', () => {
    const { io, lineManager } = make(T0);

    io.drawFullOrbitPath();

    expect(lineManager.createOrbitPath).toHaveBeenCalledTimes(1);
    const [points, , parentBody] = lineManager.createOrbitPath.mock.calls[0] as unknown as [number[][], unknown, SolarBody];

    expect(points).toHaveLength(io.orbitPathSegments_);
    expect(parentBody).toBe(SolarBody.Jupiter);
    const first = Math.hypot(points[0][0], points[0][1], points[0][2]);

    expect(first).toBeGreaterThan(IO_SPEC.semiMajorAxisKm * 0.95);
  });

  it('does not rebuild the ring within the same sample step', () => {
    const { io, lineManager } = make(T0);

    io.drawFullOrbitPath();
    io.drawFullOrbitPath();

    expect(lineManager.createOrbitPath).toHaveBeenCalledTimes(1);
    expect(io.fullOrbitPath?.updateData).not.toHaveBeenCalled();
  });

  it('updates the existing ring in place once the seam has moved a step', () => {
    const { io, lineManager, setNow } = make(T0);

    io.drawFullOrbitPath();
    setNow(T0 + 2 * ((IO_SPEC.orbitalPeriodSec * 1000) / (io.orbitPathSegments_ - 1)));
    io.drawFullOrbitPath();

    expect(lineManager.createOrbitPath).toHaveBeenCalledTimes(1);
    expect(io.fullOrbitPath?.updateData).toHaveBeenCalledWith(io['ringVertexBuffer_'], io.orbitPathSegments_);
  });

  it('puts a garbage ring back on the line manager', () => {
    const { io, lineManager } = make(T0);

    io.drawFullOrbitPath();
    (io.fullOrbitPath as unknown as { isGarbage: boolean }).isGarbage = true;
    io.drawFullOrbitPath();

    expect(lineManager.add).toHaveBeenCalledWith(io.fullOrbitPath);
    expect(io.fullOrbitPath?.isGarbage).toBe(false);
  });
});

describe('PlanetMoon.getJ2000', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds the parent-centric offset to the parent state', () => {
    const io = new GalileanMoon(IO_SPEC);
    const parentJ2000 = { epoch: 'E', position: { x: 10, y: 20, z: 30 }, velocity: { x: 0, y: 0, z: 0 } };

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => ({ getJ2000: () => parentJ2000 }) } as never);
    const offset = io['parentCentricPositionJ2000'](new Date(T0));
    const result = io.getJ2000(new Date(T0), SolarBody.Sun);

    expect(result.position.x).toBeCloseTo((10 + offset[0]) as Kilometers, 6);
    expect(result.position.z).toBeCloseTo((30 + offset[2]) as Kilometers, 6);
  });
});
