import type * as THREE from 'three/webgpu';

/** The camera and depth resolve agree on bottom-first storage, including native HDR scenery. */
const bottomFirst = new WeakSet<object>();

export const markBottomFirst = (target: THREE.RenderTarget): void => {
  bottomFirst.add(target);
};
export const isBottomFirstTarget = (target: object | null | undefined): boolean => Boolean(target && bottomFirst.has(target));
