import { uniformTexture } from 'three/tsl';
import type * as THREE from 'three/webgpu';

/** The part of a texture node that reads one texel of a depth picture. */
export interface DepthTextureNode {
  value: THREE.Texture;
  load(texel: THREE.Node<'ivec2'>): THREE.Node<'float'>;
}

/** A depth picture in a shader. Assign `value` to use another one. */
export const depthTexture = (first: THREE.Texture): DepthTextureNode => {
  const node = uniformTexture(first) as unknown as { value: THREE.Texture; load(texel: THREE.Node<'ivec2'>): THREE.Node<'vec4'> };

  return {
    get value() {
      return node.value;
    },
    set value(picture: THREE.Texture) {
      node.value = picture;
    },
    load: (texel) => node.load(texel).r as unknown as THREE.Node<'float'>,
  };
};
