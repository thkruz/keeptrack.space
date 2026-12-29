/* eslint-disable dot-notation */

import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { GlUtils } from '@app/engine/rendering/gl-utils';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { Kilometers, SpaceObjectType } from '@ootk/src/main';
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

  callSetUniforms(gl: WebGL2RenderingContext, sun: vec3) {
    this.setUniforms_(gl, sun);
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
    await body.init({} as WebGL2RenderingContext);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(body['isLoaded_']).toBe(false);
    expect(body['gl_']).toBeDefined();
  });

  it('warns when the texture load fails', async () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const body = new TestBody();

    vi.spyOn(body as never, 'createGeometry_').mockReturnValue({} as never);
    vi.spyOn(GlUtils, 'initTexture').mockRejectedValue(new Error('no tex'));
    await body.init({} as WebGL2RenderingContext);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(body['isLoaded_']).toBe(false);
  });
});

describe('CelestialBody draw and uniforms', () => {
  const makeGl = () =>
    ({
      FRAMEBUFFER: 1,
      DEPTH_TEST: 2,
      TEXTURE0: 3,
      TEXTURE1: 4,
      TEXTURE_2D: 5,
      TRIANGLES: 6,
      UNSIGNED_SHORT: 7,
      ELEMENT_ARRAY_BUFFER: 8,
      bindFramebuffer: vi.fn(),
      enable: vi.fn(),
      depthMask: vi.fn(),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      bindVertexArray: vi.fn(),
      drawElements: vi.fn(),
      useProgram: vi.fn(),
      bindBuffer: vi.fn(),
      uniformMatrix3fv: vi.fn(),
      uniformMatrix4fv: vi.fn(),
      uniform3fv: vi.fn(),
      uniform1f: vi.fn(),
      uniform1i: vi.fn(),
    }) as unknown as WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;

  let body: TestBody;
  let gl: ReturnType<typeof makeGl>;
  const use = vi.fn();

  beforeEach(() => {
    gl = makeGl();
    body = new TestBody();
    body['gl_'] = gl;
    body['isLoaded_'] = true;
    body.position = [3, 4, 0];
    body.relativeSatPos = { x: 1 as Kilometers, y: 2 as Kilometers, z: 3 as Kilometers };
    body['modelViewMatrix_'] = mat4.create();
    body.mesh = {
      program: { use },
      material: { map: 'MAP', uniforms: { uReliefScale: 'RS', bumpMap: 'BM', sunPos: 'SP', worldOffset: 'WO', tintColor: 'TC' } },
      geometry: { vao: 'VAO', indexLength: 42, getCombinedBuffer: () => 'COMB', getIndex: () => 'IDX' },
    } as never;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ projectionCameraMatrix: mat4.create() } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getForwardVector: () => [0, 0, 1] } as never);
    use.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDisableGodrays = false;
  });

  it('draw is a no-op before load', () => {
    body['isLoaded_'] = false;
    body.draw(vec3.create(), null);
    expect(use).not.toHaveBeenCalled();
  });

  it('draw issues the indexed draw call and skips texture unit 1 without a bump map', () => {
    body.draw(vec3.fromValues(1, 1, 1), null);

    expect(use).toHaveBeenCalledTimes(1);
    expect(gl.drawElements).toHaveBeenCalledWith(6, 42, 7, 0);
    expect(gl.activeTexture).not.toHaveBeenCalledWith(4);
    expect(gl.bindTexture).toHaveBeenCalledWith(5, 'MAP');
  });

  it('draw binds the bump texture on unit 1 when present', () => {
    body['bumpTexture_'] = 'BUMP' as never;
    body.draw(vec3.fromValues(1, 1, 1), null);

    expect(gl.activeTexture).toHaveBeenCalledWith(4);
    expect(gl.bindTexture).toHaveBeenCalledWith(5, 'BUMP');
  });

  it('setUniforms_ scales the sun position and zeroes relief with no bump texture', () => {
    body.callSetUniforms(gl, vec3.fromValues(1, 2, 3));

    const sunCall = gl.uniform3fv.mock.calls.find((c) => c[0] === 'SP');

    expect(Array.from(sunCall?.[1] as ArrayLike<number>)).toEqual([100, 200, 300]);
    expect(gl.uniform3fv).toHaveBeenCalledWith('WO', [-1, -2, -3]);
    expect(gl.uniform1f).toHaveBeenCalledWith(undefined, 5);
    expect(gl.uniform1f).toHaveBeenCalledWith('RS', 0);
    expect(gl.uniform1f).toHaveBeenCalledWith(undefined, 1000);
  });

  it('setUniforms_ applies relief scale when a bump texture is loaded', () => {
    body['bumpTexture_'] = 'BUMP' as never;
    (body as unknown as { reliefHeightKm_: number }).reliefHeightKm_ = 4;
    settingsManager.terrainReliefExaggeration = 2;
    body.callSetUniforms(gl, vec3.create());

    expect(gl.uniform1f).toHaveBeenCalledWith('RS', 8);
  });

  it('setUniforms_ skips relief uniforms when the material has none', () => {
    (body.mesh.material.uniforms as Record<string, unknown>).uReliefScale = undefined;
    body.callSetUniforms(gl, vec3.create());

    expect(gl.uniform1i).not.toHaveBeenCalledWith('BM', 1);
  });

  it('drawOcclusion is a no-op before load or with godrays disabled', () => {
    const prgm = { program: 'P', attrSetup: vi.fn(), uniformSetup: vi.fn() };

    body['isLoaded_'] = false;
    body.drawOcclusion(mat4.create(), mat4.create(), prgm as never, null as never);
    settingsManager.isDisableGodrays = true;
    body['isLoaded_'] = true;
    body.drawOcclusion(mat4.create(), mat4.create(), prgm as never, null as never);

    expect(prgm.attrSetup).not.toHaveBeenCalled();
    expect(gl.drawElements).not.toHaveBeenCalled();
  });

  it('drawOcclusion draws the mesh through the occlusion program', () => {
    const prgm = { program: 'P', attrSetup: vi.fn(), uniformSetup: vi.fn() };
    const p = mat4.create();
    const c = mat4.create();

    body.drawOcclusion(p, c, prgm as never, 'FB' as never);

    expect(gl.useProgram).toHaveBeenCalledWith('P');
    expect(prgm.attrSetup).toHaveBeenCalledWith('COMB');
    expect(prgm.uniformSetup).toHaveBeenCalledWith(body['modelViewMatrix_'], p, c, [-1, -2, -3]);
    expect(gl.drawElements).toHaveBeenCalledWith(6, 42, 7, 0);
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
    body.mesh = { geometry: { localMvMatrix: mat4.create() } } as never;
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

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ positionData } as never);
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
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ positionData: null } as never);
    body.update(new Date());

    expect(body['modelViewMatrix_'][12]).toBe(0);
    expect(body['modelViewMatrix_'][13]).toBe(0);
  });

  it('skips the dot write when the body has no planet object id', () => {
    const body = make();
    const positionData = new Float32Array(9);

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ positionData } as never);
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
