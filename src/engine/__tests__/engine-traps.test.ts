import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraType } from '../camera/camera-type';
import { ServiceLocator } from '../core/service-locator';
import { Engine } from '../engine';
import { ViewportManager } from '../rendering/viewport-manager';
import { errorManagerInstance } from '../utils/errorManager';
import * as isThisNodeModule from '../utils/isThisNode';

type Internals = {
  addErrorTrap_: () => void;
  sendCameraDataToWorker_: () => void;
  lastCameraDataSendTime_: number;
  renderer: { projectionCameraMatrix: number[] };
};

const makeEngine = () => Object.create(Engine.prototype) as Engine & Internals;

describe('Engine.addErrorTrap_', () => {
  let handlers: Record<string, (e: unknown) => void>;
  let report: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    handlers = {};
    vi.spyOn(window, 'addEventListener').mockImplementation(((name: string, fn: (e: unknown) => void) => {
      handlers[name] = fn;
    }) as never);
    report = vi.spyOn(errorManagerInstance, 'reportEvent').mockImplementation(() => undefined);
    makeEngine().addErrorTrap_();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers error and unhandledrejection handlers', () => {
    expect(Object.keys(handlers).sort()).toEqual(['error', 'unhandledrejection']);
  });

  it('ignores events while the trap is off', () => {
    settingsManager.isGlobalErrorTrapOn = false;
    handlers.error({ error: new Error('x'), message: 'm' });
    handlers.unhandledrejection({ reason: 'r' });
    expect(report).not.toHaveBeenCalled();
  });

  it('rethrows the original error under node', () => {
    settingsManager.isGlobalErrorTrapOn = true;
    vi.spyOn(isThisNodeModule, 'isThisNode').mockReturnValue(true);
    const err = new Error('boom');

    expect(() => handlers.error({ error: err })).toThrow(err);
    expect(() => handlers.unhandledrejection({ reason: err })).toThrow(err);
    expect(report).not.toHaveBeenCalled();
  });

  it('reports errors and rejections outside node', () => {
    settingsManager.isGlobalErrorTrapOn = true;
    vi.spyOn(isThisNodeModule, 'isThisNode').mockReturnValue(false);
    const err = new Error('boom');

    handlers.error({ error: err, message: 'msg', filename: 'f.js', lineno: 3, colno: 4 });
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ error: err, funcName: 'Global Error Trapper', message: 'msg', source: 'f.js', line: 3, col: 4 }));
    handlers.unhandledrejection({ reason: 'why' });
    expect(report).toHaveBeenLastCalledWith({ error: 'why', funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true });
  });
});

describe('Engine.sendCameraDataToWorker_', () => {
  const postMessage = vi.fn();
  let engine: Engine & Internals;
  let camera: { cameraType: CameraType; getCamPosEarthCentered: () => number[] };
  let multi: boolean;

  beforeEach(() => {
    postMessage.mockClear();
    engine = makeEngine();
    engine.lastCameraDataSendTime_ = -1e9;
    engine.renderer = { projectionCameraMatrix: [1, 2, 3] };
    camera = { cameraType: CameraType.FIXED_TO_SAT, getCamPosEarthCentered: () => [4, 5, 6] };
    multi = false;
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ satCruncherThread: { worker: { postMessage } } } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(camera as never);
    vi.spyOn(ViewportManager, 'getInstance').mockReturnValue({ isMultiViewActive: () => multi } as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts the view-projection matrix and camera position with culling enabled', () => {
    engine.sendCameraDataToWorker_();
    expect(postMessage).toHaveBeenCalledTimes(1);
    const msg = postMessage.mock.calls[0][0];

    expect(Array.from(msg.vpMatrix)).toEqual([1, 2, 3]);
    expect(Array.from(msg.camPosEci)).toEqual([4, 5, 6]);
    expect(msg.isFrustumCullingEnabled).toBe(true);
  });

  it('disables culling for flat map, polar view and multi-view', () => {
    camera.cameraType = CameraType.FLAT_MAP;
    engine.sendCameraDataToWorker_();
    expect(postMessage.mock.calls[0][0].isFrustumCullingEnabled).toBe(false);
    engine.lastCameraDataSendTime_ = -1e9;
    camera.cameraType = CameraType.POLAR_VIEW;
    engine.sendCameraDataToWorker_();
    expect(postMessage.mock.calls[1][0].isFrustumCullingEnabled).toBe(false);
    engine.lastCameraDataSendTime_ = -1e9;
    camera.cameraType = CameraType.FIXED_TO_SAT;
    multi = true;
    engine.sendCameraDataToWorker_();
    expect(postMessage.mock.calls[2][0].isFrustumCullingEnabled).toBe(false);
  });

  it('throttles repeated sends', () => {
    engine.sendCameraDataToWorker_();
    engine.sendCameraDataToWorker_();
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('returns quietly when the catalog manager is missing or has no worker', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockImplementation(() => {
      throw new Error('none');
    });
    engine.sendCameraDataToWorker_();
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ satCruncherThread: {} } as never);
    engine.lastCameraDataSendTime_ = -1e9;
    engine.sendCameraDataToWorker_();
    expect(postMessage).not.toHaveBeenCalled();
  });
});
