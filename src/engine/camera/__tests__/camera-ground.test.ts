import { describe, expect, it, vi } from 'vitest';
import type { Camera } from '../camera';
import { GroundWalk, groundDragScale, isBehindBody, isGroundAt, isNearGround, moveOverGround } from '../camera-ground';
import { CameraType } from '../camera-type';

describe('camera near drawn ground', () => {
  it('leaves the camera alone when there is no ground', () => {
    expect(groundDragScale(null, 1)).toBe(1);
    expect(isNearGround(null)).toBe(false);
  });

  it('moves slower the closer the ground is', () => {
    const at = (height: number) => groundDragScale({ height, radius: 1737.4 }, 1);

    expect(at(0.002)).toBeLessThan(at(1));
    expect(at(1)).toBeLessThan(at(50));
    expect(at(0.002)).toBeGreaterThan(0);
  });
});

describe('dots behind a body', () => {
  const radius = 1737.4;
  /** A dot 380,000 km away in the x-z plane, this many degrees above the level of an eye on top of the body */
  const dotAt = (degrees: number, out: number) => {
    const angle = (degrees * Math.PI) / 180;

    return [Math.cos(angle) * 380_000, 0, out + Math.sin(angle) * 380_000];
  };

  it('hides what is below the horizon of a smooth body, and nothing above it', () => {
    const out = radius + 36; // The horizon is 11.6 degrees below the level of the eye.

    expect(isBehindBody([0, 0, out], dotAt(-12, out), { radius })).toBe(true);
    expect(isBehindBody([0, 0, out], dotAt(-11, out), { radius })).toBe(false);
    expect(isBehindBody([0, 0, out], [0, 0, -400_000], { radius })).toBe(true);
  });

  it('leaves the dot of the body, dots before it and dots on its near side', () => {
    expect(isBehindBody([0, 0, 9000], [0, 0, 0], { radius })).toBe(false);
    expect(isBehindBody([0, 0, 9000], [0, 0, 2000], { radius })).toBe(false);
    expect(isBehindBody([0, 0, 9000], [0, 0, radius], { radius })).toBe(false);
    expect(isBehindBody([0, 0, 9000], [0, 0, -radius], { radius })).toBe(true);
  });

  it('follows the hills that are drawn', () => {
    const out = radius + 1;
    const heightAt = (x: number) => (x > 0.02 && x < 0.03 ? 5 : 0); // A range 35 to 52 km away, up to 5 km high

    // The horizon is 1.9 degrees down, and the top of the range about 6 degrees up.
    expect(isBehindBody([0, 0, out], dotAt(3, out), { radius, heightAt })).toBe(true);
    expect(isBehindBody([0, 0, out], dotAt(9, out), { radius, heightAt })).toBe(false);
    expect(isBehindBody([0, 0, out], dotAt(3, out), { radius, heightAt: () => 0 })).toBe(false);
    expect(isBehindBody([0, 0, out], dotAt(-3, out), { radius, heightAt: () => 0 })).toBe(true);
  });

  it('works from a hollow lower than the radius of the body', () => {
    const out = radius - 4;

    expect(isBehindBody([0, 0, out], dotAt(5, out), { radius, heightAt: () => -5 })).toBe(false);
    expect(isBehindBody([0, 0, out], dotAt(-5, out), { radius, heightAt: () => -5 })).toBe(true);
  });
});

describe('walking over drawn ground', () => {
  const RADIUS = 1737.4;
  const cameraAt = (height: number) =>
    ({
      ground: { height, radius: RADIUS },
      cameraType: CameraType.FIXED_TO_EARTH,
      fov: 0.6,
      state: {
        camPitch: 0.5,
        camYaw: 1,
        camPitchSpeed: 1,
        camYawSpeed: 1,
        mouseX: 100,
        mouseY: 100,
        isDragging: false,
        speedModifier: 1,
        zoomLevel: 0.1,
        zoomTarget: 0.1,
        localRotateCurrent: { pitch: 1.3, roll: 0, yaw: 0 },
      },
    }) as unknown as Camera;

  it('starts at 40 km and holds on a little above that', () => {
    const walk = new GroundWalk();
    const camera = cameraAt(44);

    expect(walk.update(camera, 16, 600)).toBe(false);
    camera.ground!.height = 39;
    expect(walk.update(camera, 16, 600)).toBe(true);
    camera.ground!.height = 44;
    expect(walk.update(camera, 16, 600)).toBe(true);
    camera.ground!.height = 49;
    expect(walk.update(camera, 16, 600)).toBe(false);
  });

  it('looks where the mouse goes after a click, without a button, until it is given back', () => {
    const walk = new GroundWalk();
    const camera = cameraAt(1);
    const { roll, pitch } = camera.state.localRotateCurrent;
    const canvas = document.createElement('canvas');
    let owner: Element | null = null;
    const move = (movementX: number, movementY: number) => {
      document.dispatchEvent(Object.defineProperties(new MouseEvent('mousemove'), { movementX: { value: movementX }, movementY: { value: movementY } }));
      walk.update(camera, 16, 600);
    };

    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => owner });
    document.exitPointerLock = vi.fn(() => {
      owner = null;
    });
    canvas.requestPointerLock = vi.fn(() => {
      owner = canvas;

      return Promise.resolve();
    });
    walk.takeMouse(canvas);
    expect(canvas.requestPointerLock).not.toHaveBeenCalled();
    walk.update(camera, 16, 600);
    walk.takeMouse(canvas);
    move(40, -20);
    // Right turns to the right, up looks up.
    expect(camera.state.localRotateCurrent.roll).toBeCloseTo(roll + 0.06, 9);
    expect(camera.state.localRotateCurrent.pitch).toBeCloseTo(pitch + 0.03, 9);
    camera.ground!.height = 50;
    move(40, 0);
    expect(document.exitPointerLock).toHaveBeenCalled();
    expect(walk.hasMouse).toBe(false);
    camera.ground!.height = 1;
    move(40, 0);
    expect(camera.state.localRotateCurrent.roll).toBeCloseTo(roll + 0.06, 9);
    Reflect.deleteProperty(document, 'pointerLockElement');
  });

  it('looks the same way with a held button, and a finger drags the view', () => {
    const walk = new GroundWalk();
    const camera = cameraAt(1);
    const { state } = camera;

    state.isDragging = true;
    walk.update(camera, 16, 600);
    state.mouseX += 50;
    state.mouseY += 20;
    walk.update(camera, 16, 600);
    expect(state.localRotateCurrent.roll).toBeCloseTo(0.075, 9);
    expect(state.localRotateCurrent.pitch).toBeCloseTo(1.27, 9);
    walk.isTouch = true;
    state.mouseX += 50;
    walk.update(camera, 16, 600);
    expect(state.localRotateCurrent.roll).toBeCloseTo(0.025, 9);
    state.isDragging = false;
    walk.update(camera, 16, 600);
    expect(state.localRotateCurrent.roll).toBeCloseTo(0.025, 9);
    expect([state.camPitch, state.camYaw, state.camPitchSpeed, state.camYawSpeed]).toEqual([0.5, 1, 0, 0]);
  });

  it('goes where it looks', () => {
    const camera = cameraAt(1);

    moveOverGround(camera, RADIUS * 0.001, 0, RADIUS);
    expect(camera.state.camPitch).toBeCloseTo(0.501, 9);
    camera.state.localRotateCurrent.roll = (Math.PI / 2) as never;
    moveOverGround(camera, RADIUS * 0.001, 0, RADIUS);
    expect(camera.state.camPitch).toBeCloseTo(0.501, 9);
    expect(camera.state.camYaw).toBeCloseTo(1 + 0.001 / Math.cos(0.501), 9);
  });

  it('knows where the ground hides the sky', () => {
    const camera = { ...cameraAt(1), projectionMatrix: Array.from({ length: 16 }, (_, i) => (i === 0 ? 1.8 : 3.2)) } as unknown as Camera;

    camera.state.localRotateCurrent.pitch = (Math.PI / 2) as never;
    expect(isGroundAt(camera, 0, 0.1)).toBe(false);
    // The horizon is 0.034 below level at 1 km.
    expect(isGroundAt(camera, 0, -0.09)).toBe(false);
    expect(isGroundAt(camera, 0, -0.12)).toBe(true);
    camera.state.localRotateCurrent.pitch = 0 as never;
    expect(isGroundAt(camera, 0.9, 0.9)).toBe(true);
    camera.ground = null;
    expect(isGroundAt(camera, 0, 0)).toBe(false);
  });

  it('takes the keys only near the ground', () => {
    const walk = new GroundWalk();
    const camera = cameraAt(1);

    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    expect(walk.press('W')).toBe(false);
    walk.update(camera, 16, 600);
    expect(walk.press('W')).toBe(true);
    for (let i = 0; i < 60; i++) {
      walk.update(camera, 16, 600);
    }
    // About a second at 0.8 km/s
    expect((camera.state.camPitch - 0.5) * RADIUS).toBeGreaterThan(0.6);
    expect((camera.state.camPitch - 0.5) * RADIUS).toBeLessThan(0.8);
  });
});
