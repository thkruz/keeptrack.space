import { DataTexture, LinearFilter, RepeatWrapping, RGFormat } from 'three/webgpu';

/** Equirectangular dwell and exclusion mask. Longitude repeats, latitude clamps at the poles. */
export function createCoverageTexture(width: number, height: number): DataTexture {
  const texture = new DataTexture(new Uint8Array(width * height * 2), width, height, RGFormat);
  texture.wrapS = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
