import { describe, expect, it, vi } from 'vitest';
import { graphicsFor } from '../graphics-device';
import type { WebGpuSession } from '../webgpu/webgpu-session';

describe('native renderer queries', () => {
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
