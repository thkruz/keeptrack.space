import { Camera } from '@app/engine/camera/camera';
import { Container } from '@app/engine/core/container';
import { FocusTarget } from '@app/engine/core/focus-target';
import { Singletons } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import {
  activateCameraMode,
  type CameraModeFrame,
  type CameraModeHandler,
  type CameraMotionFrame,
  type CameraRegistration,
  CameraType,
  deactivateCameraMode,
  getActiveCameraMode,
  registerCameraInputSource,
  registerCameraMode,
} from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import type { Degrees, Milliseconds } from 'ootk';
import { vi } from 'vitest';

/** Runs the hooks the engine calls on a camera-type change and on every frame, without the rest of the frame. */
const frame = (camera: Camera, dt = 16): void => {
  const c = camera as unknown as { lastCameraType_: CameraType; getModeDelegate_(t: CameraType): { onEnter(c: Camera): void; onExit(c: Camera): void } | undefined };

  if (c.lastCameraType_ !== camera.cameraType) {
    c.getModeDelegate_(c.lastCameraType_)?.onExit(camera);
    c.getModeDelegate_(camera.cameraType)?.onEnter(camera);
    c.lastCameraType_ = camera.cameraType;
  }
  (c.getModeDelegate_(camera.cameraType) as { afterUpdate?(c: Camera, dt: Milliseconds): void } | undefined)?.afterUpdate?.(camera, dt as Milliseconds);
};

describe('Plugin API 2.0 camera modes', () => {
  let camera: Camera;
  const registrations: CameraRegistration[] = [];
  const register = (...args: Parameters<typeof registerCameraMode>): CameraRegistration => {
    const r = registerCameraMode(...args);

    registrations.push(r);

    return r;
  };

  beforeEach(() => {
    setupStandardEnvironment();
    camera = new Camera();
    Container.getInstance().registerSingleton(Singletons.MainCamera, camera);
  });

  afterEach(() => {
    registrations.splice(0).forEach((r) => r.dispose());
    ColorSchemeManager.selectedColorOverride = null;
  });

  it('activates a plugin-projected mode on entry, hands it a reused frame and writes the pose back', () => {
    const seen: CameraModeFrame[] = [];
    const handler: CameraModeHandler = {
      onActivate: vi.fn(),
      onFrame: (f) => {
        seen.push(f);
        f.panX += 10;
        f.zoom = 2;
        f.projectionMatrix[0] = 7;
      },
    };
    const activated = vi.fn();

    EventBus.getInstance().on(EventBusEvent.cameraModeActivated, activated);
    register({ name: 'test-flat', cameraType: CameraType.FLAT_MAP, overrides: { worldShift: [0, 0, 0], selectedColor: [1, 0, 0, 1] }, createHandler: () => handler });

    camera.cameraType = CameraType.FLAT_MAP;
    frame(camera);
    frame(camera);

    expect(handler.onActivate).toHaveBeenCalledTimes(1);
    expect(activated).toHaveBeenCalledWith('test-flat', CameraType.FLAT_MAP);
    expect(getActiveCameraMode()).toBe('test-flat');
    // Activation runs onFrame once so the first drawn frame has the mode's projection, then once per frame.
    expect(seen.length).toBe(3);
    expect(seen[0]).toBe(seen[2]);
    expect(camera.flatMapPanX).toBe(30);
    expect(camera.flatMapZoom).toBe(2);
    expect(camera.worldShiftOverride).toEqual([0, 0, 0]);
    expect(ColorSchemeManager.selectedColorOverride).toEqual([1, 0, 0, 1]);
    (camera as unknown as { getModeDelegate_(t: CameraType): { draw(c: Camera): void } }).getModeDelegate_(CameraType.FLAT_MAP).draw(camera);
    expect(camera.projectionMatrix[0]).toBe(7);
  });

  it('runs the host orbit declarations: clears in-view orbits on entry and rebuilds selected orbits on entry and exit', () => {
    const orbitManager = { clearInViewOrbit: vi.fn(), clearSelectOrbit: vi.fn(), setSelectOrbit: vi.fn() };

    vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue(orbitManager as never);
    const focus = FocusTarget.getInstance();

    vi.spyOn(focus, 'primaryId', 'get').mockReturnValue(5);
    vi.spyOn(focus, 'secondaryId', 'get').mockReturnValue(-1);
    register({ name: 'test-decl', cameraType: CameraType.POLAR_VIEW, clearsInViewOrbits: true, rebuildsSelectedOrbits: true, createHandler: () => ({}) });
    camera.cameraType = CameraType.POLAR_VIEW;
    frame(camera);
    expect(orbitManager.clearInViewOrbit).toHaveBeenCalledTimes(1);
    expect(orbitManager.clearSelectOrbit).toHaveBeenCalledWith(false);
    expect(orbitManager.setSelectOrbit).toHaveBeenCalledWith(5, false);
    expect(orbitManager.setSelectOrbit).toHaveBeenCalledTimes(1);
    camera.cameraType = CameraType.FIXED_TO_EARTH;
    frame(camera);
    expect(orbitManager.clearInViewOrbit).toHaveBeenCalledTimes(1);
    expect(orbitManager.setSelectOrbit).toHaveBeenCalledTimes(2);
  });

  it('touches no orbits for a mode that declares nothing', () => {
    const orbitManager = { clearInViewOrbit: vi.fn(), clearSelectOrbit: vi.fn(), setSelectOrbit: vi.fn() };

    vi.spyOn(ServiceLocator, 'getOrbitManager').mockReturnValue(orbitManager as never);
    register({ name: 'test-none', cameraType: CameraType.POLAR_VIEW, createHandler: () => ({}) });
    camera.cameraType = CameraType.POLAR_VIEW;
    frame(camera);
    camera.cameraType = CameraType.FIXED_TO_EARTH;
    frame(camera);
    expect(orbitManager.clearInViewOrbit).not.toHaveBeenCalled();
    expect(orbitManager.setSelectOrbit).not.toHaveBeenCalled();
  });

  it('clears overrides, restores the perspective projection and emits on exit', () => {
    const deactivated = vi.fn();
    const onDeactivate = vi.fn();

    EventBus.getInstance().on(EventBusEvent.cameraModeDeactivated, deactivated);
    register({ name: 'test-polar', cameraType: CameraType.POLAR_VIEW, overrides: { clearColor: [0, 0, 0, 1] }, createHandler: () => ({ onDeactivate }) });
    camera.cameraType = CameraType.POLAR_VIEW;
    frame(camera);
    expect(camera.clearColorOverride).toEqual([0, 0, 0, 1]);

    camera.cameraType = CameraType.FIXED_TO_EARTH;
    frame(camera);
    expect(onDeactivate).toHaveBeenCalledTimes(1);
    expect(deactivated).toHaveBeenCalledWith('test-polar', CameraType.POLAR_VIEW);
    expect(camera.clearColorOverride).toBeNull();
    expect(getActiveCameraMode()).toBeNull();
  });

  it('sets the dot sizes of the mode, with full strength by default, and gives the settings back on exit', () => {
    register({
      name: 'test-dots',
      cameraType: CameraType.POLAR_VIEW,
      overrides: { dotSizes: { minSize: 3, maxSize: 9, starMinSize: 0 } },
      createHandler: () => ({}),
    });
    camera.cameraType = CameraType.POLAR_VIEW;
    frame(camera);
    expect(camera.dotSizesOverride).toEqual({ minSize: 3, maxSize: 9, starMinSize: 0, opacity: 1 });

    camera.cameraType = CameraType.FIXED_TO_EARTH;
    frame(camera);
    expect(camera.dotSizesOverride).toBeNull();
  });

  it('passes on the dot opacity of the mode', () => {
    register({
      name: 'test-faint-dots',
      cameraType: CameraType.POLAR_VIEW,
      overrides: { dotSizes: { minSize: 3, maxSize: 9, starMinSize: 0, opacity: 0.4 } },
      createHandler: () => ({}),
    });
    camera.cameraType = CameraType.POLAR_VIEW;
    frame(camera);
    expect(camera.dotSizesOverride?.opacity).toBe(0.4);
  });

  it('ignores non-finite writes', () => {
    register({
      name: 'test-nan',
      cameraType: CameraType.FLAT_MAP,
      createHandler: () => ({
        onFrame: (f) => {
          f.panX = Number.NaN;
          f.lookPitch = Number.POSITIVE_INFINITY as Degrees;
        },
      }),
    });
    camera.cameraType = CameraType.FLAT_MAP;
    camera.flatMapPanX = 3;
    frame(camera);
    expect(camera.flatMapPanX).toBe(3);
    expect(Number.isFinite(camera.state.fpsPitch)).toBe(true);
  });

  it('runs an engine-projected mode only when activated by name, and switches modes within one type', () => {
    const a = vi.fn();
    const b = vi.fn();

    register({ name: 'test-planetarium-a', cameraType: CameraType.PLANETARIUM, createHandler: () => ({ onFrame: a }) });
    register({ name: 'test-planetarium-b', cameraType: CameraType.PLANETARIUM, createHandler: () => ({ onFrame: b }) });

    camera.cameraType = CameraType.PLANETARIUM;
    frame(camera);
    expect(getActiveCameraMode()).toBeNull();
    expect(a).not.toHaveBeenCalled();

    activateCameraMode('test-planetarium-a');
    frame(camera);
    expect(getActiveCameraMode()).toBe('test-planetarium-a');
    // The engine keeps projecting engine-projected types: draw leaves the perspective matrix alone
    const perspective = camera.projectionMatrix;

    (camera as unknown as { getModeDelegate_(t: CameraType): { draw(c: Camera): void } }).getModeDelegate_(CameraType.PLANETARIUM).draw(camera);
    expect(camera.projectionMatrix).toBe(perspective);
    activateCameraMode('test-planetarium-b');
    frame(camera);
    expect(getActiveCameraMode()).toBe('test-planetarium-b');
    expect(b).toHaveBeenCalled();

    deactivateCameraMode('test-planetarium-b');
    expect(camera.cameraType).toBe(CameraType.FIXED_TO_EARTH);
  });

  it('a default mode turns on by any route and respects shouldActivate', () => {
    let isAllowed = false;

    register({ name: 'test-astro', cameraType: CameraType.ASTRONOMY, isDefaultForCameraType: true, shouldActivate: () => isAllowed, createHandler: () => ({}) });
    camera.cameraType = CameraType.ASTRONOMY;
    frame(camera);
    expect(getActiveCameraMode()).toBeNull();
    isAllowed = true;
    frame(camera);
    expect(getActiveCameraMode()).toBe('test-astro');
  });

  it('dispose deactivates an active mode and frees the name and type', () => {
    const onDeactivate = vi.fn();
    const r = registerCameraMode({ name: 'test-dispose', cameraType: CameraType.FLAT_MAP, createHandler: () => ({ onDeactivate }) });

    camera.cameraType = CameraType.FLAT_MAP;
    frame(camera);
    r.dispose();
    r.dispose();
    expect(onDeactivate).toHaveBeenCalledTimes(1);
    expect(camera.cameraType).toBe(CameraType.FIXED_TO_EARTH);
    expect(Camera.prototype.hasModeDelegate.call(new Camera(), CameraType.FLAT_MAP)).toBe(false);
    // The camera that held the adapter drops it too, so the V-cycle stops offering the type
    expect(camera.hasModeDelegate(CameraType.FLAT_MAP)).toBe(false);
    register({ name: 'test-dispose', cameraType: CameraType.FLAT_MAP, createHandler: () => ({}) });
  });

  it('deactivate leaves a default mode the camera entered by a raw switch before its first frame', () => {
    register({ name: 'test-pending', cameraType: CameraType.FLAT_MAP, createHandler: () => ({}) });
    camera.cameraType = CameraType.FLAT_MAP;
    expect(getActiveCameraMode()).toBeNull();

    deactivateCameraMode('test-pending');

    expect(camera.cameraType).toBe(CameraType.FIXED_TO_EARTH);
  });

  it('routes wheel and drag to the handler', () => {
    register({
      name: 'test-input',
      cameraType: CameraType.FLAT_MAP,
      createHandler: () => ({
        onWheel: (f, delta) => {
          f.zoom *= delta > 0 ? 0.5 : 2;

          return true;
        },
        onDrag: (f) => {
          f.dragAnchorX = f.mouseX;

          return true;
        },
      }),
    });
    camera.cameraType = CameraType.FLAT_MAP;
    frame(camera);
    const delegate = (camera as unknown as { getModeDelegate_(t: CameraType): { zoomWheel(c: Camera, d: number): boolean; handleDrag(c: Camera): boolean } }).getModeDelegate_(
      CameraType.FLAT_MAP
    );

    camera.flatMapZoom = 1;
    expect(delegate.zoomWheel(camera, 1)).toBe(true);
    expect(camera.flatMapZoom).toBe(0.5);
    camera.state.mouseX = 42;
    expect(delegate.handleDrag(camera)).toBe(true);
    expect(camera.state.screenDragPoint[0]).toBe(42);
  });

  it('rejects bad registrations and unknown names', () => {
    register({ name: 'test-one', cameraType: CameraType.FLAT_MAP, createHandler: () => ({}) });
    expect(() => registerCameraMode({ name: 'test-one', cameraType: CameraType.POLAR_VIEW, createHandler: () => ({}) })).toThrow(/already registered/u);
    expect(() => registerCameraMode({ name: 'test-two', cameraType: CameraType.FLAT_MAP, createHandler: () => ({}) })).toThrow(/already has a mode/u);
    expect(() => registerCameraMode({ name: 'test-three', cameraType: CameraType.FIXED_TO_EARTH as never, createHandler: () => ({}) })).toThrow(RangeError);
    expect(() => activateCameraMode('nope')).toThrow(RangeError);
    expect(() => deactivateCameraMode('test-one', 99 as CameraType)).toThrow(RangeError);
  });

  it('runs input sources on the update loop and applies orbit bookkeeping', () => {
    const seen: CameraMotionFrame[] = [];
    const source = registerCameraInputSource({
      name: 'test-pad',
      onFrame: (m) => {
        seen.push(m);
        m.zoomTarget = 0.2;
        m.yawRate = 0.001;
      },
    });

    camera.cameraType = CameraType.FIXED_TO_EARTH;
    camera.state.zoomLevel = 0.6;
    camera.state.camZoomSnappedOnSat = true;
    camera.state.isAutoPitchYawToTarget = true;
    EventBus.getInstance().emit(EventBusEvent.updateLoop);
    EventBus.getInstance().emit(EventBusEvent.updateLoop);
    source.dispose();
    EventBus.getInstance().emit(EventBusEvent.updateLoop);

    expect(seen.length).toBe(2);
    expect(seen[0]).toBe(seen[1]);
    expect(camera.state.zoomTarget).toBe(0.2);
    expect(camera.state.isZoomIn).toBe(true);
    expect(camera.state.camZoomSnappedOnSat).toBe(false);
    expect(camera.state.isAutoPitchYawToTarget).toBe(false);
    expect(camera.state.camYawSpeed).toBe(0.001);
    expect(() => registerCameraInputSource({ name: '', onFrame: () => undefined })).toThrow(TypeError);
  });

  it('keeps the frame contract at compile time', () => {
    register({
      name: 'test-types',
      cameraType: CameraType.FLAT_MAP,
      createHandler: () => ({
        onFrame: (f) => {
          // @ts-expect-error inputs are read-only
          f.mouseX = 1;
          // @ts-expect-error the matrix is written in place, not replaced
          f.projectionMatrix = new Float32Array(16);
          f.panX = 1;
        },
      }),
    });
    registerCameraInputSource({
      name: 'test-types-src',
      onFrame: (m) => {
        // @ts-expect-error read-only
        m.zoomLevel = 1;
      },
    }).dispose();
    // @ts-expect-error orbit types are engine-only, not plugin modes
    expect(() => registerCameraMode({ name: 'test-bad-type', cameraType: CameraType.FIXED_TO_EARTH, createHandler: () => ({}) })).toThrow(RangeError);
    // @ts-expect-error a mode needs a handler factory
    expect(() => registerCameraMode({ name: 'test-no-handler', cameraType: CameraType.FPS })).toThrow(TypeError);
  });
});
