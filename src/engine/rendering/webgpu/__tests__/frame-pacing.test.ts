import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebGpuSession } from '../webgpu-session';

describe('frames waiting on the GPU (#1027)', () => {
  let finish: Array<() => void>;
  let now: number;

  const makeSession = (): WebGpuSession => {
    const queue = { onSubmittedWorkDone: () => new Promise<void>((resolve) => finish.push(resolve)) };
    const device = { queue, lost: new Promise(() => undefined), addEventListener: () => undefined };

    return new WebGpuSession({} as HTMLCanvasElement, {} as GPUCanvasContext, device as unknown as GPUDevice, null);
  };

  beforeEach(() => {
    finish = [];
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => vi.restoreAllMocks());

  it('is behind with two unfinished frames and catches up when one finishes', async () => {
    const session = makeSession();

    expect(session.isBehind()).toBe(false);
    session.frameSubmitted();
    expect(session.isBehind()).toBe(false);
    now += 8;
    session.frameSubmitted();
    // A fast screen: two frames under way, neither of them late.
    expect(session.isBehind()).toBe(false);
    now += 13;
    expect(session.isBehind()).toBe(true);
    finish[0]();
    await Promise.resolve();
    expect(session.isBehind()).toBe(false);
  });

  it('does not stop drawing when the browser never reports a frame', () => {
    const session = makeSession();

    session.frameSubmitted();
    session.frameSubmitted();
    now += 21;
    expect(session.isBehind()).toBe(true);
    now += 230;
    expect(session.isBehind()).toBe(false);
  });
});
