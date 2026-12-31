import { Camera } from '@app/engine/camera/camera';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { InputManager } from '@app/engine/input/input-manager';
import { mat4, type vec3, vec4 } from 'gl-matrix';
import { vi } from 'vitest';

describe('InputManager.getModelIdAt', () => {
  // From the app with the ISS on the screen: the camera looks along +y, and the depth row of the lens holds next to nothing.
  const projectionMatrix = mat4.fromValues(3.8837, 0, 0, 0, 0, 0, 1, 1, 0, 5.8256, 0, 0, 0, 0, -0.000002, 0);
  const matrixWorldInverse = mat4.fromValues(0.92385, 0.35028, -0.15431, 0, -0.38276, 0.84545, -0.37245, 0, 0, 0.40315, 0.91514, 0, 0, 0.45784, 0, 1);
  const getIdAt = vi.fn((_eye: vec3, _point: vec3) => 25544);
  let isDrawable: boolean;
  let isMultiView: boolean;
  let selected: number;

  beforeEach(() => {
    isDrawable = true;
    isMultiView = false;
    selected = 25544;
    getIdAt.mockClear();
    vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockImplementation(() => selected);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ graphics: {}, meshManager: { isDrawable, getIdAt } } as never);
    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ isMultiViewActive: () => isMultiView } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ projectionMatrix, matrixWorldInverse, getViewportNdc: () => ({ x: 0.25, y: -0.4 }) } as never);
  });

  afterEach(() => vi.restoreAllMocks());

  it('looks along the line that the lens draws at this point, away from the camera', () => {
    expect(InputManager.getModelIdAt(750, 560)).toBe(25544);
    const [eye, point] = getIdAt.mock.calls[0];
    const seen = vec4.transformMat4(vec4.create(), [point[0], point[1], point[2], 1], mat4.mul(mat4.create(), projectionMatrix, matrixWorldInverse));
    const camera = vec4.transformMat4(vec4.create(), [eye[0], eye[1], eye[2], 1], matrixWorldInverse);

    expect(seen[3]).toBeGreaterThan(0);
    expect(seen[0] / seen[3]).toBeCloseTo(0.25, 4);
    expect(seen[1] / seen[3]).toBeCloseTo(-0.4, 4);
    expect(Math.hypot(camera[0], camera[1], camera[2])).toBeCloseTo(0, 4);
  });

  it.each([0.5, 1, 2])('uses the same line for a point on the screen with %s picture pixels per screen pixel', (ratio) => {
    const graphics = { drawingBufferWidth: 1200, drawingBufferHeight: 800, canvas: { clientWidth: 1200 / ratio, clientHeight: 800 / ratio } };
    const camera = Object.assign(new Camera(), { projectionMatrix, matrixWorldInverse });
    const pane = { x: 600, y: 0, width: 600, height: 400 };

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ graphics, meshManager: { isDrawable, getIdAt } } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera);
    InputManager.getModelIdAt(750 / ratio, 560 / ratio);
    const [, point] = getIdAt.mock.calls[0];
    const seen = vec4.transformMat4(vec4.create(), [point[0], point[1], point[2], 1], mat4.mul(mat4.create(), projectionMatrix, matrixWorldInverse));

    expect(seen[0] / seen[3]).toBeCloseTo(0.25, 4);
    expect(seen[1] / seen[3]).toBeCloseTo(-0.4, 4);
    camera.viewport = pane;
    const inPane = camera.getViewportNdc(graphics, 750 / ratio, 500 / ratio);

    expect(inPane.x).toBeCloseTo(-0.5, 6);
    expect(inPane.y).toBeCloseTo(0.5, 6);
  });

  it('finds only the selected object, not a deep-space craft or the model of the last selection', () => {
    getIdAt.mockReturnValueOnce(0);
    expect(InputManager.getModelIdAt(750, 560)).toBe(-1);
    selected = -1;
    expect(InputManager.getModelIdAt(750, 560)).toBe(-1);
  });

  it('does not look while no model is drawn, or with several views', () => {
    isMultiView = true;
    expect(InputManager.getModelIdAt(750, 560)).toBe(-1);
    isMultiView = false;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ graphics: {}, meshManager: { isDrawable: false, getIdAt } } as never);
    expect(InputManager.getModelIdAt(750, 560)).toBe(-1);
    expect(getIdAt).not.toHaveBeenCalled();
  });
});
