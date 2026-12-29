import { Camera } from '@app/engine/camera/camera';
import { type CameraArrival, CameraType } from '@app/engine/camera/camera-type';
import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { settingsManager } from '@app/settings/settings';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

describe('camera moves', () => {
  let camera: Camera;
  let gmst = 1;

  const set = (values: Record<string, unknown>) => {
    Object.assign(settingsManager, values);
    Object.assign(globalThis.settingsManager, values);
  };
  const frames = (ms: number) => {
    for (let t = 0; t < ms; t += 16) {
      vi.advanceTimersByTime(16);
      camera.update(16 as never);
    }
  };
  /** The outcome so far, or null while the promise is open. */
  const outcome = (promise: Promise<CameraArrival>) => {
    const box: { value: CameraArrival | null } = { value: null };

    promise.then((v) => {
      box.value = v;
    });

    return async () => {
      await Promise.resolve();

      return box.value;
    };
  };
  const fly = () => camera.transition.beginCenterBody(mat4.create(), [0, 0, 0], SolarBody.Earth);

  beforeEach(() => {
    vi.useFakeTimers();
    camera = new Camera();
    camera.cameraType = CameraType.FIXED_TO_EARTH;
    camera.autoRotate(false);
    camera.state.zoomLevel = 0.5;
    camera.state.zoomTarget = 0.5;
    gmst = 1;
    set({
      centerBody: SolarBody.Mars,
      minZoomDistance: 4000,
      maxZoomDistance: 400_000,
      isAutoZoomIn: false,
      isAutoZoomOut: false,
      isSmoothCameraTransitions: true,
      isCompensateForEarthRotation: true,
      isAutoRotateL: true,
      autoRotateSpeed: 0.0001,
    });
    vi.spyOn(ServiceLocator, 'getScene').mockReturnValue({ getBodyById: () => ({ RADIUS: 3000 }) } as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({
      get gmst() {
        return gmst;
      },
    } as never);
    vi.spyOn(camera, 'getDistFromEarth').mockReturnValue(1e8 as never);
    vi.spyOn(camera, 'updateSatShaderSizes').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    set({ centerBody: SolarBody.Earth });
  });

  it('ends exactly on the direction and distance, then holds them', async () => {
    camera.autoRotate(true);
    const done = outcome(camera.moveTo({ pitch: 0.3 as never, yaw: 6 as never, distance: 20_000 as never }, 1000));

    frames(500);
    expect(await done()).toBeNull();
    // The short way round: from 0 back through 2 pi, not up to 6.
    expect(camera.state.camYaw).toBeGreaterThan(6);
    frames(600);
    expect(await done()).toBe('arrived');
    frames(3000);
    expect(camera.state.camPitch).toBeCloseTo(0.3, 9);
    expect(camera.state.camYaw).toBeCloseTo(6, 9);
    expect(camera.calcDistanceBasedOnZoom()).toBeCloseTo(20_000, 3);
  });

  it('goes there at once with a duration of 0', async () => {
    const done = outcome(camera.moveTo({ yaw: 1 as never }, 0));

    expect(camera.state.camYaw).toBeCloseTo(1, 9);
    expect(await done()).toBe('arrived');
  });

  it('keeps the distance in km when the zoom limits change on the way', async () => {
    const done = outcome(camera.moveTo({ distance: 20_000 as never }, 1000));

    frames(400);
    set({ maxZoomDistance: 4_000_000 });
    frames(700);
    expect(await done()).toBe('arrived');
    expect(camera.calcDistanceBasedOnZoom()).toBeCloseTo(20_000, 3);
  });

  it.each<[string, () => void]>([
    ['the user drags', () => (camera.state.camYaw = (camera.state.camYaw + 0.01) as never)],
    ['the user zooms', () => (camera.state.zoomTarget = 0.7)],
    ['another turn starts', () => camera.camSnap(0 as never, 2 as never)],
    ['another body is chosen', () => set({ centerBody: SolarBody.Earth })],
    ['the view changes', () => (camera.cameraType = CameraType.FPS)],
    ['a flight starts', () => fly()],
    ['another move starts', () => void camera.moveTo({ yaw: 3 as never }, 1000)],
  ])('is interrupted when %s', async (_, takeOver) => {
    const done = outcome(camera.moveTo({ yaw: 1 as never, distance: 20_000 as never }, 1000));

    frames(200);
    expect(await done()).toBeNull();
    takeOver();
    if (camera.cameraType === CameraType.FPS) {
      (camera as unknown as { moves_: { update(c: Camera): void } }).moves_.update(camera);
    } else {
      frames(16);
    }
    expect(await done()).toBe('interrupted');
  });

  it('ends with the flight when it starts during one', async () => {
    fly();
    const flight = outcome(camera.whenArrived());
    const move = outcome(camera.moveTo({ yaw: 1 as never }, 1000));

    frames(2000);
    expect([await flight(), await move()]).toEqual([null, null]);
    expect(camera.state.camYaw).toBeCloseTo(1, 9);
    camera.transition.finish();
    frames(16);
    expect([await flight(), await move()]).toEqual(['arrived', 'arrived']);
  });

  it('says that a flight the user stopped was interrupted, and that nothing to wait for has arrived', async () => {
    expect(await outcome(camera.whenArrived())()).toBe('arrived');
    fly();
    const flight = outcome(camera.whenArrived());

    camera.transition.cancel();
    frames(16);
    expect(await flight()).toBe('interrupted');
  });

  it('starts a new wait for a second flight in the same frame', async () => {
    fly();
    const first = outcome(camera.whenArrived());

    fly();
    const second = outcome(camera.whenArrived());

    camera.transition.finish();
    frames(16);
    expect([await first(), await second()]).toEqual(['interrupted', 'arrived']);
  });

  it('finish() goes to the end of a flight, a move and easing', async () => {
    fly();
    const move = outcome(camera.moveTo({ yaw: 1 as never }, 1000));

    camera.finishMove();
    expect(camera.transition.isActive).toBe(false);
    expect(await move()).toBe('arrived');

    camera.camSnap(0.2 as never, 2 as never);
    camera.changeZoom(0.3);
    camera.finishMove();
    expect([camera.state.camPitch, camera.state.camYaw, camera.state.zoomLevel]).toEqual([0.2, 2, 0.3]);
  });

  it('does not stay open when no frames are drawn', async () => {
    const done = outcome(camera.moveTo({ yaw: 1 as never }, 1000));

    vi.advanceTimersByTime(20_000);
    expect(await done()).toBe('arrived');
    expect(camera.state.camYaw).toBeCloseTo(1, 9);
  });

  it('turns along with Earth, and only there', async () => {
    frames(16);
    gmst = 1.5;
    frames(16);
    expect(camera.state.camYaw).toBe(0);

    set({ centerBody: SolarBody.Earth });
    frames(16);
    const done = outcome(camera.moveTo({ yaw: 1 as never }, 1000));

    frames(300);
    gmst = 1.7;
    frames(900);
    expect(await done()).toBe('arrived');
    expect(camera.state.camYaw).toBeCloseTo(1.2, 9);
  });
});
