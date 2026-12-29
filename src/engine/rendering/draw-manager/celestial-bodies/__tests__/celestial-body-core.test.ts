/* eslint-disable dot-notation */

import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { graphicsFor } from '@app/engine/rendering/graphics-device';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { Kilometers, SpaceObjectType } from '@ootk/src/main';
import { dotsDouble } from '@test/environment/dots-double';
import { mat4, vec3 } from 'gl-matrix';
import { vi } from 'vitest';
import { CelestialBody } from '../celestial-body';

class TestBody extends CelestialBody {
  readonly RADIUS = 1000;
  protected readonly NUM_HEIGHT_SEGS = 4;
  protected readonly NUM_WIDTH_SEGS = 4;

  getName(): SolarBody {
    return SolarBody.Mars;
  }

  getTexturePath(): string {
    return 'tex.jpg';
  }

  useHighestQualityTexture(): void {
    // not needed
  }

  callSuspend() {
    this.suspendFullOrbitPath_();
  }

  callProximity() {
    this.updateOrbitPathForProximity_();
  }

  callRelative() {
    this.calculateRelativeSatPos();
  }
}

describe('CelestialBody.typeToString', () => {
  it.each([
    [SpaceObjectType.TERRESTRIAL_PLANET, 'Terrestrial Planet'],
    [SpaceObjectType.GAS_GIANT, 'Gas Planet'],
    [SpaceObjectType.ICE_GIANT, 'Ice Giant'],
    [SpaceObjectType.DWARF_PLANET, 'Dwarf Planet'],
    [SpaceObjectType.MOON, 'Moon'],
    [SpaceObjectType.PAYLOAD, 'Planet'],
  ])('maps type %s to %s', (type, label) => {
    const body = new TestBody();

    body.type = type;
    expect(body.typeToString()).toBe(label);
  });
});

describe('CelestialBody.init', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('warns and stays unloaded when geometry creation throws', async () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const body = new TestBody();

    vi.spyOn(body as never, 'createGeometry_').mockImplementation(() => {
      throw new Error('boom');
    });
    await body.init(graphicsFor({} as WebGL2RenderingContext));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(body['isLoaded_']).toBe(false);
    expect(body['graphics_']).toBeDefined();
  });

  it('warns when the texture load fails', async () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const body = new TestBody();

    vi.spyOn(body as never, 'createGeometry_').mockReturnValue({} as never);
    vi.spyOn(StaticImages, 'load').mockRejectedValue(new Error('no tex'));
    await body.init(graphicsFor({} as WebGL2RenderingContext));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(body['isLoaded_']).toBe(false);
  });
});

describe('CelestialBody Three.js submission', () => {
  const add = vi.fn();
  let body: TestBody;
  beforeEach(() => {
    body = new TestBody();
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { scenery: { add } } } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getForwardVector: () => [1, 2, 3] } as never);
    add.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());
  it('skips unloaded bodies and frames without a pose', async () => {
    body.draw(vec3.create());
    body['geometry_'] = await body['createGeometry_']({} as never);
    body['isLoaded_'] = true;
    body.draw(vec3.create());
    expect(add).not.toHaveBeenCalled();
  });
  it('submits indexed geometry and normalized lighting without GL buffers even during shader warmup', async () => {
    const gl = { createBuffer: vi.fn() };
    body['geometry_'] = await body['createGeometry_'](gl as never);
    body['modelViewMatrix_'] = mat4.create();
    body['map_'] = 'map' as never;
    body['isLoaded_'] = true;
    add.mockReturnValue(false);
    body.draw([0, 0, 30]);
    const part = add.mock.calls[0][0];
    expect(part).toMatchObject({ kind: 'body', options: { relief: 'none' }, values: { sun: [0, 0, 1] }, pictures: { map: { source: 'map' } } });
    expect(part.shape.indices).toHaveLength(96);
    expect(gl.createBuffer).not.toHaveBeenCalled();
    expect(body.addOccluder([])).toBe(true);
  });
  it('binds relief only for bodies with a height map', async () => {
    body['geometry_'] = await body['createGeometry_']({} as never);
    body['modelViewMatrix_'] = mat4.create();
    body['isLoaded_'] = true;
    body['getBumpTexturePath_'] = () => 'heights';
    Object.assign(body, { reliefHeightKm_: 4 });
    body.draw([0, 0, 1]);
    expect(add.mock.calls[0][0].values.reliefScale).toBe(0);
    body['bumpTexture_'] = 'bump' as never;
    body.draw([0, 0, 1]);
    expect(add.mock.calls[1][0]).toMatchObject({ options: { relief: 'heights' }, pictures: { relief: { source: 'bump' } } });
    expect(add.mock.calls[1][0].values.reliefScale).toBeGreaterThan(0);
  });
  it('adds only loaded geometry to the occlusion pass', () => {
    const occluders: never[] = [];
    expect(body.addOccluder(occluders)).toBe(true);
    expect(occluders).toHaveLength(0);
    body['isLoaded_'] = true;
    body['modelViewMatrix_'] = mat4.create();
    body['geometry_'] = {} as never;
    expect(body.addOccluder(occluders)).toBe(false);
    Object.assign(body['geometry_'], { sceneryShape: { vertices: new Float32Array(8), indices: new Uint16Array([0]) } });
    expect(body.addOccluder(occluders)).toBe(true);
    expect(occluders).toHaveLength(1);
  });
});

describe('CelestialBody position reuse', () => {
  const T = 1e12;
  const isReused = (stepMs: number) => {
    const body = new TestBody();

    body['canReusePosition_'](new Date(T));

    return body['canReusePosition_'](new Date(T + stepMs));
  };

  afterEach(() => {
    settingsManager.centerBody = SolarBody.Earth;
  });

  it('works out the centered world again each time the clock moves', () => {
    settingsManager.centerBody = SolarBody.Mars;
    expect(isReused(16)).toBe(false);
  });

  it('keeps the centered world in place while the clock stands still', () => {
    settingsManager.centerBody = SolarBody.Mars;
    expect(isReused(0)).toBe(true);
  });

  it('keeps the one second limit for the other worlds', () => {
    settingsManager.centerBody = SolarBody.Earth;
    expect(isReused(16)).toBe(true);
    expect(isReused(1000)).toBe(false);
  });
});

describe('CelestialBody.updatePosition', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
  });

  const setup = (body: TestBody) => {
    const sun = { updateEci: vi.fn(), eci: { x: 10, y: 20, z: 30 } };

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ sun } as never);
    vi.spyOn(body, 'getTeme').mockReturnValue({ position: { x: 1, y: 2, z: 3 } } as never);

    return sun;
  };

  it('adds the sun position and orients the body even when it is not the center body', () => {
    const body = new TestBody();
    const sun = setup(body);

    settingsManager.centerBody = SolarBody.Earth;
    body.updatePosition(new Date(1e12));

    expect(sun.updateEci).toHaveBeenCalled();
    expect(body.position).toEqual([11, 22, 33]);
    expect(body.rotation[2]).not.toBe(0);
  });

  it('computes rotation from the rotation axis when it is the centre body', () => {
    const body = new TestBody();

    setup(body);
    settingsManager.centerBody = SolarBody.Mars;
    body.updatePosition(new Date(1e12));

    expect(Number.isFinite(body.rotation[0])).toBe(true);
    expect(Number.isFinite(body.rotation[1])).toBe(true);
    expect(body.rotation[2]).not.toBe(0);
  });

  it('reuses the cached position inside the update interval', () => {
    const body = new TestBody();

    setup(body);
    body.updatePosition(new Date(1e12));
    body.position = [9, 9, 9];
    body.updatePosition(new Date(1e12 + 10));

    expect(body.position).toEqual([9, 9, 9]);
  });
});

describe('CelestialBody.update', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
  });

  const make = () => {
    const body = new TestBody();

    body['isLoaded_'] = true;
    body['geometry_'] = { localMvMatrix: mat4.create() } as never;
    body.position = [100, 0, 0];
    vi.spyOn(body, 'updatePosition').mockImplementation(() => undefined);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-100, 0, 0], isCenteredOn: (body: string) => settingsManager.centerBody === body } as never);
    vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue(null);

    return body;
  };

  it('does nothing before load', () => {
    const body = make();

    body['isLoaded_'] = false;
    body.update(new Date());

    expect(body.updatePosition).not.toHaveBeenCalled();
  });

  it('translates by position plus world shift and writes the dot position', () => {
    const body = make();
    const positionData = new Float32Array(9);

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dotsDouble({ positionData }) as never);
    body.planetObject = { id: 2 } as never;
    body.position = [100, 5, 7];
    body.update(new Date());

    expect(body.updatePosition).toHaveBeenCalled();
    expect(body['modelViewMatrix_'][12]).toBeCloseTo(0);
    expect(body['modelViewMatrix_'][13]).toBeCloseTo(5);
    expect(body['modelViewMatrix_'][14]).toBeCloseTo(7);
    expect(Array.from(positionData.slice(6, 9))).toEqual([100, 5, 7]);
  });

  it('keeps its own place as the centre body while a flight to it is still near the body it left', () => {
    const body = make();

    settingsManager.centerBody = SolarBody.Mars;
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-100, 0, 0], isCenteredOn: () => false } as never);
    body.update(new Date());

    expect(body['modelViewMatrix_'][12]).toBeCloseTo(body.position[0] - 100, 0);
  });

  it('skips the translation for the centre body and the dot write without a position buffer', () => {
    const body = make();

    settingsManager.centerBody = SolarBody.Mars;
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dotsDouble({ positionData: null }) as never);
    body.update(new Date());

    expect(body['modelViewMatrix_'][12]).toBe(0);
    expect(body['modelViewMatrix_'][13]).toBe(0);
  });

  it('skips the dot write when the body has no planet object id', () => {
    const body = make();
    const positionData = new Float32Array(9);

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dotsDouble({ positionData }) as never);
    body.planetObject = null;
    body.update(new Date());

    expect(Array.from(positionData)).toEqual(new Array(9).fill(0));
  });
});

describe('CelestialBody orbit path proximity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
  });

  const setup = (distanceKm: number) => {
    const lineManager = { add: vi.fn(), removeLine: vi.fn() };

    vi.spyOn(ServiceLocator, 'getLineManager').mockReturnValue(lineManager as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getDistFromEntity: () => distanceKm } as never);

    return lineManager;
  };

  it('does nothing when the orbit path is not enabled', () => {
    const body = new TestBody();
    const lm = setup(1e9);
    const draw = vi.spyOn(body, 'drawFullOrbitPath').mockImplementation(() => undefined);

    body.callProximity();

    expect(draw).not.toHaveBeenCalled();
    expect(lm.removeLine).not.toHaveBeenCalled();
  });

  it('suspends the path when the camera is inside the fade-out distance', () => {
    const body = new TestBody();
    const lm = setup(10);
    const line = { isGarbage: false, opacity: 1 };

    body.isDrawOrbitPath = true;
    body.fullOrbitPath = line as never;
    body.callProximity();

    expect(line.isGarbage).toBe(true);
    expect(lm.removeLine).toHaveBeenCalledWith(line);
  });

  it('draws the path and sets opacity when it is not the centre body', () => {
    const body = new TestBody();
    const line = { isGarbage: false, opacity: 0 };

    setup(1000 * 125);
    body.isDrawOrbitPath = true;
    body.fullOrbitPath = line as never;
    const draw = vi.spyOn(body, 'drawFullOrbitPath').mockImplementation(() => undefined);

    body.callProximity();

    expect(draw).toHaveBeenCalled();
    expect(line.opacity).toBeCloseTo(0.5);
  });

  it('draws without a path object yet and tolerates it staying null', () => {
    const body = new TestBody();

    setup(1e9);
    body.isDrawOrbitPath = true;
    const draw = vi.spyOn(body, 'drawFullOrbitPath').mockImplementation(() => undefined);

    body.callProximity();

    expect(draw).toHaveBeenCalled();
    expect(body.fullOrbitPath).toBeNull();
  });

  it('re-adds a garbage path for the centre body instead of redrawing', () => {
    const body = new TestBody();
    const lm = setup(1e9);
    const line = { isGarbage: true, opacity: 0 };

    settingsManager.centerBody = SolarBody.Mars;
    body.isDrawOrbitPath = true;
    body.fullOrbitPath = line as never;
    const draw = vi.spyOn(body, 'drawFullOrbitPath').mockImplementation(() => undefined);

    body.callProximity();

    expect(draw).not.toHaveBeenCalled();
    expect(line.isGarbage).toBe(false);
    expect(lm.add).toHaveBeenCalledWith(line);
    expect(line.opacity).toBe(1);
  });

  it('suspendFullOrbitPath_ ignores a missing or already garbage path', () => {
    const body = new TestBody();
    const lm = setup(1);

    body.callSuspend();
    body.fullOrbitPath = { isGarbage: true } as never;
    body.callSuspend();

    expect(lm.removeLine).not.toHaveBeenCalled();
  });
});

describe('CelestialBody.calculateRelativeSatPos', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resets to zero when no satellite is selected', () => {
    const body = new TestBody();

    body.relativeSatPos = { x: 5 as Kilometers, y: 5 as Kilometers, z: 5 as Kilometers };
    vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue({ position: null } as never);
    body.callRelative();

    expect(body.relativeSatPos).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('uses the position from the centre body when a satellite is selected', () => {
    const body = new TestBody();
    const pos = { x: 1, y: 2, z: 3 };

    vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue({ position: pos } as never);
    const spy = vi.spyOn(SatMath, 'getPositionFromCenterBody').mockReturnValue({ x: 7, y: 8, z: 9 } as never);

    body.callRelative();

    expect(spy).toHaveBeenCalledWith(pos, body);
    expect(body.relativeSatPos).toEqual({ x: 7, y: 8, z: 9 });
  });
});
