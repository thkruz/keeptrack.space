import { ServiceLocator } from '@app/engine/core/service-locator';
import { mostPictureLayers } from '@app/plugin-api/ground-camera';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { graphicsFor } from '../graphics-device';
import type { WebGpuSession } from '../webgpu/webgpu-session';

afterEach(() => vi.restoreAllMocks());

describe('native renderer queries', () => {
  it.each([
    ['WebGPU', { nativeGpu: {}, device: { limits: { maxTextureArrayLayers: 2048 } } }],
    ['WebGL2', { MAX_ARRAY_TEXTURE_LAYERS: 0x88ff, getParameter: (name: number) => (name === 0x88ff ? 2048 : null) }],
  ])('tells plugins the most picture layers on %s', (_name, source) => {
    // On WebGPU the renderer has no WebGL context.
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ gl: null, graphics: graphicsFor(source as unknown as WebGpuSession) } as never);

    expect(mostPictureLayers()).toBe(2048);
  });

  it('uses the native session for dimensions, device features, diagnostics and loss', () => {
    const session = {
      nativeGpu: {},
      device: { features: new Set(['timestamp-query', 'texture-compression-bc']), limits: { maxTextureDimension2D: 8192, maxSampledTexturesPerShaderStage: 16 } },
      adapterInfo: { vendor: 'vendor', architecture: 'arch' },
      samples: 4,
      drawingBufferWidth: 800,
      drawingBufferHeight: 600,
      isContextLost: vi.fn(() => false),
      errors: () => [],
    };
    const device = graphicsFor(session as unknown as WebGpuSession);

    expect(device.profile()).toMatchObject({
      contextType: 'webgpu',
      maxTextureSize: 8192,
      maxRenderbufferSize: 8192,
      vendor: 'vendor',
      renderer: 'arch',
      shadingLanguageVersion: 'WGSL',
      drawingBuffer: '800x600',
      timerQuerySupported: true,
    });
    expect(device.highPrecision).toBe(true);
    expect(device.floatLinear).toBe(false);
    expect(device.compression('bc', 'EXT_texture_compression_bptc')).toBe(true);
    expect(device.errors()).toEqual([]);
    session.drawingBufferWidth = 1234;
    session.isContextLost.mockReturnValue(true);
    expect(graphicsFor(session as unknown as WebGpuSession)).toBe(device);
    expect(device.drawingBufferWidth).toBe(1234);
    expect(device.isLost).toBe(true);
  });

  it('balances allocation scopes on failure and reports memory pressure', async () => {
    const device = { pushErrorScope: vi.fn(), popErrorScope: vi.fn().mockResolvedValue({}) };
    const graphics = graphicsFor({ nativeGpu: {}, device } as unknown as WebGpuSession);
    const fail = vi.fn();

    expect(() =>
      graphics.checkMemory(() => {
        throw new Error('allocation failed');
      }, fail)
    ).toThrow('allocation failed');
    await Promise.resolve();
    expect(device.pushErrorScope).toHaveBeenCalledWith('out-of-memory');
    expect(device.popErrorScope).toHaveBeenCalledOnce();
    expect(fail).toHaveBeenCalledOnce();
  });
});
