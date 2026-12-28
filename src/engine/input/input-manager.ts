import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
/* eslint-disable max-classes-per-file */
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import type { Viewport } from '@app/engine/rendering/viewport';
import { Degrees, Kilometers, llaRad2eci, Milliseconds, Radians, rayEllipsoidIntersection, SpaceObjectType } from '@ootk/src/main';
import { mat4, vec4 } from 'gl-matrix';
import type { Camera } from '../camera/camera';
import { isBehindBody, isGroundAt } from '../camera/camera-ground';
import { CameraType } from '../camera/camera-type';
import { ServiceLocator } from '../core/service-locator';
import { Engine } from '../engine';
import { EventBus } from '../events/event-bus';
import {
  addContextMenuGroupLevel1,
  applyContextMenuGroupVisibility,
  isContextMenuGroupMember,
  registerContextMenuGroup,
} from '../plugins/components/context-menu/context-menu-groups';
import { ContextMenuGroupId, RmbMenuContext } from '../plugins/core/plugin-capabilities';
import type { PickBox } from '../rendering/dots-manager';
import { lineManagerInstance } from '../rendering/line-manager';
import { getDotLayer } from '../rendering/three/dots';
import { asWebGpu } from '../rendering/webgpu/webgpu-gl-context';
import { RADIUS_OF_EARTH } from '../utils/constants';
import { html } from '../utils/development/formatter';
import { errorManagerInstance } from '../utils/errorManager';
import { CpuStage, FrameProfiler } from '../utils/frame-profiler';
import { getEl, hideEl } from '../utils/get-el';
import { isThisNode } from '../utils/isThisNode';
import { wrapLon } from '../utils/transforms';
import { AsyncPickReader } from './input-manager/async-pick-reader';
import { KeyboardInput } from './input-manager/keyboard-input';
import { MouseInput } from './input-manager/mouse-input';
import { TouchInput } from './input-manager/touch-input';
import { type PickCandidate, resolvePickCandidate } from './pick-resolve';
export type LatLon = {
  lat: Degrees;
  lon: Degrees;
};

export type KeyEvent = {
  key: string;
  code?: string;
  callback: () => void;
};

type rmbMenuItem = {
  /**
   * Element ID of the main menu item
   */
  elementIdL1: string;
  /**
   * Element ID of the sub menu container. Empty string for single-action items.
   */
  elementIdL2: string;
  /**
   * The sorting order for the menus
   */
  order: number;
  /**
   * Determines if the menu item is visible when right clicking on the earth
   */
  isRmbOnEarth: boolean;
  /**
   * Determines if the menu item is visible when right clicking off the earth
   */
  isRmbOffEarth: boolean;
  /**
   * Determines if the menu item is visible when right clicking on a satellite
   */
  isRmbOnSat: boolean;
  /**
   * Fine-grained visibility predicate. Overrides the boolean flags when provided.
   */
  isVisible?: (ctx: RmbMenuContext) => boolean;
  /**
   * Shared group submenu this item lives in (members) or represents (when isGroup is true).
   */
  group?: ContextMenuGroupId;
  /**
   * True for a group's own top-level entry; its visibility follows its members.
   */
  isGroup?: boolean;
};

/** Built-in entry that moves into the "More" group when that group exists. */
const RMB_TOGGLE_TIME_ID = 'toggle-time-rmb';
const RMB_TOGGLE_TIME_GROUP: ContextMenuGroupId = 'more';
const RMB_TOGGLE_TIME_ORDER = 1000;

/** What an in-flight asynchronous hover read covers, and when it was issued. */
interface AsyncHoverPickMeta {
  /** The box the read copies (around the cursor when it was issued). */
  pickBox: PickBox;
  /** The picking pass's draw box at issue time; outside it the bytes are an older frame's. */
  drawBox: PickBox | null;
  /** InputManager.hoverFrame_ when the read was issued. */
  frame: number;
  /** Drawing-buffer size at issue time; a resize while pending makes the bytes describe other pixels. */
  bufferWidth: number;
  bufferHeight: number;
  /** The picking framebuffer read from; resizePickingFramebuffer replaces it. */
  framebuffer: WebGLFramebuffer | null;
}

export class InputManager {
  private updateHoverDelay = 0;
  private updateHoverDelayLimit = 3;
  isRmbMenuOpen = false;
  rmbMenuItems = <rmbMenuItem[]>[];

  public keyboard: KeyboardInput;
  public mouse: MouseInput;
  public touch: TouchInput;
  public isAsyncWorking = true;
  public isPickingSupported = true;
  private hasWarnedPickingDisabled_ = false;
  lastUpdateTime: number = 0;
  /** False once the pointer left the canvas; hover picking must not reuse the stale coordinates. */
  isPointerOverCanvas = true;

  // ─── On-demand GPU picking gate (WP4) ───────────────────────────────
  /** How long after the last pointer/read activity to keep rendering the picking buffer. */
  private static readonly PICK_ACTIVE_MS_ = 300;
  /** Timestamp (Date.now) of the last pointer/touch/read activity. */
  private lastPickActivityMs_ = 0;
  /** One-shot: force the picking buffer to render next frame (guard for coord reads). */
  private forcePickRender_ = false;
  private pickSkippedForPinch_ = false;

  private readonly pickOrientations_ = new WeakMap<Camera, Float32Array>();
  private readonly rotationSkipped_ = new WeakSet<Camera>();
  private readonly selectionNeedsRefresh_ = new WeakSet<Camera>();
  private selectionRequest_: { camera: Camera; x: number; y: number } | null = null;

  /** An intentional click may need one picking frame even during continuous rotation. */
  pickAfterRotation(x: number, y: number, select: (id: number) => void): boolean {
    const camera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

    if (!this.selectionNeedsRefresh_.has(camera)) {
      return false;
    }
    const request = { camera, x, y };

    this.selectionRequest_ = request;
    EventBus.getInstance().once(EventBusEvent.endOfDraw, () => {
      if (this.selectionRequest_ !== request) {
        return;
      }
      this.selectionRequest_ = null;
      if (!this.rotationSkipped_.has(camera)) {
        this.selectionNeedsRefresh_.delete(camera);
        this.requestSatIdFromCoord(x, y, select, true);
      }
    });

    return true;
  }

  private orientationChanged_(camera: Camera): boolean {
    const view = camera.matrixWorldInverse;
    const previous = this.pickOrientations_.get(camera);

    if (!previous) {
      this.pickOrientations_.set(camera, new Float32Array(view));

      return false;
    }
    // Only the view basis rotates. Translation and projection changes retain their existing picking behavior.
    // An Earth-locked view drifts by about 0.0000012 rad per frame at 60 Hz.
    // Treat subpixel basis jitter as settled so a stationary pointer can hover.
    let rotated = false;

    for (let column = 0; column < 3; column++) {
      for (let row = 0; row < 3; row++) {
        const i = column * 4 + row;

        rotated ||= Math.abs(previous[i] - view[i]) > 1e-5;
      }
    }
    previous.set(view);

    return rotated;
  }

  get isPickBufferStaleAfterPinch(): boolean {
    return this.pickSkippedForPinch_;
  }
  /** Previous frame's view-projection matrix, to detect camera motion. */
  private lastPickCamMatrix_: Float32Array | null = null;
  /**
   * The picking box the staging buffer actually holds, or null when nothing has landed
   * in it yet. Set only once a read has completed (the async one resolves a frame or
   * more after it is issued), so a decode can tell whether the bytes it is about to read
   * describe the pixel being asked about.
   */
  private pickBufferBox_: PickBox | null = null;
  /**
   * The picking pass's draw box as of the moment the buffered read was taken. Outside it
   * the framebuffer had not been rendered yet, so those bytes are an older frame's
   * leftovers no matter which box the read covered.
   */
  private pickBufferDrawBox_: PickBox | null = null;

  // ─── Asynchronous hover pick (settingsManager.isAsyncHoverPickEnabled) ───
  /** True while three.js draws and reads the dots under the pointer. */
  private isThreeHoverPickPending_ = false;
  /** Fenced pixel-pack read-back used only by the hover pick. */
  private readonly asyncHoverPick_ = new AsyncPickReader<AsyncHoverPickMeta>();
  /** Set once a fenced read failed (WAIT_FAILED or a GL error); hover picks fall back to the sync read. */
  private isAsyncHoverPickBroken_ = false;
  /** Hover results dropped in a row because the cursor had left the box they cover. */
  private asyncHoverStaleDrops_ = 0;
  /**
   * After this many stale drops in a row the next result is delivered as of its own issue
   * position (what was under the cursor when it was read, as the 100 ms-gated sync read
   * also reports), so a fast-moving cursor cannot leave the hover id stuck.
   */
  private static readonly ASYNC_HOVER_MAX_STALE_DROPS_ = 2;
  /**
   * Polls (frames) a fenced read may stay pending before it is abandoned for a synchronous
   * read. The slowest read measured took 18; a fence that never signals would otherwise
   * freeze hover for the rest of the session.
   */
  private static readonly ASYNC_HOVER_MAX_PENDING_POLLS_ = 120;
  /** Count of update() calls, used to measure how many frames a hover read takes to arrive. */
  private hoverFrame_ = 0;
  /** Delivery counters for the asynchronous hover pick (read by the perf bench and tests). */
  readonly asyncHoverPickStats = {
    started: 0,
    delivered: 0,
    dropped: 0,
    fallbacks: 0,
    /** Reads abandoned after ASYNC_HOVER_MAX_PENDING_POLLS_ polls without the fence signalling. */
    timeouts: 0,
    delayFramesTotal: 0,
    delayFramesMax: 0,
  };

  /**
   * Mark that something happened that needs a fresh picking buffer soon: a
   * pointer move / press, a touch, or a picking read. Keeps the picking buffer
   * rendering for {@link PICK_ACTIVE_MS_} so the next readback is current.
   */
  markPickActivity(): void {
    this.lastPickActivityMs_ = Date.now();
  }

  /**
   * Decides whether the GPU picking buffer needs to be (re)rendered this frame.
   * Called ONCE per frame by the renderer (it advances the camera-motion cache),
   * and the result is read by the clear/earth/dots picking draws. Returns true on
   * recent pointer/read activity, camera motion, or a forced refresh; false when
   * idle so the two full-catalog picking passes can be skipped.
   */
  isPickingRenderNeeded(camera?: Camera): boolean {
    if (!this.isPickingSupported || settingsManager.isDisableGpuPicking) {
      return false;
    }
    if (this.touch.isPinching) {
      this.pickSkippedForPinch_ = true;

      return false;
    }
    if (camera) {
      const rotated = this.orientationChanged_(camera);
      const request = this.selectionRequest_;

      if (request?.camera === camera) {
        camera.state.mouseX = request.x;
        camera.state.mouseY = request.y;
        this.rotationSkipped_.delete(camera);

        return true;
      }
      if (rotated || this.touch.isPanning) {
        this.selectionNeedsRefresh_.add(camera);
        this.rotationSkipped_.add(camera);
        if (this.asyncHoverPick_.isPending) {
          this.asyncHoverPick_.cancel(ServiceLocator.getRenderer().gl);
        }

        return false;
      }
      if (this.rotationSkipped_.delete(camera)) {
        this.lastUpdateTime = 0;

        return true;
      }
    }
    if (this.pickSkippedForPinch_ || this.forcePickRender_) {
      this.pickSkippedForPinch_ = false;
      this.forcePickRender_ = false;

      return true;
    }
    if (Date.now() - this.lastPickActivityMs_ < InputManager.PICK_ACTIVE_MS_) {
      return true;
    }

    return this.hasCameraMoved_();
  }

  /** True when the view-projection matrix changed since the previous frame. */
  private hasCameraMoved_(): boolean {
    const m = ServiceLocator.getRenderer().projectionCameraMatrix;

    if (!this.lastPickCamMatrix_) {
      this.lastPickCamMatrix_ = new Float32Array(m);

      return true;
    }
    let moved = false;

    for (let i = 0; i < 16; i++) {
      if (m[i] !== this.lastPickCamMatrix_[i]) {
        moved = true;
        break;
      }
    }
    this.lastPickCamMatrix_.set(m);

    return moved;
  }

  constructor() {
    this.keyboard = new KeyboardInput();
    this.mouse = new MouseInput(this.keyboard);
    this.touch = new TouchInput();
  }

  /*
   * *********************************************************************************************************************
   * WebGL Functions that we can't unit test for yet
   * *********************************************************************************************************************
   */
  public static clientWaitAsync(gl: WebGL2RenderingContext, sync: WebGLSync, flags: number, intervalMs: Milliseconds): Promise<string> {
    return new Promise((resolve, reject) => {
      // eslint-disable-next-line no-sync
      const res = gl.clientWaitSync(sync, flags, 0);

      if (res === gl.WAIT_FAILED) {
        reject(new Error('Async Rejected!'));

        return;
      }
      if (res === gl.TIMEOUT_EXPIRED) {
        setTimeout(() => {
          InputManager.clientWaitAsync(gl, sync, flags, intervalMs).then(resolve).catch(reject);
        }, intervalMs);

        return;
      }
      resolve('Async Resolved!');
    });
  }

  public static async getBufferSubDataAsync(
    gl: WebGL2RenderingContext,
    target: WebGL2RenderingContextBase['PIXEL_PACK_BUFFER'] | WebGLRenderingContextBase['ARRAY_BUFFER'],
    buffer: WebGLBuffer,
    srcByteOffset: number,
    outputArray: Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array | Float64Array,
    dstOffset?: number,
    length?: number
  ) {
    // eslint-disable-next-line no-sync
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);

    if (!sync) {
      throw new Error('Failed to create sync object');
    }

    gl.flush();

    await InputManager.clientWaitAsync(gl, sync, 0, <Milliseconds>10);
    // eslint-disable-next-line no-sync
    gl.deleteSync(sync);

    gl.bindBuffer(target, buffer);

    if (dstOffset && length) {
      gl.getBufferSubData(target, srcByteOffset, outputArray, dstOffset, length);
    } else if (dstOffset) {
      gl.getBufferSubData(target, srcByteOffset, outputArray, dstOffset);
    } else {
      gl.getBufferSubData(target, srcByteOffset, outputArray);
    }

    gl.bindBuffer(target, null);

    return outputArray;
  }

  public static getEarthScreenPoint(x: number, y: number, camera = ServiceLocator.getMainCamera()): Kilometers[] {
    if (typeof x === 'undefined' || typeof y === 'undefined') {
      throw new Error('x and y must be defined');
    }
    if (Number.isNaN(x) || Number.isNaN(y)) {
      throw new Error('x and y must be numbers');
    }

    if (camera.cameraType === CameraType.FLAT_MAP) {
      return InputManager.getFlatMapEarthPoint_(x, y, camera);
    }

    // Where is the camera
    const rayOrigin = camera.getForwardVector();
    // What did we click on
    const ptThru = InputManager.unProject(x, y, camera);

    /*
     * The camera matrices live in the world-shifted frame (satellite-centred modes bake -satPos into the
     * eye, so the origin is ~0 km from the satellite). The ellipsoid is Earth-centred, so undo the shift.
     */
    const shift = Scene.getInstance().worldShift;
    const originEc = [rayOrigin[0] - shift[0], rayOrigin[1] - shift[1], rayOrigin[2] - shift[2]];
    const ptEc = [ptThru[0] - shift[0], ptThru[1] - shift[1], ptThru[2] - shift[2]];

    return <Kilometers[]>(<unknown>InputManager.intersectEarthEllipsoid(originEc, ptEc));
  }

  /**
   * The flat map is a plate carree drawn orthographically (x = lon * R, y = geodetic lat * R), so there
   * is no ray to intersect: read lat/lon from the map coordinates and return that point on the ellipsoid.
   * @returns ECI position (km), or [NaN, NaN, NaN] above or below the map
   */
  private static getFlatMapEarthPoint_(x: number, y: number, camera: Camera): Kilometers[] {
    const [mapX, mapY] = InputManager.unProject(x, y, camera);
    const lat = mapY / RADIUS_OF_EARTH;

    if (!(Math.abs(lat) <= Math.PI / 2)) {
      return <Kilometers[]>[Number.NaN, Number.NaN, Number.NaN];
    }

    // The map repeats horizontally, so longitude may run past +/-180 degrees
    const lon = wrapLon(mapX / RADIUS_OF_EARTH);
    const eci = llaRad2eci({ lat: lat as Radians, lon: lon as Radians, alt: 0 as Kilometers }, ServiceLocator.getTimeManager().gmst);

    return <Kilometers[]>[eci.x, eci.y, eci.z];
  }

  /**
   * First point where the ray from `rayOrigin` through `ptThru` meets the WGS84 ellipsoid
   * (the drawn globe), in the same Earth-centred frame as the inputs. Latitude does not depend
   * on the GMST rotation about Z, so `eci2lla` of the result is the geodetic lat/lon under the cursor.
   * @param rayOrigin - Camera position, km
   * @param ptThru - Any point on the pick ray past the origin, km
   * @returns The near intersection, or [NaN, NaN, NaN] when the ray misses the Earth, the Earth is behind the origin, or the origin is inside it
   */
  static intersectEarthEllipsoid(rayOrigin: ArrayLike<number>, ptThru: ArrayLike<number>): [number, number, number] {
    // Plain doubles, not Float32 vec3: a float32 ulp at 6378 km is about 0.5 m (4e-6 deg)
    const dx = ptThru[0] - rayOrigin[0];
    const dy = ptThru[1] - rayOrigin[1];
    const dz = ptThru[2] - rayOrigin[2];
    const len = Math.hypot(dx, dy, dz);
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    const hit = len > 0 ? rayEllipsoidIntersection({ x: rayOrigin[0], y: rayOrigin[1], z: rayOrigin[2] }, dir) : null;

    // A negative near root is behind the camera (both roots negative) or the camera is inside the ellipsoid: a miss
    if (!hit || hit.near < 0) {
      return [Number.NaN, Number.NaN, Number.NaN];
    }

    return [rayOrigin[0] + dir.x * hit.near, rayOrigin[1] + dir.y * hit.near, rayOrigin[2] + dir.z * hit.near];
  }

  public static getSatIdFromCoordAlt(x: number, y: number): number | null {
    const eci = InputManager.unProject(x, y);
    const eciArray = {
      x: eci[0],
      y: eci[1],
      z: eci[2],
    };

    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    return dotsManagerInstance.getIdFromEci(eciArray, catalogManagerInstance.orbitalSats);
  }

  hidePopUps() {
    if (settingsManager.isPreventColorboxClose) {
      return;
    }
    hideEl('right-btn-menu');
    this.clearRMBSubMenu();
    this.isRmbMenuOpen = false;
  }

  clearRMBSubMenu = () => {
    this.rmbMenuItems.forEach((item) => {
      // A group member's submenu is a section inside its group's submenu, not a popup.
      if (item.elementIdL2 && !isContextMenuGroupMember(item)) {
        hideEl(item.elementIdL2);
      }
    });
  };

  static showDropdownSubMenu(rightBtnMenuDOM: HTMLElement, rightBtnDOM: HTMLElement, canvasDOM: HTMLCanvasElement, element1?: HTMLElement) {
    const isOpeningRight = rightBtnMenuDOM.offsetLeft < canvasDOM.clientWidth / 2;

    rightBtnDOM.style.display = 'block';
    rightBtnDOM.style.textAlign = 'center';
    rightBtnDOM.style.position = 'absolute';
    // Sit flush against the parent menu so a wide submenu never covers it. Without layout
    // (jsdom) the widths read 0 and the old fixed 160 px step applies.
    const parentW = rightBtnMenuDOM.offsetWidth || 160;
    const subW = rightBtnDOM.offsetWidth || 160;

    rightBtnDOM.style.left = `${isOpeningRight ? rightBtnMenuDOM.offsetLeft + parentW : rightBtnMenuDOM.offsetLeft - subW}px`;
    rightBtnDOM.style.top = element1 ? `${rightBtnMenuDOM.offsetTop + element1.offsetTop}px` : `${rightBtnMenuDOM.offsetTop}px`;
    if (rightBtnDOM.offsetTop !== 0) {
      rightBtnDOM.style.display = 'block';
    } else {
      rightBtnDOM.style.display = 'none';

      return;
    }

    // Keep a tall submenu on screen: slide it up instead of running past the canvas bottom.
    const boundsH = canvasDOM.clientHeight;
    const subH = rightBtnDOM.offsetHeight;

    if (boundsH > 0 && subH > 0 && rightBtnDOM.offsetTop + subH > boundsH) {
      rightBtnDOM.style.top = `${Math.max(0, boundsH - subH)}px`;
    }
  }

  public static unProject(x: number, y: number, camera = ServiceLocator.getMainCamera()): [number, number, number] {
    const renderer = ServiceLocator.getRenderer();
    const { gl } = renderer;

    // Viewport-local NDC so panes that only cover part of the canvas unproject correctly
    const { x: glScreenX, y: glScreenY } = camera.getViewportNdc(gl, x, y);
    const screenVec = <vec4>[glScreenX, glScreenY, -0.01, 1.0]; // gl screen coords
    const comboPMat = mat4.create();
    const invMat = mat4.create();

    mat4.mul(comboPMat, camera.projectionMatrix, camera.matrixWorldInverse);
    if (!mat4.invert(invMat, comboPMat)) {
      /*
       * The render projection is deliberately depth-degenerate: per-fragment log
       * depth writes gl_FragDepth, so the matrix maps every vertex to a constant
       * NDC z and P*V is singular (mat4.invert fails, leaving invMat identity,
       * which collapses every click ray onto the camera boresight). Rebuild the
       * depth row as z_clip = w_clip - 2 (a finite ~1 km near plane) purely for
       * ray reconstruction - it does not affect rendering.
       */
      const proj = mat4.clone(camera.projectionMatrix);

      proj[2] = proj[3];
      proj[6] = proj[7];
      proj[10] = proj[11];
      proj[14] = proj[15] - 2;
      mat4.mul(comboPMat, proj, camera.matrixWorldInverse);
      mat4.invert(invMat, comboPMat);
    }
    const worldVec = <[number, number, number, number]>(<unknown>vec4.create());

    vec4.transformMat4(worldVec, screenVec, invMat);

    return [worldVec[0] / worldVec[3], worldVec[1] / worldVec[3], worldVec[2] / worldVec[3]];
  }

  /**
   * Returns the ID of the satellite at the given screen coordinates.
   * @param x The x-coordinate of the screen position.
   * @param y The y-coordinate of the screen position.
   * @returns The ID of the satellite at the given screen coordinates.
   */
  public getSatIdFromCoord(x: number, y: number, sync = false): number {
    // With GPU picking disabled nothing ever writes the picking buffer (and its
    // per-frame clear is skipped) — skip the sync readPixels pipeline stall too.
    // three.js has no read that waits, and the picking buffer is empty while it draws the dots.
    if (!this.isPickingSupported || settingsManager.isDisableGpuPicking || this.canPickWithThree_()) {
      return -1;
    }

    // A coord read needs a fresh buffer next frame. Use the one-shot force flag,
    // NOT the 300 ms activity window: the hover system polls this ~10/s even with
    // a stationary cursor, so the window would keep picking rendering every frame
    // and erase the idle win. The one-shot means each poll refreshes picking for
    // exactly one frame (~10 picking renders/s idle vs 60), and it doubles as the
    // guard for programmatic coordinate-pick APIs.
    this.forcePickRender_ = true;
    const renderer = ServiceLocator.getRenderer();
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const { gl } = renderer;
    const pickBox = dotsManagerInstance.getPickBox(gl, x, y);

    // NOTE: gl.readPixels is a huge bottleneck but readPixelsAsync doesn't work properly on mobile.
    // readPixelsAsync swallows its own errors and flips isAsyncWorking; safe to fire-and-forget.
    // The sync path stalls the whole GL pipeline, so it is profiled per occurrence.
    const profiler = FrameProfiler.getInstance();

    profiler.beginCpu(CpuStage.pickRead);
    try {
      if (!this.readPickBox_(gl, pickBox, dotsManagerInstance, sync)) {
        return -1;
      }
    } finally {
      profiler.endCpu(CpuStage.pickRead);
    }

    /*
     * Decode against the box the buffer actually holds - on the cached-async path that is
     * the earlier read's box, offset by however far the cursor has drifted since - but
     * measure distance from where the cursor is NOW.
     */
    const bufferedBox = this.pickBufferBox_ ?? pickBox;

    return this.decodePickBox_({ ...bufferedBox, cx: pickBox.cx, cy: pickBox.cy });
  }

  /**
   * Finds the object at (x, y) for a tap or a menu and hands its id to `select`. WebGL2 answers before this returns.
   * WebGPU has no read that waits, so there the answer comes a frame or two later.
   */
  requestSatIdFromCoord(x: number, y: number, select: (id: number) => void, sync = false): void {
    const { gl } = ServiceLocator.getRenderer();
    const webGpu = asWebGpu(gl);

    if (this.canPickWithThree_()) {
      const box = ServiceLocator.getDotsManager().getPickBox(gl, x, y);

      this.pickWithThree_(box).then((isRead) => select(isRead ? this.decodePickBox_(box) : -1), this.disablePicking_.bind(this));

      return;
    }
    if (!webGpu || !this.isPickingSupported || settingsManager.isDisableGpuPicking) {
      select(this.getSatIdFromCoord(x, y, sync));

      return;
    }
    this.forcePickRender_ = true;
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const pickBox = dotsManagerInstance.getPickBox(gl, x, y);
    const drawBox = dotsManagerInstance.lastPickDrawBox;

    gl.bindFramebuffer(gl.FRAMEBUFFER, ServiceLocator.getScene().frameBuffers.gpuPicking);
    webGpu
      .readPixelsAsync(pickBox.x0, pickBox.y0, pickBox.size, pickBox.size, gl.UNSIGNED_BYTE, dotsManagerInstance.pickReadPixelBuffer)
      .then((isRead) => {
        this.pickBufferBox_ = isRead ? pickBox : null;
        this.pickBufferDrawBox_ = isRead ? drawBox : null;
        select(isRead ? this.decodePickBox_(pickBox) : -1);
      })
      .catch((error: unknown) => this.disablePicking_(error));
  }

  /** True when three.js drew the dots of the last frame. The engine's own picking buffer is empty then. */
  private canPickWithThree_(): boolean {
    return this.isPickingSupported && !settingsManager.isDisableGpuPicking && (getDotLayer()?.canPick ?? false);
  }

  /** Fills the staging buffer for a box. Decode it right after this, before another read replaces it. */
  private async pickWithThree_(box: PickBox): Promise<boolean> {
    const bytes = (await getDotLayer()?.pick(box)) ?? null;

    if (bytes) {
      ServiceLocator.getDotsManager().pickReadPixelBuffer.set(bytes);
      this.pickBufferBox_ = box;
      this.pickBufferDrawBox_ = box;
    }

    return bytes !== null;
  }

  /** Reads the dots under the pointer and sets mouseSat when the answer arrives, unless it no longer applies. */
  private startThreeHoverPick_(x: number, y: number): void {
    const { gl } = ServiceLocator.getRenderer();
    const box = ServiceLocator.getDotsManager().getPickBox(gl, x, y);
    const { drawingBufferWidth, drawingBufferHeight } = gl;

    this.isThreeHoverPickPending_ = true;
    this.pickWithThree_(box)
      .then((isRead) => {
        const isSameSize = gl.drawingBufferWidth === drawingBufferWidth && gl.drawingBufferHeight === drawingBufferHeight;

        if (!isRead || !isSameSize || !this.canDeliverHoverPick_()) {
          return;
        }
        const { state } = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();
        const { cx, cy } = ServiceLocator.getDotsManager().getPickBox(gl, state.mouseX, state.mouseY);

        if (InputManager.boxContains_(box, cx, cy)) {
          this.mouse.mouseSat = this.decodePickBox_({ ...box, cx, cy });
        } else if (cx !== box.cx || cy !== box.cy) {
          this.lastUpdateTime = 0; // The pointer left the box: read again soon.
        } else {
          this.mouse.mouseSat = -1; // The last row and column of the canvas are in no box.
        }
      })
      .catch((error: unknown) => this.disablePicking_(error))
      .finally(() => {
        this.isThreeHoverPickPending_ = false;
      });
  }

  /**
   * Reads the pick box into the staging buffer (async when possible, sync otherwise).
   * @returns false when the sync read threw and picking was disabled.
   */
  private readPickBox_(gl: WebGL2RenderingContext, pickBox: PickBox, dotsManagerInstance: ReturnType<typeof ServiceLocator.getDotsManager>, sync = false): boolean {
    gl.bindFramebuffer(gl.FRAMEBUFFER, ServiceLocator.getScene().frameBuffers.gpuPicking);
    // isDisableAsyncReadPixels must fall back to the sync read, not skip reading
    // altogether: with async still flagged as working, both branches were skipped
    // and every pick returned the stale buffer (id -1 forever).
    const isAsyncRead = !sync && !isThisNode() && this.isAsyncWorking && !settingsManager.isDisableAsyncReadPixels;

    /*
     * The bytes in the staging buffer only describe this pixel if BOTH are true:
     * the read covered it, and the picking pass had already rendered it when that
     * read was taken. Track the draw box alongside the read box - the read happens
     * before this frame's picking pass, so it always reflects an earlier draw.
     */
    const drawBoxAtRead = dotsManagerInstance.lastPickDrawBox;

    if (isAsyncRead) {
      /*
       * readPixelsAsync fills the staging buffer when its fence resolves, which is
       * always AFTER this call returns - so what is in the buffer right now belongs to
       * an earlier read. Keep the async read (no pipeline stall) for the parked-cursor
       * case, and fall back to a sync read whenever the buffered bytes cannot answer
       * for this pixel. Decoding them unconditionally is what made lone dots
       * unhoverable: over empty sky somebody else's pixel decodes to -1.
       */
      this.startAsyncPickRead_(gl, pickBox, dotsManagerInstance, drawBoxAtRead);
    }
    if (!isAsyncRead || !this.isPixelBuffered_(pickBox)) {
      try {
        gl.readPixels(pickBox.x0, pickBox.y0, pickBox.size, pickBox.size, gl.RGBA, gl.UNSIGNED_BYTE, dotsManagerInstance.pickReadPixelBuffer);
        this.pickBufferBox_ = pickBox;
        this.pickBufferDrawBox_ = drawBoxAtRead;
      } catch (e) {
        this.disablePicking_(e);

        return false;
      }
    }

    return true;
  }

  private startAsyncPickRead_(
    gl: WebGL2RenderingContext,
    pickBox: PickBox,
    dotsManagerInstance: ReturnType<typeof ServiceLocator.getDotsManager>,
    drawBoxAtRead: PickBox | null
  ): void {
    this.readPixelsAsync(pickBox.x0, pickBox.y0, pickBox.size, pickBox.size, gl.RGBA, gl.UNSIGNED_BYTE, dotsManagerInstance.pickReadPixelBuffer).then((didLand) => {
      this.pickBufferBox_ = didLand ? pickBox : null;
      this.pickBufferDrawBox_ = didLand ? drawBoxAtRead : null;
    });
  }

  /** True when a box contains a drawing-buffer pixel. */
  private static boxContains_(box: PickBox | null, px: number, py: number): boolean {
    return !!box && px >= box.x0 && px < box.x0 + box.size && py >= box.y0 && py < box.y0 + box.size;
  }

  /**
   * True when the staging buffer already holds usable bytes for this pixel: a completed
   * read that covered it, taken after a picking pass that had rendered it.
   */
  private isPixelBuffered_(pickBox: PickBox): boolean {
    return InputManager.boxContains_(this.pickBufferBox_, pickBox.cx, pickBox.cy) && InputManager.boxContains_(this.pickBufferDrawBox_, pickBox.cx, pickBox.cy);
  }

  /**
   * Decodes the picking box in the staging buffer and returns the in-catalog id nearest
   * the cursor. The box is read (and rendered) around the cursor rather than at exactly
   * one pixel so a cursor that moved between the picking draw and this read still lands
   * on its target - see DotsManager.PICKING_READ_PIXEL_BUFFER_SIZE.
   */
  private decodePickBox_(pickBox: PickBox): number {
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const buf = dotsManagerInstance.pickReadPixelBuffer;
    const { x0, y0, size, cx, cy } = pickBox;
    const found = new Map<number, number>();

    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const offset = (row * size + col) * 4;
        const id = ((buf[offset + 2] << 16) | (buf[offset + 1] << 8) | buf[offset]) - 1;

        /*
         * Async readback can leave pickReadPixelBuffer with stale or partially-written
         * values, producing decoded ids well outside the catalog. Treat any out-of-range
         * id as a miss.
         */
        if (id < 0 || id >= catalogManagerInstance.numObjects) {
          continue;
        }

        const dx = x0 + col - cx;
        const dy = y0 + row - cy;
        const distance = dx * dx + dy * dy;
        const prev = found.get(id);

        if (prev === undefined || distance < prev) {
          found.set(id, distance);
        }
      }
    }

    let candidates: PickCandidate[] = Array.from(found, ([id, pixelDistance2]) => ({ id, pixelDistance2 }));

    if (candidates.length > 0 && this.isGroundAtPixel_(cx, cy)) {
      // Ground that a plugin draws is not in the picking buffer, and hides the stars behind it.
      candidates = candidates.filter(({ id }) => catalogManagerInstance.getObject(id)?.type !== SpaceObjectType.STAR);
    }

    /*
     * Pick squares are much larger than the visible dot, so in a dense belt the id under the
     * cursor pixel is whichever square won the depth test. Resolve overlaps by dot centre.
     */
    const viewports = ServiceLocator.getViewportManager();
    const { gl } = ServiceLocator.getRenderer();
    // Each pane has its own camera, so dots must be placed as the pane under the cursor shows them.
    const pane = viewports?.isMultiViewActive() ? viewports.viewportAt(cx, gl.drawingBufferHeight - cy, gl) : null;
    const isHidden = candidates.length > 0 ? this.hiddenByCenterBody_(pane?.camera ?? ServiceLocator.getMainCamera()) : null;

    if (isHidden) {
      candidates = candidates.filter(({ id }) => !isHidden(id));
    }

    return resolvePickCandidate(candidates, { x: cx, y: cy }, (id) => this.getPickCentre_(id, pane));
  }

  /** Tells which dots are behind the center body. Of all bodies, only the Earth is in the picking buffer. Null when nothing is hidden. */
  private hiddenByCenterBody_(camera: Camera): ((id: number) => boolean) | null {
    const { centerBody } = settingsManager;
    const isGlobe = ![CameraType.FLAT_MAP, CameraType.POLAR_VIEW, CameraType.ASTRONOMY, CameraType.PLANETARIUM].includes(camera?.cameraType);

    if (!isGlobe || !centerBody || centerBody === SolarBody.Earth) {
      return null;
    }
    const scene = ServiceLocator.getScene();
    const body = scene?.getBodyById(centerBody);
    const { positionData } = ServiceLocator.getDotsManager();

    if (!body || !('RADIUS' in body) || !positionData) {
      return null;
    }
    const shift = scene.worldShift;
    const position = camera.getCamPos();
    // From the middle of the body
    const eye = [0, 1, 2].map((i) => position[i] - body.position[i] - shift[i]);
    const shape = camera.ground ?? { radius: body.RADIUS as number };
    const catalog = ServiceLocator.getCatalogManager();

    return (id) => {
      // The dots of stars are directions, not places. isGroundAtPixel_ is for those.
      if (id * 3 + 3 > positionData.length || catalog.getObject(id)?.type === SpaceObjectType.STAR) {
        return false;
      }
      const dot = [0, 1, 2].map((i) => positionData[id * 3 + i] - body.position[i]);

      return isBehindBody(eye, dot, shape);
    };
  }

  private isGroundAtPixel_(cx: number, cy: number): boolean {
    const camera = ServiceLocator.getMainCamera();

    if (!camera?.ground) {
      return false;
    }
    const { gl } = ServiceLocator.getRenderer();

    return isGroundAt(camera, (cx / gl.drawingBufferWidth) * 2 - 1, (cy / gl.drawingBufferHeight) * 2 - 1);
  }

  /** Dot centre of a catalog id in drawing-buffer pixels (y from the bottom), or null when it cannot be projected. */
  private getPickCentre_(id: number, pane: Viewport | null = null): { x: number; y: number } | null {
    if (pane) {
      ServiceLocator.setActiveRenderCamera(pane.camera);
      try {
        return this.projectPickCentre_(id, pane.rect);
      } finally {
        ServiceLocator.setActiveRenderCamera(null);
      }
    }
    const { gl } = ServiceLocator.getRenderer();

    return this.projectPickCentre_(id, { x: 0, y: 0, width: gl?.drawingBufferWidth, height: gl?.drawingBufferHeight });
  }

  private projectPickCentre_(id: number, rect: Viewport['rect']): { x: number; y: number } | null {
    // Polar and flat-map shaders reproject in the GPU; the CPU projection only matches the 3D view
    const camType = ServiceLocator.getMainCamera().cameraType;

    if (camType === CameraType.POLAR_VIEW) {
      return null;
    }

    const obj = ServiceLocator.getCatalogManager().getObject(id);

    if (!obj) {
      return null;
    }

    const screen = ServiceLocator.getRenderer().getScreenCoords(obj);

    if (screen.error || !window.innerWidth || !window.innerHeight) {
      return null;
    }

    return {
      x: rect.x + (screen.x * rect.width) / window.innerWidth,
      y: rect.y + rect.height - (screen.y * rect.height) / window.innerHeight,
    };
  }

  /**
   * Diagnostic: reads an NxN patch of the picking framebuffer centered on (x,y)
   * and returns the nearest valid satellite ID with its pixel offset.
   * Enable via settingsManager.debugMobilePicking = true.
   */
  public getSatIdFromCoordNeighborhood(x: number, y: number, patchSize = 21): { id: number; offsetX: number; offsetY: number; hitCount: number; patchData: string } {
    if (!this.isPickingSupported || settingsManager.isDisableGpuPicking) {
      return { id: -1, offsetX: 0, offsetY: 0, hitCount: 0, patchData: '(picking disabled)' };
    }
    const renderer = ServiceLocator.getRenderer();
    const { gl } = renderer;

    const half = Math.floor(patchSize / 2);
    const startX = Math.max(0, Math.floor(x) - half);
    const startY = Math.max(0, gl.drawingBufferHeight - Math.floor(y) - half);
    const clampedW = Math.min(patchSize, gl.drawingBufferWidth - startX);
    const clampedH = Math.min(patchSize, gl.drawingBufferHeight - startY);
    const buf = new Uint8Array(4 * clampedW * clampedH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, ServiceLocator.getScene().frameBuffers.gpuPicking);
    try {
      gl.readPixels(startX, startY, clampedW, clampedH, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    } catch (e) {
      this.disablePicking_(e);

      return { id: -1, offsetX: 0, offsetY: 0, hitCount: 0, patchData: '(picking disabled)' };
    }

    return InputManager.findClosestPatchHit_(buf, clampedW, clampedH, half);
  }

  private static findClosestPatchHit_(
    buf: Uint8Array,
    clampedW: number,
    clampedH: number,
    half: number
  ): { id: number; offsetX: number; offsetY: number; hitCount: number; patchData: string } {
    let closestId = -1;
    let closestDist = Infinity;
    let closestOffX = 0;
    let closestOffY = 0;
    const hits: string[] = [];

    for (let row = 0; row < clampedH; row++) {
      for (let col = 0; col < clampedW; col++) {
        const idx = (row * clampedW + col) * 4;
        const id = ((buf[idx + 2] << 16) | (buf[idx + 1] << 8) | buf[idx]) - 1;

        if (id >= 0) {
          const offX = col - half;
          // readPixels row 0 is bottom, so flip Y offset
          const offY = -(row - half);
          const dist = Math.sqrt(offX * offX + offY * offY);

          if (hits.length < 20) {
            hits.push(`id=${id} @(${offX},${offY}) d=${dist.toFixed(1)}`);
          }
          if (dist < closestDist) {
            closestDist = dist;
            closestId = id;
            closestOffX = offX;
            closestOffY = offY;
          }
        }
      }
    }

    return {
      id: closestId,
      offsetX: closestOffX,
      offsetY: closestOffY,
      hitCount: hits.length,
      patchData: hits.length > 0 ? hits.join('\n') : '(no valid IDs in patch)',
    };
  }

  private disablePicking_(e: unknown): void {
    this.isPickingSupported = false;
    this.isAsyncWorking = false;
    if (!this.hasWarnedPickingDisabled_) {
      this.hasWarnedPickingDisabled_ = true;
      const msg = e instanceof Error ? e.message : String(e);

      errorManagerInstance.warn(t7e('errorMsgs.Rendering.hoverPickDisabled').replace('{error}', msg));
    }
  }

  private buildRmbMenu_(rmbWrapperDom: HTMLElement): void {
    rmbWrapperDom.insertAdjacentHTML(
      'beforeend',
      html`
      <div id="right-btn-menu" class="right-btn-menu">
        <ul id="right-btn-menu-ul" class='dropdown-contents'></ul>
      </div>
      `
    );
    // Append any other menus before putting the reset/clear options
    EventBus.getInstance().emit(EventBusEvent.rightBtnMenuAdd);

    // Now add the reset/clear options
    const menuUl = getEl('right-btn-menu-ul', true);

    if (menuUl) {
      menuUl.insertAdjacentHTML(
        'beforeend',
        html`
          <li id="toggle-time-rmb"><a href="#">${t7e('rightClickMenu.pauseClock')}</a></li>
          <li id="reset-camera-rmb"><a href="#">${t7e('rightClickMenu.resetCamera')}</a></li>
          ${settingsManager.isDisableClearLinesRmb ? '' : html`<li id="clear-lines-rmb"><a href="#">${t7e('rightClickMenu.clearLines')}</a></li>`}
          <li id="clear-screen-rmb"><a href="#">${t7e('rightClickMenu.clearScreen')}</a></li>
          `
      );

      this.groupToggleTimeItem_();

      // sort getEl('rmb-wrapper').children by order in rmbMenuItems
      const rmbWrapper = getEl('right-btn-menu-ul', true);

      if (rmbWrapper) {
        const rmbWrapperChildren = rmbWrapper.children;
        const rmbWrapperChildrenArray = Array.from(rmbWrapperChildren);

        rmbWrapperChildrenArray.sort((a, b) => {
          const aOrder = this.rmbMenuItems.find((item) => item.elementIdL1 === a.id)?.order || 9999;
          const bOrder = this.rmbMenuItems.find((item) => item.elementIdL1 === b.id)?.order || 9999;

          return aOrder - bOrder;
        });
        rmbWrapper.innerHTML = '';
        rmbWrapperChildrenArray.forEach((child) => {
          rmbWrapper.appendChild(child);
        });
      }
    }
  }

  public init(): void {
    const rmbWrapperDom = getEl('rmb-wrapper');

    if (rmbWrapperDom) {
      this.buildRmbMenu_(rmbWrapperDom);
    }

    const canvasDOM = <HTMLCanvasElement>getEl('keeptrack-canvas');

    // Needed?
    if (settingsManager.disableWindowTouchMove) {
      window.addEventListener(
        'touchmove',
        (event) => {
          event.preventDefault();
        },
        { passive: false }
      );
    }

    if (settingsManager.disableNormalEvents || settingsManager.disableDefaultContextMenu) {
      window.oncontextmenu = (event) => {
        event.preventDefault();
        event.stopPropagation();

        return false;
      };
    }

    if (settingsManager.startWithFocus) {
      canvasDOM.tabIndex = 0;
      canvasDOM.focus();
    }

    if (settingsManager.isDisableAsyncReadPixels) {
      this.isAsyncWorking = false;
    }

    canvasDOM?.addEventListener('webglcontextlost', () => this.onContextLost_());

    this.mouse.init(canvasDOM);
    this.touch.init(canvasDOM);
    this.keyboard.init();

    EventBus.getInstance().on(EventBusEvent.highPerformanceRender, (dt: Milliseconds) => {
      this.update(dt);
    });
  }

  /**
   * Moves the built-in Pause Clock entry into the "More" group when a plugin created that group,
   * keeping the top level for the frequent actions. Without the group it stays at the top level.
   */
  private groupToggleTimeItem_(): void {
    if (!this.rmbMenuItems.some((item) => item.isGroup && item.group === RMB_TOGGLE_TIME_GROUP)) {
      return;
    }

    const toggleTimeEl = getEl(RMB_TOGGLE_TIME_ID, true);

    if (!toggleTimeEl) {
      return;
    }

    addContextMenuGroupLevel1(RMB_TOGGLE_TIME_GROUP, RMB_TOGGLE_TIME_ID, RMB_TOGGLE_TIME_ORDER, toggleTimeEl, false);
    this.rmbMenuItems.push({
      elementIdL1: RMB_TOGGLE_TIME_ID,
      elementIdL2: '',
      order: RMB_TOGGLE_TIME_ORDER,
      isRmbOnEarth: true,
      isRmbOffEarth: true,
      isRmbOnSat: true,
      isVisible: () => true,
      group: RMB_TOGGLE_TIME_GROUP,
    });
    registerContextMenuGroup(this.rmbMenuItems, RMB_TOGGLE_TIME_GROUP);
  }

  /**
   * Builds the context object describing what was right-clicked. Shared with
   * every menu item's visibility predicate and the rightBtnMenuOpen event.
   */
  buildRmbContext(clickedSatId: number = -1): RmbMenuContext {
    const latLon = this.mouse.latLon;
    const isEarth = latLon !== undefined && !Number.isNaN(latLon.lat) && !Number.isNaN(latLon.lon);
    const target = clickedSatId !== -1 ? (ServiceLocator.getCatalogManager().getObject(clickedSatId) ?? null) : null;
    const hasPrimarySelection = FocusTarget.getInstance().primaryId !== -1;

    return {
      surface: isEarth ? 'earth' : 'space',
      targetId: target ? clickedSatId : -1,
      target,
      hasPrimarySelection,
    };
  }

  /**
   * Legacy flag-based visibility: earth/space flags, plus the on-satellite flag
   * whenever an object was clicked regardless of surface.
   */
  private static isItemVisibleLegacy_(item: rmbMenuItem, ctx: RmbMenuContext): boolean {
    if (item.isRmbOnSat && ctx.target) {
      return true;
    }

    return ctx.surface === 'earth' ? item.isRmbOnEarth : item.isRmbOffEarth;
  }

  /**
   * Opens the right-click menu.
   *
   * @param clickedSatId object under the cursor (-1 for none)
   * @param canvasPoint canvas-relative click point. When omitted the input camera's last known
   * mouse position is used.
   */
  public openRmbMenu(clickedSatId: number = -1, canvasPoint?: { x: number; y: number }) {
    if (!settingsManager.isAllowRightClick) {
      return;
    }

    this.isRmbMenuOpen = true;

    const canvasDOM = getEl('keeptrack-canvas');
    const rightBtnMenuDOM = getEl('right-btn-menu');
    const satHoverBoxDOM = getEl('sat-hoverbox');

    if (!canvasDOM || !rightBtnMenuDOM || !satHoverBoxDOM) {
      return;
    }

    const ctx = this.buildRmbContext(clickedSatId);

    this.updateRmbItemVisibility_(ctx);

    rightBtnMenuDOM.style.display = 'block';
    satHoverBoxDOM.style.display = 'none';

    EventBus.getInstance().emit(EventBusEvent.rightBtnMenuOpen, ctx);

    const { x: clickX, y: clickY } = this.resolveRmbClickPoint_(canvasPoint);

    this.positionRmbMenu_(rightBtnMenuDOM, canvasDOM, clickX, clickY);
  }

  private updateRmbItemVisibility_(ctx: ReturnType<InputManager['buildRmbContext']>): void {
    this.rmbMenuItems.forEach((item) => {
      hideEl(item.elementIdL1);
    });

    hideEl('clear-lines-rmb');

    const isItemVisible = (item: rmbMenuItem) => (item.isVisible ? item.isVisible(ctx) : InputManager.isItemVisibleLegacy_(item, ctx));

    if (lineManagerInstance.lines.length > 0) {
      const clearLinesEl = getEl('clear-lines-rmb', true);

      if (clearLinesEl) {
        clearLinesEl.style.display = 'block';
      }
    }

    this.rmbMenuItems
      .filter((item) => !item.group)
      .filter(isItemVisible)
      .forEach((item) => {
        const dom = getEl(item.elementIdL1);

        if (dom) {
          dom.style.display = 'block';
        }
      });

    applyContextMenuGroupVisibility(this.rmbMenuItems, isItemVisible);
  }

  private resolveRmbClickPoint_(canvasPoint?: { x: number; y: number }): { x: number; y: number } {
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();
    const clickX = canvasPoint?.x ?? inputCamera.state.mouseX;
    const clickY = canvasPoint?.y ?? inputCamera.state.mouseY;

    return { x: clickX, y: clickY };
  }

  /**
   * Places the (already visible) right-click menu at the click point, flipping it left/up when it
   * would overflow the canvas, clamping it inside the canvas, and pushing it clear of any open
   * left-docked side menu.
   *
   * The menu is measured only after it is displayed and populated: a display:none element reports
   * a 0x0 size, which is what made the old fixed-offset math unreliable.
   */
  private positionRmbMenu_(menuEl: HTMLElement, canvasEl: HTMLElement, clickX: number, clickY: number): void {
    const numMenuItems = this.countVisibleRmbItems_();

    menuEl.style.textAlign = 'center';
    menuEl.style.position = 'absolute';

    const x = Number.isFinite(clickX) ? clickX : 0;
    const y = Number.isFinite(clickY) ? clickY : 0;

    // Provisional placement so the measured rect reflects the real offset parent.
    menuEl.style.left = `${x}px`;
    menuEl.style.top = `${y}px`;

    const menuRect = menuEl.getBoundingClientRect();
    // Fallbacks match the sizes in style.css for environments without layout (jsdom).
    const { menuW, menuH } = InputManager.measureRmbMenu_(menuEl, menuRect, numMenuItems);
    const boundsW = canvasEl.clientWidth || window.innerWidth;
    const boundsH = canvasEl.clientHeight || window.innerHeight;

    let left = InputManager.flipAndClamp_(x, menuW, boundsW);
    const top = InputManager.flipAndClamp_(y, menuH, boundsH);

    // Client-space origin of the menu's offset parent, derived from the provisional placement.
    const originX = menuRect.width > 0 ? menuRect.left - x : 0;
    const originY = menuRect.height > 0 ? menuRect.top - y : 0;
    const sideMenuRight = InputManager.getOpenSideMenuRightEdge_(originY + top, originY + top + menuH);

    if (sideMenuRight !== null && originX + left < sideMenuRight) {
      left = Math.min(sideMenuRight - originX, Math.max(0, boundsW - menuW));
    }

    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
  }

  private static measureRmbMenu_(menuEl: HTMLElement, menuRect: DOMRect, numMenuItems: number): { menuW: number; menuH: number } {
    return {
      menuW: menuRect.width || menuEl.offsetWidth || 180,
      menuH: menuRect.height || menuEl.offsetHeight || numMenuItems * 25,
    };
  }

  private countVisibleRmbItems_(): number {
    const menuUl = getEl('right-btn-menu-ul', true);

    return menuUl ? Array.from(menuUl.children).filter((child) => (<HTMLElement>child).style.display !== 'none').length : this.rmbMenuItems.length;
  }

  /** Flips the menu to the near side of the point when it would overflow, then clamps it inside the bounds. */
  private static flipAndClamp_(pos: number, size: number, bound: number): number {
    const flipped = pos + size > bound ? pos - size : pos;

    return Math.max(0, Math.min(flipped, bound - size));
  }

  /**
   * Right edge (client px) of the widest open left-docked side menu that vertically overlaps the
   * given client-space band, or null when none does.
   */
  private static getOpenSideMenuRightEdge_(bandTop: number, bandBottom: number): number | null {
    let rightEdge: number | null = null;

    document.querySelectorAll<HTMLElement>('.side-menu-parent').forEach((sideMenu) => {
      if (sideMenu.style.display === 'none') {
        return;
      }

      const rect = sideMenu.getBoundingClientRect();

      // Only left-docked menus (starting in the left half of the window) push the context menu right.
      if (rect.width <= 0 || rect.height <= 0 || rect.left > window.innerWidth / 2) {
        return;
      }
      if (rect.bottom <= bandTop || rect.top >= bandBottom) {
        return;
      }

      rightEdge = Math.max(rightEdge ?? -Infinity, rect.right);
    });

    return rightEdge;
  }

  /* istanbul ignore next */
  /** @returns true when the readback actually landed in `dstBuffer`. */
  public async readPixelsAsync(x: number, y: number, w: number, h: number, format: number, type: number, dstBuffer: Uint8Array): Promise<boolean> {
    const gl = ServiceLocator.getRenderer().gl;

    try {
      const buf = gl.createBuffer();

      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, dstBuffer.byteLength, gl.STREAM_READ);
      gl.readPixels(x, y, w, h, format, type, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

      await InputManager.getBufferSubDataAsync(gl, gl.PIXEL_PACK_BUFFER, buf, 0, dstBuffer);

      gl.deleteBuffer(buf);
      this.isAsyncWorking = true;

      return true;
    } catch {
      this.isAsyncWorking = false;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

      return false;
    }
  }

  /** readpixels used to determine which satellite is hovered is the biggest performance hit and we should throttle that */
  public update(dt = 0 as Milliseconds) {
    /*
     * gl.readPixels in uiInput.getSatIdFromCoord creates a lot of jank
     * Earlier in the loop we decided how much to throttle updateHover
     * if we skip it this loop, we want to still draw the last thing
     * it was looking at
     */
    if (this.rotationSkipped_.has(ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera())) {
      return;
    }
    this.hoverFrame_++;
    this.pollAsyncHoverPick_();

    if (Engine.isFpsAboveLimit(dt, 30)) {
      if (this.updateHoverDelayLimit > 0) {
        --this.updateHoverDelayLimit;
      }
    } else if (Engine.isFpsAboveLimit(dt, 15)) {
      this.updateHoverDelayLimit = settingsManager.updateHoverDelayLimitSmall;
    } else {
      this.updateHoverDelayLimit = settingsManager.updateHoverDelayLimitBig;
    }

    // Hover picking follows the pane under the cursor in multi-view
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

    if (inputCamera.state.isDragging) {
      return;
    }

    if (settingsManager.isMobileModeEnabled) {
      return;
    }

    if (++this.updateHoverDelay >= this.updateHoverDelayLimit) {
      this.updateHoverDelay = 0;
      this.updateMouseSat_(inputCamera);
    }
  }

  private updateMouseSat_(inputCamera: ReturnType<typeof ServiceLocator.getMainCamera>): void {
    const uiManagerInstance = ServiceLocator.getUiManager();

    // If we are hovering over a satellite on a menu we don't want to change the mouseSat
    if (uiManagerInstance.searchHoverSatId >= 0) {
      this.mouse.mouseSat = uiManagerInstance.searchHoverSatId;
    } else if (!settingsManager.isMobileModeEnabled) {
      if (!this.isPointerOverCanvas) {
        this.mouse.mouseSat = -1;
      } else if (Date.now() - this.lastUpdateTime > 100) {
        if (this.canPickWithThree_()) {
          if (!this.isThreeHoverPickPending_) {
            this.lastUpdateTime = Date.now();
            this.startThreeHoverPick_(inputCamera.state.mouseX, inputCamera.state.mouseY);
          }

          return;
        }
        if (this.isAsyncHoverPickActive_()) {
          // One read in flight at most: wait for it rather than queue another
          if (this.asyncHoverPick_.isPending) {
            return;
          }
          if (this.startAsyncHoverPick_(inputCamera.state.mouseX, inputCamera.state.mouseY)) {
            this.lastUpdateTime = Date.now();

            return;
          }
          this.asyncHoverPickStats.fallbacks++;
        }
        this.mouse.mouseSat = this.getSatIdFromCoord(inputCamera.state.mouseX, inputCamera.state.mouseY);
        this.lastUpdateTime = Date.now();
      }
    }
  }

  /** True when hover picks should use the fenced read-back instead of the synchronous readPixels. */
  private isAsyncHoverPickActive_(): boolean {
    // isAsyncWorking goes false when the cached async read (same fence + pixel-pack calls) failed on this device
    return settingsManager.isAsyncHoverPickEnabled && this.isAsyncWorking && !settingsManager.isDisableAsyncReadPixels && !this.isAsyncHoverPickBroken_ && !isThisNode();
  }

  /**
   * Issues the fenced hover read for the pick box around (x, y).
   * @returns false when no read was issued (picking off, no WebGL2, context lost, GL error); the caller reads synchronously.
   */
  private startAsyncHoverPick_(x: number, y: number): boolean {
    if (!this.isPickingSupported || settingsManager.isDisableGpuPicking) {
      return false;
    }
    const renderer = ServiceLocator.getRenderer();
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const scene = ServiceLocator.getScene();
    const { gl } = renderer;

    if (!AsyncPickReader.isSupported(gl)) {
      return false;
    }

    // Same one-shot refresh as getSatIdFromCoord: the next read needs a current picking buffer
    this.forcePickRender_ = true;
    const pickBox = dotsManagerInstance.getPickBox(gl, x, y);
    const meta: AsyncHoverPickMeta = {
      pickBox,
      drawBox: dotsManagerInstance.lastPickDrawBox,
      frame: this.hoverFrame_,
      bufferWidth: gl.drawingBufferWidth,
      bufferHeight: gl.drawingBufferHeight,
      framebuffer: scene.frameBuffers.gpuPicking,
    };
    const profiler = FrameProfiler.getInstance();

    profiler.beginCpu(CpuStage.pickRead);
    const isStarted = this.asyncHoverPick_.start(gl, scene.frameBuffers.gpuPicking, pickBox.x0, pickBox.y0, pickBox.size, meta);

    profiler.endCpu(CpuStage.pickRead);
    if (isStarted) {
      this.asyncHoverPickStats.started++;
    }

    return isStarted;
  }

  /**
   * Collects a finished hover read, if there is one, and sets mouseSat from it. A result is
   * dropped when the cursor has moved off the pixels it covers (the same staleness test the
   * cached read uses), the pointer left the canvas, a drag started or a menu hover took over;
   * the 100 ms gate is then reopened so a fresh read starts this frame.
   */
  private pollAsyncHoverPick_(): void {
    if (!this.asyncHoverPick_.isPending) {
      return;
    }
    const renderer = ServiceLocator.getRenderer();
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const meta = this.asyncHoverPick_.pendingMeta;
    const { gl } = renderer;

    if (meta && this.hasPickTargetChanged_(gl, meta)) {
      // Old-size pixels decoded at new-size positions would report the wrong object
      this.asyncHoverPick_.cancel(gl);
      this.asyncHoverPickStats.dropped++;
      this.lastUpdateTime = 0;

      return;
    }
    const result = this.asyncHoverPick_.poll(gl, dotsManagerInstance.pickReadPixelBuffer);

    if (result === 'pending' && meta && this.hoverFrame_ - meta.frame >= InputManager.ASYNC_HOVER_MAX_PENDING_POLLS_) {
      this.abandonAsyncHoverPick_(gl);

      return;
    }
    if (result === 'pending' || result === 'idle' || !meta) {
      return;
    }
    if (result !== 'ready') {
      if (result === 'failed') {
        this.isAsyncHoverPickBroken_ = true;
      }
      this.asyncHoverPickStats.dropped++;
      this.lastUpdateTime = 0;

      return;
    }

    // The shared staging buffer now holds this read; record which box it describes
    this.pickBufferBox_ = meta.pickBox;
    this.pickBufferDrawBox_ = meta.drawBox;
    const delay = this.hoverFrame_ - meta.frame;

    this.asyncHoverPickStats.delayFramesTotal += delay;
    this.asyncHoverPickStats.delayFramesMax = Math.max(this.asyncHoverPickStats.delayFramesMax, delay);

    const id = this.decodeAsyncHoverPick_(gl, meta);

    if (id === null) {
      this.asyncHoverPickStats.dropped++;
      /*
       * Reopen the 100 ms gate only when the cursor moved since the read: re-reading the same
       * pixel gives the same answer (the top row and right column sit just outside their pick
       * box), and reissuing it would spin a read every few frames.
       */
      if (this.hasCursorMovedSince_(gl, meta.pickBox)) {
        this.lastUpdateTime = 0;
      }

      return;
    }
    this.asyncHoverPickStats.delivered++;
    this.mouse.mouseSat = id;
  }

  /** True when the drawing buffer or the picking framebuffer changed since the read was issued. */
  private hasPickTargetChanged_(gl: WebGL2RenderingContext, meta: AsyncHoverPickMeta): boolean {
    return gl.drawingBufferWidth !== meta.bufferWidth || gl.drawingBufferHeight !== meta.bufferHeight || ServiceLocator.getScene().frameBuffers.gpuPicking !== meta.framebuffer;
  }

  /** Gives up on a read whose fence never signalled and answers this pick synchronously instead. */
  private abandonAsyncHoverPick_(gl: WebGL2RenderingContext): void {
    this.asyncHoverPick_.cancel(gl);
    this.asyncHoverPickStats.timeouts++;
    if (!this.canDeliverHoverPick_()) {
      // updateMouseSat_ handles the pointer leaving the canvas or a menu hover itself
      this.lastUpdateTime = 0;

      return;
    }
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

    this.mouse.mouseSat = this.getSatIdFromCoord(inputCamera.state.mouseX, inputCamera.state.mouseY);
    this.lastUpdateTime = Date.now();
  }

  /** False when a hover result must not be written now (pointer off the canvas, drag, menu hover, picking off). */
  private canDeliverHoverPick_(): boolean {
    const uiManagerInstance = ServiceLocator.getUiManager();
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

    return !(
      !this.isPointerOverCanvas ||
      inputCamera.state.isDragging ||
      settingsManager.isMobileModeEnabled ||
      uiManagerInstance.searchHoverSatId >= 0 ||
      !this.isPickingSupported ||
      settingsManager.isDisableGpuPicking
    );
  }

  /** Decodes the delivered hover read for the cursor's current position, or null when the result no longer applies. */
  private decodeAsyncHoverPick_(gl: WebGL2RenderingContext, meta: AsyncHoverPickMeta): number | null {
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

    if (!this.canDeliverHoverPick_()) {
      return null;
    }
    const cursorBox = dotsManagerInstance.getPickBox(gl, inputCamera.state.mouseX, inputCamera.state.mouseY);

    if (!InputManager.boxContains_(cursorBox, cursorBox.cx, cursorBox.cy)) {
      /*
       * No read or picking pass can ever cover a cursor outside its own box, so waiting would
       * leave mouseSat on whatever was hovered before. Report nothing under the cursor, as the
       * synchronous decode does when the box holds no id.
       */
      return -1;
    }
    if (this.isPixelBuffered_(cursorBox)) {
      this.asyncHoverStaleDrops_ = 0;

      return this.decodePickBox_({ ...meta.pickBox, cx: cursorBox.cx, cy: cursorBox.cy });
    }
    // Only bytes the picking pass had drawn when the read was taken can stand in for the cursor
    const { pickBox } = meta;

    if (++this.asyncHoverStaleDrops_ <= InputManager.ASYNC_HOVER_MAX_STALE_DROPS_ || !InputManager.boxContains_(meta.drawBox, pickBox.cx, pickBox.cy)) {
      return null;
    }
    this.asyncHoverStaleDrops_ = 0;

    // Cursor keeps outrunning the read: report what was under it when the read was taken
    return this.decodePickBox_(pickBox);
  }

  /** True when the hover cursor's pick-box centre differs from the one a read was issued for. */
  private hasCursorMovedSince_(gl: WebGL2RenderingContext, readBox: PickBox): boolean {
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();
    const cursorBox = dotsManagerInstance.getPickBox(gl, inputCamera.state.mouseX, inputCamera.state.mouseY);

    return cursorBox.cx !== readBox.cx || cursorBox.cy !== readBox.cy;
  }

  /** Drops the in-flight hover read and its GL objects (they died with the context); the next pick recreates them. */
  private onContextLost_(): void {
    this.asyncHoverPick_.reset();
  }
}
