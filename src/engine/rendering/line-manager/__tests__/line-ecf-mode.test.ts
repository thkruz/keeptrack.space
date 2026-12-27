import { RefToRefLine } from '@app/engine/rendering/line-manager/ref-to-ref-line';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('straight lines while orbits are drawn in ECF', () => {
  const makeGl = () => {
    const state: Record<string, unknown> = {};
    const atDraw: unknown[] = [];

    return {
      state,
      atDraw,
      uniform1i: (location: string, value: number) => {
        state[location] = value;
      },
      uniform3fv: vi.fn(),
      uniform4fv: vi.fn(),
      bindBuffer: vi.fn(),
      vertexAttribPointer: vi.fn(),
      drawArrays: () => atDraw.push(state.ecf),
    };
  };
  const context = {
    uniforms_: { u_color: 'color', worldOffset: 'offset', u_ecfMode: 'ecf', u_anchorMode: 'anchor' },
    attribs: { a_position: { location: 0 } },
    passWorldOffset: [0, 0, 0],
    cameraAnchorWorldOffset: [1, 2, 3],
  };

  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    settingsManager.isOrbitCruncherInEcf = false;
  });

  it.each([true, false])('draws inertial positions unturned and restores the pass mode (ECF %s)', (isEcf) => {
    settingsManager.isOrbitCruncherInEcf = isEcf;
    const gl = makeGl();
    const line = new RefToRefLine([1, 0, 0], [0, 1, 0], [1, 1, 1, 1]);

    gl.state.ecf = isEcf ? 1 : 0;
    line.isCameraAnchored = true;
    line.draw(gl as never, context as never);

    expect(gl.atDraw).toEqual([0]);
    expect(gl.state.ecf).toBe(isEcf ? 1 : 0);
  });
});
