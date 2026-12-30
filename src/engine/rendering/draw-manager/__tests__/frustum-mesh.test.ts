import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { FrustumMesh } from '@app/engine/rendering/draw-manager/frustum-mesh';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import type { SurfaceLayer } from '../../three/surface-layer';

describe('FrustumMesh', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gl = () => global.mocks.glMock as any;

  const settings = (over: Record<string, unknown> = {}) => ({
    horizontalFov: 5,
    verticalFov: 4,
    nearDistance: 10,
    farDistance: 500,
    ...over,
  });

  const build = (over: Record<string, unknown> = {}, id = 0) => {
    const mesh = new FrustumMesh({ id } as never, settings(over) as never);

    mesh.init();

    return mesh;
  };

  beforeEach(() => {
    setupStandardEnvironment();
    const dots = ServiceLocator.getDotsManager();
    // Source sat at id 0, target sat at id 1.
    const pos = new Float32Array(30);

    pos.set([7000, 0, 0], 0);
    pos.set([7000, 200, 50], 3);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (dots as any).positionData = pos;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (dots as any).velocityData = new Float32Array([0, 7.5, 0, 0, 7.5, 0]);
    vi.clearAllMocks();
  });

  afterEach(() => {
    ServiceLocator.getScene().worldShift = [0, 0, 0];
    vi.restoreAllMocks();
  });

  it('init builds 8 vertices / 36 indices', () => {
    const mesh = build();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m = mesh as any;

    expect(m.isLoaded_).toBe(true);
    expect(m.vertices_).toHaveLength(24);
    expect(m.indices_).toHaveLength(36);
  });

  describe('update', () => {
    it.each([undefined, { id: 1 }])('puts its near side exactly in front of a satellite at Mars that the scene is centered on (target %o)', (targetObj) => {
      const mars = [213456789.123, -98765432.1, 45678901.7] as const;
      const mesh = build({ targetObj });

      ServiceLocator.getDotsManager().setPosition(0, ...mars);
      ServiceLocator.getDotsManager().setPosition(1, mars[0] + 20, mars[1], mars[2]);
      ServiceLocator.getScene().worldShift = mars.map((km) => -km) as [number, number, number];
      mesh.update();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { vertices_: corners, nearDistance } = mesh as any;
      const center = [0, 1, 2].map((axis) => (corners[axis] + corners[3 + axis] + corners[6 + axis] + corners[9 + axis]) / 4);

      expect(Math.hypot(...center)).toBeCloseTo(nearDistance, 3);
    });

    it('earth-center mode computes frustum corners without GPU writes', () => {
      const mesh = build();
      const subSpy = vi.spyOn(gl(), 'bufferSubData');

      mesh.update();

      expect(subSpy).not.toHaveBeenCalled();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((mesh as any).vertices_.some((v: number) => v !== 0)).toBe(true);
    });

    it.each([
      ['equator', [6400, 0, 0], 6378.137],
      ['pole', [0, 0, 6400], 6356.7523],
    ])('clamps the far plane to the WGS84 surface plus 15 km at the %s', (_name, srcPos, surfaceR) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ServiceLocator.getDotsManager() as any).positionData.set(srcPos, 0);
      const mesh = build({ farDistance: 5000 });

      mesh.update();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (mesh as any).vertices_ as Float32Array;
      let cx = 0;
      let cy = 0;
      let cz = 0;

      for (let i = 4; i < 8; i++) {
        cx += v[i * 3];
        cy += v[i * 3 + 1];
        cz += v[i * 3 + 2];
      }
      // Mean of the four far corners sits on the nadir axis, at the clamped far distance.
      expect(Math.hypot(cx / 4, cy / 4, cz / 4)).toBeCloseTo(surfaceR + 15, 1);
    });

    it('sat-to-sat mode points the frustum at the target object', () => {
      const mesh = build({ targetObj: { id: 1 } });

      expect(() => mesh.update()).not.toThrow();
    });

    it('free-direction mode applies azimuth/elevation offsets', () => {
      const mesh = build({ azimuthOffset: 30, elevationOffset: 10 });

      expect(() => mesh.update()).not.toThrow();
    });

    it('is a no-op before init', () => {
      const mesh = new FrustumMesh({ id: 0 } as never, settings() as never);
      const subSpy = vi.spyOn(gl(), 'bufferSubData');

      mesh.update();

      expect(subSpy).not.toHaveBeenCalled();
    });

    it('bails when the source position is outside the buffer', () => {
      const mesh = build({}, 999);

      expect(() => mesh.update()).not.toThrow();
    });
  });

  describe('roll + velocity reference', () => {
    it('applies a roll angle without throwing', () => {
      const mesh = build({ rollAngle: 45 });

      expect(() => mesh.update()).not.toThrow();
    });

    it('falls back to an arbitrary up vector when velocity data is unavailable', () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ServiceLocator.getDotsManager() as any).velocityData = null;
      const mesh = build();

      expect(() => mesh.update()).not.toThrow();
    });
  });

  describe('draw', () => {
    it.each([CameraType.DEFAULT, CameraType.FLAT_MAP])('queues indexed triangles for camera %s', (mode) => {
      const mesh = build();
      const camera = ServiceLocator.getMainCamera();
      camera.cameraType = mode;
      camera.flatMapPanX = 0;
      mesh.update();
      const fill = vi.fn();
      mesh.draw({ fill } as unknown as SurfaceLayer);

      expect(fill).toHaveBeenCalledOnce();
      const [vertices, indices, color, options] = fill.mock.calls[0];
      expect(vertices).toHaveLength(24);
      expect(vertices.every(Number.isFinite)).toBe(true);
      expect(vertices === mesh['vertices_']).toBe(mode !== CameraType.FLAT_MAP);
      expect(indices).toHaveLength(36);
      expect(color).toEqual(mesh.color);
      expect(options).toEqual({ isPulled: true });
    });

    it('is a no-op before init', () => {
      const mesh = new FrustumMesh({ id: 0 } as never, settings() as never);
      const fill = vi.fn();
      mesh.draw({ fill } as unknown as SurfaceLayer);
      expect(fill).not.toHaveBeenCalled();
    });
  });

  describe('editSettings', () => {
    it('updates the frustum parameters in place', () => {
      const mesh = build();

      mesh.editSettings(settings({ horizontalFov: 12, color: [1, 0, 0, 0.5] }) as never);

      expect(mesh.horizontalFov).toBe(12);
      expect(mesh.color).toStrictEqual([1, 0, 0, 0.5]);
    });
  });
});
