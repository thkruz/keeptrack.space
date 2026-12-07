/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Godrays } from '@app/engine/rendering/draw-manager/godrays';
import { RADIUS_OF_SUN } from '@app/engine/utils/constants';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

const makeGl = () =>
  ({
    FRAMEBUFFER: 1,
    TEXTURE0: 2,
    TEXTURE_2D: 3,
    TRIANGLES: 4,
    canvas: { width: 800, height: 600 },
    bindFramebuffer: vi.fn(),
    depthMask: vi.fn(),
    uniform1i: vi.fn(),
    uniform2f: vi.fn(),
    uniform1f: vi.fn(),
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    bindVertexArray: vi.fn(),
    drawArrays: vi.fn(),
  }) as unknown as WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;

describe('Godrays.draw', () => {
  let godrays: Godrays;
  let gl: ReturnType<typeof makeGl>;
  const use = vi.fn();
  const uniforms = { u_sampler: 'S', u_sunPosition: 'P', u_resolution: 'R', u_sunRadius: 'RAD', u_hdrBoost: 'H' };

  const setup = (sunPos: number[], distance: number) => {
    gl = makeGl();
    godrays = new Godrays();
    godrays['gl_'] = gl;
    godrays['isLoaded_'] = true;
    godrays['sun_'] = { eci: { x: 1, y: 2, z: 3 }, position: sunPos } as never;
    godrays.mesh = { program: { use }, material: { uniforms, map: 'MAP' }, geometry: { vao: 'VAO' } } as never;
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getDistFromEntity: vi.fn(() => distance) } as never);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ sunHdrBoost: 1.5 } as never);
  };
  const identity = () => mat4.create();

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDisableGodrays = false;
    use.mockClear();
  });

  it('does nothing before init', () => {
    setup([0, 0, 0], 1e8);
    godrays['isLoaded_'] = false;
    godrays.draw(identity(), identity(), null);
    expect(use).not.toHaveBeenCalled();
    expect(gl.drawArrays).not.toHaveBeenCalled();
  });

  it('does nothing when godrays are disabled in settings', () => {
    setup([0, 0, 0], 1e8);
    settingsManager.isDisableGodrays = true;
    godrays.draw(identity(), identity(), null);
    expect(gl.drawArrays).not.toHaveBeenCalled();
  });

  it('does nothing when the sun projects to NaN', () => {
    setup([0, 0, 0], 1e8);
    const zero = mat4.create();

    zero.fill(0);
    godrays.draw(zero, identity(), null);
    expect(gl.drawArrays).not.toHaveBeenCalled();
  });

  it('draws the quad with the screen-space sun position, resolution and hdr boost', () => {
    setup([0.5, -0.5, 0], 1e8);
    const target = {} as WebGLFramebuffer;

    godrays.draw(identity(), identity(), target);

    expect(use).toHaveBeenCalled();
    expect(gl.bindFramebuffer).toHaveBeenCalledWith(gl.FRAMEBUFFER, target);
    expect(gl.uniform2f).toHaveBeenCalledWith('P', 0.75, 0.75);
    expect(gl.uniform2f).toHaveBeenCalledWith('R', 800, 600);
    expect(gl.uniform1f).toHaveBeenCalledWith('H', 1.5);
    expect(gl.bindTexture).toHaveBeenCalledWith(gl.TEXTURE_2D, 'MAP');
    expect(gl.drawArrays).toHaveBeenCalledWith(gl.TRIANGLES, 0, 6);
    expect(gl.depthMask).toHaveBeenNthCalledWith(1, false);
    expect(gl.depthMask).toHaveBeenLastCalledWith(true);
  });

  it('clamps the sun radius to 0.02 when far away', () => {
    setup([0, 0, 0], 1e12);
    godrays.draw(identity(), identity(), null);
    expect(gl.uniform1f).toHaveBeenCalledWith('RAD', 0.02);
  });

  it('clamps the sun radius to 1.0 when very close', () => {
    setup([0, 0, 0], 1);
    godrays.draw(identity(), identity(), null);
    expect(gl.uniform1f).toHaveBeenCalledWith('RAD', 1);
  });

  it('scales the sun radius with distance in between', () => {
    const distance = 1e10;

    setup([0, 0, 0], distance);
    godrays.draw(identity(), identity(), null);
    expect(gl.uniform1f).toHaveBeenCalledWith('RAD', (RADIUS_OF_SUN / distance) * 6250);
  });
});
