import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { ConeMesh } from '@app/engine/rendering/draw-manager/cone-mesh';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';
import type { SurfaceLayer } from '../../three/surface-layer';

describe('ConeMesh', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gl = () => global.mocks.glMock as any;
  const settings = (over: Record<string, unknown> = {}) => ({ fieldOfView: 3, ...over });

  const build = (over: Record<string, unknown> = {}, id = 0) => {
    const mesh = new ConeMesh({ id } as never, settings(over) as never);

    mesh.init();

    return mesh;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const camera = () => ServiceLocator.getMainCamera() as any;

  beforeEach(() => {
    setupStandardEnvironment();
    const pos = new Float32Array(30);

    pos.set([42000, 0, 0], 0); // source (GEO-ish so satDistance > offsetDistance)
    pos.set([42000, 300, 80], 3); // target
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (ServiceLocator.getDotsManager() as any).positionData = pos;
    camera().cameraType = CameraType.DEFAULT;
    vi.clearAllMocks();
  });

  afterEach(() => {
    ServiceLocator.getScene().worldShift = [0, 0, 0];
    vi.restoreAllMocks();
  });

  it('init builds an apex + base-circle vertex array and triangle fan indices', () => {
    const mesh = build();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m = mesh as any;

    expect(m.isLoaded_).toBe(true);
    expect(m.vertices_.length).toBe((1 + 100 + 1) * 3);
    expect(m.indices_.length).toBe(100 * 3);
  });

  describe('update', () => {
    it('earth-center mode computes a base circle without GPU writes', () => {
      const mesh = build();
      const subSpy = vi.spyOn(gl(), 'bufferSubData');

      mesh.update();

      expect(subSpy).not.toHaveBeenCalled();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((mesh as any).vertices_.some((v: number) => v !== 0)).toBe(true);
    });

    it('earth-center mode in flat-map projects onto a spherical cap', () => {
      camera().cameraType = CameraType.FLAT_MAP;
      const mesh = build();

      expect(() => mesh.update()).not.toThrow();
    });

    it.each([undefined, { id: 1 }])('starts exactly at a satellite at Mars that the scene is centered on (target %o)', (targetObj) => {
      const mars = [213456789.123, -98765432.1, 45678901.7] as const;
      const mesh = build({ targetObj });

      ServiceLocator.getDotsManager().setPosition(0, ...mars);
      ServiceLocator.getDotsManager().setPosition(1, mars[0] + 20, mars[1], mars[2]);
      ServiceLocator.getScene().worldShift = mars.map((km) => -km) as [number, number, number];
      mesh.update();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect([...(mesh as any).vertices_.slice(0, 3)]).toEqual([0, 0, 0]);
    });

    it('sat-to-sat mode points the cone at the target object', () => {
      const mesh = build({ targetObj: { id: 1 } });

      expect(() => mesh.update()).not.toThrow();
    });

    it('is a no-op before init and when the source is out of buffer range', () => {
      const fresh = new ConeMesh({ id: 0 } as never, settings() as never);
      const subSpy = vi.spyOn(gl(), 'bufferSubData');

      fresh.update();
      expect(subSpy).not.toHaveBeenCalled();

      const oob = build({}, 999);

      expect(() => oob.update()).not.toThrow();
    });
  });

  describe('WGS84 base placement', () => {
    const baseCenterNorm = (srcPos: number[]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (ServiceLocator.getDotsManager() as any).positionData.set(srcPos, 0);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (settingsManager as any).coneDistanceFromEarth = 15;
      const mesh = build();

      mesh.update();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (mesh as any).vertices_ as Float32Array;
      let cx = 0;
      let cy = 0;
      let cz = 0;

      for (let i = 1; i <= 100; i++) {
        cx += v[i * 3];
        cy += v[i * 3 + 1];
        cz += v[i * 3 + 2];
      }

      return Math.hypot(cx / 100, cy / 100, cz / 100);
    };

    it('puts the base centre at the equatorial radius plus coneDistanceFromEarth at the equator', () => {
      expect(baseCenterNorm([42000, 0, 0])).toBeCloseTo(6378.137 + 15, 1);
    });

    it('puts the base centre at the polar radius plus coneDistanceFromEarth at the pole', () => {
      expect(baseCenterNorm([0, 0, 42000])).toBeCloseTo(6356.7523 + 15, 1);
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
      expect(vertices).toHaveLength(306);
      expect(vertices.every(Number.isFinite)).toBe(true);
      expect(vertices === mesh['vertices_']).toBe(mode !== CameraType.FLAT_MAP);
      expect(indices).toHaveLength(300);
      expect(color).toEqual(mesh.color);
      expect(options).toEqual({ isPulled: true });
    });

    it('is a no-op before init', () => {
      const mesh = new ConeMesh({ id: 0 } as never, settings() as never);
      const fill = vi.fn();
      mesh.draw({ fill } as unknown as SurfaceLayer);
      expect(fill).not.toHaveBeenCalled();
    });
  });

  describe('editSettings', () => {
    it('updates the cone field of view and color in place', () => {
      const mesh = build();

      mesh.editSettings(settings({ fieldOfView: 9, color: [1, 0, 0, 1] }) as never);

      expect(mesh.fieldOfView).toBe(9);
      expect(mesh.color).toStrictEqual([1, 0, 0, 1]);
    });
  });
});
