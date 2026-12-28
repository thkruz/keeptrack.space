/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Godrays } from '@app/engine/rendering/draw-manager/godrays';
import { RADIUS_OF_SUN } from '@app/engine/utils/constants';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

describe('Three.js god rays', () => {
  const view = { projection: mat4.create(), view: mat4.create(), stage: 'sun' };
  const run = vi.fn(),
    add = vi.fn();
  const gl = { getParameter: () => [0, 0, 800, 600], bindFramebuffer: vi.fn(), viewport: vi.fn() };
  const setup = (distance = 1e10) => {
    const rays = new Godrays();
    rays.init(gl as never, { position: [0.5, 0, 0], eci: { x: 1, y: 2, z: 3 } } as never);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { effects: { run }, scenery: { begin: vi.fn(), add, finish: vi.fn() } } } as never);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ scenerySize: { width: 800, height: 600 }, sunHdrBoost: 1.5 } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getDistFromEntity: () => distance } as never);
    run.mockReturnValue(true);
    add.mockReturnValue(true);
    return rays;
  };
  beforeEach(() => {
    settingsManager.isDisableGodrays = false;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    settingsManager.isDisableGodrays = false;
  });
  it('runs the occlusion pass and composites into the current view', () => {
    const rays = setup(),
      sun = {} as never,
      occluders = [{}] as never[];
    expect(rays.drawWithThree(view, sun, occluders)).toBe(true);
    expect(run).toHaveBeenCalledWith('sunRays', rays, expect.objectContaining({ sun, occluders, width: 800, height: 600 }), 'sun');
    expect(add.mock.calls[0][0].values).toMatchObject({ resolution: [800, 600], hdrBoost: 1.5, sunPosition: [0.75, 0.5] });
  });
  it.each([
    [1e12, 0.02],
    [1, 1],
    [1e10, (RADIUS_OF_SUN / 1e10) * 6250],
  ])('scales and clamps the radius at %s km', (distance, radius) => {
    setup(distance).drawWithThree(view, {} as never, []);
    expect(add.mock.calls[0][0].values.sunRadius).toBeCloseTo(radius, 8);
  });
  it('does not composite when the effect is unavailable', () => {
    const rays = setup();
    run.mockReturnValue(false);
    expect(rays.drawWithThree(view, {} as never, [])).toBe(false);
    expect(add).not.toHaveBeenCalled();
  });
  it('skips disabled, uninitialized and degenerate projections', () => {
    const rays = setup();
    new Godrays().drawWithThree(view, {} as never, []);
    rays.drawWithThree({ ...view, projection: new Float32Array(16) }, {} as never, []);
    settingsManager.isDisableGodrays = true;
    rays.drawWithThree(view, {} as never, []);
    expect(run).not.toHaveBeenCalled();
  });
});
