import { vi } from 'vitest';
import { AzRangeOutMsgType } from '../az-range-heatmap-messages';

describe('azRangeHeatmapWorker unhandled rejection routing', () => {
  let post: ReturnType<typeof vi.fn>;
  let handler: (event: unknown) => void;

  beforeEach(async () => {
    post = vi.fn();
    globalThis.postMessage = post as never;
    await import('../azRangeHeatmapWorker');
    handler = globalThis.onunhandledrejection as unknown as (event: unknown) => void;
  });

  afterEach(() => vi.restoreAllMocks());

  it('installs a handler on import', () => {
    expect(typeof handler).toBe('function');
  });

  it('reports an Error reason by its message', () => {
    handler({ reason: new Error('worker blew up') });
    expect(post).toHaveBeenCalledWith({ typ: AzRangeOutMsgType.ERROR, runId: -1, message: 'worker blew up' });
  });

  it('stringifies a non-Error reason', () => {
    handler({ reason: 'plain text' });
    expect(post.mock.calls[0][0].message).toBe('plain text');
  });

  it('falls back to a generic message when there is no reason', () => {
    handler({ reason: undefined });
    expect(post.mock.calls[0][0].message).toBe('Unknown worker error');
  });
});
