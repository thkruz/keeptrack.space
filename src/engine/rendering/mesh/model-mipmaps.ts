import { DataTexture, type Texture } from 'three/webgpu';

const empty = new Uint8Array(0);

/** A lost context requires reloading the scene. Keep dimensions for
 * Three's mip level bookkeeping without caching a second copy of every GPU image. */
export function releaseMipPixels(texture: Texture): void {
  texture.onUpdate = null;
  texture.mipmaps = texture.mipmaps.map(({ width, height }) => ({ width, height, data: empty }));
  if (texture instanceof DataTexture) {
    texture.image.data = null;
  }
}
