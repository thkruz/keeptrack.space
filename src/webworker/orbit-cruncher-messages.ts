/**
 * Orbit Cruncher Web Worker Message Types
 *
 * Typed message interfaces for communication between the main thread
 * and the orbitCruncher web worker. Follows the same pattern as
 * position-cruncher-messages.ts and color-worker-messages.ts.
 */

import { Degrees, Kilometers, SatelliteRecord } from '@ootk/src/main';

// ─── Message Type Enum ──────────────────────────────────────────────────────

export const enum OrbitCruncherMsgType {
  INIT = 0,
  SATELLITE_UPDATE = 1,
  MISSILE_UPDATE = 2,
  CHANGE_ORBIT_TYPE = 3,
  SETTINGS_UPDATE = 4,
  /** Worker → Main: orbit points calculated */
  RESPONSE_DATA = 5,
  /** Main -> Worker: replace satrecs for many objects without computing any orbit (embed bulk upsert). */
  SATELLITE_TLE_BATCH = 6,
}

export enum OrbitDrawTypes {
  ORBIT,
  TRAIL,
}

// ─── Incoming Messages (Main Thread → Worker) ───────────────────────────────

export interface OrbitCruncherInMsgInit {
  typ: OrbitCruncherMsgType.INIT;
  orbitFadeFactor?: number;
  objData: string;
  numSegs: number;
  numberOfOrbitsToDraw?: number;
  /** Catalog-swap sequence number. Worker rejects update messages older than the last INIT. */
  seqNum?: number;
}

export interface OrbitCruncherInMsgSatelliteTleBatch {
  typ: OrbitCruncherMsgType.SATELLITE_TLE_BATCH;
  ids: number[];
  tle1s: string[];
  tle2s: string[];
  seqNum?: number;
}

export interface OrbitCruncherInMsgSatelliteUpdate {
  typ: OrbitCruncherMsgType.SATELLITE_UPDATE;
  id: number;
  /** Simulation time (ms since epoch) — computed on main thread to avoid worker scheduling skew */
  simulationTime: number;
  tle1?: string;
  tle2?: string;
  isEcfOutput: boolean;
  isPolarViewEcf?: boolean;
  seqNum?: number;
  /**
   * Sun position in TEME (km) at `simulationTime`, computed on the main thread with
   * `sunTeme()`. One vector per request: the Sun moves under 0.05 deg per LEO
   * period, and about 1 deg over a GEO/deep-space day, which is acceptable for
   * a visual cue. Omitted (or `isDrawOrbitEclipse` false) disables dimming.
   */
  sunEci?: [number, number, number];
  /** Dim the vertices that sit in Earth's shadow. */
  isDrawOrbitEclipse?: boolean;
  /** Multiplier applied to a shadowed vertex's alpha (0..1). */
  orbitEclipseAlpha?: number;
}

export interface OrbitCruncherInMsgMissileUpdate {
  typ: OrbitCruncherMsgType.MISSILE_UPDATE;
  id: number;
  /** Simulation time (ms since epoch) — computed on main thread to avoid worker scheduling skew */
  simulationTime: number;
  latList?: Degrees[];
  lonList?: Degrees[];
  altList?: Kilometers[];
  /**
   * Launch epoch (ms since Unix epoch) of sample index 0. Each sample sits one
   * second later (the 1 Hz cadence the position cruncher indexes by), so the
   * worker can rotate every sample to ECI with the GMST at *its* time instead of
   * one GMST for the whole arc — which otherwise spins a multi-hour trajectory
   * (e.g. a GEO intercept) far off its dots.
   */
  startTime?: number;
  isEcfOutput: boolean;
  isPolarViewEcf?: boolean;
  seqNum?: number;
}

export interface OrbitCruncherInMsgChangeOrbitType {
  typ: OrbitCruncherMsgType.CHANGE_ORBIT_TYPE;
  orbitType: OrbitDrawTypes;
}

export interface OrbitCruncherInMsgSettingsUpdate {
  typ: OrbitCruncherMsgType.SETTINGS_UPDATE;
  numberOfOrbitsToDraw: number;
  /** New orbit fade factor; omitted keeps the current one. */
  orbitFadeFactor?: number;
}

export type OrbitCruncherInMsgs =
  | OrbitCruncherInMsgInit
  | OrbitCruncherInMsgSatelliteUpdate
  | OrbitCruncherInMsgSatelliteTleBatch
  | OrbitCruncherInMsgMissileUpdate
  | OrbitCruncherInMsgChangeOrbitType
  | OrbitCruncherInMsgSettingsUpdate;

// ─── Outgoing Messages (Worker → Main Thread) ──────────────────────────────

export interface OrbitCruncherOutMsgPoints {
  typ: OrbitCruncherMsgType.RESPONSE_DATA;
  /**
   * Orbit path vertices RELATIVE to `anchor` (x, y, z, alpha per vertex). The
   * subtraction happens in the worker in float64, BEFORE the float32 write, so
   * near-anchor vertices survive the float32 buffer with sub-mm precision. At
   * full orbital magnitude (~42164 km for GEO) one float32 ULP is ~4 m and its
   * per-frame rounding re-roll made ECF orbit lines visibly shiver when zoomed
   * in; the renderer re-adds the anchor via a float64-computed uniform.
   */
  pointsOut: Float32Array;
  /**
   * Float64 anchor (the first computed path point) in the same frame as
   * `pointsOut` (ECEF when isEcfOutput/isPolarViewEcf, TEME otherwise).
   * [0, 0, 0] for empty/invalid responses.
   */
  anchor: [number, number, number];
  satId: number;
  /** Echoes the seqNum the worker was on when it produced these points. Main thread drops stale responses. */
  seqNum?: number;
  /** Julian date of sample 0. Set for TLE satellites only (missile and empty responses omit it). */
  sampleJd0?: number;
  /** Minutes between consecutive samples. Set together with {@link sampleJd0}. */
  sampleStepMin?: number;
  /** True when the points are Earth-fixed (ECF output or polar view), false for TEME. */
  isEcf?: boolean;
}

// ─── Object Cache Types (used inside the worker) ───────────────────────────

export interface OrbitCruncherOtherObject {
  ignore: true;
}

export interface OrbitCruncherSatelliteObject {
  /** Constructed the first time this line is drawn. A rejected TLE is cached as null. */
  satrec?: SatelliteRecord | null;
  tle1: string;
  tle2: string;
}

export interface OrbitCruncherMissileObject {
  missile: true;
  latList: Degrees[];
  lonList: Degrees[];
  altList: Kilometers[];
  /** Launch epoch (ms) of sample 0; enables per-sample GMST. See the update message. */
  startTime?: number;
}

export type OrbitCruncherCachedObject = OrbitCruncherOtherObject | OrbitCruncherSatelliteObject | OrbitCruncherMissileObject;
