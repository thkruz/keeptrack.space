/* eslint-disable max-lines */
/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 * @Copyright (C) 2015-2016, James Yoder
 *
 * Original source code released by James Yoder at https://github.com/jeyoder/ThingsInSpace/
 * under the MIT License. Please reference https://keeptrack.space/license/thingsinspace.txt
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { sunTeme } from '@app/engine/math/sun-teme';
import { interpolateMissileSample } from '@app/engine/objects/missile-interpolation';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import {
  DEG2RAD,
  Degrees,
  EcefVec3,
  ecefRad2rae,
  eci2ecef,
  eci2lla,
  GreenwichMeanSiderealTime,
  Kilometers,
  KilometersPerSecond,
  LandObject,
  llaRad2eci,
  Milliseconds,
  Minutes,
  Radians,
  RaeVec3,
  Satellite,
  SatelliteRecord,
  Sgp4,
  SpaceObjectType,
  Sun,
  TAU,
  TemeVec3,
  Vector3D,
} from '@ootk/src/main';
import { CRUNCHER_STARTED_MSG, MarkerMode, PosCruncherMsgType } from '../engine/threads/position-cruncher-messages';
import { GROUND_BUFFER_DISTANCE, RADIUS_OF_EARTH, STAR_DISTANCE } from '../engine/utils/constants';
import { toCacheIndex } from './cache-index';
import { PosCruncherCachedObject, PositionCruncherIncomingMsg, PositionCruncherOutgoingMsg } from './constants';
import { setupTimeVariables } from './positionCruncher/calculations';
import { resetPosition, resetVelocity } from './positionCruncher/satCache';
import { isBufferAllocationFailure } from './shared/buffer-allocation';
import { handleSgp4WasmBackendMsg, isSgp4WasmBackendMsg } from './shared/sgp4-wasm-backend-handler';

export type { PositionCruncherIncomingMsg } from './constants';

export interface CruncherSat {
  // Satellites
  tle1?: string;
  tle2?: string;
  active?: boolean;
  // Missiles
  latList?: Degrees[];
  lonList?: Degrees[];
  altList?: Kilometers[];
  // Sensors
  lat?: Degrees;
  lon?: Degrees;
  alt?: Kilometers;
  // Stars
  ra?: Radians;
  dec?: Radians;
  // Markers
  isMarker?: boolean;
}

// Ensure this matches SatMath.ts but don't import it because of dependencies
enum SunStatus {
  UNKNOWN = -1,
  UMBRAL = 0,
  PENUMBRAL = 1,
  SUN = 2,
}

export enum CruncerMessageTypes {
  OBJ_DATA = 'objData',
  OFFSET = 'OFFSET',
  SAT_EDIT = 'SAT_EDIT',
  NEW_MISSILE = 'NEW_MISSILE',
  SATELLITE_SELECTED = 'SATELLITE_SELECTED',
  SENSOR = 'SENSOR',
  UPDATE_MARKERS = 'UPDATE_MARKERS',
  SUNLIGHT_VIEW = 'SUNLIGHT_VIEW',
  CAMERA_DATA = 'CAMERA_DATA',
}

const EMPTY_FLOAT32_ARRAY = new Float32Array(0);
const EMPTY_INT8_ARRAY = new Int8Array(0);

/** ARRAYS */
let objCache = <PosCruncherCachedObject[]>[]; // Cache of Satellite Data from TLE.json and Static Data from variable.js

let satPos = EMPTY_FLOAT32_ARRAY; // Array of current Satellite and Static Positions
let satVel = EMPTY_FLOAT32_ARRAY; // Array of current Satellite and Static Velocities
let satInView = EMPTY_INT8_ARRAY; // Array of booleans showing if current Satellite is in view of Sensor
let satInSun = EMPTY_INT8_ARRAY; // Array of booleans showing if current Satellite is in sunlight
const sensorMarkerArray = [0]; // Array of Markers used to show sensor fence and FOV

/** Handle of the pending propagation cycle, so a time change can pull it forward instead of waiting it out. */
let propagationTimer_: ReturnType<typeof setTimeout> | null = null;
/** True while the host has parked the view (PAUSE message): no cycles are scheduled until it is cleared. */
let isPaused_ = false;

/** TIME VARIABLES */
const PROPAGATION_INTERVAL = 1000 as Milliseconds; // Limits how often the propagation loop runs
let propagationRunning = false; // Prevent Propagation From Running Twice
let divisor = 1; // When running at high speeds, allow faster propagation
let dynamicOffsetEpoch = Date.now();
let staticOffset = 0;
let propRate = 1;
let lastGmst = 0; // GMST used for the last position computation

/** Settings */
let isSensor = false;
/** Do we have more than one sensor? */
let isSensors = false;
let isSunlightView = false;
let isLowPerf = false;
let markerMode = MarkerMode.OFF;

let catalogSeqNum = 0; // Catalog version — echoed back in outgoing messages so main thread can discard stale data

let isResetFOVBubble = false;
let isResetSatOverfly = false;

let fieldOfViewSetLength = 0;
let len: number;

/** TIERED UPDATE SYSTEM */
let vpMatrix_: Float32Array | null = null;
let camPosEci_: Float32Array | null = null;
let isFrustumCullingEnabled_ = true;
let tierCycleCounter_ = 0;
let isOnScreen_ = new Uint8Array(0); // 1 = on-screen (update every cycle), 0 = off-screen or occluded
let lastTierUpdateCycle_ = -1;
let skipNextVisibilityUpdate_ = false; // Set on time change so fill(1) survives one full cycle
let lastPropSimTime_ = 0; // ms — simulation time of the last propagation cycle
const TIER_RECOMPUTE_INTERVAL_ = 5;
const OFF_SCREEN_UPDATE_INTERVAL_ = 10; // Off-screen/occluded satellites update every 10th cycle (~2s)
// Slightly larger than Earth radius to account for atmosphere and avoid popping
const EARTH_OCCLUSION_RADIUS_SQ_ = 6471 * 6471;

/** OBSERVER VARIABLES */
let sensors: DetailedSensor[] = [];

const isThisJest = typeof process !== 'undefined' && process?.release?.name;

/**
 * Reset mutable state that can become stale during a catalog swap.
 * Called from the OBJ_DATA handler before the first propagation of the new catalog.
 */
const resetForCatalogSwap = (newLen: number, fovSetLength: number, seqNum: number) => {
  satPos = new Float32Array(newLen * 3);
  satVel = new Float32Array(newLen * 3);
  satInView = EMPTY_INT8_ARRAY;
  satInSun = EMPTY_INT8_ARRAY;
  catalogSeqNum = seqNum;
  fieldOfViewSetLength = fovSetLength;
  isResetFOVBubble = false;
  isResetSatOverfly = false;
  // Reset tier state so all objects propagate on first cycle after swap
  tierCycleCounter_ = 0;
  lastTierUpdateCycle_ = -1;
  lastPropSimTime_ = 0;
  isOnScreen_ = new Uint8Array(0);
};

// Handles Incomming Messages to sat-cruncher from main thread
try {
  self.onmessage = (m) => onmessageProcessing(m);
  // The first positions can take over 30 s on an old computer; this tells the boot watchdog that the script runs
  self.postMessage(CRUNCHER_STARTED_MSG);
} catch (e) {
  // If Jest isn't running then throw the error
  if (!process) {
    throw e;
  }
}

export interface ExtraDataMessage {
  isLowAlt: boolean;
  inclination: Radians;
  eccentricity: number;
  raan: Radians;
  argOfPerigee: Radians;
  meanMotion: number;
  semiMajorAxis: number;
  semiMinorAxis: number;
  apogee: Kilometers;
  perigee: Kilometers;
  period: Minutes;
  tle1?: string;
  tle2?: string;
}

/**
 * Schedules the next propagation cycle, replacing any cycle already pending so only one loop ever runs.
 */
const scheduleNextPropagation_ = (delayMs: number): void => {
  if (propagationTimer_ !== null) {
    clearTimeout(propagationTimer_);
    propagationTimer_ = null;
  }
  if (isPaused_) {
    return;
  }
  propagationTimer_ = setTimeout(() => {
    propagationTimer_ = null;
    propagationLoop();
  }, delayMs);
};

/**
 * Pulls the next propagation cycle forward to run as soon as the current message queue drains.
 *
 * A worker is single-threaded and propagationLoop is synchronous, so a message can never interrupt a running
 * cycle. The old interrupt flag was only read by the NEXT cycle, which then discarded its own results: after
 * every time jump one full cycle (1 s at 1x) was wasted before positions for the new time were posted.
 * Rescheduling the pending cycle to 0 ms makes the new time visible after a single propagation instead.
 * A setTimeout(0) (rather than a direct call) lets a burst of OFFSET messages coalesce into one cycle.
 */
const requestImmediatePropagation_ = (): void => {
  if (!propagationRunning) {
    return;
  }
  scheduleNextPropagation_(0);
};

/**
 * Handles the OFFSET message: updates time variables and forces a full propagation on the next cycle,
 * which is pulled forward to run immediately.
 */
const handleOffsetMsg_ = (m: PositionCruncherIncomingMsg): void => {
  staticOffset = m.data.staticOffset ?? 0;
  dynamicOffsetEpoch = m.data.dynamicOffsetEpoch ?? Date.now();
  propRate = m.data.propRate ?? 1;

  // Scale propagation frequency linearly with propRate
  divisor = Math.max(1, Math.abs(propRate));

  // Force all satellites to propagate on next cycle (time jump invalidates extrapolated positions)
  if (isOnScreen_.length > 0) {
    isOnScreen_.fill(1);
  }
  skipNextVisibilityUpdate_ = true;
  lastPropSimTime_ = 0;

  requestImmediatePropagation_();
};

/**
 * Handles the PAUSE message. Pausing drops the pending cycle so the worker sits idle; time messages that
 * arrive meanwhile only update the time variables. Resuming treats the gap like a time jump (every object
 * propagates, no velocity extrapolation across the pause) and runs a cycle right away.
 */
const handlePauseMsg_ = (m: PositionCruncherIncomingMsg): void => {
  const isPaused = m.data.isPaused === true;

  if (isPaused === isPaused_) {
    return;
  }
  isPaused_ = isPaused;

  if (isPaused) {
    scheduleNextPropagation_(0); // clears the pending timer and schedules nothing while paused

    return;
  }

  if (isOnScreen_.length > 0) {
    isOnScreen_.fill(1);
  }
  skipNextVisibilityUpdate_ = true;
  lastPropSimTime_ = 0;
  requestImmediatePropagation_();
};

/** Test hook: whether a propagation cycle is pending. */
export const isPropagationScheduled = (): boolean => propagationTimer_ !== null;

// Private to initial load. No prepared object is visible to propagation, edits or the UI
// until the final catalog supplies an identical pair of element lines.
const preparedTles_ = new Map<string, { tle2: string; satrec: SatelliteRecord }>();

const prepareTles_ = ({ data }: PositionCruncherIncomingMsg): void => {
  if (propagationRunning || !data.tle1s || data.tle1s.length !== data.tle2s?.length || Sgp4.isWasmBackendActive) {
    return;
  }
  const { j } = setupTimeVariables(dynamicOffsetEpoch, staticOffset, propRate, false, []);

  for (let i = 0; i < data.tle1s.length; i++) {
    const tle1 = data.tle1s[i];
    const tle2 = data.tle2s[i];

    try {
      const satrec = Sgp4.createSatrec(tle1, tle2);

      // Long-period resonances integrate from epoch in 12-hour steps. SGP4 retains those
      // steps and resets them on a rewind. The actual first frame still uses its own time.
      if (satrec.irez && Number.isFinite(j)) {
        Sgp4.propagate(satrec, (j - satrec.jdsatepoch) * 1440);
      }
      preparedTles_.set(tle1, { tle2, satrec });
    } catch {
      // A candidate may be rejected or replaced during the merge. OBJ_DATA remains authoritative.
    }
  }
};

const takeSatrec_ = (tle1: string, tle2: string): SatelliteRecord => {
  const prepared = preparedTles_.get(tle1);

  if (prepared?.tle2 === tle2) {
    preparedTles_.delete(tle1); // Duplicate rows must never share mutable propagation state.

    return prepared.satrec;
  }

  return Sgp4.createSatrec(tle1, tle2);
};

/**
 * Builds and pushes a single objCache entry from one incoming satData record.
 * Satellites (with tle1+tle2) get a satrec plus derived apogee/perigee; everything else
 * (sensors, missiles, markers) is stored with its active flag normalized.
 */
const buildCacheEntry_ = (obj: CruncherSat): void => {
  const tle1 = obj?.tle1;
  const tle2 = obj?.tle2;

  // Sensors, Missiles, and Markers don't have TLEs
  if (!tle1 || !tle2) {
    // Sensors Start Active; Markers and Missiles Start Inactive
    obj.active = typeof obj.lat === 'number';
    objCache.push({ ...obj, ...{ active: obj.active } });

    return;
  }

  // perform and store sat init calcs
  const satrec = takeSatrec_(tle1, tle2);
  const meanMotion = (satrec.no * 60 * 24) / TAU; // convert rads/minute to rev/day
  const semiMajorAxis = (8681663.653 / meanMotion) ** (2 / 3);
  const apogee = <Kilometers>(semiMajorAxis * (1 + satrec.ecco) - RADIUS_OF_EARTH);
  const perigee = <Kilometers>(semiMajorAxis * (1 - satrec.ecco) - RADIUS_OF_EARTH);

  objCache.push({
    active: obj.active ?? true,
    satrec,
    apogee,
    perigee,
  });
};

/**
 * Handles the OBJ_DATA message: parses the new catalog, rebuilds objCache, and resets swap state.
 */
const handleObjDataMsg_ = (m: PositionCruncherIncomingMsg): void => {
  const satData: CruncherSat[] = JSON.parse(m.data.dat);

  len = satData.length;

  // Clear previous catalog data for catalog swap support
  objCache = [];

  for (let i = 0; i < len; i++) {
    buildCacheEntry_(satData[i]);
  }

  preparedTles_.clear();
  resetForCatalogSwap(len, m.data.fieldOfViewSetLength ?? 0, m.data.seqNum ?? catalogSeqNum);

  if (m.data.isLowPerf) {
    isLowPerf = true;
  }
};

/**
 * Handles the SAT_EDIT message: replaces a single satellite's TLE/satrec and posts derived
 * keplerian/extra data back to the main thread.
 */
const handleSatEditMsg_ = (m: PositionCruncherIncomingMsg): void => {
  // Discard edits for ids outside the current catalog (e.g. in-flight after a swap to a smaller catalog).
  const index = toCacheIndex(m.data.id, objCache.length);

  if (index === null || !objCache[index]) {
    return;
  }
  const entry = objCache[index];
  // replace old TLEs
  const satrec = Sgp4.createSatrec(m.data.tle1, m.data.tle2);
  const meanMotion = (satrec.no * 60 * 24) / TAU; // convert rads/minute to rev/day
  const semiMajorAxis = ((8681663.653 / meanMotion) ** (2 / 3)) as Kilometers;
  const eccentricity = satrec.ecco;

  const extra: ExtraDataMessage = {
    isLowAlt: satrec.isimp,
    // keplerian elements
    inclination: satrec.inclo as Radians,
    eccentricity,
    raan: satrec.nodeo as Radians,
    argOfPerigee: satrec.argpo as Radians,
    meanMotion,
    // fun other data
    semiMajorAxis,
    semiMinorAxis: (semiMajorAxis * Math.sqrt(1 - eccentricity ** 2)) as Kilometers,
    apogee: (semiMajorAxis * (1 + eccentricity) - RADIUS_OF_EARTH) as Kilometers,
    perigee: (semiMajorAxis * (1 - eccentricity) - RADIUS_OF_EARTH) as Kilometers,
    period: (1440.0 / meanMotion) as Minutes,
    tle1: m.data.tle1,
    tle2: m.data.tle2,
  };

  // Update the object cache
  entry.satrec = satrec;
  entry.active = true;
  entry.apogee = extra.apogee;
  entry.perigee = extra.perigee;
  entry.isUpdated = true;

  if (isThisJest) {
    return;
  }
  // istanbul ignore next
  postMessage({
    extraUpdate: true,
    extraData: JSON.stringify([extra]),
    satId: m.data.id,
  });
  requestImmediatePropagation_();
};

/**
 * Handles SAT_EDIT_BATCH: the bulk form of SAT_EDIT. Replaces satrecs for many objects, posts nothing per
 * object (the main thread ignores the derived extra data for host objects) and requests one propagation.
 */
const handleSatEditBatchMsg_ = (m: PositionCruncherIncomingMsg): void => {
  const { ids, tle1s, tle2s, actives } = m.data;

  if (!ids || !tle1s || !tle2s) {
    return;
  }
  for (let k = 0; k < ids.length; k++) {
    const index = toCacheIndex(ids[k], objCache.length);
    const entry = index === null ? undefined : objCache[index];

    if (!entry) {
      continue;
    }
    if (actives && actives[k] === false) {
      entry.active = false;
      continue;
    }
    try {
      const satrec = Sgp4.createSatrec(tle1s[k], tle2s[k]);
      const meanMotion = (satrec.no * 60 * 24) / TAU;
      const semiMajorAxis = (8681663.653 / meanMotion) ** (2 / 3);

      entry.satrec = satrec;
      entry.active = true;
      entry.apogee = (semiMajorAxis * (1 + satrec.ecco) - RADIUS_OF_EARTH) as Kilometers;
      entry.perigee = (semiMajorAxis * (1 - satrec.ecco) - RADIUS_OF_EARTH) as Kilometers;
      entry.isUpdated = true;
    } catch {
      entry.active = false;
    }
  }
  if (!isThisJest) {
    // istanbul ignore next
    requestImmediatePropagation_();
  }
};

const handleSatelliteSelectedMsg_ = (m: PositionCruncherIncomingMsg): void => {
  const ids = m.data.satelliteSelected ?? [-1];

  if (ids[0] === -1) {
    isResetSatOverfly = true;
  }
};

const handleSensorMsg_ = (m: PositionCruncherIncomingMsg): void => {
  sensors = (m.data.sensor ?? []).filter((s) => s).map((s) => new DetailedSensor(s));
  isSensor = sensors.length > 0;
  isSensors = sensors.length > 1;
};

const handleUpdateMarkersMsg_ = (m: PositionCruncherIncomingMsg): void => {
  if (m.data.fieldOfViewSetLength) {
    fieldOfViewSetLength = m.data.fieldOfViewSetLength;
  }

  if (typeof m.data.markerMode !== 'undefined') {
    markerMode = m.data.markerMode;
  }
};

const handleSunlightViewMsg_ = (m: PositionCruncherIncomingMsg): void => {
  // Assign both states — the old truthy guard latched sunlight view on forever
  if (typeof m.data.isSunlightView === 'boolean') {
    isSunlightView = m.data.isSunlightView;
  }
};

const handleNewMissileMsg_ = (m: PositionCruncherIncomingMsg): void => {
  const index = toCacheIndex(m.data.id, objCache.length);

  if (index !== null) {
    objCache[index] = <PosCruncherCachedObject>(<unknown>m.data);
  }
};

/** CAMERA_DATA: stores the view-projection matrix and camera position for tiered visibility updates. */
const handleCameraMsg_ = (m: PositionCruncherIncomingMsg): void => {
  if (m.data.vpMatrix) {
    vpMatrix_ = m.data.vpMatrix;
  }
  if (m.data.camPosEci) {
    camPosEci_ = m.data.camPosEci;
  }
  if (typeof m.data.isFrustumCullingEnabled === 'boolean') {
    isFrustumCullingEnabled_ = m.data.isFrustumCullingEnabled;
  }
};

/**
 * Worker lifecycle state (see docs/worker-protocol.md). Derived from existing flags so the hot path pays nothing.
 * AWAITING_CATALOG: no OBJ_DATA yet, nothing propagates. RUNNING: a catalog is loaded and cycles are scheduled.
 * PAUSED: a catalog is loaded but the loop is parked (embed suspend).
 */
export type PosCruncherWorkerState = 'AWAITING_CATALOG' | 'RUNNING' | 'PAUSED';

export const getWorkerState = (): PosCruncherWorkerState => {
  if (!propagationRunning) {
    return 'AWAITING_CATALOG';
  }

  return isPaused_ ? 'PAUSED' : 'RUNNING';
};

/**
 * True when a message was tagged with a catalog sequence number older than the catalog the worker holds.
 * Untagged messages (seqNum undefined) are always accepted for backwards compatibility.
 */
const isStaleMsg_ = (seqNum: number | undefined): boolean => typeof seqNum === 'number' && seqNum < catalogSeqNum;

/** Messages that mutate per-object state of a specific catalog; a stale one must not touch the new catalog. */
const isCatalogScopedEdit_ = (typ: PosCruncherMsgType): boolean =>
  typ === PosCruncherMsgType.SAT_EDIT || typ === PosCruncherMsgType.SAT_EDIT_BATCH || typ === PosCruncherMsgType.NEW_MISSILE;

export const onmessageProcessing = (m: PositionCruncherIncomingMsg) => {
  if (isSgp4WasmBackendMsg(m.data)) {
    preparedTles_.clear();
    handleSgp4WasmBackendMsg(m.data);

    return;
  }

  // Out-of-order catalog (older than the one already loaded) or an edit aimed at a previous catalog: drop it.
  if ((m.data.typ === PosCruncherMsgType.OBJ_DATA || isCatalogScopedEdit_(m.data.typ)) && isStaleMsg_(m.data.seqNum)) {
    return;
  }

  const type = m.data.typ;

  if (typeof type !== 'number') {
    return;
  }
  const handler = MESSAGE_HANDLERS_.get(type);

  if (typeof handler === 'function') {
    handler(m);
  }
};

/**
 * OBJ_DATA: loads the catalog, then runs one cycle synchronously. Every catalog (first or swap) propagates with its
 * OBJ_DATA. A swap used to wait for the already-pending timer, which left a window (up to a full interval) in which
 * stale-sized arrays were posted. propagationLoop reschedules through scheduleNextPropagation_, which cancels the
 * pending timer first, so exactly one loop survives.
 */
const handleCatalogMsg_ = (m: PositionCruncherIncomingMsg): void => {
  handleObjDataMsg_(m);
  len = -1; // propagteCruncher needs to start at -1 not 0
  propagationRunning = true;
  propagationLoop();
};

/** Dispatch table (no per-message allocation). Types without an entry are ignored. */
const MESSAGE_HANDLERS_ = new Map<number, (m: PositionCruncherIncomingMsg) => void>([
  [PosCruncherMsgType.OFFSET, handleOffsetMsg_],
  [PosCruncherMsgType.PAUSE, handlePauseMsg_],
  [PosCruncherMsgType.OBJ_DATA, handleCatalogMsg_],
  [PosCruncherMsgType.PREPARE_TLES, prepareTles_],
  [PosCruncherMsgType.SAT_EDIT, handleSatEditMsg_],
  [PosCruncherMsgType.SAT_EDIT_BATCH, handleSatEditBatchMsg_],
  [PosCruncherMsgType.NEW_MISSILE, handleNewMissileMsg_],
  [PosCruncherMsgType.SATELLITE_SELECTED, handleSatelliteSelectedMsg_],
  [PosCruncherMsgType.SENSOR, handleSensorMsg_],
  [PosCruncherMsgType.UPDATE_MARKERS, handleUpdateMarkersMsg_],
  [PosCruncherMsgType.SUNLIGHT_VIEW, handleSunlightViewMsg_],
  [PosCruncherMsgType.CAMERA_DATA, handleCameraMsg_],
]);

/**
 * Tests if a point is inside the view frustum by multiplying by the VP matrix
 * and checking if NDC coordinates are in range.
 * Uses a generous margin to account for satellite movement between tier recomputations.
 *
 * VP matrix is column-major (gl-matrix convention):
 *   vp[0..3] = column 0, vp[4..7] = column 1, vp[8..11] = column 2, vp[12..15] = column 3
 * For row-dot-column: clip.x = vp[0]*x + vp[4]*y + vp[8]*z + vp[12]
 */
const isInFrustum_ = (x: number, y: number, z: number, vp: Float32Array): boolean => {
  const w = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];

  if (w <= 0) {
    return false; // Behind camera
  }

  const invW = 1.0 / w;
  const ndcX = (vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) * invW;
  const ndcY = (vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) * invW;

  // 1.3 margin accounts for satellites drifting into view between recomputation cycles
  return ndcX >= -1.3 && ndcX <= 1.3 && ndcY >= -1.3 && ndcY <= 1.3;
};

/**
 * Checks if a satellite is occluded by Earth from the camera's perspective.
 * Uses closest-point-on-segment test: project Earth center (origin) onto
 * the camera→satellite segment and check distance to Earth surface.
 */
const isOccludedByEarth_ = (satX: number, satY: number, satZ: number, camX: number, camY: number, camZ: number): boolean => {
  const dx = satX - camX;
  const dy = satY - camY;
  const dz = satZ - camZ;

  const lenSq = dx * dx + dy * dy + dz * dz;

  if (lenSq === 0) {
    return false;
  }

  const dot = -(camX * dx + camY * dy + camZ * dz);
  const t = dot / lenSq;

  // Earth must be between camera and satellite (0 < t < 1)
  if (t <= 0 || t >= 1) {
    return false;
  }

  const closestX = camX + t * dx;
  const closestY = camY + t * dy;
  const closestZ = camZ + t * dz;

  const distSq = closestX * closestX + closestY * closestY + closestZ * closestZ;

  return distSq < EARTH_OCCLUSION_RADIUS_SQ_;
};

/**
 * Marks each satellite as on-screen (1) or off-screen/occluded (0).
 *
 * On-screen satellites are propagated every cycle.
 * Off-screen and occluded satellites are propagated every Nth cycle
 * (staggered by index) and linearly extrapolated in between.
 *
 * Only TLE satellites are throttled; stars, land objects, and missiles are always on-screen.
 */
const computeScreenVisibility_ = (): void => {
  if (isOnScreen_.length !== objCache.length) {
    isOnScreen_ = new Uint8Array(objCache.length);
    isOnScreen_.fill(1);
  }

  // If culling is disabled (flat map, polar view) or no camera data yet, mark everything on-screen
  if (!isFrustumCullingEnabled_ || !vpMatrix_ || !camPosEci_) {
    isOnScreen_.fill(1);

    return;
  }

  const cx = camPosEci_[0];
  const cy = camPosEci_[1];
  const cz = camPosEci_[2];

  for (let i = 0; i <= len; i++) {
    // Non-TLE objects are cheap — always on-screen
    if (!objCache[i]?.satrec) {
      isOnScreen_[i] = 1;
      continue;
    }

    const px = satPos[i * 3];
    const py = satPos[i * 3 + 1];
    const pz = satPos[i * 3 + 2];

    // Objects at origin haven't been propagated yet — need initial propagation
    if (px === 0 && py === 0 && pz === 0) {
      isOnScreen_[i] = 1;
      continue;
    }

    // Occluded by Earth or outside frustum → off-screen
    // Skip occlusion at high prop rates — satellites move too fast for stale occlusion to be accurate
    if (propRate <= 60 && isOccludedByEarth_(px, py, pz, cx, cy, cz)) {
      isOnScreen_[i] = 0;
    } else {
      isOnScreen_[i] = isInFrustum_(px, py, pz, vpMatrix_) ? 1 : 0;
    }
  }
};

/**
 * Records the simulation time of this cycle and returns the seconds elapsed since the previous one,
 * used for velocity extrapolation of tier-skipped satellites (0 on the first cycle).
 */
const advanceCycleSimTime_ = (now: Date): number => {
  const nowMs = now.getTime();
  const cycleDtSec = lastPropSimTime_ > 0 ? (nowMs - lastPropSimTime_) / 1000 : 0;

  lastPropSimTime_ = nowMs;

  return cycleDtSec;
};

const resizeFlagArray_ = (arr: Int8Array<ArrayBuffer>, flag: boolean): Int8Array<ArrayBuffer> => {
  if (arr.length !== objCache.length) {
    return flag && (!arr || arr === EMPTY_INT8_ARRAY) ? new Int8Array(objCache.length) : EMPTY_INT8_ARRAY;
  }

  return arr;
};

/**
 * Recompute screen visibility periodically (not every cycle to save CPU).
 * Skip one cycle after a time change so the fill(1) survives and all sats get propagated.
 */
const updateScreenVisibilityTier_ = (): void => {
  if (skipNextVisibilityUpdate_) {
    skipNextVisibilityUpdate_ = false;
    lastTierUpdateCycle_ = tierCycleCounter_;
  } else if (tierCycleCounter_ - lastTierUpdateCycle_ >= TIER_RECOMPUTE_INTERVAL_ || lastTierUpdateCycle_ < 0) {
    computeScreenVisibility_();
    lastTierUpdateCycle_ = tierCycleCounter_;
  }
};

/** Shrinks len past the FOV markers once after a FOV bubble reset; must run after checkForNaN. */
const applyFovBubbleReset_ = (): void => {
  if (isResetFOVBubble) {
    isResetFOVBubble = false;
    len -= fieldOfViewSetLength;
  }
};

export const propagationLoop = (mockSatCache?: PosCruncherCachedObject[]) => {
  // Use mock satCache if we have one
  objCache = mockSatCache || objCache;

  const { now, j, gmst, gmstNext, isSunExclusion } = setupTimeVariables(dynamicOffsetEpoch, staticOffset, propRate, isSunlightView, sensors);

  const cycleDtSec = advanceCycleSimTime_(now);

  lastGmst = gmst;

  len = isCanSkipMarkers() ? objCache.length - 1 - fieldOfViewSetLength : objCache.length - 1;

  // Setup optional arrays
  satInView = resizeFlagArray_(satInView, isSensor);
  satInSun = resizeFlagArray_(satInSun, isSunlightView);

  updateScreenVisibilityTier_();

  updateSatCache(now, j, gmst, gmstNext, isSunExclusion, cycleDtSec);
  // Check before the FOV shrink below: len is the last index written, so the check must reach it
  checkForNaN(satPos, satVel);
  applyFovBubbleReset_();

  sendDataToSatSet();

  tierCycleCounter_++;

  // Allow more time for propagation if there are multiple sensors
  const delay = isSensors ? 2 : 1;

  // The longer the delay the more jitter at higher speeds of propagation
  scheduleNextPropagation_((PROPAGATION_INTERVAL * delay) / divisor);
};

export const checkForNaN = (satPos: Float32Array, satVel: Float32Array): void => {
  // len is the last propagated index, so the bound is inclusive
  for (let i = 0; i <= len; i++) {
    if (isNaN(satPos[i * 3]) || isNaN(satPos[i * 3 + 1]) || isNaN(satPos[i * 3 + 2])) {
      resetPosition(satPos, i);
      resetVelocity(satVel, i);
    }
  }
};

export const updateSatCache = (now: Date, j: number, gmst: GreenwichMeanSiderealTime, gmstNext: number, isSunExclusion: boolean, cycleDtSec = 0) => {
  const badObjectIds: number[] = [];
  // Recomputed lazily once per cycle; the previous per-satellite sunTeme() calls
  // cost tens of milliseconds per cycle in sunlight view
  cycleSunEci_ = null;

  let i = -1;
  // Using a while loop since some methods may update multiple cache objects

  while (i < len) {
    i++; // At the beginning so i starts at 0
    let isContinue = false;

    // Don't use satnum because of VIMPEL objects
    if (objCache[i].satrec) {
      // Off-screen satellites: skip SGP4 most cycles, extrapolate with velocity instead
      // Stagger by satellite index so SGP4 corrections are spread across cycles
      if (isOnScreen_.length > i && !isOnScreen_[i] && (tierCycleCounter_ + i) % OFF_SCREEN_UPDATE_INTERVAL_ !== 0) {
        if (cycleDtSec > 0) {
          const i3 = i * 3;

          satPos[i3] += satVel[i3] * cycleDtSec;
          satPos[i3 + 1] += satVel[i3 + 1] * cycleDtSec;
          satPos[i3 + 2] += satVel[i3 + 2] * cycleDtSec;
        }
        continue;
      }
      isContinue = !updateSatellite(now, i, gmst, j, isSunExclusion, badObjectIds);
    } else if (objCache[i].ra) {
      updateStar(i, now, gmst);
      resetVelocity(satVel, i);
    } else if (typeof objCache[i].lat === 'number') {
      updateLandObject(i, gmst);
      resetVelocity(satVel, i);
    } else if (objCache[i].latList) {
      isContinue = !updateMissile(i, now, gmstNext, gmst);
    }

    if (!isContinue) {
      isResetSatOverfly = false;

      /*
       * Markers always come last, if we are at this part of the code
       * then it is time to reset every non-active marker back to 0,0,0
       * if this isnt a marker then they must be turned off
       */
      if (objCache[i].isMarker) {
        resetInactiveMarkers(i);
        break;
      }
    }
  }

  // A stale catalog can produce hundreds of reentries in the first tick. Send one
  // notification before its position frame, preserving the single-id protocol.
  if (badObjectIds.length === 1) {
    postMessage({ badObjectId: badObjectIds[0], seqNum: catalogSeqNum });
  } else if (badObjectIds.length > 1) {
    postMessage({ badObjectIds, seqNum: catalogSeqNum });
  }
};

export const updateStar = (i: number, _now: Date, _gmst: GreenwichMeanSiderealTime): void => {
  const ra = objCache[i].ra!;
  const dec = objCache[i].dec!;

  // J2000 RA/Dec → cartesian (already in the inertial frame, no GMST rotation needed)
  const cosDec = Math.cos(dec);

  satPos[i * 3] = STAR_DISTANCE * cosDec * Math.cos(ra);
  satPos[i * 3 + 1] = STAR_DISTANCE * cosDec * Math.sin(ra);
  satPos[i * 3 + 2] = STAR_DISTANCE * Math.sin(dec);
};
/**
 * WGS84 geodetic missile sample (degrees, km above the ellipsoid) to ECI km. Both samples of the
 * cruncher's missile finite-difference velocity go through this one function.
 */
export const missileLlaDegToEci = (latDeg: number, lonDeg: number, altKm: number, gmst: number): TemeVec3<Kilometers> =>
  llaRad2eci({ lat: (latDeg * DEG2RAD) as Radians, lon: (lonDeg * DEG2RAD) as Radians, alt: altKm as Kilometers }, gmst);

/**
 * Finite-difference missile velocity: next trajectory point minus the current satPos (km per
 * step), averaged with the previous estimate once one exists. Reset at the first point.
 */
const updateMissileVelocity_ = (i: number, lastTime: number, next: TemeVec3<Kilometers>): void => {
  const i3 = i * 3;

  if (lastTime === 0) {
    resetVelocity(satVel, i);

    return;
  }

  const dx = next.x - satPos[i3];
  const dy = next.y - satPos[i3 + 1];
  const dz = next.z - satPos[i3 + 2];

  if (satVel[i3] === 0 && satVel[i3 + 1] === 0 && satVel[i3 + 2] === 0) {
    satVel[i3] = dx;
    satVel[i3 + 1] = dy;
    satVel[i3 + 2] = dz;
  } else {
    satVel[i3] = (satVel[i3] + dx) * 0.5;
    satVel[i3 + 1] = (satVel[i3 + 1] + dy) * 0.5;
    satVel[i3 + 2] = (satVel[i3 + 2] + dz) * 0.5;
  }
};

/** A missing or negative trajectory index starts at 0. */
const normalizeMissileLastTime_ = (lastTime: number | undefined): number => (lastTime !== undefined && lastTime >= 0 ? lastTime : 0);

/**
 * New in-view flag for a missile: 0 with no sensors; otherwise a flag already at 1 stays 1, else 1 when any sensor
 * has the missile in its field of view.
 * @param current The missile's current satInView flag
 * @param sensorList Sensors to test, in order
 * @param positionEcf Missile position in ECEF km
 */
export const missileInViewFlag = (current: number, sensorList: Pick<DetailedSensor, 'llaRad' | 'isRaeInFov'>[], positionEcf: EcefVec3<Kilometers>): number => {
  if (sensorList.length === 0) {
    return 0;
  }
  let flag = current;

  for (const sensor of sensorList) {
    if (flag === 1) {
      break;
    }
    const rae = ecefRad2rae(sensor.llaRad(), positionEcf);

    flag = sensor.isRaeInFov(rae.az, rae.el, rae.rng) ? 1 : 0;
  }

  return flag;
};

export const updateMissile = (i: number, now: Date, gmstNext: number, gmst: GreenwichMeanSiderealTime): boolean => {
  const missile = objCache[i];

  if (!missile.active) {
    satPos[i * 3] = 0;
    satPos[i * 3 + 1] = 0;
    satPos[i * 3 + 2] = 0;

    return false; // Skip inactive missiles
  }

  // Guard: Ensure missile has required properties
  if (!missile.altList || !missile.latList || !missile.lonList || missile.startTime === undefined) {
    return false;
  }

  const tLen = missile.altList.length;

  // Map sim time to a trajectory index (each point is 1 second). Clamp to the trajectory: before
  // launch hold at the pad (index 0); after the final point hold at the impact point (tLen-1).
  // The previous "first t where startTime+t*1000 >= now" loop left the index at 0 when sim time
  // ran past the trajectory end, snapping impacted missiles back to their launch site.
  const curMissivarTime = Math.max(0, Math.min(Math.ceil((now.getTime() - missile.startTime) / 1000), tLen - 1));

  missile.lastTime = normalizeMissileLastTime_(missile.lastTime);

  // Look one point ahead for the velocity estimate, but never past the last point (avoids reading
  // undefined lat/lon/alt — which produced NaN velocity — once the missile reaches impact).
  const timeIndex = Math.min(missile.lastTime + 1, tLen - 1);
  const lat = missile.latList[timeIndex];
  const lon = missile.lonList[timeIndex];
  const alt = missile.altList[timeIndex];

  updateMissileVelocity_(i, missile.lastTime, missileLlaDegToEci(lat, lon, alt, gmstNext));

  // Interpolate between the two bounding 1-second samples by the fractional elapsed time so the
  // value glides instead of stair-stepping once per second, and convert with the WGS84 geodetic
  // llaRad2eci (matching the rendered dot, the trajectory line, and MissileObject.eci()). The
  // velocity sample above goes through the same function, so the finite difference never mixes
  // a spherical and an ellipsoidal point. (The rendered dot is recomputed on the main thread
  // every frame; this worker value feeds the 1 Hz sensor in-view check below.)
  const sample = interpolateMissileSample(missile.latList, missile.lonList, missile.altList, missile.startTime, now.getTime());
  const missileEci = missileLlaDegToEci(sample.lat, sample.lon, sample.alt, gmst);

  satPos[i * 3] = missileEci.x;
  satPos[i * 3 + 1] = missileEci.y;
  satPos[i * 3 + 2] = missileEci.z;

  missile.lastTime = curMissivarTime;

  const x = <Kilometers>satPos[i * 3];
  const y = <Kilometers>satPos[i * 3 + 1];
  const z = <Kilometers>satPos[i * 3 + 2];

  const positionEcf = eci2ecef({ x, y, z }, gmst);

  if (eci2lla({ x, y, z }, gmst).alt <= 150 && !missile.latList) {
    missile.active = false;
  }

  satInView[i] = missileInViewFlag(satInView[i], sensors, positionEcf);

  return true;
};
export const updateLandObject = (i: number, gmst: GreenwichMeanSiderealTime): void => {
  const landObject = objCache[i] as unknown as LandObject;

  const lla = {
    lat: (landObject.lat * DEG2RAD) as Radians,
    lon: (landObject.lon * DEG2RAD) as Radians,
    alt: (landObject.alt + GROUND_BUFFER_DISTANCE) as Kilometers,
  };
  // WGS84 geodetic position (llaRad2eci): GROUND_BUFFER_DISTANCE above the ellipsoid along the
  // geodetic normal, the same point as the site's own eci() plus the buffer.
  const eci = llaRad2eci(lla, gmst);

  satPos[i * 3] = eci.x;
  satPos[i * 3 + 1] = eci.y;
  satPos[i * 3 + 2] = eci.z;
};

/**
 * Validates an imprecise/old-elset satellite's altitude against its apogee/perigee band;
 * throws 'Impossible orbit' when out of band.
 *
 * Uses the geocentric radius the caller already computed instead of an iterative geodetic
 * conversion: the spherical approximation is within ~30 km of geodetic height, absorbed by
 * widening the band margins. The old 20-iteration trig loop cost ~28 ms per cycle for a
 * full catalog of stale elsets (every satellite takes this path when elsets are >20 days old).
 */
const validateImpreciseOrbitAltitude_ = (i: number, rMag: number): void => {
  const alt = rMag - RADIUS_OF_EARTH;

  const apogee = objCache[i].apogee ?? Infinity;
  const perigee = objCache[i].perigee ?? 0;

  if (alt > apogee + 1030 || alt < perigee - 130) {
    throw new Error('Impossible orbit');
  }
};

/** Writes a satellite's validated TEME position/velocity into the shared arrays. Returns false on NaN propagation; throws 'Impossible orbit' for unbound/sub-surface/out-of-band orbits. */
const writeValidatedSatState_ = (i: number, m: number, pv: { position: TemeVec3; velocity: TemeVec3<KilometersPerSecond> }): boolean => {
  if (isNaN(pv.position.x) || isNaN(pv.position.y) || isNaN(pv.position.z)) {
    return false;
  }

  // Specific orbital energy: E = v²/2 - μ/r. Positive = unbound (impossible for cataloged satellite).
  // Also reject positions inside Earth (rMag < 6350 km, below polar radius).
  const rMag = Math.sqrt(pv.position.x * pv.position.x + pv.position.y * pv.position.y + pv.position.z * pv.position.z);
  const vMagSq = pv.velocity.x * pv.velocity.x + pv.velocity.y * pv.velocity.y + pv.velocity.z * pv.velocity.z;

  if (0.5 * vMagSq - 398600.4418 / rMag > 0 || rMag < 6350) {
    throw new Error('Impossible orbit');
  }

  satPos[i * 3] = pv.position.x;
  satPos[i * 3 + 1] = pv.position.y;
  satPos[i * 3 + 2] = pv.position.z;

  satVel[i * 3] = pv.velocity.x;
  satVel[i * 3 + 1] = pv.velocity.y;
  satVel[i * 3 + 2] = pv.velocity.z;

  /*
   * Make sure that objects with an imprecise orbit or an old elset
   * are not failing to propagate
   */
  if (objCache[i].satrec.isimp || m / 1440 > 20) {
    validateImpreciseOrbitAltitude_(i, rMag);
  }

  return true;
};

/**
 * Deactivates a reentry and zeroes its position and velocity.
 */
const markSatelliteAsBad_ = (i: number): void => {
  // This is probably a reentry and should be skipped from now on.
  objCache[i].active = false;

  satPos[i * 3] = 0;
  satPos[i * 3 + 1] = 0;
  satPos[i * 3 + 2] = 0;

  satVel[i * 3] = 0;
  satVel[i * 3 + 1] = 0;
  satVel[i * 3 + 2] = 0;
};

/** Sun ECI position computed once per propagation cycle (identical for every satellite). */
let cycleSunEci_: ReturnType<typeof sunTeme> | null = null;

/**
 * Updates a satellite's sunlight status (umbral/penumbral/sun) into the satInSun array.
 */
const updateSatelliteSunStatus_ = (i: number, now: Date, position: TemeVec3): void => {
  cycleSunEci_ ??= sunTeme(now);
  const lighting = Sun.lightingRatio(new Vector3D(position.x, position.y, position.z), cycleSunEci_);

  satInSun[i] = SunStatus.SUN;

  if (lighting < 0.05) {
    satInSun[i] = SunStatus.UMBRAL;
  } else if (lighting < 1.0) {
    satInSun[i] = SunStatus.PENUMBRAL;
  }
};

/**
 * Updates the satInView flag for a satellite against every active sensor (multi-sensor case).
 */
const updateSatelliteInViewMulti_ = (i: number, position: TemeVec3, gmst: GreenwichMeanSiderealTime): void => {
  for (const sensor of sensors) {
    // Skip satellites in the dark if you are an optical sensor
    if (sensor.type === SpaceObjectType.OPTICAL && satInSun[i] === SunStatus.UMBRAL) {
      continue;
    }
    if (satInView[i] === 1) {
      // If the satellite is already in view, skip the rest of the sensors
      break;
    }

    let rae: RaeVec3<Kilometers, Degrees>;

    try {
      const positionEcf: EcefVec3 = eci2ecef(position, gmst); // pv.position is called positionEci originally

      rae = ecefRad2rae(sensor.llaRad(), positionEcf);
    } catch {
      continue;
    }
    satInView[i] = sensor.isRaeInFov(rae.az, rae.el, rae.rng) ? 1 : 0;
  }
};

/**
 * Updates the satInView flag for a satellite against the single selected sensor.
 */
const updateSatelliteInViewSingle_ = (i: number, position: TemeVec3, gmst: GreenwichMeanSiderealTime): void => {
  const rae = ecefRad2rae(sensors[0].llaRad(), eci2ecef(position, gmst));

  // If it is an optical sensor and the satellite is in the dark, skip it
  if (!(sensors[0].type === SpaceObjectType.OPTICAL && satInSun[i] === SunStatus.UMBRAL)) {
    satInView[i] = sensors[0].isRaeInFov(rae.az, rae.el, rae.rng) ? 1 : 0;
  }
};

export const updateSatellite = (now: Date, i: number, gmst: GreenwichMeanSiderealTime, j: number, isSunExclusion: boolean, badObjectIds?: number[]): boolean => {
  const satelliteData = objCache[i] as unknown as Satellite; // This is checked in updateSatCache

  // Skip reentries
  if (!satelliteData.active) {
    return false;
  }
  const m = (j - satelliteData.satrec.jdsatepoch) * 1440.0; // 1440 = minutes_per_day
  const pv = Sgp4.propagate(satelliteData.satrec, m) as { position: TemeVec3; velocity: TemeVec3<KilometersPerSecond> };

  try {
    if (!writeValidatedSatState_(i, m, pv)) {
      return false;
    }
  } catch {
    markSatelliteAsBad_(i);
    if (badObjectIds) {
      badObjectIds.push(i);
    } else {
      postMessage({ badObjectId: i, seqNum: catalogSeqNum });
    }

    return false;
  }

  if (isSunlightView) {
    updateSatelliteSunStatus_(i, now, pv.position);
  }

  if (isSensor && isSunExclusion) {
    // Daylight at an optical site: nothing is in view, and the flags from the
    // last dark pass must not linger on the dots.
    satInView[i] = 0;
  } else if (isSensor) {
    satInView[i] = 0; // 0 = FALSE - Default in case no sensor selected
    if (isSensors) {
      updateSatelliteInViewMulti_(i, pv.position, gmst);
      // Skip Calculating Lookangles if No Sensor is Selected
    } else if (isSensor) {
      updateSatelliteInViewSingle_(i, pv.position, gmst);
    }
  }

  return true;
};
export const isCanSkipMarkers = () => (!isResetSatOverfly && !isResetFOVBubble && markerMode === MarkerMode.OFF) || isLowPerf;
export const resetInactiveMarkers = (i: number) => {
  for (; i < len; i++) {
    if (!objCache[i].active) {
      len -= fieldOfViewSetLength;
      break;
    }
    resetPosition(satPos, i);
    resetVelocity(satVel, i);
    objCache[i].active = false;
  }
};

let missedTransfer = false;

export const sendDataToSatSet = () => {
  // satPos/satVel are live propagation state reused every tick; transferring
  // them directly would detach the worker's own buffers. Copy into per-send
  // buffers so those (and only those) can be transferred instead of cloned.
  let sendPos: Float32Array;
  let sendVel: Float32Array;

  try {
    sendPos = satPos.slice();
    sendVel = satVel.slice();
    missedTransfer = false;
  } catch (error) {
    // Return to the propagation scheduler. Surface sustained pressure instead of spinning.
    if (missedTransfer || !isBufferAllocationFailure(error)) {
      throw error;
    }
    missedTransfer = true;

    return;
  }

  const postMessageArray = <PositionCruncherOutgoingMsg>{
    satPos: sendPos,
    satVel: sendVel,
    gmst: lastGmst,
    seqNum: catalogSeqNum,
  };
  // Add In View Data if Sensor Selected

  if (isSensor) {
    postMessageArray.satInView = satInView;
  } else {
    postMessageArray.satInView = EMPTY_INT8_ARRAY;
  }
  // Add Sun View Data if Enabled
  if (isSunlightView) {
    postMessageArray.satInSun = satInSun;
  } else {
    postMessageArray.satInSun = EMPTY_INT8_ARRAY;
  }
  // If there is at least one sensor showing markers
  if (sensorMarkerArray.length >= 1) {
    postMessageArray.sensorMarkerArray = sensorMarkerArray;
  } else {
    postMessageArray.sensorMarkerArray = [];
  }

  try {
    /*
     * One transferred message is strictly cheaper than the two structured
     * clones this used to send (pos and vel split "to avoid CPU overload"
     * predates transferables). Transfer ONLY the per-send pos/vel copies —
     * satInView/satInSun are live worker state and may be the shared
     * EMPTY_INT8_ARRAY sentinel, so they are cloned, not transferred.
     * SharedArrayBuffer stays off the table: COOP/COEP would break embeds.
     * Merging pos+vel into one message also removes the old window where the
     * main thread could observe a fresh position with a stale velocity.
     */
    postMessage(postMessageArray, { transfer: [sendPos.buffer, sendVel.buffer] });
  } catch (e) {
    if (!process) {
      throw e;
    }
  }
};
