import { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vec3 } from 'gl-matrix';
import { vi } from 'vitest';

/* Branch coverage for camera helpers that run inside the per-frame update. */
describe('Camera gates W7', () => {
  let camera: Camera;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let cam: any;

  beforeEach(() => {
    setupStandardEnvironment();
    camera = new Camera();
    cam = camera;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('a frame still placed around the body a flight has left', () => {
    const held = { transition: { heldWorldShift: [100, 200, 300], heldBody: 'Earth' } } as never;
    const drawn = () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      camera.draw(null);

      return Array.from(camera.matrixWorldInverse);
    };

    it('shows a view without a flight of its own (the other pane) the same picture as before', () => {
      const scene = ServiceLocator.getScene();

      scene.setWorldShiftBase([10, 20, 30]);
      const usual = drawn();

      scene.applyWorldShiftForCamera(held);
      const moved = drawn();

      // A point on the new center body: at the origin of the usual frame, at held - base in this one.
      const [x, y, z] = vec3.transformMat4(vec3.create(), [90, 180, 270], moved as never);

      expect(x).toBeCloseTo(usual[12], 2);
      expect(y).toBeCloseTo(usual[13], 2);
      expect(z).toBeCloseTo(usual[14], 2);
      expect(moved[13]).not.toBeCloseTo(usual[13], 0);
      scene.applyWorldShiftForCamera(null);
      scene.setWorldShiftBase([0, 0, 0]);
    });
  });

  describe('resetRotation', () => {
    it('resets pan and local rotation for an orbit camera', () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      camera.state.isPanReset = false;
      camera.state.isLocalRotateReset = false;
      camera.state.ftsRotateReset = false;

      camera.resetRotation();

      expect(camera.state.isPanReset).toBe(true);
      expect(camera.state.isLocalRotateReset).toBe(true);
      expect(camera.state.ftsRotateReset).toBe(false);
    });

    it('leaves pan alone in FPS mode', () => {
      camera.cameraType = CameraType.FPS;
      camera.state.isPanReset = false;

      camera.resetRotation();

      expect(camera.state.isPanReset).toBe(false);
      expect(camera.state.isLocalRotateReset).toBe(true);
    });

    it('does not glide the FPS pose toward the origin when a pan reset was latched on the way in', () => {
      // Leaving Astronomy through the camera cycle calls resetRotation() while cameraType is still the old mode,
      // so isPanReset is already true when FPS View starts. FPS View must keep its entry pose (25000 km out).
      camera.cameraType = CameraType.FPS;
      camera.state.isPanReset = true;
      camera.state.fpsPos[0] = 0;
      camera.state.fpsPos[1] = 25000;
      camera.state.fpsPos[2] = 0;

      for (let i = 0; i < 60; i++) {
        cam.updatePan_(16);
      }

      expect(camera.state.fpsPos[1]).toBe(25000);
      expect(camera.state.isPanReset).toBe(false);
    });

    it('also requests an fts rotate reset in LVLH mode', () => {
      camera.cameraType = CameraType.FIXED_TO_SAT_LVLH;

      camera.resetRotation();

      expect(camera.state.ftsRotateReset).toBe(true);
      expect(camera.state.isPanReset).toBe(true);
    });
  });

  describe('earthHitTest', () => {
    const run = (pixel: number[]) => {
      const gl = {
        FRAMEBUFFER: 1,
        RGBA: 2,
        UNSIGNED_BYTE: 3,
        drawingBufferHeight: 100,
        bindFramebuffer: vi.fn(),
        readPixels: vi.fn(),
      };
      const buf = new Float32Array(pixel);
      const hit = Camera.earthHitTest(gl as never, 'fb' as never, buf, 10, 30);

      return { gl, hit, buf };
    };

    it('reads the flipped pixel from the picking framebuffer', () => {
      const { gl } = run([0, 0, 0, 0]);

      expect(gl.bindFramebuffer).toHaveBeenCalledWith(1, 'fb');
      expect(gl.readPixels).toHaveBeenCalledWith(10, 70, 1, 1, 2, 3, expect.any(Float32Array));
    });

    it('hits Earth when all three color channels are zero', () => {
      expect(run([0, 0, 0, 255]).hit).toBe(true);
    });

    it.each([[[1, 0, 0]], [[0, 1, 0]], [[0, 0, 1]]])('misses when a satellite id is encoded (%o)', (pixel) => {
      expect(run(pixel).hit).toBe(false);
    });
  });

  describe('zoomWheelFov_', () => {
    beforeEach(() => {
      settingsManager.fieldOfViewMax = 1;
      settingsManager.fieldOfViewMin = 0.1;
      vi.spyOn(ServiceLocator.getRenderer(), 'glInit').mockImplementation(() => undefined as never);
      vi.spyOn(ServiceLocator.getRenderer(), 'updatePMatrix').mockImplementation(() => undefined);
    });

    it.each([CameraType.PLANETARIUM, CameraType.FPS, CameraType.ASTRONOMY])('adjusts FOV and rebuilds the projection in %s', (type) => {
      camera.cameraType = type;
      camera.fov = 0.5 as never;

      cam.zoomWheelFov_(1000);

      expect(camera.fov).toBeCloseTo(0.7);
      expect(cam.fovTarget_).toBeCloseTo(0.7);
      expect(ServiceLocator.getRenderer().updatePMatrix).toHaveBeenCalledTimes(1);
      expect(ServiceLocator.getRenderer().glInit).not.toHaveBeenCalled();
    });

    it('clamps to the maximum FOV', () => {
      camera.cameraType = CameraType.FPS;
      camera.fov = 0.9 as never;

      cam.zoomWheelFov_(10000);

      expect(camera.fov).toBe(1);
    });

    it('clamps to the minimum FOV', () => {
      camera.cameraType = CameraType.FPS;
      camera.fov = 0.15 as never;

      cam.zoomWheelFov_(-10000);

      expect(camera.fov).toBe(0.1);
    });

    it('ignores the wheel in other camera types', () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      const before = camera.fov;

      cam.zoomWheelFov_(1000);

      expect(camera.fov).toBe(before);
      expect(ServiceLocator.getRenderer().updatePMatrix).not.toHaveBeenCalled();
    });
  });

  describe('exitFixedToSat', () => {
    it('does nothing outside the fixed-to-satellite modes', () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      const snap = vi.spyOn(camera, 'camSnap');

      camera.exitFixedToSat();

      expect(snap).not.toHaveBeenCalled();
      expect(camera.cameraType).toBe(CameraType.FIXED_TO_EARTH);
    });

    it.each([CameraType.FIXED_TO_SAT_LVLH, CameraType.FIXED_TO_SAT_ECI])('snaps to the current ECI direction and keeps at least the exit altitude from %s', (type) => {
      camera.cameraType = type;
      vi.spyOn(camera, 'getCamPosEarthCentered').mockReturnValue(vec3.fromValues(7000, 0, 0));
      const snap = vi.spyOn(camera, 'camSnap');

      camera.exitFixedToSat();

      expect(camera.cameraType).toBe(CameraType.FIXED_TO_EARTH);
      expect(camera.state.ftsRotateReset).toBe(true);
      expect(camera.state.hasPrevSatAngles).toBe(false);
      expect(snap).toHaveBeenCalledTimes(1);
      expect(snap.mock.calls[0][0]).toBeCloseTo(0);
      expect(snap.mock.calls[0][1]).toBeCloseTo(Math.PI / 2);
      // 7000 km is below the 21371 km floor, so the zoom target is for the floor distance
      expect(camera.state.zoomTarget).toBeCloseTo(camera.getZoomFromDistance((6371 + 15000) as never), 1);
    });

    it('keeps a larger distance as is', () => {
      camera.cameraType = CameraType.FIXED_TO_SAT_ECI;
      vi.spyOn(camera, 'getCamPosEarthCentered').mockReturnValue(vec3.fromValues(0, 0, 50000));

      camera.exitFixedToSat();

      expect(camera.state.zoomTarget).toBeCloseTo(camera.getZoomFromDistance(50000 as never), 6);
    });

    it('falls back to the last Earth-centered view when the camera sits at the origin', () => {
      camera.cameraType = CameraType.FIXED_TO_SAT_ECI;
      vi.spyOn(camera, 'getCamPosEarthCentered').mockReturnValue(vec3.fromValues(0, 0, 0));
      camera.state.earthCenteredPitch = 0.3 as never;
      camera.state.earthCenteredYaw = 0.4 as never;
      camera.state.earthCenteredLastZoom = 0.77;
      const snap = vi.spyOn(camera, 'camSnap');

      camera.exitFixedToSat();

      expect(snap).toHaveBeenCalledWith(0.3, 0.4);
      expect(camera.state.zoomTarget).toBe(0.77);
    });
  });

  describe('getCameraOrientation', () => {
    const withTarget = (target: unknown) => {
      vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue(target as never);
    };

    beforeEach(() => {
      camera.state.ftsYaw = 0 as never;
      camera.state.ftsPitch = 0 as never;
      camera.state.camYaw = 0 as never;
      camera.state.camPitch = 0 as never;
    });

    it('returns the zero vector for modes with no orientation', () => {
      camera.cameraType = CameraType.FPS;

      expect(Array.from(camera.getCameraOrientation())).toEqual([0, 0, 0]);
    });

    it('uses camYaw and camPitch in FIXED_TO_EARTH', () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      camera.state.camYaw = (Math.PI / 2) as never;
      camera.state.camPitch = 0 as never;

      const v = camera.getCameraOrientation();

      expect(v[0]).toBeCloseTo(-1);
      expect(v[1]).toBeCloseTo(0);
      expect(v[2]).toBeCloseTo(0);
    });

    it('pitches the Earth-fixed direction toward -Z', () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      camera.state.camPitch = (Math.PI / 2) as never;

      expect(camera.getCameraOrientation()[2]).toBeCloseTo(-1);
    });

    it('uses the fts angles in FIXED_TO_SAT_ECI', () => {
      camera.cameraType = CameraType.FIXED_TO_SAT_ECI;
      camera.state.ftsYaw = (Math.PI / 2) as never;

      const v = camera.getCameraOrientation();

      expect(v[0]).toBeCloseTo(-1);
      expect(v[1]).toBeCloseTo(0);
    });

    it('falls back to the Earth-referenced direction in LVLH without a target', () => {
      camera.cameraType = CameraType.FIXED_TO_SAT_LVLH;
      withTarget(null);

      const v = camera.getCameraOrientation();

      expect(v[0]).toBeCloseTo(0);
      expect(v[1]).toBeCloseTo(1);
      expect(v[2]).toBeCloseTo(0);
    });

    it('falls back to the Earth-referenced direction when the LVLH frame is degenerate', () => {
      camera.cameraType = CameraType.SATELLITE_FIRST_PERSON;
      withTarget({ position: { x: 7000, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: 0 } });

      const v = camera.getCameraOrientation();

      expect(v[1]).toBeCloseTo(1);
    });

    describe('with a valid LVLH frame', () => {
      // radial = +X, velocity = +Y, so cross-track = +Z and in-track = +Y
      const target = { position: { x: 7000, y: 0, z: 0 }, velocity: { x: 0, y: 7.5, z: 0 } };

      beforeEach(() => {
        withTarget(target);
      });

      it('LVLH looks along in-track at zero yaw and pitch', () => {
        camera.cameraType = CameraType.FIXED_TO_SAT_LVLH;

        const v = camera.getCameraOrientation();

        expect([v[0], v[1], v[2]].map((n) => Math.round(n * 1e6) / 1e6)).toEqual([0, 1, 0]);
      });

      it('LVLH yaw rotates toward cross-track', () => {
        camera.cameraType = CameraType.FIXED_TO_SAT_LVLH;
        camera.state.ftsYaw = (Math.PI / 2) as never;

        const v = camera.getCameraOrientation();

        expect(v[2]).toBeCloseTo(1);
        expect(v[1]).toBeCloseTo(0);
      });

      it('LVLH pitch rotates toward radial', () => {
        camera.cameraType = CameraType.FIXED_TO_SAT_LVLH;
        camera.state.ftsPitch = (Math.PI / 2) as never;

        const v = camera.getCameraOrientation();

        expect(v[0]).toBeCloseTo(1);
      });

      it('first person pitches away from radial (opposite sign to LVLH)', () => {
        camera.cameraType = CameraType.SATELLITE_FIRST_PERSON;
        camera.state.ftsPitch = (Math.PI / 2) as never;

        const v = camera.getCameraOrientation();

        expect(v[0]).toBeCloseTo(-1);
      });

      it('first person yaw rotates toward cross-track', () => {
        camera.cameraType = CameraType.SATELLITE_FIRST_PERSON;
        camera.state.ftsYaw = (Math.PI / 2) as never;

        expect(camera.getCameraOrientation()[2]).toBeCloseTo(1);
      });
    });
  });

  describe('lookAtLatLon', () => {
    it('switches to Earth-fixed, zooms when asked and snaps to the location', () => {
      camera.cameraType = CameraType.FPS;
      const zoom = vi.spyOn(camera, 'changeZoom').mockImplementation(() => undefined);
      const snap = vi.spyOn(camera, 'camSnap');

      camera.lookAtLatLon(45 as never, 90 as never, 0.5, new Date('2024-01-01T00:00:00Z'));

      expect(camera.cameraType).toBe(CameraType.FIXED_TO_EARTH);
      expect(zoom).toHaveBeenCalledWith(0.5);
      expect(snap).toHaveBeenCalledTimes(1);
      expect(snap.mock.calls[0][0]).toBeCloseTo(Math.PI / 4);
    });

    it('skips the zoom when none is given', () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      const zoom = vi.spyOn(camera, 'changeZoom').mockImplementation(() => undefined);

      camera.lookAtLatLon(0 as never, 0 as never, undefined, new Date('2024-01-01T00:00:00Z'));

      expect(zoom).not.toHaveBeenCalled();
      expect(camera.state.isAutoPitchYawToTarget).toBe(true);
    });
  });

  describe('lookAtPosition', () => {
    const pos = { x: 7000, y: 0, z: 0 } as never;

    it('faces the position when isFaceEarth is true', () => {
      const snap = vi.spyOn(camera, 'camSnap');

      camera.lookAtPosition(pos, true);
      camera.lookAtPosition({ x: 0, y: 0, z: 7000 } as never, true);

      expect(snap.mock.calls[0][0]).toBeCloseTo(0, 5);
      expect(snap.mock.calls[1][0]).toBeCloseTo(Math.PI / 2, 5);
    });

    it('looks at the opposite side of the Earth when isFaceEarth is false', () => {
      const snap = vi.spyOn(camera, 'camSnap');

      camera.lookAtPosition({ x: 0, y: 0, z: 7000 } as never, false);
      camera.lookAtPosition(pos, true);
      camera.lookAtPosition(pos, false);

      // north pole viewed from the far side flips the latitude sign
      expect(snap.mock.calls[0][0]).toBeCloseTo(-Math.PI / 2, 5);
      // the flipped longitude differs by half a turn from the facing one
      const diff = Math.abs(snap.mock.calls[2][1] - snap.mock.calls[1][1]);

      expect(Math.min(diff, 2 * Math.PI - diff)).toBeCloseTo(Math.PI, 5);
    });
  });

  describe('updateEarthRotationCompensation_', () => {
    beforeEach(() => {
      vi.spyOn(ServiceLocator.getTimeManager(), 'gmst', 'get').mockReturnValue(1 as never);
    });

    it('clears the previous GMST when the mode is not Earth-fixed', () => {
      camera.cameraType = CameraType.FPS;
      camera.state.hasPrevGmst = true;

      cam.updateEarthRotationCompensation_();

      expect(camera.state.hasPrevGmst).toBe(false);
    });

    it('clears the previous GMST when compensation is disabled', () => {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
      settingsManager.isCompensateForEarthRotation = false;
      camera.state.hasPrevGmst = true;

      cam.updateEarthRotationCompensation_();

      expect(camera.state.hasPrevGmst).toBe(false);
    });

    describe('when compensating', () => {
      beforeEach(() => {
        camera.cameraType = CameraType.FIXED_TO_EARTH;
        settingsManager.isCompensateForEarthRotation = true;
        camera.state.camYaw = 0 as never;
        camera.state.camYawTarget = 0 as never;
      });

      it('only records GMST on the first frame', () => {
        camera.state.hasPrevGmst = false;

        cam.updateEarthRotationCompensation_();

        expect(camera.state.hasPrevGmst).toBe(true);
        expect(camera.state.prevGmst).toBe(1);
        expect(camera.state.camYaw).toBe(0);
      });

      it('advances yaw and yaw target by the GMST change', () => {
        camera.state.hasPrevGmst = true;
        camera.state.prevGmst = 0.5 as never;
        camera.state.camAngleSnappedOnSat = false;

        cam.updateEarthRotationCompensation_();

        expect(camera.state.camYaw).toBeCloseTo(0.5);
        expect(camera.state.camYawTarget).toBeCloseTo(0.5);
        expect(camera.state.prevGmst).toBe(1);
      });

      it('leaves the yaw target alone while snapped on a satellite', () => {
        camera.state.hasPrevGmst = true;
        camera.state.prevGmst = 0.5 as never;
        camera.state.camAngleSnappedOnSat = true;

        cam.updateEarthRotationCompensation_();

        expect(camera.state.camYaw).toBeCloseTo(0.5);
        expect(camera.state.camYawTarget).toBe(0);
      });

      it('does nothing to yaw when GMST has not changed', () => {
        camera.state.hasPrevGmst = true;
        camera.state.prevGmst = 1 as never;

        cam.updateEarthRotationCompensation_();

        expect(camera.state.camYaw).toBe(0);
      });
    });
  });

  describe('updateCameraSnapMode', () => {
    it('does nothing when auto pitch/yaw is off', () => {
      camera.state.isAutoPitchYawToTarget = false;
      camera.state.camPitch = 0.1 as never;
      camera.state.camPitchTarget = 0.9 as never;

      cam.updateCameraSnapMode(16);

      expect(camera.state.camPitch).toBe(0.1);
    });

    it('jumps straight to the target at chase speed 1', () => {
      camera.state.isAutoPitchYawToTarget = true;
      cam.chaseSpeed_ = 1.0;
      camera.state.camPitch = 0 as never;
      camera.state.camPitchTarget = 0.5 as never;
      camera.state.camYaw = 0 as never;
      camera.state.camYawTarget = 1 as never;

      cam.updateCameraSnapMode(16);

      expect(camera.state.camPitch).toBe(0.5);
      expect(camera.state.camYaw).toBe(1);
    });

    it('eases toward the target at a slower chase speed', () => {
      camera.state.isAutoPitchYawToTarget = true;
      cam.chaseSpeed_ = 0.01;
      camera.state.camPitch = 0 as never;
      camera.state.camPitchTarget = 1 as never;
      camera.state.camYaw = 0 as never;
      camera.state.camYawTarget = 1 as never;

      cam.updateCameraSnapMode(10);

      expect(camera.state.camPitch).toBeCloseTo(0.1);
      expect(camera.state.camYaw).toBeCloseTo(0.1);
    });
  });

  describe('updateAstronomyLookAround_', () => {
    beforeEach(() => {
      camera.state.camPitchSpeed = 0;
      camera.state.camYawSpeed = 0;
      camera.state.fpsPitchRate = 0;
      camera.state.fpsRotateRate = 0;
      cam.fpsLastTime_ = 0;
    });

    it('clamps elevation to the upper limit', () => {
      camera.state.fpsPitch = 100 as never;

      cam.updateAstronomyLookAround_(16);

      expect(camera.state.fpsPitch).toBe(95);
    });

    it('clamps elevation to the lower limit', () => {
      camera.state.fpsPitch = -50 as never;

      cam.updateAstronomyLookAround_(16);

      expect(camera.state.fpsPitch).toBe(-10);
    });

    it('wraps azimuth above 360 and below 0', () => {
      camera.state.fpsYaw = 370 as never;
      cam.updateAstronomyLookAround_(16);
      expect(camera.state.fpsYaw).toBe(10);

      camera.state.fpsYaw = -10 as never;
      cam.updateAstronomyLookAround_(16);
      expect(camera.state.fpsYaw).toBe(350);
    });

    it('turns mouse drag speeds into pitch and yaw changes', () => {
      camera.state.fpsPitch = 10 as never;
      camera.state.fpsYaw = 100 as never;
      camera.state.camPitchSpeed = 0.1;
      camera.state.camYawSpeed = -0.1;

      cam.updateAstronomyLookAround_(10);

      expect(camera.state.fpsPitch).toBeCloseTo(-10);
      expect(camera.state.fpsYaw).toBeCloseTo(120);
    });

    it('applies numpad rates only after the first frame', () => {
      camera.state.fpsPitch = 10 as never;
      camera.state.fpsPitchRate = 1;
      camera.state.fpsRotateRate = 2;
      const now = vi.spyOn(Date, 'now');

      now.mockReturnValue(1000);
      cam.updateAstronomyLookAround_(0);
      expect(camera.state.fpsPitch).toBe(10);

      now.mockReturnValue(1010);
      cam.updateAstronomyLookAround_(0);

      expect(camera.state.fpsPitch).toBe(20);
      expect(camera.state.fpsYaw).toBe(20);
    });
  });

  describe('clampFpsRotation_', () => {
    const run = (pitch: number, rotate: number, yaw: number) => {
      camera.state.fpsPitch = pitch as never;
      camera.state.fpsRotate = rotate as never;
      camera.state.fpsYaw = yaw as never;
      cam.clampFpsRotation_();

      return [camera.state.fpsPitch, camera.state.fpsRotate, camera.state.fpsYaw];
    };

    it('leaves in-range values alone', () => {
      expect(run(45, 180, 90)).toEqual([45, 180, 90]);
    });

    it('clamps pitch to plus or minus 90', () => {
      expect(run(120, 0, 0)[0]).toBe(90);
      expect(run(-120, 0, 0)[0]).toBe(-90);
    });

    it('wraps rotate into 0 to 360', () => {
      expect(run(0, 370, 0)[1]).toBe(10);
      expect(run(0, -10, 0)[1]).toBe(350);
    });

    it('wraps yaw into 0 to 360', () => {
      expect(run(0, 0, 400)[2]).toBe(40);
      expect(run(0, 0, -30)[2]).toBe(330);
    });
  });

  describe('local rotation', () => {
    beforeEach(() => {
      settingsManager.cameraMovementSpeed = 0.5;
      const s = camera.state;

      s.screenDragPoint = [10, 20] as never;
      s.mouseX = 4;
      s.mouseY = 8;
      s.localRotateStartPosition = { pitch: 0.1, roll: 0.2, yaw: 0.3 } as never;
      s.localRotateCurrent = { pitch: 0, roll: 0, yaw: 0 } as never;
      s.localRotateTarget = { pitch: 0, roll: 0, yaw: 0 } as never;
      s.localRotateDif = { pitch: 0, roll: 0, yaw: 0 } as never;
      s.localRotateSpeed = { pitch: 1, roll: 1, yaw: 1 } as never;
      s.isLocalRotateRoll = false;
      s.isLocalRotateYaw = false;
      s.isLocalRotateReset = false;
      s.isLocalRotateOverride = false;
    });

    describe('applyLocalRotateDrag_', () => {
      it('always computes the pitch drag', () => {
        cam.applyLocalRotateDrag_();

        expect(camera.state.localRotateDif.pitch).toBe(12);
        expect(camera.state.localRotateTarget.pitch).toBeCloseTo(0.1 + 12 * -0.5);
        expect(camera.state.localRotateDif.roll).toBe(0);
        expect(camera.state.localRotateDif.yaw).toBe(0);
      });

      it('adds roll only when roll rotation is on', () => {
        camera.state.isLocalRotateRoll = true;

        cam.applyLocalRotateDrag_();

        expect(camera.state.localRotateDif.roll).toBe(6);
        expect(camera.state.localRotateTarget.roll).toBeCloseTo(0.2 + 6 * 0.5);
        expect(camera.state.localRotateDif.yaw).toBe(0);
      });

      it('adds yaw only when yaw rotation is on', () => {
        camera.state.isLocalRotateYaw = true;

        cam.applyLocalRotateDrag_();

        expect(camera.state.localRotateDif.yaw).toBe(6);
        expect(camera.state.localRotateTarget.yaw).toBeCloseTo(0.3 + 6 * 0.5);
        expect(camera.state.localRotateDif.roll).toBe(0);
      });
    });

    describe('integrateLocalRotate_', () => {
      beforeEach(() => {
        cam.localRotateMovementSpeed_ = 0.1;
        camera.state.localRotateDif = { pitch: 1, roll: 2, yaw: 3 } as never;
      });

      it('integrates only pitch when no other axis is active', () => {
        cam.integrateLocalRotate_(10);

        expect(camera.state.localRotateCurrent.pitch).toBeCloseTo(0.1);
        expect(camera.state.localRotateSpeed.pitch).toBeCloseTo(0);
        expect(camera.state.localRotateCurrent.roll).toBe(0);
        expect(camera.state.localRotateCurrent.yaw).toBe(0);
      });

      it('integrates roll when roll rotation is on', () => {
        camera.state.isLocalRotateRoll = true;

        cam.integrateLocalRotate_(10);

        expect(camera.state.localRotateCurrent.roll).toBeCloseTo(0.2);
        expect(camera.state.localRotateCurrent.yaw).toBe(0);
      });

      it('integrates yaw when yaw rotation is on, speeding up toward a positive target', () => {
        camera.state.isLocalRotateYaw = true;
        camera.state.localRotateTarget.yaw = 1 as never;

        cam.integrateLocalRotate_(10);

        expect(camera.state.localRotateCurrent.yaw).toBeCloseTo(0.3);
        expect(camera.state.localRotateSpeed.yaw).toBeCloseTo(2);
      });

      it('slows the yaw speed when the target is behind the current yaw', () => {
        camera.state.isLocalRotateOverride = true;
        camera.state.localRotateTarget.yaw = -1 as never;

        cam.integrateLocalRotate_(10);

        expect(camera.state.localRotateSpeed.yaw).toBeCloseTo(0);
      });

      it('uses the 750x modifier on every axis while resetting', () => {
        camera.state.isLocalRotateReset = true;

        cam.integrateLocalRotate_(10);

        expect(camera.state.localRotateCurrent.pitch).toBeCloseTo(75);
        expect(camera.state.localRotateCurrent.roll).toBeCloseTo(150);
        expect(camera.state.localRotateCurrent.yaw).toBeCloseTo(225);
      });
    });
  });

  describe('pan', () => {
    beforeEach(() => {
      const s = camera.state;

      cam.panMovementSpeed_ = 0.5;
      s.zoomLevel = 1;
      s.screenDragPoint = [30, 60] as never;
      s.mouseX = 0;
      s.mouseY = 0;
      Object.assign(s.panStartPosition, { x: 1, y: 2, z: 3 });
      Object.assign(s.panCurrent, { x: 0, y: 0, z: 0 });
      Object.assign(s.panTarget, { x: 0, y: 0, z: 0 });
      Object.assign(s.panDif, { x: 0, y: 0, z: 0 });
      Object.assign(s.panSpeed, { x: 0, y: 0, z: 0 });
      s.isScreenPan = false;
      s.isWorldPan = false;
      s.isPanReset = false;
    });

    describe('applyPanDrag_', () => {
      it('scales the drag down and targets x only for a plain drag', () => {
        camera.state.camPitchSpeed = 5;
        camera.state.camYawSpeed = 5;

        cam.applyPanDrag_();

        expect(camera.state.camPitchSpeed).toBe(0);
        expect(camera.state.camYawSpeed).toBe(0);
        expect(camera.state.panDif.x).toBeCloseTo(1);
        expect(camera.state.panDif.y).toBeCloseTo(2);
        expect(camera.state.panTarget.x).toBeCloseTo(1 + 0.5);
        expect(camera.state.panTarget.y).toBe(0);
        expect(camera.state.panTarget.z).toBe(0);
      });

      it('targets y for a world pan', () => {
        camera.state.isWorldPan = true;

        cam.applyPanDrag_();

        expect(camera.state.panTarget.y).toBeCloseTo(2 + 2 * 0.5);
        expect(camera.state.panTarget.z).toBe(0);
      });

      it('targets z for a screen pan', () => {
        camera.state.isScreenPan = true;

        cam.applyPanDrag_();

        expect(camera.state.panTarget.z).toBeCloseTo(3 + 2 * 0.5);
        expect(camera.state.panTarget.y).toBe(0);
      });
    });

    describe('integratePan_', () => {
      beforeEach(() => {
        Object.assign(camera.state.panDif, { x: 2, y: 4, z: 6 });
        Object.assign(camera.state.panCurrent, { x: 1, y: 0, z: 1 });
        Object.assign(camera.state.panTarget, { x: 3, y: 0, z: 5 });
        camera.state.fpsPos = [0, 0, 0] as never;
        camera.state.localRotateCurrent = { pitch: 0, roll: 0, yaw: 0 } as never;
      });

      it('moves x only for a plain pan', () => {
        cam.integratePan_(0);

        expect(camera.state.panSpeed.x).toBeCloseTo((1 - 3) * 0.5);
        expect(camera.state.panCurrent.x).toBeCloseTo(1 + 0.5 * 2);
        expect(camera.state.panCurrent.z).toBe(1);
        expect(Array.from(camera.state.fpsPos)).toEqual([0, 0, 0]);
      });

      it('a world pan drag to the right strafes right like D and a drag up moves forward like W', () => {
        camera.state.isWorldPan = true;
        camera.state.fpsYaw = 0 as never;
        camera.state.fpsPitch = 0 as never;

        cam.integratePan_(0);

        // panDif is start minus mouse: x = 2 is a drag left (strafe like A), y = 4 a drag up (forward like W).
        // At yaw 0 the world shifts +x (camera goes left) and -y (camera goes forward); pitch 0 leaves height alone
        expect(camera.state.fpsPos[0]).toBeCloseTo(1);
        expect(camera.state.fpsPos[1]).toBeCloseTo(-2);
        expect(camera.state.fpsPos[2]).toBeCloseTo(0);
        expect(camera.state.panCurrent.z).toBe(1);
      });

      it('world pan follows the FPS heading and pitch without losing the height', () => {
        camera.state.isWorldPan = true;
        camera.state.fpsPos = [10, 20, 30] as never;
        camera.state.fpsYaw = 30 as never;
        camera.state.fpsPitch = 45 as never;

        cam.integratePan_(0);

        const [sin, cos] = [0.5, Math.sqrt(3) / 2];

        expect(camera.state.fpsPos[0]).toBeCloseTo(10 - (sin * 2 - cos * 1), 4);
        expect(camera.state.fpsPos[1]).toBeCloseTo(20 - (cos * 2 + sin * 1), 4);
        expect(camera.state.fpsPos[2]).toBeCloseTo(30 + Math.SQRT1_2 * 2, 4);
      });

      it('moves z for a screen pan', () => {
        camera.state.isScreenPan = true;

        cam.integratePan_(0);

        expect(camera.state.panSpeed.z).toBeCloseTo((1 - 5) * 0.5);
        expect(camera.state.panCurrent.z).toBeCloseTo(1 - 0.5 * 6);
      });

      it('halves the step while resetting and still integrates z', () => {
        camera.state.isPanReset = true;

        cam.integratePan_(0);

        expect(camera.state.panCurrent.x).toBeCloseTo(1 + 0.5 * 0.5 * 2);
        expect(camera.state.panCurrent.z).toBeCloseTo(1 - 0.5 * 0.5 * 6);
      });

      it('damps the pan speed by the frame time', () => {
        cam.integratePan_(1);

        // speed.x = -1, then -= -1 * 1 * 0.5 * 1
        expect(camera.state.panSpeed.x).toBeCloseTo(-0.5);
      });
    });

    describe('updatePan_', () => {
      beforeEach(() => {
        vi.spyOn(cam, 'applyAutoPan_').mockImplementation(() => undefined);
        vi.spyOn(cam, 'applyPanDrag_').mockImplementation(() => undefined);
        vi.spyOn(cam, 'integratePan_').mockImplementation(() => undefined);
        vi.spyOn(cam, 'finalizePanReset_').mockImplementation(() => undefined);
      });

      it('only runs auto pan when nothing is panning', () => {
        cam.updatePan_(16);

        expect(cam.applyPanDrag_).not.toHaveBeenCalled();
        expect(cam.integratePan_).not.toHaveBeenCalled();
        expect(cam.applyAutoPan_).toHaveBeenCalledWith(16);
      });

      it.each(['isScreenPan', 'isWorldPan'])('applies the drag and integrates for %s', (flag) => {
        camera.state[flag] = true;

        cam.updatePan_(16);

        expect(cam.applyPanDrag_).toHaveBeenCalledTimes(1);
        expect(cam.integratePan_).toHaveBeenCalledWith(16);
        expect(cam.finalizePanReset_).not.toHaveBeenCalled();
      });

      it('finalizes a reset without applying a drag', () => {
        camera.state.isPanReset = true;

        cam.updatePan_(16);

        expect(cam.applyPanDrag_).not.toHaveBeenCalled();
        expect(cam.integratePan_).toHaveBeenCalledWith(16);
        expect(cam.finalizePanReset_).toHaveBeenCalledTimes(1);
      });
    });
  });
});
