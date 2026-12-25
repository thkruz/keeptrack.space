/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { Godrays } from '@app/engine/rendering/draw-manager/godrays';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

const persp = () => {
  const p = mat4.create();

  // clip.w = -z (camera looks down -Z), x and y pass through
  p[11] = -1;
  p[15] = 0;

  return p;
};

const make = (sunPos: number[], loaded = true) => {
  const g = new Godrays();

  g['isLoaded_'] = loaded;
  g['sun_'] = { position: sunPos } as never;

  return g;
};

describe('Godrays.isSunPotentiallyVisible', () => {
  it('keeps the chain running before init', () => {
    expect(make([100, 100, -1], false).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
  });

  it('keeps the chain running when the sun is behind the camera', () => {
    expect(make([100, 100, 5]).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
  });

  it('is true for a sun at screen centre and inside the margin band', () => {
    expect(make([0, 0, -10]).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
    // ndc 1.4 -> screen 1.2, inside the 0.25 margin
    expect(make([14, 0, -10]).isSunPotentiallyVisible(persp(), mat4.create())).toBe(true);
  });

  it.each([
    ['right', [30, 0, -10]],
    ['left', [-30, 0, -10]],
    ['above', [0, 30, -10]],
    ['below', [0, -30, -10]],
  ])('is false when the sun is far off the %s edge', (_name, pos) => {
    expect(make(pos).isSunPotentiallyVisible(persp(), mat4.create())).toBe(false);
  });
});

describe('Godrays.resize', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const makeGl = (w: number, h: number) =>
    ({
      TEXTURE_2D: 1,
      RGBA: 2,
      UNSIGNED_BYTE: 3,
      RENDERBUFFER: 4,
      DEPTH_COMPONENT24: 5,
      drawingBufferWidth: w,
      drawingBufferHeight: h,
      bindTexture: vi.fn(),
      texImage2D: vi.fn(),
      bindRenderbuffer: vi.fn(),
      renderbufferStorage: vi.fn(),
    }) as unknown as WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;

  const setup = (w: number, h: number) => {
    const g = new Godrays();
    const gl = makeGl(w, h);

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ scenerySize: { width: w, height: h } } as never);

    g['gl_'] = gl;
    g['isLoaded_'] = true;
    g['fbWidth_'] = 800;
    g['fbHeight_'] = 600;
    g['renderBuffer'] = 'RB' as never;
    g.mesh = { material: { map: 'MAP' } } as never;

    return { g, gl };
  };

  it('does nothing before init', () => {
    const { g, gl } = setup(1024, 768);

    g['isLoaded_'] = false;
    g.resize();

    expect(gl.texImage2D).not.toHaveBeenCalled();
  });

  it('does nothing while the drawing buffer size is unchanged', () => {
    const { g, gl } = setup(800, 600);

    g.resize();

    expect(gl.texImage2D).not.toHaveBeenCalled();
    expect(gl.renderbufferStorage).not.toHaveBeenCalled();
  });

  it('reallocates the colour texture and depth renderbuffer at the new size', () => {
    const { g, gl } = setup(1024, 768);

    g.resize();

    expect(gl.texImage2D).toHaveBeenCalledWith(1, 0, 2, 1024, 768, 0, 2, 3, null);
    expect(gl.renderbufferStorage).toHaveBeenCalledWith(4, 5, 1024, 768);
    expect(gl.bindRenderbuffer).toHaveBeenNthCalledWith(1, 4, 'RB');
    expect(g['fbWidth_']).toBe(1024);
    expect(g['fbHeight_']).toBe(768);

    gl.texImage2D.mockClear();
    g.resize();

    expect(gl.texImage2D).not.toHaveBeenCalled();
  });
});
