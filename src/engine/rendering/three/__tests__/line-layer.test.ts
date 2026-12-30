import type { DepthNodes } from '@app/engine/rendering/three/depth-nodes';
import { DrawOrder } from '@app/engine/rendering/three/draw-order';
import { LineLayer } from '@app/engine/rendering/three/line-layer';
import type { LineView } from '@app/engine/rendering/three/line-types';
import { mat4 } from 'gl-matrix';
import { float } from 'three/tsl';
import * as THREE from 'three/webgpu';

const RED = [1, 0, 0, 0.5];
const NO_OFFSET = [0, 0, 0];
const VIEW: LineView = { mode: 'globe', gmst: 0, flatMapCenterX: 0, sensorEcef: [0, 0, 0], ecefToEnu: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
const segment = (x: number) => [x, 0, 0, 1, x, 1, 0, -0.5];

describe('LineLayer', () => {
  let layer: LineLayer;
  let scene: THREE.Scene;
  let order: DrawOrder;
  const visible = () => (scene.children as THREE.Mesh[]).filter((o) => o.visible).sort((a, b) => a.renderOrder - b.renderOrder);
  const first = (name = 'position') => {
    const a = visible()[0].geometry.attributes[name];

    return [a.getX(0), a.getY(0), a.getZ(0)].map((v) => Math.round(v * 1e3) / 1e3);
  };
  const path = (count = 4) => ({ points: new Float32Array(count * 4), version: 0 });

  beforeEach(() => {
    scene = new THREE.Scene();
    order = new DrawOrder();
    layer = new LineLayer({ logDepth: () => float(0.5) } as unknown as DepthNodes, scene, order);
    layer.setView(VIEW);
  });

  it('merges neighboring segments, and keeps color times the size of the point alpha', () => {
    layer.segments(segment(1), { color: RED, offset: NO_OFFSET });
    layer.segments(segment(2), { color: RED, offset: [10, 0, 0] });
    layer.finish();

    const [lines, ...others] = visible();
    const { position, color } = lines.geometry.attributes;

    expect(others).toHaveLength(0);
    expect(lines.geometry.drawRange.count).toBe(4);
    expect([0, 1, 2, 3].map((i) => position.getX(i))).toEqual([1, 1, 12, 12]);
    expect([color.getW(0), color.getW(1)]).toEqual([0.5, 0.25]);
  });

  it('keeps the order of the calls between kinds, and between lines behind and on top of Earth', () => {
    const options = { color: RED, offset: NO_OFFSET };

    layer.path(path(), options);
    layer.segments(segment(1), options);
    layer.path(path(), options);
    layer.path(path(), { ...options, isOnTop: true });
    layer.finish();

    const materials = visible().map((o) => (o.material as THREE.Material).depthTest);

    expect(materials).toEqual([true, true, true, false]);
  });

  it('does not merge across something another layer drew in between', () => {
    layer.segments(segment(1), { color: RED, offset: NO_OFFSET });
    order.next();
    layer.segments(segment(2), { color: RED, offset: NO_OFFSET });
    layer.finish();

    expect(visible()).toHaveLength(2);
  });

  it('draws many paths at once, and a long path in several pieces with one head', () => {
    const options = { color: RED, offset: NO_OFFSET, head: [1, 2, 3], headOffset: [10, 0, 0] };

    layer.path(path(256), options);
    layer.path(path(600), options);
    layer.finish();

    const [lines, ...others] = visible();
    const heads = lines.geometry.attributes.pieceHead;

    expect(others).toHaveLength(0);
    expect((lines.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(4);
    expect([0, 1, 2, 3].map((i) => heads.getW(i))).toEqual([1, 1, 0, 0]);
    expect(first('pieceHead')).toEqual([11, 2, 3]);
  });

  it('turns Earth-fixed points before the world shift on the globe', () => {
    layer.setView({ ...VIEW, gmst: Math.PI / 2 });
    layer.segments(segment(1), { color: RED, offset: [0, 0, 5], isEarthFixed: true });
    layer.finish();

    expect(first()).toEqual([0, 1, 5]);
  });

  it('turns inertial points, with their offset, back to the map on the flat map', () => {
    layer.setView({ ...VIEW, mode: 'flat', gmst: Math.PI / 2 });
    layer.segments(segment(1), { color: RED, offset: [1, 0, 0] });
    layer.finish();

    expect(first()).toEqual([0, -2, 0]);
  });

  it('applies the J2000 matrix until it is taken back', () => {
    layer.setJ2000(mat4.fromTranslation(mat4.create(), [0, 0, 9]));
    layer.segments(segment(1), { color: RED, offset: NO_OFFSET });
    layer.setJ2000(null);
    layer.segments(segment(1), { color: RED, offset: NO_OFFSET });
    layer.finish();

    const { position } = visible()[0].geometry.attributes;

    expect([position.getZ(0), position.getZ(2)]).toEqual([9, 0]);
  });

  it('hides what nobody asked for in this frame, and ignores empty lines', () => {
    layer.segments(segment(1), { color: RED, offset: NO_OFFSET });
    layer.finish();
    layer.reset();
    layer.segments([], { color: RED, offset: NO_OFFSET });
    layer.path(path(1), { color: RED, offset: NO_OFFSET });
    layer.finish();

    expect(visible()).toHaveLength(0);
  });
});
