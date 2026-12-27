import { describe, expect, it } from 'vitest';
import { restoreEngineGlState } from '../share-webgl';

/** Keeps which picture is bound to which unit. Everything else does nothing. */
const fakeGl = () => {
  const bound = new Map<number, unknown>();
  let active = 0;
  const calls = {
    TEXTURE0: 100,
    TEXTURE_2D: 1,
    activeTexture: (unit: number) => {
      active = unit - 100;
    },
    bindTexture: (_kind: number, texture: unknown) => {
      bound.set(active, texture);
    },
  };
  const gl = new Proxy(calls, { get: (target, name) => (name in target ? target[name as keyof typeof target] : () => undefined) });

  return { gl: gl as unknown as WebGL2RenderingContext, bound, active: () => active };
};

describe('restoreEngineGlState', () => {
  it('leaves no picture of three.js behind for an engine shader to read', () => {
    const { gl, bound, active } = fakeGl();

    for (let unit = 0; unit < 16; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, { unit } as unknown as WebGLTexture);
    }
    restoreEngineGlState(gl, null);

    expect([...bound.values()].filter(Boolean)).toEqual([]);
    expect(bound.size).toBe(16);
    expect(active()).toBe(0);
  });
});
