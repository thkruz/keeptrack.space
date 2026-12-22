import type { PbrSource } from '../pbr-material';
import { inspectKtx2, KTX_TARGETS, type KtxTarget } from './ktx2-format';

interface BasisFile {
  isValid(): boolean;
  isUASTC(): boolean;
  isETC1S(): boolean;
  startTranscoding(): boolean;
  close(): void;
  delete(): void;
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
  transcodeImage(dst: Uint8Array, level: number, layer: number, face: number, format: number, flags: number, channel0: number, channel1: number): boolean;
}
interface BasisModule {
  initializeBasis(): void;
  KTX2File: new (bytes: Uint8Array) => BasisFile;
}
type BasisFactory = (options: { locateFile: (name: string) => string }) => Promise<BasisModule>;
let modulePromise: Promise<BasisModule> | undefined;

/** Served locally and loaded only by the GLB worker when an asset actually contains KTX2. */
function getBasis(): Promise<BasisModule> {
  modulePromise ??= (async () => {
    const root = new URL('../vendor/basis/', self.location.href);
    importScripts(new URL('basis_transcoder.js', root).href);
    const factory = (self as unknown as { BASIS: BasisFactory }).BASIS;
    const module = await factory({ locateFile: (name) => new URL(name, root).href });
    module.initializeBasis();
    return module;
  })();
  return modulePromise;
}

export async function transcodeKtxTextures(source: PbrSource, target: KtxTarget): Promise<void> {
  const format = KTX_TARGETS[target];
  if (!format) {
    throw new Error('Unsupported KTX2 target');
  }
  let pixels = 0;
  for (const image of source.textures) {
    if (image.mimeType !== 'image/ktx2') {
      continue;
    }
    const info = inspectKtx2(image.bytes, !!image.srgb);
    pixels += info.width * info.height;
    if (pixels > 16 * 1024 * 1024) {
      throw new Error('KTX2 texture budget exceeded');
    }
    const fullLevels = 1 + Math.floor(Math.log2(Math.max(info.width, info.height)));
    if (image.minFilter >= 9984 && info.levels !== fullLevels) {
      throw new Error('KTX2 mip chain incomplete');
    }
    // biome-ignore lint/performance/noAwaitInLoops: one image at a time bounds worker WASM memory
    const module = await getBasis();
    const file = new module.KTX2File(image.bytes);
    try {
      if (!file.isValid() || (!file.isUASTC() && !file.isETC1S()) || !file.startTranscoding()) {
        throw new Error('KTX2 transcoding initialization failed');
      }
      const levels = [];
      for (let level = 0; level < info.levels; level++) {
        const width = Math.max(1, info.width >> level),
          height = Math.max(1, info.height >> level);
        const length = file.getImageTranscodedSizeInBytes(level, 0, 0, format.basis);
        const expected = format.compressed ? Math.ceil(width / 4) * Math.ceil(height / 4) * 16 : width * height * 4;
        if (length !== expected) {
          throw new Error('KTX2 transcoded level size mismatch');
        }
        const data = new Uint8Array(length);
        if (!file.transcodeImage(data, level, 0, 0, format.basis, 0, -1, -1)) {
          throw new Error('KTX2 level transcode failed');
        }
        levels.push({ width, height, data });
      }
      image.transcoded = { target, internalFormat: image.srgb ? format.srgb : format.linear, compressed: format.compressed, levels };
      image.bytes = new Uint8Array(0);
    } finally {
      file.close();
      file.delete();
    }
  }
}
