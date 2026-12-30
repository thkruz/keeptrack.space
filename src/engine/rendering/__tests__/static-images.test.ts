/* eslint-disable require-jsdoc */

import { graphicsFor } from '@app/engine/rendering/graphics-device';
import { getTextureStatuses, resetTextureLoadRegistry } from '@app/engine/rendering/texture-load-registry';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebGpuSession } from '../webgpu/webgpu-session';

const fakeGl = { isContextLost: () => false } as WebGL2RenderingContext;
const renderer = { initTexture: vi.fn(), resetState: vi.fn(), backend: {}, getMaxAnisotropy: () => 8 };

it('shares uploads with the native session and isolates a replacement session', () => {
  const session = {} as WebGpuSession;
  StaticImages.attach(graphicsFor(session), renderer as never);
  expect(StaticImages.anisotropy(graphicsFor(session))).toBe(8);
  expect(StaticImages.anisotropy(graphicsFor({} as WebGpuSession))).toBe(1);
  expect(StaticImages.anisotropy(graphicsFor(session))).toBe(8);
});

function makeResponse(status: number, headers: Record<string, string> = {}): Response {
  return new Response('', { status, headers });
}

function makeOkResponse(): Response {
  const blob = new Blob([new Uint8Array(4)], { type: 'image/png' });
  // Bake a non-power-of-2 image so the simpler shader-param path runs
  // (avoids the mipmap/anisotropy branch in initTexture, which isn't what these retry tests care about).

  return new Response(blob, { status: 200, headers: { 'Content-Type': 'image/png' } });
}

/**
 * Stand-in for HTMLImageElement so the `<img>` fallback can be exercised in jsdom, which
 * never actually loads an image. Fires asynchronously, the way a real element does.
 */
function stubImageElement(behavior: 'load' | 'error'): void {
  vi.stubGlobal(
    'Image',
    class {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private src_ = '';

      get src(): string {
        return this.src_;
      }

      set src(value: string) {
        this.src_ = value;
        if (!value) {
          return;
        }
        setTimeout(() => {
          if (behavior === 'load') {
            this.onload?.();
          } else {
            this.onerror?.();
          }
        }, 0);
      }
    }
  );
}

/**
 * A response whose headers are fine but whose body cannot be read - the shape a connection
 * dropped mid-transfer, or a truncated entry in the HTTP cache, actually takes.
 */
function makeBodyFailureResponse(): Response {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    blob: () => Promise.reject(new TypeError('Failed to fetch')),
  } as unknown as Response;
}

describe('StaticImages.load retry policy', () => {
  it.each([true, false])('reuses the native image on WebGPU=%s', async (gpu) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(makeOkResponse()));
    StaticImages.attach(graphicsFor(fakeGl), renderer as never, gpu ? ({} as GPUDevice) : undefined);
    const texture = await StaticImages.load(graphicsFor(fakeGl), 'map.png');
  });

  beforeEach(() => {
    renderer.initTexture.mockReset();
    StaticImages.attach(graphicsFor(fakeGl), renderer as never);
    resetTextureLoadRegistry();
    vi.useFakeTimers();
    // Override the global 1x1 createImageBitmap mock so initTexture takes the non-POT branch.
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(() =>
        Promise.resolve({
          width: 3,
          height: 5,
          close: () => {
            /* noop */
          },
        } as ImageBitmap)
      )
    );
  });

  // Image is stubbed by only some tests; restore it so the others keep jsdom's element.
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [512, 256, true],
    [4000, 2000, false],
  ] as const)('uploads %i x %i without flipping and closes the decoded image', async (width, height, pot) => {
    const bitmap = { width, height, close: vi.fn() };
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => bitmap)
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => makeOkResponse())
    );
    renderer.initTexture.mockImplementationOnce((texture) => {
      expect(texture.image).toBe(bitmap);
      expect(bitmap.close).not.toHaveBeenCalled();
    });
    const t = await StaticImages.load(graphicsFor(fakeGl), 'test.png');
    expect(renderer.initTexture).toHaveBeenCalledExactlyOnceWith(t);
    expect(t.isTexture).toBe(true);
    expect(t.flipY).toBe(false);
    expect(t.generateMipmaps).toBe(pot);
    expect(t.anisotropy).toBe(pot ? 8 : 1);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('disposes a failed WebGPU cloud upgrade and closes its memory error scope', async () => {
    const device = { pushErrorScope: vi.fn(), popErrorScope: vi.fn(async () => ({ message: 'no memory' })) };
    StaticImages.attach(graphicsFor(fakeGl), renderer as never, device as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => makeOkResponse())
    );
    const release = vi.fn();
    renderer.initTexture.mockImplementationOnce((texture) => texture.addEventListener('dispose', release));
    await expect(StaticImages.load(graphicsFor(fakeGl), 'upgrade.png', { isMemoryChecked: true })).rejects.toThrow('out of graphics memory');
    expect(device.pushErrorScope).toHaveBeenCalledWith('out-of-memory');
    expect(device.popErrorScope).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it('resolves on first attempt when fetch is OK', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/happy.png');

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const status = getTextureStatuses().find((s) => s.url.endsWith('happy.png'));

    expect(status?.state).toBe('loaded');
    expect(status?.attempts).toBe(1);
  });

  it('downloads a picture once for every body that asks for it at the same time, and again later', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);
    const load = () => StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/shared.png');
    const all = Promise.all([load(), load(), load()]);

    await vi.runAllTimersAsync();
    expect(new Set(await all).size).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const later = load();

    await vi.runAllTimersAsync();
    await later;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries for each body when the shared download breaks off', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => makeOkResponse()).mockResolvedValueOnce(makeBodyFailureResponse());

    vi.stubGlobal('fetch', fetchMock);
    const load = () => StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/broken.png');
    const all = Promise.all([load(), load()]);

    await vi.runAllTimersAsync();
    expect(await all).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    [0x0505, true],
    [0, false],
  ])('with a memory check, GL error %s fails the load: %s', async (error, isFailed) => {
    const gl = Object.assign(Object.create(fakeGl), { OUT_OF_MEMORY: 0x0505, getError: vi.fn(() => error), isContextLost: () => false });

    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(makeOkResponse()));
    StaticImages.attach(graphicsFor(gl), renderer as never);
    const dispose = vi.fn();
    renderer.initTexture.mockImplementationOnce((texture) => texture.addEventListener('dispose', dispose));
    const result = StaticImages.load(graphicsFor(gl), `http://example.test/textures/oom-${error}.png`, { isMemoryChecked: true }).then(
      () => false,
      () => true
    );

    await vi.runAllTimersAsync();
    expect(await result).toBe(isFailed);
    expect(dispose).toHaveBeenCalledTimes(isFailed ? 1 : 0);
  });

  it('retries 5xx responses up to 2 times then fails', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(makeResponse(503)).mockResolvedValueOnce(makeResponse(503)).mockResolvedValueOnce(makeResponse(503));

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/hard-503.png');

    promise.catch(() => {
      /* expected */
    });
    await vi.runAllTimersAsync();
    await expect(promise).rejects.toThrow(/Failed to load image.*503/u);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const status = getTextureStatuses().find((s) => s.url.endsWith('hard-503.png'));

    expect(status?.state).toBe('failed');
    expect(status?.attempts).toBe(3);
  });

  it('retries 5xx then succeeds on the third attempt', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(makeResponse(503)).mockResolvedValueOnce(makeResponse(503)).mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/transient.png');

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const status = getTextureStatuses().find((s) => s.url.endsWith('transient.png'));

    expect(status?.state).toBe('loaded');
    expect(status?.attempts).toBe(3);
  });

  it('does NOT retry on 404', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(makeResponse(404));

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/missing.png');

    promise.catch(() => {
      /* expected */
    });
    await vi.runAllTimersAsync();
    await expect(promise).rejects.toThrow(/Failed to load image.*404/u);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const status = getTextureStatuses().find((s) => s.url.endsWith('missing.png'));

    expect(status?.state).toBe('failed');
    expect(status?.attempts).toBe(1);
  });

  it('retries on network errors (TypeError from fetch)', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/flaky.png');

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries when the response body fails to read', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(makeBodyFailureResponse()).mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/truncated.png');

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const status = getTextureStatuses().find((s) => s.url.endsWith('truncated.png'));

    expect(status?.state).toBe('loaded');
  });

  it('fails after exhausting retries when the body never reads', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeBodyFailureResponse())
      .mockResolvedValueOnce(makeBodyFailureResponse())
      .mockResolvedValueOnce(makeBodyFailureResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/always-truncated.png');

    promise.catch(() => {
      /* expected */
    });
    await vi.runAllTimersAsync();
    await expect(promise).rejects.toThrow(/Failed to load image.*Failed to fetch/u);

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('bypasses the HTTP cache on retry so a poisoned cache entry can heal', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(makeBodyFailureResponse()).mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/poisoned.png');

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();

    // First attempt may use the cache; every retry must go to the network.
    expect(fetchMock.mock.calls[0][1]).toBeUndefined();
    expect(fetchMock.mock.calls[1][1]).toEqual({ cache: 'reload' });
  });

  it('falls back to an <img> element when every fetch attempt fails', async () => {
    // The measured browser failure: the body is refused on every try, but the element loads.
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(makeBodyFailureResponse());

    vi.stubGlobal('fetch', fetchMock);
    stubImageElement('load');

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/huge.png');

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const status = getTextureStatuses().find((s) => s.url.endsWith('huge.png'));

    expect(status?.state).toBe('loaded');
  });

  it('reports the original fetch failure when the <img> fallback also fails', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));

    vi.stubGlobal('fetch', fetchMock);
    stubImageElement('error');

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/hopeless.png');

    promise.catch(() => {
      /* expected */
    });
    await vi.runAllTimersAsync();
    // The network cause is what's actionable, not "<img> load failed".
    await expect(promise).rejects.toThrow(/Failed to load image.*Failed to fetch/u);
  });

  it.each([408, 429])('retries %i and honors Retry-After', async (status) => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeResponse(status, { 'Retry-After': '2' }))
      .mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), `http://example.test/textures/limited-${status}.png`);

    promise.catch(() => {
      /* asserted below */
    });
    await vi.advanceTimersByTimeAsync(1500);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does NOT retry AbortError', async () => {
    const abortErr = new DOMException('Aborted', 'AbortError');
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValueOnce(abortErr);

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/aborted.png');

    promise.catch(() => {
      /* expected */
    });
    await vi.runAllTimersAsync();
    await expect(promise).rejects.toThrow();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honors Retry-After header when within 5s cap', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeResponse(503, { 'Retry-After': '2' }))
      .mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/retry-after.png');

    // Advance just under the Retry-After delay (2000ms) — fetch should not have been retried yet
    await vi.advanceTimersByTimeAsync(1500);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Advance past — retry should fire
    await vi.advanceTimersByTimeAsync(1000);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('caps long Retry-After at 5000ms', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeResponse(503, { 'Retry-After': '60' })) // 60s
      .mockResolvedValueOnce(makeOkResponse());

    vi.stubGlobal('fetch', fetchMock);

    const promise = StaticImages.load(graphicsFor(fakeGl), 'http://example.test/textures/long-retry.png');

    // After 6s the cap (5s) is exceeded — retry should have fired
    await vi.advanceTimersByTimeAsync(6000);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
