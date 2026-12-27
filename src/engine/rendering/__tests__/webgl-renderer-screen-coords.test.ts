import { CameraType } from '@app/engine/camera/camera-type';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { RADIUS_OF_EARTH } from '@app/engine/utils/constants';
import { llaDegToEciWgs84 } from '@app/engine/utils/transforms';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

// Plate carree view of the whole map, as the flat-map camera mode builds it
const HALF_W = Math.PI * RADIUS_OF_EARTH;
const flatOrtho = () => mat4.ortho(mat4.create(), -HALF_W, HALF_W, -HALF_W / 2, HALF_W / 2, -100000, 100000);

describe('WebGLRenderer.getScreenCoords', () => {
  let renderer: WebGLRenderer;
  let camera: { cameraType: CameraType; projectionMatrix: mat4; matrixWorldInverse: mat4; flatMapPanX: number };

  beforeEach(() => {
    renderer = new WebGLRenderer();
    renderer.gl = { drawingBufferWidth: 800, drawingBufferHeight: 400, isContextLost: () => false } as never;
    camera = { cameraType: CameraType.FLAT_MAP, projectionMatrix: flatOrtho(), matrixWorldInverse: mat4.create(), flatMapPanX: 0 };
    vi.spyOn(ServiceLocator, 'getMainCamera').mockImplementation(() => camera as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: 1 } as never);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [0, 0, 0] } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const expectAt = (screen: { x: number; y: number; error: boolean }, lat: number, lon: number) => {
    expect(screen.error).toBe(false);
    expect(screen.x).toBeCloseTo(((lon + 180) / 360) * window.innerWidth, 0);
    expect(screen.y).toBeCloseTo(((90 - lat) / 180) * window.innerHeight, 0);
  };

  it('projects a sensor that has a geodetic location but no position', () => {
    expectAt(renderer.getScreenCoords({ id: 1, lat: 40, lon: -70, alt: 0 } as never), 40, -70);
  });

  it('ignores worldShift on the flat map, as the shaders do', () => {
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-7000, 0, 0] } as never);

    expectAt(renderer.getScreenCoords({ id: 1, position: llaDegToEciWgs84(20, 30, 500, 1) } as never), 20, 30);
  });

  it('keeps the flat-map projection when the perspective matrix is rebuilt', () => {
    const ortho = camera.projectionMatrix;

    renderer.updatePMatrix();

    expect(camera.projectionMatrix).toBe(ortho);
  });
});
