import * as THREE from 'three/webgpu';

const MAX_ANISOTROPY = 8;

/** Colour samples stay in the shader's original byte space. Heights are decoded from exact texels. */
export const createTileTexture = (bitmap: ImageBitmap, { mipmaps }: { mipmaps: boolean }): THREE.Texture => {
  const texture = new THREE.Texture(bitmap);

  texture.name = mipmaps ? 'Earth tile color' : 'Earth tile height';
  texture.flipY = false;
  texture.generateMipmaps = mipmaps;
  texture.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter;
  texture.magFilter = mipmaps ? THREE.LinearFilter : THREE.NearestFilter;
  texture.anisotropy = mipmaps ? MAX_ANISOTROPY : 1;
  texture.needsUpdate = true;

  return texture;
};

export const createGroundDetailTexture = ({ size, data }: { size: number; data: Uint8Array }): THREE.DataTexture => {
  const texture = new THREE.DataTexture(data, size, size);

  texture.name = 'Ground detail';
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;

  return texture;
};
