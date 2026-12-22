export interface MeshoptView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
  extensions?: {
    EXT_meshopt_compression?: { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string };
  };
}

export type MeshoptDecode = (target: Uint8Array, count: number, stride: number, source: Uint8Array, mode: string, filter?: string) => void;

/** Validate before allocating/WASM decoding. Placeholder fallback buffers need no physical bytes. */
export function decodeMeshoptViews(views: MeshoptView[], buffers: { byteLength: number; uri?: string }[], binary: DataView, decode?: MeshoptDecode): Map<number, DataView> {
  const decoded = new Map<number, DataView>();
  let totalBytes = 0;
  const valid = (condition: unknown, message: string): void => {
    if (!condition) {
      throw new Error(`Invalid Meshopt view: ${message}`);
    }
  };

  for (const [index, view] of views.entries()) {
    const ext = view.extensions?.EXT_meshopt_compression;
    const parent = buffers[view.buffer];
    const offset = view.byteOffset ?? 0;

    valid(
      parent && Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(view.byteLength) && view.byteLength >= 0 && offset + view.byteLength <= parent.byteLength,
      'parent bounds'
    );
    if (!ext) {
      valid(view.buffer === 0, 'external/uncompressed placeholder buffer');
      continue;
    }
    valid(decode, 'decoder unavailable');
    const sourceOffset = ext.byteOffset ?? 0;
    const stride = ext.byteStride;
    const filter = ext.filter ?? 'NONE';
    const bytes = ext.count * stride;

    valid(
      ext.buffer === 0 &&
        Number.isSafeInteger(sourceOffset) &&
        sourceOffset >= 0 &&
        Number.isSafeInteger(ext.byteLength) &&
        ext.byteLength > 0 &&
        sourceOffset + ext.byteLength <= buffers[0].byteLength,
      'compressed bounds'
    );
    valid(Number.isSafeInteger(ext.count) && ext.count > 0 && Number.isSafeInteger(stride) && stride > 0 && bytes === view.byteLength, 'count/stride/length');
    valid(view.byteStride === undefined || view.byteStride === stride, 'parent stride');
    valid(['ATTRIBUTES', 'TRIANGLES', 'INDICES'].includes(ext.mode), 'mode');
    if (ext.mode === 'ATTRIBUTES') {
      valid(stride % 4 === 0 && stride <= 256, 'attribute stride');
      valid(['NONE', 'OCTAHEDRAL', 'QUATERNION', 'EXPONENTIAL'].includes(filter), 'filter');
      valid(filter !== 'OCTAHEDRAL' || stride === 4 || stride === 8, 'octahedral stride');
      valid(filter !== 'QUATERNION' || stride === 8, 'quaternion stride');
    } else {
      valid((stride === 2 || stride === 4) && filter === 'NONE', 'index stride/filter');
      valid(ext.mode !== 'TRIANGLES' || ext.count % 3 === 0, 'triangle count');
    }
    totalBytes += bytes;
    valid(Number.isSafeInteger(totalBytes) && totalBytes <= 128 * 1024 * 1024, 'decoded byte limit');
    const target = new Uint8Array(bytes);
    const source = new Uint8Array(binary.buffer, binary.byteOffset + sourceOffset, ext.byteLength);

    decode!(target, ext.count, stride, source, ext.mode, filter);
    decoded.set(index, new DataView(target.buffer));
  }

  return decoded;
}
