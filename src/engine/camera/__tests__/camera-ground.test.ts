import { describe, expect, it, vi } from 'vitest';
import type { Camera } from '../camera';
import { GroundWalk, groundDragScale, isGroundAt, isNearGround, moveOverGround } from '../camera-ground';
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

  it('starts at 3 km and holds on a little above that', () => {
    const walk = new GroundWalk();
    const camera = cameraAt(3.2);

    expect(walk.update(camera, 16, 600)).toBe(false);
    camera.ground!.height = 2.9;
    expect(walk.update(camera, 16, 600)).toBe(true);
    camera.ground!.height = 3.2;
    expect(walk.update(camera, 16, 600)).toBe(true);
    camera.ground!.height = 3.6;
    expect(walk.update(camera, 16, 600)).toBe(false);
  });

  it('looks around with a drag and stops with it', () => {
    const walk = new GroundWalk();
    const camera = cameraAt(1);
    const { state } = camera;

    state.isDragging = true;
    walk.update(camera, 16, 600);
    state.mouseX += 50;
    state.mouseY += 20;
    walk.update(camera, 16, 600);
    expect(state.localRotateCurrent.roll).toBeCloseTo(-0.05, 9);
    expect(state.localRotateCurrent.pitch).toBeCloseTo(1.32, 9);
    state.isDragging = false;
    walk.update(camera, 16, 600);
    expect(state.localRotateCurrent.roll).toBeCloseTo(-0.05, 9);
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
