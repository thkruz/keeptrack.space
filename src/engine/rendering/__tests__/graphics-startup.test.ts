import { graphicsFor } from '@app/engine/rendering/graphics-device';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineSettings } from '../../core/engine-settings';
import { GraphicsStartup, lowGraphicsRequested, recoveryUrl, rememberLowGraphics } from '../graphics-startup';

function setup(mobile = false, maxTexture = 8192, maxBuffer = 4096) {
  const gl = {
    MAX_TEXTURE_SIZE: 1,
    MAX_RENDERBUFFER_SIZE: 2,
    getParameter: (key: number) => (key === 1 ? maxTexture : maxBuffer),
  } as unknown as WebGL2RenderingContext;
  const settings = {
    isMobileModeEnabled: mobile,
    earthDayTextureQuality: '4k',
    earthNightTextureQuality: '4k',
    earthCloudTextureQuality: '4k',
  } as EngineSettings;
  const startup = new GraphicsStartup(graphicsFor(gl), settings);

  return { gl, startup, settings };
}

describe('graphics startup', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    history.replaceState(null, '', '/');
    rememberLowGraphics(false);
  });

  it('preserves desktop settings and caps the backing buffer independently', () => {
    const { gl, settings, startup } = setup();

    expect(GraphicsStartup.forDevice(graphicsFor(gl))).toBe(startup);
    expect(startup.maxBufferSize).toBe(4096);
    expect(startup.maxImageSize).toBe(8192);
    expect(settings.earthDayTextureQuality).toBe('4k');
  });

  it('adapts mobile defaults and respects a smaller hardware limit', () => {
    const { startup, settings } = setup(true);

    expect(startup.maxImageSize).toBe(2048);
    expect(settings).toMatchObject({ earthDayTextureQuality: '2k', earthNightTextureQuality: '2k', earthCloudTextureQuality: '1k' });
    expect(setup(false, 2048).startup.maxBufferSize).toBe(2048);
    expect(setup(true, 1024).settings.earthDayTextureQuality).toBe('512');
  });

  it('resizes oversized bitmaps proportionally and releases the source', async () => {
    const { startup } = setup(false, 1024);
    const image = { width: 4000, height: 2000, close: vi.fn() } as unknown as ImageBitmap;
    const resized = { width: 1024, height: 512 };

    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(resized));
    expect(await startup.prepare(image)).toBe(resized);
    expect(createImageBitmap).toHaveBeenCalledWith(image, { resizeWidth: 1024, resizeHeight: 512 });
    expect(image.close).toHaveBeenCalledOnce();
  });

  it('paces concurrent large uploads on different frames without delaying small images', async () => {
    vi.useFakeTimers();
    const { startup } = setup();
    const image = { width: 2048, height: 1024 } as ImageBitmap;
    const received: number[] = [];
    const uploads = [1, 2].map((i) => startup.prepare(image).then(() => received.push(i)));

    await startup.prepare({ width: 256, height: 128 } as ImageBitmap);
    expect(received).toEqual([]);
    await vi.advanceTimersByTimeAsync(16);
    expect(received).toEqual([1]);
    await vi.advanceTimersByTimeAsync(16);
    await Promise.all(uploads);
    expect(received).toEqual([1, 2]);
  });

  it('keeps the route, remembers a recovery in this tab and supports explicit opt-out', () => {
    history.replaceState(null, '', '/?santa=1#target');
    expect(new URL(recoveryUrl()).search).toBe('?santa=1&lowperf=1');
    expect(new URL(recoveryUrl()).hash).toBe('#target');
    rememberLowGraphics(true);
    expect(setup().startup.lowGraphics).toBe(true);
    history.replaceState(null, '', '/?lowperf=0');
    expect(lowGraphicsRequested()).toBe(false);
    history.replaceState(null, '', '/');
    expect(lowGraphicsRequested()).toBe(false);
  });

  it('supports a direct low graphics link with storage blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    rememberLowGraphics(true);
    expect(lowGraphicsRequested()).toBe(false);
    history.replaceState(null, '', '/?lowperf=1');
    expect(setup().settings).toMatchObject({ earthCloudTextureQuality: '512', isDrawMilkyWay: false, noMeshManager: true });
  });
});

describe('high resolution Earth on phones', () => {
  const key = 'kt-high-res-earth';
  /** A fresh copy of the module, as a new page load in the same browser tab gets. */
  const load = () => {
    vi.resetModules();

    return import('../graphics-startup');
  };
  const contextFor = (maxTexture: number) =>
    ({ MAX_TEXTURE_SIZE: 1, MAX_RENDERBUFFER_SIZE: 2, getParameter: (k: number) => (k === 1 ? maxTexture : 4096) }) as unknown as WebGL2RenderingContext;
  const phone = () => ({ isMobileModeEnabled: true, earthDayTextureQuality: '4k', earthNightTextureQuality: '4k', earthCloudTextureQuality: '4k' }) as EngineSettings;

  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    history.replaceState(null, '', '/');
  });

  it('starts high, and goes low when the last page in this tab died on screen', async () => {
    const first = await load();

    expect(first.startHighResEarth()).toBe(true);
    expect(first.startHighResEarth()).toBe(true);
    expect(first.isHighResEarthActive()).toBe(true);
    expect(sessionStorage.getItem(key)).toBe('running');

    // The browser killed the page: no pagehide came.
    const second = await load();

    expect(second.startHighResEarth()).toBe(false);
    expect(second.isHighResEarthActive()).toBe(false);
    const third = await load();

    expect(third.startHighResEarth()).toBe(false);
  });

  it('stays high after an ordinary reload or a page killed in the background', async () => {
    const first = await load();

    first.startHighResEarth();
    window.dispatchEvent(new Event('pagehide'));
    expect(sessionStorage.getItem(key)).toBeNull();
    const second = await load();

    expect(second.startHighResEarth()).toBe(true);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sessionStorage.getItem(key)).toBeNull();
    // A page restored into a background tab is not on screen either.
    window.dispatchEvent(new Event('pageshow'));
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('remembers a lost graphics context for the tab, whatever the page does next', async () => {
    const first = await load();

    first.startHighResEarth();
    first.rememberHighResEarthFailed();
    window.dispatchEvent(new Event('pagehide'));
    const second = await load();

    expect(second.startHighResEarth()).toBe(false);
  });

  it('stays low when low graphics were asked for', async () => {
    history.replaceState(null, '', '/?lowperf=1');
    const module = await load();

    expect(module.startHighResEarth()).toBe(false);
  });

  it('starts with the small cloud map and offers the large one, once, where the phone can hold it', async () => {
    const module = await load();

    module.startHighResEarth();
    const gl = contextFor(8192);
    const settings = phone();
    const startup = new module.GraphicsStartup(graphicsFor(gl), settings);

    expect(settings).toMatchObject({ earthDayTextureQuality: '2k', earthCloudTextureQuality: '1k' });
    expect(startup.cloudUpgrade).toBe('4k');
    // The canvas setup runs again on a resize, after the upgrade.
    settings.earthCloudTextureQuality = '4k' as never;
    expect(new module.GraphicsStartup(graphicsFor(gl), settings).cloudUpgrade).toBe('4k');
    expect(settings.earthCloudTextureQuality).toBe('4k');
    expect(new module.GraphicsStartup(graphicsFor(contextFor(2048)), phone()).cloudUpgrade).toBeNull();
  });
});
