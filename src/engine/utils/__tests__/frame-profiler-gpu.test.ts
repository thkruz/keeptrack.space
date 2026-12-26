import { ServiceLocator } from '@app/engine/core/service-locator';
import { FrameProfiler } from '@app/engine/utils/frame-profiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const makeGl = (opts: { ext?: boolean } = {}) => {
  let nextQuery = 0;
  const state = { disjoint: false, available: true, resultNs: 2_000_000 };
  const gl = {
    QUERY_RESULT_AVAILABLE: 100,
    QUERY_RESULT: 101,
    getExtension: vi.fn(() => (opts.ext === false ? null : { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 })),
    createQuery: vi.fn(() => ({ id: ++nextQuery })),
    beginQuery: vi.fn(),
    endQuery: vi.fn(),
    deleteQuery: vi.fn(),
    getParameter: vi.fn(() => state.disjoint),
    getQueryParameter: vi.fn((_q: unknown, pname: number) => (pname === 100 ? state.available : state.resultNs)),
  };

  return { gl, state };
};

describe('GpuTimer via FrameProfiler', () => {
  let profiler: FrameProfiler;
  let rig: ReturnType<typeof makeGl>;

  const start = (gl: unknown) => {
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl } as never);
    // The singleton keeps its GpuTimer across tests; a fresh instance starts with no context.
    profiler = new (FrameProfiler as unknown as new () => FrameProfiler)();
    profiler.setEnabled(true);
  };

  beforeEach(() => {
    rig = makeGl();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is unsupported without the timer-query extension and records nothing', () => {
    rig = makeGl({ ext: false });
    start(rig.gl);

    expect(profiler.gpuSupported).toBe(false);
    profiler.beginGpu('earth');
    profiler.endGpu('earth');
    expect(rig.gl.createQuery).not.toHaveBeenCalled();
  });

  it('takes GPU times measured elsewhere and adds up one stage of one frame', () => {
    rig = makeGl({ ext: false });
    start(rig.gl);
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

  it('opens one TIME_ELAPSED query per stage and ignores an overlapping begin', () => {
    start(rig.gl);

    expect(profiler.gpuSupported).toBe(true);
    profiler.beginGpu('a');
    profiler.beginGpu('b');
    expect(rig.gl.beginQuery).toHaveBeenCalledTimes(1);
    expect(rig.gl.beginQuery).toHaveBeenCalledWith(1, expect.anything());

    profiler.endGpu('b');
    expect(rig.gl.endQuery).not.toHaveBeenCalled();
    profiler.endGpu('a');
    expect(rig.gl.endQuery).toHaveBeenCalledWith(1);
  });

  it('attributes delayed queries to their submission frame and excludes disjoint results', async () => {
    start(rig.gl);
    profiler.setEnabled(false);
    const trace = profiler.startRotationGpuTrace(performance.now());

    rig.state.available = false;
    profiler.frameStart(16);
    profiler.monitorFrameGpuBegin();
    profiler.beginGpu('earth');
    profiler.endGpu('earth');
    profiler.monitorFrameGpuEnd();
    profiler.frameEnd();
    profiler.frameStart(16);
    rig.state.available = true;
    profiler.frameEnd();
    profiler.beginGpu('picking');
    profiler.endGpu('picking');
    rig.state.disjoint = true;
    profiler.frameEnd();
    await profiler.finishRotationGpuTrace();

    expect(rig.gl.beginQuery).toHaveBeenCalledTimes(2);
    expect(trace.frames.map((frame) => frame.passes)).toEqual([
      [{ stage: 'earth', durationMs: 2, status: 'measured' }],
      [{ stage: 'picking', durationMs: null, status: 'disjoint' }],
    ]);
  });

  it('does not begin when the driver cannot create a query', () => {
    start(rig.gl);
    rig.gl.createQuery.mockReturnValue(null as never);

    profiler.beginGpu('a');
    expect(rig.gl.beginQuery).not.toHaveBeenCalled();
  });

  it('reuses a recycled query after the result has been read', () => {
    start(rig.gl);
    profiler.beginGpu('a');
    profiler.endGpu('a');
    profiler.frameStart(16);
    profiler.frameEnd();

    expect(profiler.getSnapshot()).toBeDefined();
    expect(rig.gl.getQueryParameter).toHaveBeenCalled();
    profiler.beginGpu('b');
    expect(rig.gl.createQuery).toHaveBeenCalledTimes(1);
    expect(rig.gl.beginQuery).toHaveBeenCalledTimes(2);
  });

  it('discards in-flight queries on a disjoint event and caps the reuse pool at 32', () => {
    start(rig.gl);
    for (let i = 0; i < 40; i++) {
      profiler.beginGpu('s');
      profiler.endGpu('s');
    }
    rig.state.disjoint = true;
    profiler.frameStart(16);
    profiler.frameEnd();

    expect(profiler.getSnapshot().disjointEvents).toBe(1);
    expect(rig.gl.deleteQuery).toHaveBeenCalledTimes(8);
  });

  it('drops the oldest pending queries beyond 64', () => {
    start(rig.gl);
    rig.state.available = false;
    for (let i = 0; i < 70; i++) {
      profiler.beginGpu('s');
      profiler.endGpu('s');
    }
    profiler.frameStart(16);
    profiler.frameEnd();

    // 70 pending, 64 kept: 6 recycled into the free pool, none deleted yet.
    expect(rig.gl.deleteQuery).not.toHaveBeenCalled();
    profiler.setEnabled(false);
    // dispose deletes the 64 pending and the 6 pooled queries.
    expect(rig.gl.deleteQuery).toHaveBeenCalledTimes(70);
  });

  it('ends a query left open by an early return when the frame ends', () => {
    start(rig.gl);
    profiler.beginGpu('open');
    profiler.frameStart(16);
    profiler.frameEnd();

    expect(rig.gl.endQuery).toHaveBeenCalledTimes(1);
  });

  it('dispose closes an open query, tolerating a lost context, and deletes pooled queries', () => {
    start(rig.gl);
    profiler.beginGpu('open');
    rig.gl.endQuery.mockImplementation(() => {
      throw new Error('context lost');
    });

    profiler.setEnabled(false);
    expect(rig.gl.endQuery).toHaveBeenCalledTimes(1);
    expect(rig.gl.deleteQuery).toHaveBeenCalledTimes(1);
  });
});
