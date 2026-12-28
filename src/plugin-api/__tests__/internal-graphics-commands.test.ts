import { ServiceLocator } from '@app/engine/core/service-locator';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSwath,
  followMoon,
  getEarthSurface,
  getGraphicsApiName,
  getMainGraphics,
  getNativeGpu,
  getSwathTargetId,
  isEarthReady,
  isEarthTextureLoaded,
  isMilkyWayTextureLoaded,
  isSceneryTargetUsable,
  isSecondaryPane,
  presentMainCanvas,
  refreshSwath,
  reinitEarth,
  reinitSkybox,
  setCloudAltitudeFade,
  setEarthAtmosphere,
  setEarthAuroraHook,
  setEarthCloudLayerHook,
  setSceneryOnly,
  setSceneryTargetHook,
  setSwathParams,
  setSwathTarget,
} from '../internal-commands';
import { requireMainGl } from '../legacy-game-graphics';

const makeEarth = () => ({
  atmosphereScenery: null as unknown,
  cloudLayerHook: null as unknown,
  auroraHook: null as unknown,
  surfaceMesh: { id: 'stock' } as unknown,
  textureDay: { high: {} } as Record<string, unknown>,
  textureNight: {} as Record<string, unknown>,
  textureSpec: {} as Record<string, unknown>,
  textureBump: {} as Record<string, unknown>,
  isCloudAltitudeFade: true,
  init: vi.fn(),
});

describe('first-party graphics commands', () => {
  let earth: ReturnType<typeof makeEarth>;
  let scene: Record<string, unknown>;
  let swath: { targetId: number; setTarget: ReturnType<typeof vi.fn>; setParams: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> };
  const graphics = { tag: 'graphics' };

  beforeEach(() => {
    earth = makeEarth();
    swath = { targetId: 7, setTarget: vi.fn(), setParams: vi.fn(), refresh: vi.fn(), clear: vi.fn() };
    scene = {
      earth,
      skybox: { reload: vi.fn(), textureMilkyWay: { high: {} } },
      sceneryTarget: { isUsable: false },
      setSceneryTargetHook: vi.fn(),
      drawTimeArray: [1, 2, 3],
      swathFactory: swath,
    };
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(scene as never);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ graphics } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps raw GL unavailable to normal plugins even when WebGL2 is active', () => {
    const renderer = { gl: {}, threeHost: { isWebGpu: false } };
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(renderer as never);
    expect(getGraphicsApiName()).toBe('webgl2');
    expect(requireMainGl).toThrow(/game edition/u);
  });

  it('presents and exposes the device through the active Three.js host', () => {
    const threeHost = { present: vi.fn(), isWebGpu: true, nativeGpu: {} };
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost, graphics } as never);
    presentMainCanvas();
    expect(threeHost.present).toHaveBeenCalledOnce();
    expect(getGraphicsApiName()).toBe('webgpu');
    expect(getNativeGpu()).toBe(threeHost.nativeGpu);
  });

  it('sets the atmosphere look and rejects invalid names and heights', () => {
    const look = { kind: 'earthScattering', shellHeightKm: 105 };
    expect(setEarthAtmosphere(look)).toBe(true);
    expect(earth.atmosphereScenery).toBe(look);
    expect(() => setEarthAtmosphere({ kind: '' })).toThrow(TypeError);
    expect(() => setEarthAtmosphere({ ...look, shellHeightKm: NaN })).toThrow(TypeError);
  });

  it('earth commands return false or no-op before the scene exists', () => {
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(null as never);
    expect(isEarthReady()).toBe(false);
    expect(setEarthAtmosphere({ kind: 'earthShell' })).toBe(false);
    expect(setEarthCloudLayerHook(null)).toBe(false);
    expect(setEarthAuroraHook(null)).toBe(false);
    expect(setSceneryTargetHook(null)).toBe(false);
    expect(getEarthSurface()).toBeNull();
    expect(isSceneryTargetUsable()).toBe(true);
    expect(getSwathTargetId()).toBe(-1);
    expect(() => {
      reinitEarth();
      reinitSkybox();
      clearSwath();
      refreshSwath();
      setSwathTarget(-1, null);
      setCloudAltitudeFade(false);
    }).not.toThrow();
  });

  it('followMoon turns off the ten-minute steps and gives the place at a time', () => {
    const moon = { minimumUpdateIntervalSeconds: 600, getTeme: vi.fn((time: Date) => ({ position: { x: time.getTime(), y: 2, z: 3 } })) };

    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ moons: { Moon: moon } } as never);
    expect(followMoon()?.(5)).toEqual([5, 2, 3]);
    expect(moon.minimumUpdateIntervalSeconds).toBe(0);
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue(null as never);
    expect(followMoon()).toBeNull();
  });

  it('cloud layer and scenery hooks go to the earth and the scene', () => {
    const cloud = { isActive: () => true, draw: vi.fn() };

    expect(setEarthCloudLayerHook(cloud as never)).toBe(true);
    expect(earth.cloudLayerHook).toBe(cloud);
    const aurora = { isActive: () => true, draw: vi.fn() };

    expect(setEarthAuroraHook(aurora as never)).toBe(true);
    expect(earth.auroraHook).toBe(aurora);
    expect(setEarthAuroraHook(null)).toBe(true);
    expect(earth.auroraHook).toBeNull();
    const hdr = { enabled: true };

    expect(setSceneryTargetHook(hdr as never)).toBe(true);
    expect(scene.setSceneryTargetHook).toHaveBeenCalledWith(hdr);
    expect(isSceneryTargetUsable()).toBe(false);
  });

  it('setSceneryOnly hides and shows what lies over the scenery', () => {
    expect(setSceneryOnly(true)).toBe(true);
    expect(scene.isSceneryOnly).toBe(true);
    setSceneryOnly(false);
    expect(scene.isSceneryOnly).toBe(false);
  });

  it('setCloudAltitudeFade switches the fade of the earth', () => {
    setCloudAltitudeFade(false);
    expect(earth.isCloudAltitudeFade).toBe(false);
    setCloudAltitudeFade(true);
    expect(earth.isCloudAltitudeFade).toBe(true);
  });

  it('getEarthSurface exposes readiness and the active Three.js look', () => {
    const surface = getEarthSurface();

    expect(surface?.isReady).toBe(true);
    surface!.surfaceScenery = { kind: 'hq' };
    expect(surface?.surfaceScenery.kind).toBe('hq');
    expect(getEarthSurface()).toBe(surface);
  });

  it('graphics re-init and texture state (the frame history resets inside the scene, see scene-frame-time-history.test.ts)', () => {
    reinitEarth();
    expect(earth.init).toHaveBeenCalledTimes(1);
    reinitSkybox();
    expect((scene.skybox as { reload: ReturnType<typeof vi.fn> }).reload).toHaveBeenCalledOnce();
    expect(isEarthTextureLoaded('day', 'high')).toBe(true);
    expect(isEarthTextureLoaded('night', 'high')).toBe(false);
    expect(isMilkyWayTextureLoaded('high')).toBe(true);
    expect(isMilkyWayTextureLoaded('ultra')).toBe(false);
    expect(getMainGraphics()).toBe(graphics);
  });

  it('isSecondaryPane follows the pane that is being drawn, and is false without split view', () => {
    const manager = vi.spyOn(ServiceLocator, 'getViewportManager');

    manager.mockReturnValue({ isSecondaryRenderPass: () => true } as never);
    expect(isSecondaryPane()).toBe(true);
    manager.mockReturnValue({ isSecondaryRenderPass: () => false } as never);
    expect(isSecondaryPane()).toBe(false);
    manager.mockReturnValue(null as never);
    expect(isSecondaryPane()).toBe(false);
  });

  it('swath commands drive the scene swath factory', () => {
    expect(getSwathTargetId()).toBe(7);
    setSwathTarget(3, { a: 1 } as never);
    expect(swath.setTarget).toHaveBeenCalledWith(3, { a: 1 });
    setSwathParams({ b: 2 } as never);
    expect(swath.setParams).toHaveBeenCalledWith({ b: 2 });
    refreshSwath();
    clearSwath();
    expect(swath.refresh).toHaveBeenCalledTimes(1);
    expect(swath.clear).toHaveBeenCalledTimes(1);
  });
});
