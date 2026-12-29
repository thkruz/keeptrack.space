import { settingsManager } from '@app/engine/core/engine-settings';
import type { Kilometers, Radians } from '@ootk/src/main';
import type { Camera } from './camera';
import { type CameraArrival, type CameraMoveTarget, CameraType } from './camera-type';

interface Wait {
  readonly promise: Promise<CameraArrival>;
  readonly resolve: (arrival: CameraArrival) => void;
  /** Transition counters when the wait began: a different number means that something else took over. */
  readonly starts: number;
  readonly cancels: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface Move extends Wait {
  readonly from: { pitch: number; yaw: number; distance: number };
  /** Yaw is relative to `from`, the short way round. */
  readonly to: { pitch: number; turn: number; distance: number };
  readonly isTurning: boolean;
  readonly isZooming: boolean;
  readonly startTime: number;
  readonly duration: number;
  readonly cameraType: CameraType;
  readonly centerBody: string;
  last: { pitch: number; yaw: number; zoomTarget: number };
}

/** No frames are drawn in a hidden tab, so a move that is this late (ms) is put at its end instead of staying open. */
const LATE = 15_000;
const SAME = 1e-9;
const TAU = 2 * Math.PI;

const shortWay = (angle: number): number => {
  const turn = ((angle % TAU) + TAU) % TAU;

  return turn > Math.PI ? turn - TAU : turn;
};

/**
 * Moves the camera to a direction and a distance and says when it is there. Unlike the easing toward `camPitchTarget`
 * and `zoomTarget`, a move takes a fixed time, ends exactly on its target, and keeps its distance in km while the zoom
 * limits change.
 */
export class CameraMoves {
  private move_: Move | null = null;
  private flight_: Wait | null = null;

  /** True in the views where a direction and a distance from the center body mean something. */
  static isPossible(camera: Camera): boolean {
    return camera.cameraType === CameraType.FIXED_TO_EARTH && !camera.walk.isOn;
  }

  start(camera: Camera, target: CameraMoveTarget, duration: number): Promise<CameraArrival> {
    this.endMove_('interrupted');
    const { state } = camera;
    const from = { pitch: state.camPitch as number, yaw: state.camYaw as number, distance: camera.calcDistanceBasedOnZoom() as number };
    const isTurning = target.pitch !== undefined || target.yaw !== undefined;
    const isZooming = target.distance !== undefined;

    if (isTurning) {
      state.isAutoPitchYawToTarget = false;
      state.camPitchSpeed = 0;
      state.camYawSpeed = 0;
      state.hasPrevSatAngles = false;
      state.camAngleSnappedOnSat = false;
      // Leaving a satellite asks for one frame that puts the old direction back.
      state.ftsRotateReset = false;
      state.ftsPitch = 0 as Radians;
      camera.autoRotate(false);
    }
    if (isZooming) {
      state.camZoomSnappedOnSat = false;
      // Easing that still runs would change the target on the next frame.
      state.zoomTarget = state.zoomLevel;
    }
    this.move_ = {
      ...this.wait_(camera, duration, () => this.lateMove_(camera)),
      from,
      to: {
        pitch: Math.max(-TAU / 4, Math.min(TAU / 4, target.pitch ?? from.pitch)),
        turn: target.yaw === undefined ? 0 : shortWay(target.yaw - from.yaw),
        distance: target.distance ?? from.distance,
      },
      isTurning,
      isZooming,
      startTime: performance.now(),
      // A flight to another body already moves the picture to wherever the camera is put.
      duration: camera.transition.isActive || !settingsManager.isSmoothCameraTransitions ? 0 : duration,
      cameraType: camera.cameraType,
      centerBody: settingsManager.centerBody,
      last: { pitch: from.pitch, yaw: from.yaw, zoomTarget: state.zoomTarget },
    };
    const { promise } = this.move_;

    if (this.move_.duration <= 0) {
      this.place_(camera, this.move_, 1);
      this.remember_(camera, this.move_);
      if (!camera.transition.isActive) {
        this.endMove_('arrived');
      }
    }

    return promise;
  }

  /** Resolves when the running move or flight ends, or at once when there is none. */
  whenArrived(camera: Camera): Promise<CameraArrival> {
    if (this.move_) {
      return this.move_.promise;
    }
    if (!camera.transition.isActive) {
      return Promise.resolve('arrived');
    }
    if (this.flight_ && this.isTakenOver_(camera, this.flight_)) {
      this.endFlight_('interrupted');
    }
    this.flight_ ??= this.wait_(camera, 0, () => this.lateFlight_(camera));

    return this.flight_.promise;
  }

  /** Put the camera at the end of whatever is moving it. */
  finish(camera: Camera): void {
    const { state } = camera;
    const move = this.move_;

    if (move && this.isInterrupted_(camera, move)) {
      this.endMove_('interrupted');
    } else if (move) {
      this.place_(camera, move, 1);
    }
    if (this.flight_ && this.isTakenOver_(camera, this.flight_)) {
      this.endFlight_('interrupted');
    }
    if (state.isAutoPitchYawToTarget) {
      state.camPitch = state.camPitchTarget;
      state.camYaw = state.camYawTarget;
    }
    state.zoomLevel = state.zoomTarget;
    camera.transition.finish();
    this.endMove_('arrived');
    this.endFlight_('arrived');
  }

  /** Every frame, after the user's input moved the camera. */
  update(camera: Camera): void {
    if (this.flight_) {
      if (this.isTakenOver_(camera, this.flight_)) {
        this.endFlight_('interrupted');
      } else if (!camera.transition.isActive) {
        this.endFlight_('arrived');
      }
    }

    const move = this.move_;

    if (!move) {
      return;
    }
    if (this.isInterrupted_(camera, move)) {
      this.endMove_('interrupted');

      return;
    }

    const part = move.duration > 0 ? Math.min((performance.now() - move.startTime) / move.duration, 1) : 1;

    this.place_(camera, move, part);
    if (part === 1 && !camera.transition.isActive) {
      this.endMove_('arrived');
    }
  }

  /** Every frame, last: the view around Earth turns with it, and the move turns along. */
  afterUpdate(camera: Camera): void {
    if (this.move_) {
      this.move_.from.yaw += shortWay(camera.state.camYaw - this.move_.last.yaw);
      this.remember_(camera, this.move_);
    }
  }

  private place_(camera: Camera, move: Move, part: number): void {
    const { state } = camera;
    const eased = part * part * (3 - 2 * part);

    if (move.isTurning) {
      state.camPitch = (move.from.pitch + (move.to.pitch - move.from.pitch) * eased) as Radians;
      state.camYaw = ((((move.from.yaw + move.to.turn * eased) % TAU) + TAU) % TAU) as Radians;
      state.camPitchTarget = state.camPitch;
      state.camYawTarget = state.camYaw;
    }
    if (move.isZooming) {
      const { minZoomDistance, maxZoomDistance } = settingsManager;
      // An even change of scale: an even change of km would be over in a moment when it ends close to the body.
      const distance = move.from.distance ** (1 - eased) * move.to.distance ** eased;
      const zoom = camera.getZoomFromDistance(Math.max(minZoomDistance, Math.min(maxZoomDistance, distance)) as Kilometers);

      state.zoomTarget = zoom;
      state.zoomLevel = state.zoomTarget;
    }
    move.last.yaw = state.camYaw;
  }

  private remember_({ state }: Camera, move: Move): void {
    move.last = { pitch: state.camPitch, yaw: state.camYaw, zoomTarget: state.zoomTarget };
  }

  private isTakenOver_({ transition }: Camera, wait: Wait): boolean {
    return transition.starts !== wait.starts || transition.cancels !== wait.cancels;
  }

  private isInterrupted_(camera: Camera, move: Move): boolean {
    const { state } = camera;

    return (
      this.isTakenOver_(camera, move) ||
      !CameraMoves.isPossible(camera) ||
      camera.cameraType !== move.cameraType ||
      settingsManager.centerBody !== move.centerBody ||
      (move.isTurning &&
        (state.isDragging || state.isAutoPitchYawToTarget || Math.abs(state.camPitch - move.last.pitch) > SAME || Math.abs(shortWay(state.camYaw - move.last.yaw)) > SAME)) ||
      (move.isZooming && Math.abs(state.zoomTarget - move.last.zoomTarget) > SAME)
    );
  }

  private wait_({ transition }: Camera, duration: number, onLate: () => void): Wait {
    let resolve!: Wait['resolve'];
    const promise = new Promise<CameraArrival>((done) => {
      resolve = done;
    });

    return { promise, resolve, starts: transition.starts, cancels: transition.cancels, timer: setTimeout(onLate, duration + LATE) };
  }

  /** A late wait ends only what it waited for, not what has replaced it. */
  private lateMove_(camera: Camera): void {
    if (this.move_ && this.isInterrupted_(camera, this.move_)) {
      this.endMove_('interrupted');
    } else {
      this.finish(camera);
    }
  }

  private lateFlight_(camera: Camera): void {
    if (this.flight_ && this.isTakenOver_(camera, this.flight_)) {
      this.endFlight_('interrupted');
    } else {
      this.finish(camera);
    }
  }

  private endMove_(arrival: CameraArrival): void {
    const move = this.move_;

    this.move_ = null;
    clearTimeout(move?.timer);
    move?.resolve(arrival);
  }

  private endFlight_(arrival: CameraArrival): void {
    const flight = this.flight_;

    this.flight_ = null;
    clearTimeout(flight?.timer);
    flight?.resolve(arrival);
  }
}
