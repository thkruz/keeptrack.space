import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SWATH_UNLIT_ALPHA_SCALE, SwathColors, SwathMesh } from '@app/engine/rendering/draw-manager/swath-mesh';
import { RADIUS_OF_EARTH } from '@ootk/src/main';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import type { SurfaceLayer } from '../../three/surface-layer';

const colors: SwathColors = {
  nadir: [0.1, 0.2, 0.3, 0.5],
  regard: [0.4, 0.5, 0.6, 0.8],
  fan: [1, 1, 1, 1],
};

const verts = (n: number): Float32Array => Float32Array.from({ length: n * 3 }, (_, i) => i + 1);

describe('Three.js swath ribbons', () => {
  const surface = vi.fn();
  const release = vi.fn();
  const layer = { surface, release } as unknown as SurfaceLayer;
  let mesh: SwathMesh;
  beforeEach(() => {
    setupStandardEnvironment();
    vi.clearAllMocks();
    ServiceLocator.getMainCamera().cameraType = CameraType.DEFAULT;
    mesh = new SwathMesh({ ...colors });
    mesh.init();
  });
  afterEach(() => vi.restoreAllMocks());

  it('wraps Earth-fixed swaths across both map edges and keeps the globe geometry intact', () => {
    const camera = ServiceLocator.getMainCamera();
    camera.cameraType = CameraType.FLAT_MAP;
    camera.flatMapPanX = 0;
    mesh.draw(layer);
    expect(surface).not.toHaveBeenCalled();
    const width = 2 * Math.PI * RADIUS_OF_EARTH;
    const points = new Float32Array([-6378, 100, 0, -6378, 100, 100, -6378, -100, 0, -6378, -100, 100]);
    mesh.setGeometry(points, 4, [{ first: 0, count: 4, kind: 'nadir', lit: false }]);
    mesh.draw(layer);
    expect(surface).toHaveBeenCalledOnce();
    const [flat, options] = surface.mock.calls[0];
    expect(options.matrix).toBeUndefined();
    const seams = new Set();
    for (let i = 0; i < flat.indices.length; i += 3) {
      const xs = [0, 1, 2].map((k) => flat.vertices[3 * flat.indices[i + k]]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(210);
      seams.add(Math.round((xs[0] * 2) / width));
    }
    expect(seams.has(-1) && seams.has(1)).toBe(true);
    expect(flat.colors[3]).toBeCloseTo(colors.nadir[3] * SWATH_UNLIT_ALPHA_SCALE);
    camera.flatMapPanX = width * 2;
    mesh.draw(layer);
    expect(surface.mock.calls[1][0]).toBe(flat);
    expect(surface.mock.calls[1][1].shift[0]).toBeCloseTo(width * 2);
    camera.cameraType = CameraType.DEFAULT;
    mesh.draw(layer);
    expect(surface.mock.calls[2][0].vertices).toEqual(points);
    mesh.clearGeometry();
    expect(release).toHaveBeenCalledWith(flat);
  });

  it.each([-1, 1])('closes a swath around pole %s at the map boundary', (sign) => {
    const camera = ServiceLocator.getMainCamera();
    camera.cameraType = CameraType.FLAT_MAP;
    camera.flatMapPanX = 0;
    const z = sign * 6356;
    mesh.setGeometry(new Float32Array([100, 0, z, -50, 87, z, -50, -87, z]), 3, [{ first: 0, count: 3, kind: 'nadir', lit: true }]);
    mesh.draw(layer);
    const shape = surface.mock.calls[0][0];
    const width = 2 * Math.PI * RADIUS_OF_EARTH;
    let edge = 0;
    for (let i = 0; i < shape.indices.length; i += 3) {
      const tri = [0, 1, 2].map((k) => 3 * shape.indices[i + k]);
      const xs = tri.map((k) => shape.vertices[k]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(width / 2);
      for (const k of tri) {
        edge = Math.max(edge, sign * shape.vertices[k + 1]);
      }
    }
    expect(edge).toBeCloseTo(width / 4, 1);
    // The cap triangles take the colors of the original vertices
    expect(shape.colors.length / 4).toBe(shape.vertices.length / 3);
    expect([...shape.colors].filter((value: number) => !Number.isFinite(value))).toEqual([]);
  });

  it('bounds vertex count and reuses the CPU array for a smaller ribbon', () => {
    expect(() => mesh.setGeometry(verts(32001), 32001, [])).toThrow();
    mesh.setGeometry(verts(32000), 32000, []);
    const before = mesh.vertices;
    mesh.setGeometry(verts(4), 4, []);
    expect(mesh.vertices).toBe(before);
    expect(mesh.vertexCount).toBe(4);
  });

  it.each([true, false])('keeps strip boundaries, order, rotation and lighting (nadir lit %s)', (lit) => {
    ServiceLocator.getTimeManager().gmst = (Math.PI / 2) as never;
    mesh.setGeometry(verts(8), 8, [
      { first: 0, count: 4, kind: 'regard', lit: !lit },
      { first: 4, count: 4, kind: 'nadir', lit },
    ]);
    mesh.draw(layer);
    const [shape, options] = surface.mock.calls[0];
    expect([...shape.indices]).toEqual([0, 1, 2, 1, 2, 3, 4, 5, 6, 5, 6, 7]);
    expect(shape.colors[3]).toBeCloseTo(colors.regard[3] * (lit ? SWATH_UNLIT_ALPHA_SCALE : 1));
    expect(shape.colors[19]).toBeCloseTo(colors.nadir[3] * (lit ? 1 : SWATH_UNLIT_ALPHA_SCALE));
    expect(options.shift).toBe(Scene.getInstance().worldShift);
    expect(options.matrix[1]).toBeCloseTo(1);
    expect(options.isPulled).toBe(true);
  });

  it('releases from the owning layer when the renderer changes or a target is cleared', () => {
    const replacement = { surface: vi.fn(), release: vi.fn() };
    mesh.setGeometry(verts(4), 4, [{ first: 0, count: 4, kind: 'nadir', lit: true }]);
    mesh.draw(layer);
    mesh.draw(replacement as unknown as SurfaceLayer);
    expect(release).toHaveBeenCalledWith(surface.mock.calls[0][0]);
    mesh.clearGeometry();
    expect(replacement.release).toHaveBeenCalledWith(replacement.surface.mock.calls[0][0]);
    mesh.draw(layer);
    expect(surface).toHaveBeenCalledOnce();
  });

  it('reuses a shape between panes and releases it on recolor or replacement', () => {
    mesh.setGeometry(verts(4), 4, [{ first: 0, count: 4, kind: 'nadir', lit: true }]);
    mesh.draw(layer);
    mesh.draw(layer);
    const first = surface.mock.calls[0][0];
    expect(surface.mock.calls[1][0]).toBe(first);
    mesh.colors.nadir = [1, 0, 0, 1];
    mesh.draw(layer);
    expect(release).toHaveBeenCalledWith(first);
    const next = surface.mock.calls[2][0];
    expect(next.colors[0]).toBe(1);
    mesh.setGeometry(verts(3), 3, []);
    expect(release).toHaveBeenLastCalledWith(next);
  });
});
