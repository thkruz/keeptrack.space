import type { GraphicsDevice } from '@app/engine/rendering/graphics-device';
export type KtxTarget = 'bc7' | 'astc' | 'etc2' | 'rgba';
export const KTX_TARGETS = {
  bc7: { basis: 7, linear: 0x8e8c, srgb: 0x8e8d, compressed: true },
  astc: { basis: 10, linear: 0x93b0, srgb: 0x93d0, compressed: true },
  etc2: { basis: 1, linear: 0x9278, srgb: 0x9279, compressed: true },
  rgba: { basis: 13, linear: 0x8058, srgb: 0x8c43, compressed: false },
} as const;

/** Select the compression format once per graphics device, before any compressed uploads. */
const targets = new WeakMap<GraphicsDevice, KtxTarget>();
export function detectKtxTarget(graphics: GraphicsDevice): KtxTarget {
  let target = targets.get(graphics);
  if (!target) {
    if (graphics.compression('bc', 'EXT_texture_compression_bptc')) {
      target = 'bc7';
    } else if (graphics.compression('astc', 'WEBGL_compressed_texture_astc')) {
      target = 'astc';
    } else if (graphics.compression('etc2', 'WEBGL_compressed_texture_etc')) {
      target = 'etc2';
    } else {
      target = 'rgba';
    }
    targets.set(graphics, target);
  }
  return target;
}

/** Reject unsupported dimensions and invalid level ranges before loading WASM or allocating output. */
export function inspectKtx2(bytes: Uint8Array, srgb: boolean): { width: number; height: number; levels: number } {
  const magic = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
  const check = (ok: unknown, reason: string) => {
    if (!ok) {
      throw new Error(`Invalid KTX2: ${reason}`);
    }
  };
  check(bytes.length >= 80 && magic.every((value, i) => bytes[i] === value), 'header');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = v.getUint32(20, true),
    height = v.getUint32(24, true),
    levels = v.getUint32(40, true);
  check(v.getUint32(12, true) === 0 && v.getUint32(16, true) === 1, 'Basis LDR required');
  check(width > 0 && height > 0 && width <= 4096 && height <= 4096 && width % 4 === 0 && height % 4 === 0, 'dimensions');
  check(v.getUint32(28, true) === 0 && v.getUint32(32, true) === 0 && v.getUint32(36, true) === 1, '2D non-array required');
  check(levels > 0 && levels <= 1 + Math.floor(Math.log2(Math.max(width, height))) && 80 + levels * 24 <= bytes.length, 'levels');
  check([0, 1, 2].includes(v.getUint32(44, true)), 'supercompression');
  const dfd = v.getUint32(48, true),
    dfdLength = v.getUint32(52, true);
  check(dfd >= 80 + levels * 24 && dfdLength >= 24 && dfd + dfdLength <= bytes.length, 'DFD bounds');
  check(bytes[dfd + 14] === (srgb ? 2 : 1) && bytes[dfd + 15] === 0, 'color space or premultiplied alpha');
  for (let i = 0; i < levels; i++) {
    const offset = Number(v.getBigUint64(80 + i * 24, true)),
      length = Number(v.getBigUint64(88 + i * 24, true));
    check(Number.isSafeInteger(offset) && Number.isSafeInteger(length) && offset >= 80 + levels * 24 && length > 0 && offset + length <= bytes.length, 'level bounds');
  }
  return { width, height, levels };
}
