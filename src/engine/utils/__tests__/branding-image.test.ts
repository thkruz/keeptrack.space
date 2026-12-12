import { brandImageDataUrl } from '@app/engine/utils/branding';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeImage {
  static shouldFail = false;
  static created: FakeImage[] = [];
  width = 40;
  height = 20;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private src_ = '';

  constructor() {
    FakeImage.created.push(this);
  }

  get src() {
    return this.src_;
  }

  set src(value: string) {
    this.src_ = value;
    queueMicrotask(() => (value.includes('logo-primary') || !FakeImage.shouldFail ? this.onload?.() : this.onerror?.()));
  }
}

const canvasProto = Object.getPrototypeOf(document.createElement('canvas')) as HTMLCanvasElement;

describe('brandImageDataUrl', () => {
  let ctx: Record<string, unknown> | null;
  let canvas: { width: number; height: number };
  let origToDataUrl: HTMLCanvasElement['toDataURL'];

  beforeEach(() => {
    FakeImage.shouldFail = false;
    FakeImage.created = [];
    vi.stubGlobal('Image', FakeImage);
    ctx = {
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      measureText: vi.fn(() => ({ width: 10 })),
      strokeText: vi.fn(),
      fillText: vi.fn(),
      fillRect: vi.fn(),
    };
    vi.spyOn(canvasProto, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      canvas = this;

      return ctx as never;
    });
    origToDataUrl = canvasProto.toDataURL;
    canvasProto.toDataURL = vi.fn(() => 'data:image/png;base64,BRANDED');
  });

  afterEach(() => {
    canvasProto.toDataURL = origToDataUrl;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns a branded PNG sized like the source image', async () => {
    const result = await brandImageDataUrl('data:image/png;base64,SRC', 'base/');

    expect(result).toBe('data:image/png;base64,BRANDED');
    expect(ctx?.drawImage).toHaveBeenCalledWith(expect.any(FakeImage), 0, 0);
    expect(canvas).toMatchObject({ width: 40, height: 20 });
    expect(FakeImage.created.some((i) => i.src.startsWith('base/img/logo-primary'))).toBe(true);
  });

  it('returns the input unchanged when the image fails to load', async () => {
    FakeImage.shouldFail = true;

    await expect(brandImageDataUrl('data:image/png;base64,BAD')).resolves.toBe('data:image/png;base64,BAD');
    expect(ctx?.drawImage).not.toHaveBeenCalled();
  });

  it('returns the input unchanged when no 2d context is available', async () => {
    ctx = null;

    await expect(brandImageDataUrl('data:image/png;base64,SRC')).resolves.toBe('data:image/png;base64,SRC');
  });
});
