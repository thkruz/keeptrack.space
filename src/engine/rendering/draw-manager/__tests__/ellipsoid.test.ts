import { settingsManager } from '@app/engine/core/engine-settings';
import { Scene } from '@app/engine/core/scene';
import { float } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import { vi } from 'vitest';
import type { DepthNodes } from '../../three/depth-nodes';
import { SurfaceLayer } from '../../three/surface-layer';
import { Ellipsoid } from '../ellipsoid';

const sat = { position: { x: 7000, y: 0, z: 0 }, velocity: { x: 1, y: 7, z: 0 } } as never;
let layer: SurfaceLayer;
beforeEach(() => {
  layer = new SurfaceLayer({ logDepth: () => float(0.5) } as unknown as DepthNodes);
  vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-6999, 2, 3] } as never);
});
afterEach(() => vi.restoreAllMocks());

let saved: boolean;
beforeEach(() => {
  saved = settingsManager.isDrawCovarianceEllipsoid;
  settingsManager.isDrawCovarianceEllipsoid = true;
});
afterEach(() => {
  settingsManager.isDrawCovarianceEllipsoid = saved;
});

it('acquires a pose after covariance is enabled after selection', () => {
  settingsManager.isDrawCovarianceEllipsoid = false;
  const e = new Ellipsoid([0, 0, 0]);
  e.setRadii([2, 4, 3]);
  e.update(sat);
  e.draw(layer);
  expect(layer.isEmpty).toBe(true);
  settingsManager.isDrawCovarianceEllipsoid = true;
  e.update(sat);
  expect(e.hasValidPose).toBe(true);
  e.draw(layer);
  const mesh = layer.scene.children[0] as THREE.Mesh;
  const m = mesh.matrixWorld.elements;
  expect([m[0], m[5], m[10]]).toEqual([2, 3, 4]);
  expect(m.slice(12, 15)).toEqual([1, 2, 3]);
  expect((mesh.material as THREE.Material).depthTest).toBe(true);
  expect((mesh.material as THREE.Material).depthWrite).toBe(false);
  expect(mesh.geometry.index!.count).toBeGreaterThan(0);
  expect(mesh.geometry.attributes.position.array.every(Number.isFinite)).toBe(true);
});
it('keeps both selections separate and resizes without rebuilding geometry', () => {
  const a = new Ellipsoid([1, 2, 3]);
  const b = new Ellipsoid([4, 5, 6]);
  a.setColor([1, 0, 0, 0.3]);
  b.setColor([0, 0, 1, 0.4]);
  for (const e of [a, b]) {
    e.update(sat);
    e.draw(layer);
  }
  const [primary, secondary] = layer.scene.children as THREE.Mesh[];
  expect(primary.userData.color.toArray()).toEqual([0.3, 0, 0, 0.3]);
  expect(secondary.userData.color.toArray()).toEqual([0, 0, 0.4, 0.4]);
  const geometry = primary.geometry;
  layer.finish();
  layer.reset();
  a.setRadii([7, 8, 9]);
  a.update(sat);
  a.draw(layer);
  layer.finish();
  expect(primary.geometry).toBe(geometry);
  expect(primary.matrixWorld.elements[0]).toBe(7);
  expect(secondary.visible).toBe(false);
});
it.each([null, {}, { position: { x: 0, y: 0, z: 0 }, velocity: { x: 1, y: 0, z: 0 } }, { position: { x: 1, y: 0, z: 0 }, velocity: { x: 1, y: 0, z: 0 } }])(
  'invalidates a stale pose for %j',
  (obj) => {
    const e = new Ellipsoid([1, 2, 3]);
    e.update(sat);
    e.update(obj as never);
    e.draw(layer);
    expect(e.hasValidPose).toBe(false);
    expect(layer.isEmpty).toBe(true);
  }
);
