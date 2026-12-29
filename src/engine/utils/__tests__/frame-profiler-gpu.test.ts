import { ServiceLocator } from '@app/engine/core/service-locator';
import { FrameProfiler } from '@app/engine/utils/frame-profiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('Three.js GPU timing via FrameProfiler', () => {
  const makeTimer = () => ({
    begin: vi.fn(),
    end: vi.fn<() => Promise<{ delta: number } | null>>().mockResolvedValue({ delta: 2 }),
  });
  let profiler: FrameProfiler;
  let timer: ReturnType<typeof makeTimer>;
  let host: { createGpuTimer: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    timer = makeTimer();
    host = { createGpuTimer: vi.fn(() => timer) };
    vi.spyOn(ServiceLocator, 'getRenderer').mockImplementation(() => ({ threeHost: host }) as never);
    profiler = new (FrameProfiler as unknown as new () => FrameProfiler)();
  });
  afterEach(() => vi.restoreAllMocks());

  it('runs without timestamps on unsupported devices', () => {
    host.createGpuTimer.mockReturnValue(null);
    profiler.setEnabled(true);
    profiler.beginGpu('earth');
    profiler.endGpu('earth');
    expect(profiler.gpuSupported).toBe(false);
    expect(timer.begin).not.toHaveBeenCalled();
  });

  it('takes GPU times measured elsewhere and adds up one stage of one frame', () => {
    profiler.setEnabled(true);
    profiler.recordGpu('three', 1, 7);
    profiler.recordGpu('three', 2, 7);
    profiler.recordGpu('three', 5, 8);

    const { gpu, gpuSupported } = profiler.getSnapshot();

    expect(gpuSupported).toBe(true);
    expect(gpu).toEqual([expect.objectContaining({ id: 'three', avg: 4 })]);

    profiler.setEnabled(false);
    profiler.setEnabled(true);
    profiler.setEnabled(false);
    profiler.recordGpu('three', 9, 9);
    profiler.setEnabled(true);
    expect(profiler.getSnapshot().gpu).toEqual([]);
  });

  it('does not overlap leaf stages or end a different stage', () => {
    profiler.setEnabled(true);
    profiler.beginGpu('earth');
    profiler.beginGpu('sky');
    profiler.endGpu('sky');
    expect(timer.end).not.toHaveBeenCalled();
    profiler.endGpu('earth');
    expect(timer.begin).toHaveBeenCalledOnce();
    expect(timer.end).toHaveBeenCalledOnce();
  });

  it('attributes delayed results to their submission frame and excludes disjoint samples', async () => {
    let resolve!: (value: { delta: number }) => void;
    timer.end
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        })
      )
      .mockResolvedValueOnce(null);
    const trace = profiler.startRotationGpuTrace(performance.now());
    for (const stage of ['earth', 'picking']) {
      profiler.frameStart(16);
      profiler.monitorFrameGpuBegin();
      profiler.beginGpu(stage);
      profiler.endGpu(stage);
      profiler.monitorFrameGpuEnd();
      profiler.frameEnd();
    }
    expect(trace.frames[0].passes[0].status).toBe('pending');
    resolve({ delta: 2 });
    await Promise.resolve();
    profiler.frameEnd();
    await profiler.finishRotationGpuTrace();
    expect(timer.begin).toHaveBeenCalledTimes(2);
    expect(trace.frames.map((frame) => frame.passes)).toEqual([
      [{ stage: 'earth', durationMs: 2, status: 'measured' }],
      [{ stage: 'picking', durationMs: null, status: 'disjoint' }],
    ]);
  });

  it('limits outstanding timer promises and drops late samples on disposal', () => {
    timer.end.mockImplementation(() => new Promise(() => undefined));
    profiler.setEnabled(true);
    for (let i = 0; i < 70; i++) {
      profiler.beginGpu('earth');
      profiler.endGpu('earth');
    }
    expect(timer.begin).toHaveBeenCalledTimes(64);
    profiler.setEnabled(false);
    profiler.setEnabled(true);
    profiler.beginGpu('sky');
    profiler.frameEnd();
    expect(timer.end).toHaveBeenCalledTimes(65);
  });

  it('ends a stray pass at frame end and recovers from a rejected query', async () => {
    timer.end.mockRejectedValueOnce(new Error('lost'));
    profiler.setEnabled(true);
    profiler.beginGpu('earth');
    profiler.frameEnd();
    await Promise.resolve();
    profiler.frameEnd();
    expect(timer.end).toHaveBeenCalledOnce();
    expect(profiler.getSnapshot().disjointEvents).toBe(1);
  });

  it('closes an active timer and switches devices when the host changes', () => {
    profiler.setEnabled(true);
    profiler.beginGpu('earth');
    host = { createGpuTimer: vi.fn(() => null) };
    profiler.frameStart(16);
    expect(timer.end).toHaveBeenCalledOnce();
    expect(profiler.gpuSupported).toBe(false);
  });

  it('keeps whole-frame busy time separate from stage samples', async () => {
    for (let i = 0; i < 32; i++) {
      profiler.monitorFrameGpuBegin();
      profiler.monitorFrameGpuEnd();
      await Promise.resolve();
    }
    expect(profiler.gpuBusyAvgMs()).toBe(2);
    expect(profiler.getSnapshot().gpu).toEqual([]);
  });
});
