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
    now += 8;
    session.frameSubmitted();
    // A fast screen: two frames under way, neither of them late.
    expect(session.startFrame()).toBe(true);
    now += 13;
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

  /** Runs a screen and a GPU for a while. Returns the times between the frames that were started. */
  const run = async (session: WebGpuSession, refreshMs: number, gpuMs: number, seconds: number): Promise<number[]> => {
    const gaps: number[] = [];
    const jobs: Array<{ end: number; done: () => void }> = [];
    let last = now;
    let free = now;

    for (const end = now + seconds * 1000; now < end; now += refreshMs) {
      while (jobs.length > 0 && jobs[0].end <= now) {
        jobs.shift()!.done();
      }
      await Promise.resolve();
      if (session.startFrame()) {
        gaps.push(now - last);
        last = now;
        session.frameSubmitted();
        free = Math.max(free, now) + gpuMs;
        jobs.push({ end: free, done: finish.pop()! });
      }
    }

    return gaps;
  };

  it('draws at every second refresh when the GPU cannot fill a 120 Hz screen', async () => {
    const session = makeSession();

    await run(session, 25 / 3, 11, 2);
    const gaps = await run(session, 25 / 3, 11, 2);

    expect(gaps.length).toBeGreaterThan(110);
    expect(Math.max(...gaps.slice(1))).toBeCloseTo(50 / 3);
    expect(Math.min(...gaps.slice(1))).toBeCloseTo(50 / 3);
  });

  it('tries the full rate again after a minute', async () => {
    const session = makeSession();

    await run(session, 25 / 3, 11, 2);
    now += 60_000;
    expect((await run(session, 25 / 3, 5, 1)).length).toBeGreaterThan(115);
  });

  it.each([
    ['a 120 Hz screen that the GPU can fill', 25 / 3, 6, 120],
    ['a 60 Hz screen', 50 / 3, 22, 40],
    ['a 90 Hz screen', 100 / 9, 14, 60],
  ])('leaves %s alone', async (_name, refreshMs, gpuMs, leastPerSecond) => {
    const session = makeSession();

    await run(session, refreshMs, gpuMs, 2);
    expect((await run(session, refreshMs, gpuMs, 2)).length / 2).toBeGreaterThan(leastPerSecond - 2);
  });
});
