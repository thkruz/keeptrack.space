import { graphicsFor } from '@app/engine/rendering/graphics-device';
import { vi } from 'vitest';
import { detectKtxTarget, inspectKtx2 } from '../ktx2-format';

function header() {
  const bytes = new Uint8Array(224);
  bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 13, 10, 26, 10]);
  const v = new DataView(bytes.buffer);
  for (const [offset, value] of [
    [16, 1],
    [20, 4],
    [24, 4],
    [36, 1],
    [40, 3],
    [48, 152],
    [52, 24],
  ]) {
    v.setUint32(offset, value, true);
  }
  bytes[166] = 2;
  for (let i = 0; i < 3; i++) {
    v.setBigUint64(80 + i * 24, BigInt(176 + i * 16), true);
    v.setBigUint64(88 + i * 24, 16n, true);
  }
  return bytes;
}

describe('KTX2 validation and GPU targets', () => {
  it('validates mip dimensions and sRGB metadata', () => {
    expect(inspectKtx2(header(), true)).toEqual({ width: 4, height: 4, levels: 3 });
    expect(() => inspectKtx2(header(), false)).toThrow(/color space/u);
  });
  it.each([
    [20, 8192],
    [36, 6],
    [40, 100],
    [48, 9999],
  ])('rejects unsupported or out-of-bounds header fields', (offset, value) => {
    const bytes = header();
    new DataView(bytes.buffer).setUint32(offset, value, true);
    expect(() => inspectKtx2(bytes, true)).toThrow();
  });
  it('rejects truncated payloads before transcoder initialization', () => {
    expect(() => inspectKtx2(header().slice(0, 200), true)).toThrow(/level bounds/u);
  });
  it('prefers BC7, caches capability detection, and has an RGBA fallback', () => {
    const gl = { getExtension: vi.fn(() => ({})) };
    expect(detectKtxTarget(graphicsFor(gl as unknown as WebGLRenderingContext))).toBe('bc7');
    expect(detectKtxTarget(graphicsFor(gl as unknown as WebGLRenderingContext))).toBe('bc7');
    expect(gl.getExtension).toHaveBeenCalledOnce();
    expect(detectKtxTarget(graphicsFor({ getExtension: () => null } as unknown as WebGLRenderingContext))).toBe('rgba');
  });
});
