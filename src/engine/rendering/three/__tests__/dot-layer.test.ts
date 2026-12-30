import { settingsManager } from '@app/engine/core/engine-settings';
import { DotEditLog } from '@app/engine/rendering/dot-edits';
import type { PickBox } from '@app/engine/rendering/dots-manager';
import type { DepthNodes } from '@app/engine/rendering/three/depth-nodes';
import { DotLayer } from '@app/engine/rendering/three/dot-layer';
import { DotUniforms } from '@app/engine/rendering/three/dot-materials';
import type { DotData, DotExtension, DotMode, DotShape, DotView } from '@app/engine/rendering/three/dot-types';
import { registerDotExtension } from '@app/engine/rendering/three/dots';
import type { ThreeHost } from '@app/engine/rendering/three/three-host';
import { mat4 } from 'gl-matrix';
import { float, vec4 } from 'three/tsl';
import type * as THREE from 'three/webgpu';

const COUNT = 4;
const shape: DotShape = { starSize: 20, distanceBeforeGrow: 14000, depthPullFactor: 0.001, depthPullMaxKm: 50, blurFactor1: 0.5, blurFactor2: 0.4 };
const box = (cx: number, cy: number): PickBox => ({ x0: cx - 4, y0: cy - 4, size: 9, cx, cy });
const view = (change: Partial<DotView> = {}): DotView => ({
  mode: 'globe',
  matrix: mat4.create(),
  pane: null,
  offset: [0, 0, 0],
  camera: [20000, 0, 0],
  positionGmst: 1,
  gmst: 1,
  depthFactor: 0.05,
  flatCenterX: 0,
  zoom: 1,
  sensorEcef: [0, 0, 0],
  ecefToEnu: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  minSize: 5,
  maxSize: 20,
  starMinSize: 5,
  opacity: 1,
  pickSize: 18,
  style: 0,
  hasMarkers: true,
  hasGlyphs: true,
  firstStar: -1,
  lastStar: -1,
  hidden: -1,
  count: COUNT,
  ...change,
});

it.each([
  [0, 1],
  [0.5, 0.5],
  [2, 1],
])('at %s canvas pixels per screen pixel, dots are drawn at %s times their size in the canvas', (ratio, scale) => {
  const uniforms = new DotUniforms();
  const before = settingsManager.canvasPixelRatio;

  settingsManager.canvasPixelRatio = ratio;
  uniforms.set(view(), { x: 0, y: 0, width: 800, height: 600 }, null);
  settingsManager.canvasPixelRatio = before;
  expect(uniforms.pixelScale.value).toBe(scale);
});

describe.each([true, false])('DotLayer, WebGPU %s', (isWebGpu) => {
  let compiles: { object: THREE.Mesh; done: () => void; fail: (e: Error) => void }[];
  let edits: DotEditLog;
  let data: DotData;
  let layer: DotLayer;
  let frame: number;
  let registration: { dispose(): void } | null;
  const fail = vi.fn();
  const render = vi.fn();
  const renderAndRead = vi.fn(() => Promise.resolve(new Uint8Array(4)));

  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  };
  const draw = (change: Partial<DotView> = {}, isPickable = true) => layer.draw(data, view(change), shape, frame, isPickable);
  const warmUp = async (change: Partial<DotView> = {}) => {
    for (let i = 0; i < 8 && !draw(change); i++) {
      compiles.at(-1)?.done();
      await settle();
    }
  };
  const mesh = () => (render.mock.calls.at(-1)![0] as THREE.Scene).children[0] as THREE.Mesh;
  const values = (name: string) => mesh().geometry.getAttribute(name) as THREE.InstancedBufferAttribute;

  beforeEach(() => {
    compiles = [];
    frame = 1;
    registration = null;
    fail.mockClear();
    render.mockClear();
    renderAndRead.mockClear();
    edits = new DotEditLog();
    data = {
      positions: new Float32Array(COUNT * 3).fill(7000),
      exactPositions: new Map(),
      colors: new Float32Array(COUNT * 4).fill(0.5),
      pickable: [1, 0, 1, 1],
      status: [0, 1, 2, 3],
      edits,
      firstBody: 2,
      lastBody: 3,
      glyphWords: new Int32Array([0x32]),
    };
    layer = new DotLayer({
      isWebGpu,
      canvasRect: { x: 0, y: 0, width: 100, height: 80 },
      depth: { logDepth: () => float(0.5) } as unknown as DepthNodes,
      render,
      renderAndRead,
      fail,
      compile: (object: THREE.Mesh) =>
        new Promise<void>((done, fail) => {
          compiles.push({ object, done, fail });
        }),
    } as unknown as ThreeHost);
  });

  afterEach(() => registration?.dispose());

  it('waits for the shaders before accepting picks', async () => {
    expect(draw()).toBe(false);
    expect(layer.canPick).toBe(false);

    await warmUp();

    expect(draw()).toBe(true);
    expect(render).toHaveBeenCalled();
    expect(layer.canPick).toBe(true);
  });

  it('reports shader failure once and stops picking', async () => {
    draw();
    compiles[0].fail(new Error('no'));
    await settle();

    expect(draw()).toBe(false);
    expect(draw()).toBe(false);
    expect(compiles).toHaveLength(1);
    expect(fail).toHaveBeenCalledOnce();
  });

  it.each<DotMode>(['globe', 'flat', 'polar'])('builds the shaders of the %s view', async (mode) => {
    await warmUp({ mode });

    expect(draw({ mode })).toBe(true);
  });

  it('draws all dots as one object and never more than there are', async () => {
    await warmUp();
    draw({ count: 99 });

    expect((mesh().geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(COUNT);
    expect((render.mock.calls.at(-1)![0] as THREE.Scene).children).toHaveLength(1);
  });

  it('sends what the 32-bit positions leave out, and clears it when a dot has no exact position any more', async () => {
    const exact = [213456789.123, -98765432.1, 45678901.7];
    const exactPositions = new Map([[1, exact]]);

    data.positions.set(exact, 3);
    data = { ...data, exactPositions };
    await warmUp();
    draw();
    const rest = values('dotPositionRest').array;

    expect(Math.abs(exact[0] - data.positions[3])).toBeGreaterThan(1);
    exact.forEach((km, axis) => expect(data.positions[3 + axis] + rest[3 + axis]).toBeCloseTo(km, 5));
    expect([...rest.slice(0, 3), ...rest.slice(6)].every((km) => km === 0)).toBe(true);

    exactPositions.clear();
    frame = 9;
    draw();
    expect(rest.every((km) => km === 0)).toBe(true);
  });

  it('sends positions once per frame, not once per pane', async () => {
    await warmUp();
    frame = 2;
    draw();
    const { version } = values('dotPosition');

    draw({ pane: { x: 50, y: 0, width: 50, height: 80 } });
    expect(values('dotPosition').version).toBe(version);

    frame = 3;
    draw();
    expect(values('dotPosition').version).toBe(version + 1);
  });

  it('packs status, glyph and pick flag', async () => {
    await warmUp();

    expect([...values('dotInfo').array]).toEqual([0, 0, 1, 0, 1, 0, 0, 0, 2, 2, 1, 0, 3, 3, 1, 0]);
  });

  it('sends status and colors only after a change', async () => {
    await warmUp();
    const [info, color] = [values('dotInfo').version, values('dotColor').version];

    draw();
    expect([values('dotInfo').version, values('dotColor').version]).toEqual([info, color]);

    (data.status as number[])[0] = 4;
    edits.onStatusChanged();
    draw();
    expect([values('dotInfo').version, values('dotColor').version]).toEqual([info + 1, color]);
    expect(values('dotInfo').array[0]).toBe(4);
  });

  it('sends only the changed part for the color of one dot', async () => {
    await warmUp();
    edits.onColorChanged(2, [1, 0, 0, 1]);
    draw();

    expect([...values('dotColor').array.slice(8, 12)]).toEqual([1, 0, 0, 1]);
    expect(values('dotColor').updateRanges).toEqual([{ start: 8, count: 4 }]);

    edits.onColorsReplaced();
    draw();
    expect(values('dotColor').array[8]).toBe(0.5);
    expect(values('dotColor').updateRanges).toEqual([]);
  });

  it('makes room when the catalog grows', async () => {
    await warmUp();
    data = { ...data, positions: new Float32Array(30), colors: new Float32Array(40) };
    draw({ count: 10 });

    expect(values('dotPosition').count).toBe(10);
    expect((mesh().geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(10);
  });

  it('picks in the pane under the pointer, with the view of that frame', async () => {
    await warmUp();
    frame = 2;
    draw({ pane: { x: 0, y: 0, width: 50, height: 80 } });
    draw({ pane: { x: 50, y: 0, width: 50, height: 80 } });

    expect(await layer.pick(box(60, 40))).toBeInstanceOf(Uint8Array);
    expect(await layer.pick(box(200, 40))).toBeNull();
    expect(renderAndRead).toHaveBeenCalledTimes(1);
  });

  it('masks hits from the other side of a pane boundary', async () => {
    await warmUp();
    frame++;
    draw({ pane: { x: 0, y: 0, width: 50, height: 80 } });
    draw({ pane: { x: 50, y: 0, width: 50, height: 80 } });
    renderAndRead.mockResolvedValueOnce(new Uint8Array(9 * 9 * 4).fill(1));
    const bytes = await layer.pick(box(49, 40));

    expect(bytes?.[4 * 4]).toBe(1);
    expect(bytes?.[5 * 4]).toBe(0);
  });

  it('drops a read that finishes after a catalog reset', async () => {
    await warmUp();
    const pending = layer.pick(box(50, 40));

    layer.forget();
    expect(await pending).toBeNull();
  });

  it('cannot pick a view that is not pickable, or after forget()', async () => {
    await warmUp();
    layer.forget();
    frame = 2;
    draw({}, false);
    expect(layer.canPick).toBe(false);

    draw();
    layer.forget();
    expect(await layer.pick(box(10, 10))).toBeNull();
  });

  describe('extension', () => {
    const extension = (change: Partial<DotExtension> = {}): DotExtension => ({
      isActive: true,
      update: vi.fn(),
      fill: vi.fn((_bytes: Uint8Array, isNew: boolean) => isNew),
      scale: vi.fn(() => float(2)),
      color: vi.fn((_dot, base) => vec4(base().xyz, 1)),
      ...change,
    });

    it('waits until it is loaded, then uses it', async () => {
      const ext = extension();

      registration = registerDotExtension(() => Promise.resolve(ext));
      expect(draw()).toBe(false);
      expect(compiles).toHaveLength(0);
      await settle();
      await warmUp();

      expect(draw()).toBe(true);
      expect(
        vi
          .mocked(ext.fill)
          .mock.calls.map(([, isNew]) => isNew)
          .slice(0, 2)
      ).toEqual([true, false]);
    });

    it('draws the regular dots while it is not active', async () => {
      const ext = extension({ isActive: false });

      registration = registerDotExtension(() => Promise.resolve(ext));
      draw();
      await settle();
      await warmUp();

      expect(draw()).toBe(true);
      expect(ext.fill).not.toHaveBeenCalled();
      expect(ext.scale).not.toHaveBeenCalled();
    });

    it('reports a failed extension to the host', async () => {
      registration = registerDotExtension(() => Promise.reject(new Error('offline')));
      draw();
      await settle();

      expect(draw()).toBe(false);
      expect(fail).toHaveBeenCalledOnce();
    });
  });
});
