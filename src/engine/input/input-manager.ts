import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
/* eslint-disable max-classes-per-file */
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import type { Viewport } from '@app/engine/rendering/viewport';
import { Degrees, Kilometers, llaRad2eci, Milliseconds, Radians, rayEllipsoidIntersection } from '@ootk/src/main';
import { mat3, mat4, vec3, vec4 } from 'gl-matrix';
import type { Camera } from '../camera/camera';
import { isBehindBody } from '../camera/camera-ground';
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
import { RADIUS_OF_EARTH } from '../utils/constants';
import { html } from '../utils/development/formatter';
import { errorManagerInstance } from '../utils/errorManager';
import { getEl, hideEl } from '../utils/get-el';
import { wrapLon } from '../utils/transforms';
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

export class InputManager {
  private updateHoverDelay = 0;
  private updateHoverDelayLimit = 3;
  isRmbMenuOpen = false;
  rmbMenuItems = <rmbMenuItem[]>[];

  public keyboard: KeyboardInput;
  public mouse: MouseInput;
  public touch: TouchInput;
  public isPickingSupported = true;
  private hasWarnedPickingDisabled_ = false;
  lastUpdateTime: number = 0;
  /** False once the pointer left the canvas; hover picking must not reuse the stale coordinates. */
  isPointerOverCanvas = true;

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
  /** True while three.js draws and reads the dots under the pointer. */
  private isThreeHoverPickPending_ = false;
  /** Count of update() calls, used to measure how many frames a hover read takes to arrive. */
  private hoverFrame_ = 0;
  /** Delivery counters for the asynchronous hover pick (read by the perf bench and tests). */
  readonly asyncHoverPickStats = {
    started: 0,
    delivered: 0,
    dropped: 0,
    fallbacks: 0,
    /** Kept for compatibility with hover performance reports. */
    timeouts: 0,
    delayFramesTotal: 0,
    delayFramesMax: 0,
  };

  /** Update selection and hover guards for the camera about to draw this pane. */
  updatePickMotion(camera: Camera): void {
    if (!this.isPickingSupported || settingsManager.isDisableGpuPicking) {
      return;
    }
    this.pickSkippedForPinch_ = this.touch.isPinching;
    if (this.pickSkippedForPinch_) {
      return;
    }
    const rotated = this.orientationChanged_(camera);
    const request = this.selectionRequest_;

    if (request?.camera === camera) {
      camera.state.mouseX = request.x;
      camera.state.mouseY = request.y;
      this.rotationSkipped_.delete(camera);
    } else if (rotated || this.touch.isPanning) {
      this.selectionNeedsRefresh_.add(camera);
      this.rotationSkipped_.add(camera);
    } else if (this.rotationSkipped_.delete(camera)) {
      this.lastUpdateTime = 0;
    }
  }

  constructor() {
    this.keyboard = new KeyboardInput();
    this.mouse = new MouseInput(this.keyboard);
    this.touch = new TouchInput();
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
    const surface = renderer.graphics!;

    // Viewport-local NDC so panes that only cover part of the canvas unproject correctly
    const { x: glScreenX, y: glScreenY } = camera.getViewportNdc(surface, x, y);
    const screenVec = <vec4>[glScreenX, glScreenY, -0.01, 1.0]; // Normalized screen coordinates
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
   * The selected object if its model is at a point of the canvas, or -1. Only the dot in its middle is in the picking picture, so a
   * click on a solar panel of a model that fills the picture would count as a click on empty sky.
   */
  static getModelIdAt(x: number, y: number): number {
    const camera = ServiceLocator.getMainCamera();
    const selected = FocusTarget.getInstance().primaryId;

    if (selected < 0 || !ServiceLocator.getRenderer().meshManager?.isDrawable || ServiceLocator.getViewportManager()?.isMultiViewActive()) {
      return -1;
    }
    const toWorld = mat4.invert(mat4.create(), camera.matrixWorldInverse);

    // The direction in which the lens puts this point, without the depth: with the depth range of the picture, the whole matrix has no inverse.
    const lens = camera.projectionMatrix;
    const toDirection = mat3.fromValues(lens[0], lens[1], lens[3], lens[4], lens[5], lens[7], lens[8], lens[9], lens[11]);

    if (!toWorld || !mat3.invert(toDirection, toDirection)) {
      return -1;
    }
    const { x: ndcX, y: ndcY } = camera.getViewportNdc(ServiceLocator.getRenderer().graphics!, x, y);
    const point = vec3.transformMat3(vec3.create(), [ndcX, ndcY, 1], toDirection);

    const id = ServiceLocator.getRenderer().meshManager.getIdAt(mat4.getTranslation(vec3.create(), toWorld), vec3.transformMat4(point, point, toWorld));

    // The model of the last selection stays loaded, and a deep-space craft has a number that belongs to a satellite.
    return id === selected ? id : -1;
  }

  /** Read this click's ID bytes independently of concurrent hover and menu reads. */
  async getSatIdFromCoord(x: number, y: number): Promise<number> {
    const surface = ServiceLocator.getRenderer().graphics;
    if (!surface || surface.isLost || !this.canPickWithThree_()) {
      return -1;
    }
    const box = ServiceLocator.getDotsManager().getPickBox(surface, x, y);
    const bytes = await this.pickWithThree_(box);

    return bytes && surface === ServiceLocator.getRenderer().graphics && !surface.isLost ? this.decodePickBox_(box, bytes) : -1;
  }

  requestSatIdFromCoord(x: number, y: number, select: (id: number) => void, _sync = false): void {
    this.getSatIdFromCoord(x, y).then(select, (error: unknown) => {
      this.disablePicking_(error);
      select(-1);
    });
  }

  private canPickWithThree_(): boolean {
    return !this.touch.isPinching && this.isPickingSupported && !settingsManager.isDisableGpuPicking && (getDotLayer()?.canPick ?? false);
  }

  private async pickWithThree_(box: PickBox): Promise<Uint8Array | null> {
    try {
      const bytes = await getDotLayer()?.pick(box);

      return bytes?.length === box.size * box.size * 4 ? bytes : null;
    } catch (error) {
      this.disablePicking_(error);

      return null;
    }
  }

  private startThreeHoverPick_(x: number, y: number): void {
    const surface = ServiceLocator.getRenderer().graphics;
    if (!surface || surface.isLost) {
      return;
    }
    const box = ServiceLocator.getDotsManager().getPickBox(surface, x, y);
    const { drawingBufferWidth, drawingBufferHeight } = surface;

    const started = this.hoverFrame_;
    const stats = this.asyncHoverPickStats;

    this.isThreeHoverPickPending_ = true;
    stats.started++;
    this.pickWithThree_(box)
      .then((bytes) => {
        const isSameSize = surface.drawingBufferWidth === drawingBufferWidth && surface.drawingBufferHeight === drawingBufferHeight;
        const camera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

        if (ServiceLocator.getRenderer().graphics !== surface || surface.isLost || !isSameSize || !this.canDeliverHoverPick_() || this.rotationSkipped_.has(camera)) {
          stats.dropped++;

          return;
        }
        const { cx, cy } = ServiceLocator.getDotsManager().getPickBox(surface, camera.state.mouseX, camera.state.mouseY);
        const panes = ServiceLocator.getViewportManager();
        const changedPane =
          panes?.isMultiViewActive() && panes.viewportAt(cx, drawingBufferHeight - 1 - cy, surface) !== panes.viewportAt(box.cx, drawingBufferHeight - 1 - box.cy, surface);

        if (changedPane || !InputManager.boxContains_(box, cx, cy)) {
          stats.dropped++;
          this.lastUpdateTime = 0;

          return;
        }
        this.mouse.mouseSat = bytes ? this.decodePickBox_({ ...box, cx, cy }, bytes) : -1;
        stats.delivered++;
        stats.delayFramesTotal += this.hoverFrame_ - started;
        stats.delayFramesMax = Math.max(stats.delayFramesMax, this.hoverFrame_ - started);
      })
      .finally(() => {
        this.isThreeHoverPickPending_ = false;
      });
  }

  /** True when a box contains a drawing-buffer pixel. */
  private static boxContains_(box: PickBox | null, px: number, py: number): boolean {
    return !!box && px >= box.x0 && px < box.x0 + box.size && py >= box.y0 && py < box.y0 + box.size;
  }

  private decodePickBox_(pickBox: PickBox, buf: Uint8Array): number {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const { x0, y0, size, cx, cy } = pickBox;
    const found = new Map<number, number>();

    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const offset = (row * size + col) * 4;
        const id = ((buf[offset + 2] << 16) | (buf[offset + 1] << 8) | buf[offset]) - 1;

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

    /*
     * Pick squares are much larger than the visible dot, so in a dense belt the id under the
     * cursor pixel is whichever square won the depth test. Resolve overlaps by dot centre.
     */
    const viewports = ServiceLocator.getViewportManager();
    const surface = ServiceLocator.getRenderer().graphics!;
    // Each pane has its own camera, so dots must be placed as the pane under the cursor shows them.
    const pane = viewports?.isMultiViewActive() ? viewports.viewportAt(cx, surface.drawingBufferHeight - 1 - cy, surface) : null;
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
    const { positionData, starIndex1, starIndex2 } = ServiceLocator.getDotsManager();

    if (!body || !('RADIUS' in body) || !positionData) {
      return null;
    }
    const shift = scene.worldShift;
    const position = camera.getCamPos();
    // From the middle of the body
    const eye = [0, 1, 2].map((i) => position[i] - body.position[i] - shift[i]);
    const shape = camera.ground ?? { radius: body.RADIUS as number };

    return (id) => {
      if (id * 3 + 3 > positionData.length) {
        return false;
      }
      // Stars are drawn around the camera, all other dots in the scene
      const isStar = starIndex2 > starIndex1 && id >= starIndex1 && id <= starIndex2;
      const dot = [0, 1, 2].map((i) => positionData[id * 3 + i] + (isStar ? eye[i] : -body.position[i]));

      return isBehindBody(eye, dot, shape);
    };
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
    const surface = ServiceLocator.getRenderer().graphics;

    return surface ? this.projectPickCentre_(id, { x: 0, y: 0, width: surface.drawingBufferWidth, height: surface.drawingBufferHeight }) : null;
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

  /** Mobile diagnostics use the same ID pass and CSS conversion as normal taps. */
  async getSatIdFromCoordNeighborhood(x: number, y: number, patchSize = 21) {
    const surface = ServiceLocator.getRenderer().graphics;
    const miss = { id: -1, offsetX: 0, offsetY: 0, hitCount: 0, patchData: '(no pick available)' };
    if (!surface || surface.isLost) {
      return miss;
    }
    const box = ServiceLocator.getDotsManager().getPickBox(surface, x, y, patchSize);
    const bytes = this.canPickWithThree_() ? await this.pickWithThree_(box) : null;

    if (!bytes || surface !== ServiceLocator.getRenderer().graphics || surface.isLost) {
      return miss;
    }

    return InputManager.findClosestPatchHit_(bytes, box.size, box.size, box.cx - box.x0, box.cy - box.y0);
  }

  private static findClosestPatchHit_(
    buf: Uint8Array,
    clampedW: number,
    clampedH: number,
    half: number,
    centerY = half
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
          const offY = centerY - row;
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

  public update(dt = 0 as Milliseconds) {
    if (this.rotationSkipped_.has(ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera())) {
      return;
    }
    this.hoverFrame_++;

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
        this.mouse.mouseSat = -1;
      }
    }
  }

  /** False when a hover result must not be written now (pointer off the canvas, drag, menu hover, picking off). */
  private canDeliverHoverPick_(): boolean {
    const uiManagerInstance = ServiceLocator.getUiManager();
    const inputCamera = ServiceLocator.getViewportManager()?.getInputCamera() ?? ServiceLocator.getMainCamera();

    return !(
      this.touch.isPinching ||
      !this.isPointerOverCanvas ||
      inputCamera.state.isDragging ||
      settingsManager.isMobileModeEnabled ||
      uiManagerInstance.searchHoverSatId >= 0 ||
      !this.isPickingSupported ||
      settingsManager.isDisableGpuPicking
    );
  }
}
