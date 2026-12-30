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

  it('waits with two unfinished frames and goes on when one finishes', async () => {
    const session = makeSession();

    expect(session.startFrame()).toBe(true);
    session.frameSubmitted();
    expect(session.startFrame()).toBe(true);
    now += 4;
    session.frameSubmitted();
    // A screen of 240 Hz: two frames under way, neither of them late.
    now += 3;
    expect(session.startFrame()).toBe(true);
    now += 3;
    expect(session.startFrame()).toBe(false);
    finish[0]();
    await Promise.resolve();
    expect(session.startFrame()).toBe(true);
  });

  it('does not stop drawing when the browser never reports a frame', () => {
    const session = makeSession();

    session.frameSubmitted();
    session.frameSubmitted();
    now += 21;
    expect(session.startFrame()).toBe(false);
    now += 230;
    expect(session.startFrame()).toBe(true);
  });

  /** Runs a screen and a GPU for a while. Returns the steps between the frames that were started, in refreshes. */
  const run = async (hz: number, gpuMs: number): Promise<number[]> => {
    const session = makeSession();
    const steps: number[] = [];
    const jobs: Array<{ end: number; done: () => void }> = [];
    let free = now;
    let last = 0;
    const start = now;

    for (let i = 1; i <= hz * 2; i++) {
      now = start + (i * 1000) / hz;
      while (jobs.length > 0 && jobs[0].end <= now) {
        jobs.shift()!.done();
      }
      await Promise.resolve();
      if (session.startFrame()) {
        steps.push(i - last);
        last = i;
        session.frameSubmitted();
        free = Math.max(free, now) + gpuMs;
        jobs.push({ end: free, done: finish.pop()! });
      }
    }

    return steps;
  };

  it.each([9, 10, 11, 12, 13, 15])('never stands still for longer than two refreshes at 120 Hz with a GPU of %i ms', async (gpuMs) => {
    const steps = await run(120, gpuMs);

    expect(Math.max(...steps)).toBe(2);
    // No slower than the GPU
    expect(steps.length).toBeGreaterThan((2000 / gpuMs) * 0.95);
  });

  it.each([
    [60, 15],
    [120, 8],
    [144, 6.5],
    [240, 4],
  ])('draws at every refresh of a %i Hz screen that a GPU of %f ms keeps up with', async (hz, gpuMs) => {
    expect(Math.max(...(await run(hz, gpuMs)))).toBe(1);
  });
});
