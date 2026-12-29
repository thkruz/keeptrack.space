import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { Picture } from '../pass';

it('keeps HDR color, bloom and exposure independent when they share a placeholder at compile time', () => {
  const first = new THREE.Texture();
  const pictures = [new Picture(first), new Picture(first), new Picture(first)];
  const bindings = pictures.map((picture) => (picture as unknown as { node_: THREE.TextureNode }).node_);
  const hashes = () => bindings.map((node) => node.getUniformHash({} as never));
  const initial = hashes();

  expect(new Set(initial).size).toBe(3);
  pictures[1].show({ texture: new THREE.Texture(), width: 1, height: 1 });
  expect(hashes()).toEqual(initial);
});
