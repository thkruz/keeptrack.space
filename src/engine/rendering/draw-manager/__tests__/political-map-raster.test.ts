/* eslint-disable dot-notation */
import { PoliticalMap } from '@app/engine/rendering/draw-manager/political-map';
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

    map['gl_'] = glWith(16384);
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

    map['gl_'] = glWith(2048);

    expect(map['createRasterJob_']()).toBeNull();
  });

  it('proceeds when the GPU limit is unknown', () => {
    stubOffscreen(makeCtx());
    const map = fresh();

    map['gl_'] = glWith(undefined);

    expect(map['createRasterJob_']()).not.toBeNull();
  });

  it('returns null without a 2D context', () => {
    stubOffscreen(null);
    const map = fresh();

    map['gl_'] = glWith(16384);

    expect(map['createRasterJob_']()).toBeNull();
  });

  it('returns null when OffscreenCanvas does not exist', () => {
    vi.stubGlobal('OffscreenCanvas', undefined);
    const map = fresh();

    map['gl_'] = glWith(16384);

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

    map['gl_'] = glWith(16384);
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
  const makeGl = (hasAniso: boolean) => {
    const ext = hasAniso ? { TEXTURE_MAX_ANISOTROPY_EXT: 'TMA', MAX_TEXTURE_MAX_ANISOTROPY_EXT: 'MTMA' } : null;

    return {
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 1,
      UNPACK_FLIP_Y_WEBGL: 2,
      TEXTURE_2D: 3,
      RGBA: 4,
      UNSIGNED_BYTE: 5,
      TEXTURE_WRAP_S: 6,
      TEXTURE_WRAP_T: 7,
      REPEAT: 8,
      CLAMP_TO_EDGE: 9,
      TEXTURE_MIN_FILTER: 10,
      TEXTURE_MAG_FILTER: 11,
      LINEAR_MIPMAP_LINEAR: 12,
      LINEAR: 13,
      createTexture: vi.fn(() => 'TEX'),
      pixelStorei: vi.fn(),
      bindTexture: vi.fn(),
      texImage2D: vi.fn(),
      texParameteri: vi.fn(),
      texParameterf: vi.fn(),
      getExtension: vi.fn(() => ext),
      getParameter: vi.fn(() => 16),
      generateMipmap: vi.fn(),
    } as unknown as WebGL2RenderingContext & Record<string, ReturnType<typeof vi.fn>>;
  };

  const job = { canvas: { tag: 'canvas' }, ctx: {}, countryIdx: 0, ringIdx: 0 } as never;

  it('does nothing without a GL context', () => {
    const map = fresh();

    map['uploadTexture_'](job);

    expect(map.texture).toBeNull();
  });

  it('uploads the canvas as a repeating, mipmapped texture and stores it', () => {
    const map = fresh();
    const gl = makeGl(false);

    map['gl_'] = gl;
    map['uploadTexture_'](job);

    expect(gl.texImage2D).toHaveBeenCalledWith(3, 0, 4, 4, 5, { tag: 'canvas' });
    expect(gl.texParameteri).toHaveBeenCalledWith(3, 6, 8);
    expect(gl.texParameteri).toHaveBeenCalledWith(3, 7, 9);
    expect(gl.texParameteri).toHaveBeenCalledWith(3, 10, 12);
    expect(gl.generateMipmap).toHaveBeenCalledWith(3);
    expect(gl.bindTexture).toHaveBeenLastCalledWith(3, null);
    expect(gl.texParameterf).not.toHaveBeenCalled();
    expect(map.texture).toBe('TEX');
  });

  it('enables anisotropic filtering when the extension exists', () => {
    const map = fresh();
    const gl = makeGl(true);

    map['gl_'] = gl;
    map['uploadTexture_'](job);

    expect(gl.texParameterf).toHaveBeenCalledWith(3, 'TMA', 16);
  });
});
