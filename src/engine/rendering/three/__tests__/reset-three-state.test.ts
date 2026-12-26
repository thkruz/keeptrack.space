import { describe, expect, it, vi } from 'vitest';
import { resetThreeState } from '../share-webgl';

type Shared = Parameters<typeof resetThreeState>[0];

describe('resetThreeState', () => {
  it('keeps what three.js knows about its own targets', () => {
    const known = new WeakMap<WebGLFramebuffer, number[]>();
    const state = { currentDrawbuffers: known, currentProgram: 'old' as string | null };
    const resetState = vi.fn(() => {
      state.currentDrawbuffers = new WeakMap();
      state.currentProgram = null;
    });

    resetThreeState({ backend: { state }, resetState } as unknown as Shared);
    expect(state.currentDrawbuffers).toBe(known);
    expect(state.currentProgram).toBeNull();
  });

  it('only resets WebGPU', () => {
    const resetState = vi.fn();

    resetThreeState({ backend: {}, resetState } as unknown as Shared);
    expect(resetState).toHaveBeenCalledOnce();
  });
});
