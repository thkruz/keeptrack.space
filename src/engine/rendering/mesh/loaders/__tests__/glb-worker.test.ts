import { vi } from 'vitest';
import { GlbWorkerClient } from '../glb-worker-client';
import { decodeMeshoptViews } from '../meshopt-views';

describe('Meshopt views', () => {
  it.each(['mode', 'bounds', 'length', 'budget'])('rejects invalid %s before calling WASM', (kind) => {
    const decode = vi.fn();
    const ext = { buffer: 0, byteLength: 4, byteStride: 12, count: 3, mode: 'ATTRIBUTES' };
    const view = { buffer: 1, byteLength: 36, extensions: { EXT_meshopt_compression: ext } };

    if (kind === 'mode') {
      ext.mode = 'INVALID';
    }
    if (kind === 'bounds') {
      ext.byteLength = 100;
    }
    if (kind === 'length') {
      ext.count = 4;
    }
    if (kind === 'budget') {
      ext.count = 12000000;
      view.byteLength = ext.count * ext.byteStride;
    }
    expect(() => decodeMeshoptViews([view], [{ byteLength: 4 }, { byteLength: 200000000 }], new DataView(new ArrayBuffer(4)), decode)).toThrow();
    expect(decode).not.toHaveBeenCalled();
  });
});

describe('GLB worker transport', () => {
  const instances: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    onerror?: (event: unknown) => void;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      instances.push(this);
    }
  }
  const mesh = { vertices: new Float32Array(18), indices: new Uint16Array(3) };

  beforeEach(() => {
    instances.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('transfers inputs, correlates concurrent replies, and restarts after idle termination', async () => {
    const client = new GlbWorkerClient('/prefix/js/glbDecodeWorker.js', 1000, 100);
    const data = new ArrayBuffer(8);
    const first = client.decode(data);
    const second = client.decode(new ArrayBuffer(8));

    expect(instances).toHaveLength(1);
    expect(instances[0].postMessage).toHaveBeenNthCalledWith(1, { id: 1, data }, [data]);
    instances[0].onmessage!({ data: { id: 2, error: 'bad asset' } });
    await expect(second).rejects.toThrow('bad asset');
    instances[0].onmessage!({ data: { id: 1, mesh } });
    await expect(first).resolves.toBe(mesh);
    vi.advanceTimersByTime(100);
    expect(instances[0].terminate).toHaveBeenCalledOnce();
    const third = client.decode(new ArrayBuffer(8));
    expect(instances).toHaveLength(2);
    instances[1].onmessage!({ data: { id: 3, mesh } });
    await third;
  });

  it('returns interleaved body geometry and rejects a response with missing vertices', async () => {
    const client = new GlbWorkerClient('worker.js');
    const shape = { semiAxesKm: [3, 2, 1] as [number, number, number], seed: 2, roughnessKm: 0, roughnessFrequency: 1, craters: [] };
    const first = client.buildBody(shape, 4, 3);
    const body = { combined: new Float32Array(20 * 8), indices: new Uint16Array(12 * 6), positions: new Float32Array(20 * 3), maxRadiusKm: 3 };

    expect(instances[0].postMessage).toHaveBeenCalledWith({ id: 1, job: 'body', shape, widthSegments: 4, heightSegments: 3 }, []);
    instances[0].onmessage!({ data: { id: 1, body } });
    await expect(first).resolves.toBe(body);
    const second = client.buildBody(shape, 4, 3);

    instances[0].onmessage!({ data: { id: 2, body: { ...body, combined: new Float32Array(0) } } });
    await expect(second).rejects.toThrow('Malformed body');
  });

  it('rejects all requests on timeout and disables the failed worker', async () => {
    const client = new GlbWorkerClient('worker.js', 100);
    const result = expect(client.decode(new ArrayBuffer(4))).rejects.toThrow('timed out');
    vi.advanceTimersByTime(100);
    await result;
    await expect(client.decode(new ArrayBuffer(4))).rejects.toThrow('unavailable');
    expect(instances[0].terminate).toHaveBeenCalledOnce();
  });

  it('rejects unavailable workers so the registry can use OBJ', async () => {
    vi.stubGlobal('Worker', undefined);
    await expect(new GlbWorkerClient('worker.js').decode(new ArrayBuffer(4))).rejects.toThrow();
  });
});
