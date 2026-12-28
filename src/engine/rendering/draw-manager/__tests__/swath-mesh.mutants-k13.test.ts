import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SWATH_UNLIT_ALPHA_SCALE, SwathColors, SwathMesh } from '@app/engine/rendering/draw-manager/swath-mesh';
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

  it('skips empty and flat-map ribbons', () => {
    mesh.draw(layer);
    mesh.setGeometry(verts(4), 4, [{ first: 0, count: 4, kind: 'nadir', lit: true }]);
    ServiceLocator.getMainCamera().cameraType = CameraType.FLAT_MAP;
    mesh.draw(layer);
    expect(surface).not.toHaveBeenCalled();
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
