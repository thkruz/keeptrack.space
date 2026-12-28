/* eslint-disable dot-notation */
import { Scene } from '@app/engine/core/scene';
import { DepthManager } from '@app/engine/rendering/depth-manager';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';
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
