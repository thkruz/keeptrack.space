import type { CameraModeFrame } from '@app/plugin-api/camera-modes';
import { CameraType } from '@app/engine/camera/camera-type';
import type { Degrees } from '@ootk/src/main';
import { mat4 } from 'gl-matrix';

/** A plain camera-mode frame for handler unit tests (1920x1080 viewport, cursor in the centre). */
export const makeCameraModeFrame = (over: Partial<Record<keyof CameraModeFrame, unknown>> = {}): CameraModeFrame =>
  ({
    modeName: 'test',
    cameraType: CameraType.FLAT_MAP,
    isMainCamera: true,
    dtMs: 16,
    mouseX: 960,
    mouseY: 540,
    isDragging: false,
    viewportX: 0,
    viewportY: 0,
    viewportWidth: 1920,
    viewportHeight: 1080,
    aspect: 1920 / 1080,
    cursorNdcX: 0,
    cursorNdcY: 0,
    dragAnchorX: 900,
    dragAnchorY: 500,
    panX: 0,
    panY: 0,
    zoom: 1,
    lookPitch: 0 as Degrees,
    lookYaw: 0 as Degrees,
    pitchRate: 0,
    yawRate: 0,
    projectionMatrix: mat4.create(),
    ...over,
  }) as CameraModeFrame;
