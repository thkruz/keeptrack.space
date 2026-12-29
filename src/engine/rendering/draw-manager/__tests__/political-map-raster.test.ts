/* eslint-disable dot-notation */

import { PoliticalMap } from '@app/engine/rendering/draw-manager/political-map';
import { graphicsFor } from '@app/engine/rendering/graphics-device';
import * as THREE from 'three/webgpu';
import { vi } from 'vitest';

const makeCtx = () => ({
  clearRect: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  lineJoin: '',
  lineCap: '',
  strokeStyle: '',
  lineWidth: 0,
});

const stubOffscreen = (ctx: ReturnType<typeof makeCtx> | null) => {
  const sizes: number[][] = [];

  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(
        public width: number,
        public height: number
      ) {
        sizes.push([width, height]);
      }
      getContext() {
        return ctx;
      }
    }
  );

  return sizes;
};

const fresh = () => new (PoliticalMap as unknown as new () => PoliticalMap)();
const glWith = (maxSize: number | undefined) => ({ getParameter: vi.fn(() => maxSize), MAX_TEXTURE_SIZE: 'MAX' }) as unknown as WebGL2RenderingContext;
const country = (lon: number) => ({ name: 'X', labelLon: 0, labelLat: 0, labelRank: 2, minLabel: 1, rings: [Float32Array.from([lon, 0, lon + 1, 0, lon + 2, 1])] });

describe('PoliticalMap.createRasterJob_', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates a 2:1 canvas, clears it and sets round joins', () => {
    const ctx = makeCtx();
    const sizes = stubOffscreen(ctx);
    const map = fresh();

    map['graphics_'] = graphicsFor(glWith(16384));
    const job = map['createRasterJob_']();

    expect(sizes).toEqual([[4096, 2048]]);
    expect(job).toMatchObject({ countryIdx: 0, ringIdx: 0 });
    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 4096, 2048);
    expect(ctx.lineJoin).toBe('round');
    expect(ctx.lineCap).toBe('round');
  });

  it('returns null when the canvas is wider than the GPU texture limit', () => {
    stubOffscreen(makeCtx());
    const map = fresh();

    map['graphics_'] = graphicsFor(glWith(2048));

    expect(map['createRasterJob_']()).toBeNull();
  });

  it('proceeds when the GPU limit is unknown', () => {
    stubOffscreen(makeCtx());
    const map = fresh();

    map['graphics_'] = graphicsFor(glWith(undefined));

    expect(map['createRasterJob_']()).not.toBeNull();
  });

  it('returns null without a 2D context', () => {
    stubOffscreen(null);
    const map = fresh();

    map['graphics_'] = graphicsFor(glWith(16384));

    expect(map['createRasterJob_']()).toBeNull();
  });

  it('returns null when OffscreenCanvas does not exist', () => {
    vi.stubGlobal('OffscreenCanvas', undefined);
    const map = fresh();

    map['graphics_'] = graphicsFor(glWith(16384));

    expect(map['createRasterJob_']()).toBeNull();
  });
});

describe('PoliticalMap.getEquirectCanvas', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns the cached canvas without any work', async () => {
    const map = fresh();
    const canvas = {} as OffscreenCanvas;

    map['canvas_'] = canvas;

    await expect(map.getEquirectCanvas()).resolves.toBe(canvas);
  });

  it('fetches the dataset when missing and returns null if it never arrives', async () => {
    const map = fresh();
    const fetchDataset = vi.spyOn(map as never, 'fetchDataset_').mockResolvedValue(undefined as never);

    await expect(map.getEquirectCanvas()).resolves.toBeNull();
    expect(fetchDataset).toHaveBeenCalledTimes(1);
  });

  it('returns null when the raster job cannot be created', async () => {
    const map = fresh();

    map['countries_'] = [country(0)] as never;
    vi.spyOn(map as never, 'createRasterJob_').mockReturnValue(null as never);

    await expect(map.getEquirectCanvas()).resolves.toBeNull();
  });

  it('rasterizes every country synchronously, caches the canvas and returns it', async () => {
    const ctx = makeCtx();

    stubOffscreen(ctx);
    const map = fresh();

    map['graphics_'] = graphicsFor(glWith(16384));
    map['countries_'] = [country(0), country(10)] as never;

    const canvas = await map.getEquirectCanvas();

    expect(canvas).not.toBeNull();
    expect(map['canvas_']).toBe(canvas);
    expect(ctx.moveTo).toHaveBeenCalledTimes(2);
    expect(ctx.lineTo).toHaveBeenCalledTimes(4);
    await expect(map.getEquirectCanvas()).resolves.toBe(canvas);
    expect(ctx.stroke).toHaveBeenCalledTimes(2);
  });
});

describe('PoliticalMap.uploadTexture_', () => {
  it('keeps north up, wraps longitude and clamps latitude', () => {
    const map = fresh();
    const canvas = document.createElement('canvas');
    map['graphics_'] = graphicsFor({} as WebGL2RenderingContext);
    map['uploadTexture_']({ canvas } as never);
    expect(map.texture?.image).toBe(canvas);
    expect(map.texture).toMatchObject({
      isCanvasTexture: true,
      flipY: false,
      premultiplyAlpha: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
  });
});
