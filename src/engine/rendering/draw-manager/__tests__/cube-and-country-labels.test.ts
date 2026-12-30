import { settingsManager } from '@app/engine/core/engine-settings';
import { Scene } from '@app/engine/core/scene';
import { float } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import { vi } from 'vitest';
import type { DepthNodes } from '../../three/depth-nodes';
import { SurfaceLayer } from '../../three/surface-layer';
import { Box } from '../cube';

vi.mock('@app/engine/core/engine-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@app/engine/core/engine-settings')>()),
  settingsManager: { isDisableSearchBox: false },
}));

const sat = { position: { x: 7000, y: 0, z: 0 }, velocity: { x: 1, y: 7, z: 0 } } as never;
let layer: SurfaceLayer;
beforeEach(() => {
  layer = new SurfaceLayer({ logDepth: () => float(0.5) } as unknown as DepthNodes);
  vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-6999, 2, 3] } as never);
});
afterEach(() => vi.restoreAllMocks());

it('matches the requested screening half-widths along radial, in-track and cross-track axes', () => {
  const box = new Box();
  box.setCubeSize(2 as never, 3 as never, 4 as never);
  box.setColor([1, 0, 0, 0.3]);
  box.update(sat);
  box.draw(layer);
  const mesh = layer.scene.children[0] as THREE.Mesh;
  const m = mesh.matrixWorld.elements;
  expect([m[0], m[5], m[10]]).toEqual([2, 3, 4]);
  expect(m.slice(12, 15)).toEqual([1, 2, 3]);
  mesh.geometry.computeBoundingBox();
  expect(mesh.geometry.boundingBox!.max.toArray()).toEqual([1, 1, 1]);
  expect(mesh.geometry.index!.count).toBe(36);
  expect((mesh.material as THREE.Material).depthTest).toBe(false);
  expect(mesh.userData.color.toArray()).toEqual([0.3, 0, 0, 0.3]);
});
it('skips disabled, cleared and missing selections', () => {
  const box = new Box();
  box.update(sat);
  box.draw(layer);
  box.setCubeSize(2 as never, 3 as never, 4 as never);
  box.update(null);
  box.draw(layer);
  box.update(sat);
  box.setCubeSize(0 as never, 0 as never, 0 as never);
  box.draw(layer);
  const saved = settingsManager.isDisableSearchBox;
  try {
    settingsManager.isDisableSearchBox = true;
    box.setCubeSize(2 as never, 3 as never, 4 as never);
    box.update(sat);
    box.draw(layer);
    expect(layer.isEmpty).toBe(true);
  } finally {
    settingsManager.isDisableSearchBox = saved;
  }
});
