/* eslint-disable dot-notation */
import { Scene } from '@app/engine/core/scene';
import { DepthManager } from '@app/engine/rendering/depth-manager';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';
import { CountryLabelManager } from '../country-label-manager';
import { Box } from '../cube';

const gl = () =>
  new Proxy({} as Record<string, unknown>, {
    get: (target, prop: string) => {
      if (!(prop in target)) {
        target[prop] = /^[A-Z_0-9]+$/u.test(prop) ? prop : vi.fn();
      }

      return target[prop];
    },
  }) as unknown as WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;

describe('Box.draw', () => {
  beforeEach(() => {
    vi.spyOn(DepthManager, 'getConfig').mockReturnValue({ logDepthBufFC: 2.5 } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const make = (loaded: boolean, validPose: boolean) => {
    const box = new Box();
    const g = gl();

    box['gl_'] = g;
    box['isLoaded_'] = loaded;
    box['hasValidPose_'] = validPose;
    box['program_'] = 'PROG' as never;
    box['vao'] = 'VAO' as never;
    box['buffers_'].vertCount = 36;

    return { box, g };
  };

  it.each([
    [false, true],
    [true, false],
  ])('draws nothing when loaded=%s and validPose=%s', (loaded, valid) => {
    const { box, g } = make(loaded, valid);

    box.draw(mat4.create(), mat4.create());

    expect(g.useProgram).not.toHaveBeenCalled();
    expect(g.drawElements).not.toHaveBeenCalled();
  });

  it('draws with blending on and depth test restored afterwards', () => {
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [1, 2, 3] } as never);
    const { box, g } = make(true, true);

    box.draw(mat4.create(), mat4.create());

    expect(g.useProgram).toHaveBeenCalledWith('PROG');
    expect(g.bindFramebuffer).not.toHaveBeenCalled();
    expect(g.uniform1f).toHaveBeenCalledWith(null, 2.5);
    expect(g.uniform3fv).toHaveBeenCalledWith(null, [1, 2, 3]);
    expect(g.drawElements).toHaveBeenCalledWith('TRIANGLES', 36, 'UNSIGNED_SHORT', 0);
    expect(g.disable).toHaveBeenCalledWith('BLEND');
    expect(g.enable).toHaveBeenLastCalledWith('DEPTH_TEST');
  });

  it('binds a target framebuffer and falls back to a zero world shift', () => {
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: null } as never);
    const { box, g } = make(true, true);

    box.draw(mat4.create(), mat4.create(), 'FB' as never);

    expect(g.bindFramebuffer).toHaveBeenCalledWith('FRAMEBUFFER', 'FB');
    expect(g.uniform3fv).toHaveBeenCalledWith(null, [0, 0, 0]);
  });
});

describe('CountryLabelManager.draw', () => {
  beforeEach(() => {
    vi.spyOn(DepthManager, 'getConfig').mockReturnValue({ logDepthBufFC: 1.5 } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const make = () => {
    const m = new CountryLabelManager();
    const g = gl();

    (g as unknown as { drawingBufferWidth: number }).drawingBufferWidth = 1000;
    (g as unknown as { drawingBufferHeight: number }).drawingBufferHeight = 500;
    m['gl_'] = g;
    m['isReady_'] = true;
    m['instanceCount_'] = 4;
    m['atlasTexture_'] = 'ATLAS' as never;
    m['program_'] = 'PROG' as never;
    m['vao_'] = 'VAO' as never;

    return { m, g };
  };

  it.each([
    ['not ready', (m: CountryLabelManager) => (m['isReady_'] = false)],
    ['no instances', (m: CountryLabelManager) => (m['instanceCount_'] = 0)],
    ['no atlas', (m: CountryLabelManager) => (m['atlasTexture_'] = null)],
  ])('draws nothing when %s', (_name, breakIt) => {
    const { m, g } = make();

    breakIt(m);
    m.draw(mat4.create(), null, 0, null);

    expect(g.useProgram).not.toHaveBeenCalled();
    expect(g.drawArraysInstanced).not.toHaveBeenCalled();
  });

  it('draws instanced quads sized from the drawing buffer, restoring depth mask and blend', () => {
    const { m, g } = make();

    m.draw(mat4.create(), [4, 5, 6], 0.75, 'FB' as never);

    expect(g.bindFramebuffer).toHaveBeenCalledWith('FRAMEBUFFER', 'FB');
    expect(g.uniform3fv).toHaveBeenCalledWith(null, [4, 5, 6]);
    expect(g.uniform1f).toHaveBeenCalledWith(null, 0.75);
    expect(g.uniform2f).toHaveBeenCalledWith(null, 1000, 500);
    expect(g.uniform1f).toHaveBeenCalledWith(null, 1000 * 0.012);
    expect(g.bindTexture).toHaveBeenCalledWith('TEXTURE_2D', 'ATLAS');
    expect(g.drawArraysInstanced).toHaveBeenCalledWith('TRIANGLES', 0, 6, 4);
    expect(g.depthMask).toHaveBeenNthCalledWith(1, false);
    expect(g.depthMask).toHaveBeenLastCalledWith(true);
    expect(g.disable).toHaveBeenCalledWith('BLEND');
  });

  it('uses a zero world offset when no world shift is supplied', () => {
    const { m, g } = make();

    m.draw(mat4.create(), null, 0, null);

    expect(g.uniform3fv).toHaveBeenCalledWith(null, [0, 0, 0]);
  });
});
