import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import { RADIUS_OF_EARTH } from '@app/engine/utils/constants';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('Scene scenery target', () => {
  let scene: any;
  let hook: { isEnabled: ReturnType<typeof vi.fn>; getSettings: ReturnType<typeof vi.fn> };
  let target: { framebuffer: unknown; begin: ReturnType<typeof vi.fn>; resolve: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn> };
  const camera = (cameraType = CameraType.CURRENT, clearColorOverride?: number[]) => ({ cameraType, clearColorOverride }) as any;

  beforeEach(() => {
    setupStandardEnvironment();
    scene = ServiceLocator.getScene() as unknown as Scene;
    hook = { isEnabled: vi.fn(() => true), getSettings: vi.fn(() => ({ sunBoost: 4 })) };
    target = { framebuffer: { fb: 1 }, begin: vi.fn(() => true), resolve: vi.fn(), setGround: vi.fn(), reset: vi.fn() };
    scene.sceneryTarget = target;
    scene.sceneryTargetHook = hook;
    scene.clearColorOverride = null;
    scene.gl_ = { bindFramebuffer: vi.fn(), FRAMEBUFFER: 36160, isContextLost: () => true };
    vi.spyOn(EventBus.getInstance().methods, 'shouldSkipEarthDraw').mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('sunHdrBoost', () => {
    it('is 1 when the target is not active', () => {
      scene.isSceneryTargetActive_ = false;
      expect(scene.sunHdrBoost).toBe(1);
    });

    it('returns the hook sun boost while active', () => {
      scene.isSceneryTargetActive_ = true;
      expect(scene.sunHdrBoost).toBe(4);
    });

    it('falls back to 1 when active without a hook', () => {
      scene.isSceneryTargetActive_ = true;
      scene.sceneryTargetHook = null;
      expect(scene.sunHdrBoost).toBe(1);
    });
  });

  describe('sceneryFramebuffer_', () => {
    it('is null while inactive', () => {
      scene.isSceneryTargetActive_ = false;
      expect(scene.sceneryFramebuffer_()).toBeNull();
    });

    it('is the target framebuffer while active', () => {
      scene.isSceneryTargetActive_ = true;
      expect(scene.sceneryFramebuffer_()).toBe(target.framebuffer);
    });

    it('is null while active without a target', () => {
      scene.isSceneryTargetActive_ = true;
      scene.sceneryTarget = null;
      expect(scene.sceneryFramebuffer_()).toBeNull();
    });

    it('is null while active when the target has no framebuffer', () => {
      scene.isSceneryTargetActive_ = true;
      target.framebuffer = undefined;
      expect(scene.sceneryFramebuffer_()).toBeNull();
    });
  });

  describe('describeSceneryFrame_', () => {
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1];
    const world = (worldMatrix: number[] | null) =>
      Object.assign(Object.create(CelestialBody.prototype), { modelViewMatrix_: worldMatrix, relativeSatPos: { x: 1, y: 2, z: 3 }, RADIUS: 2439.7 });
    const describeFrame = () => scene.describeSceneryFrame_({ projectionCameraMatrix: matrix, meshManager: { currentMeshObject: {} } }, camera());

    afterEach(() => {
      settingsManager.centerBody = SolarBody.Earth;
    });

    it('describes the Earth when it is centered', () => {
      settingsManager.centerBody = SolarBody.Earth;
      expect(describeFrame().body).toMatchObject({ radiusKm: RADIUS_OF_EARTH, key: SolarBody.Earth });
    });

    it('describes another centered world where it is drawn, offset included', () => {
      settingsManager.centerBody = SolarBody.Mercury;
      vi.spyOn(scene, 'getBodyById').mockReturnValue(world(matrix));

      const { body } = describeFrame();

      expect(body).toMatchObject({ radiusKm: 2439.7, key: SolarBody.Mercury });
      expect(Array.from(body.matrix)).toEqual([...matrix.slice(0, 12), 9, 18, 27, 1]);
    });

    it('describes no body before the centered world has a place', () => {
      settingsManager.centerBody = SolarBody.Mercury;
      vi.spyOn(scene, 'getBodyById').mockReturnValue(world(null));
      expect(describeFrame().body).toBeNull();
    });
  });

  describe('setSceneryTargetHook', () => {
    it('installs the hook and resets the target', () => {
      const other = { isEnabled: vi.fn(), getSettings: vi.fn() };

      scene.setSceneryTargetHook(other);
      expect(scene.sceneryTargetHook).toBe(other);
      expect(target.reset).toHaveBeenCalledTimes(1);
    });

    it('clears the hook without a target present', () => {
      scene.sceneryTarget = null;
      scene.setSceneryTargetHook(null);
      expect(scene.sceneryTargetHook).toBeNull();
    });
  });

  describe('beginSceneryTarget_', () => {
    it('returns false and clears the HDR flag without a hook', () => {
      scene.sceneryTargetHook = null;
      scene.earth.isHdrSceneTarget = true;
      expect(scene.beginSceneryTarget_(camera())).toBe(false);
      expect(scene.earth.isHdrSceneTarget).toBe(false);
      expect(target.begin).not.toHaveBeenCalled();
    });

    it('returns false when the hook is disabled', () => {
      hook.isEnabled.mockReturnValue(false);
      expect(scene.beginSceneryTarget_(camera())).toBe(false);
      expect(target.begin).not.toHaveBeenCalled();
    });

    it.each([CameraType.PLANETARIUM, CameraType.ASTRONOMY])('returns false for camera type %s', (type) => {
      expect(scene.beginSceneryTarget_(camera(type))).toBe(false);
      expect(target.begin).not.toHaveBeenCalled();
    });

    it('returns false when a plugin owns the Earth draw', () => {
      vi.spyOn(EventBus.getInstance().methods, 'shouldSkipEarthDraw').mockReturnValue(true);
      expect(scene.beginSceneryTarget_(camera())).toBe(false);
      expect(target.begin).not.toHaveBeenCalled();
    });

    it('returns false in multi-view layouts', () => {
      vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ isMultiViewActive: () => true } as any);
      expect(scene.beginSceneryTarget_(camera())).toBe(false);
      expect(target.begin).not.toHaveBeenCalled();
    });

    it('begins with a black default clear colour and flags the Earth as HDR', () => {
      expect(scene.beginSceneryTarget_(camera())).toBe(true);
      expect(target.begin).toHaveBeenCalledWith(hook, [0, 0, 0, 1], false);
      expect(scene.earth.isHdrSceneTarget).toBe(true);
    });

    it('prefers the scene clear colour over the camera one', () => {
      scene.clearColorOverride = [1, 0, 0, 1];
      scene.beginSceneryTarget_(camera(CameraType.CURRENT, [0, 1, 0, 1]));
      expect(target.begin).toHaveBeenCalledWith(hook, [1, 0, 0, 1], false);
    });

    it('uses the camera clear colour when the scene has none', () => {
      scene.beginSceneryTarget_(camera(CameraType.CURRENT, [0, 1, 0, 1]));
      expect(target.begin).toHaveBeenCalledWith(hook, [0, 1, 0, 1], false);
    });

    it('creates the target lazily when none exists', () => {
      scene.sceneryTarget = null;
      scene.beginSceneryTarget_(camera());
      expect(scene.sceneryTarget).not.toBeNull();
    });

    it('unbinds the framebuffer and returns false when the target cannot begin', () => {
      target.begin.mockReturnValue(false);
      scene.earth.isHdrSceneTarget = false;
      expect(scene.beginSceneryTarget_(camera())).toBe(false);
      expect(scene.gl_.bindFramebuffer).toHaveBeenCalledWith(36160, null);
      expect(scene.earth.isHdrSceneTarget).toBe(false);
    });
  });

  describe('endSceneryTarget_', () => {
    const renderer = () => ({ postProcessingManager: { curBuffer: { x: 1 } } }) as any;

    it('does nothing while inactive', () => {
      const r = renderer();

      scene.isSceneryTargetActive_ = false;
      scene.endSceneryTarget_(r);
      expect(target.resolve).not.toHaveBeenCalled();
      expect(r.postProcessingManager.curBuffer).toEqual({ x: 1 });
    });

    it('resolves, deactivates and resets the buffer', () => {
      const r = renderer();

      scene.isSceneryTargetActive_ = true;
      scene.earth.isHdrSceneTarget = true;
      scene.endSceneryTarget_(r);
      expect(target.setGround).toHaveBeenCalled();
      expect(target.resolve).toHaveBeenCalledWith(hook);
      expect(scene.isSceneryTargetActive_).toBe(false);
      expect(scene.earth.isHdrSceneTarget).toBe(false);
      expect(r.postProcessingManager.curBuffer).toBeNull();
    });

    it('deactivates without resolving when the hook is gone', () => {
      scene.isSceneryTargetActive_ = true;
      scene.sceneryTargetHook = null;
      scene.endSceneryTarget_(renderer());
      expect(target.resolve).not.toHaveBeenCalled();
      expect(scene.isSceneryTargetActive_).toBe(false);
    });

    it('deactivates without resolving when the target is gone', () => {
      scene.isSceneryTargetActive_ = true;
      scene.sceneryTarget = null;
      scene.endSceneryTarget_(renderer());
      expect(scene.isSceneryTargetActive_).toBe(false);
    });
  });
});
