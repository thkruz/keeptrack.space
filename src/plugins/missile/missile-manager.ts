/* eslint-disable max-params */
/* eslint-disable max-statements */
/* eslint-disable max-lines-per-function */
import { MissileObject } from '@app/app/data/catalog-manager/MissileObject';
import { fetchJson } from '@app/app/data/fetch-json';
import { DetailedSensor } from '@app/app/sensors/DetailedSensor';
import { MissileParams, ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { RADIUS_OF_EARTH } from '@app/engine/utils/constants';
import { jday } from '@app/engine/utils/transforms';
import { t7e } from '@app/locales/keys';
import { ScenarioManagementPlugin } from '@app/plugins/scenario-management/scenario-management';
import { TimeSlider } from '@app/plugins/time-slider/time-slider';
import {
  DEG2RAD,
  Degrees,
  ecefRad2rae,
  eci2ecef,
  eci2lla,
  Kilometers,
  KilometersPerSecond,
  llaRad2eci,
  MILLISECONDS_TO_DAYS,
  RAD2DEG,
  Radians,
  Sgp4,
  SpaceObjectType,
  TemeVec3,
} from '@ootk/src/main';
import { SettingsMenuPlugin } from '../settings-menu/settings-menu';
import { generateBallisticTrajectory } from './ballistic-trajectory';
import { ChinaICBM, FraSLBM, globalBMTargets, NorthKoreanBM, RussianICBM, USATargets, UsaICBM, ukSLBM } from './missile-data';
import {
  expandTrajectoryToMirv,
  expandTrajectoryToTargets,
  findSeparationIndex,
  GroundTrack,
  generateFootprint,
  RvTarget,
  retargetDescent,
  warheadCountForDesc,
} from './missile-mirv';
import { MissileSimulation } from './missile-simulation';
import { MissileSpec, MissileTrajectory } from './missile-types';
import { isSubmarineLaunch, planSubmarineBoats, SubLaunchEntry } from './sub-launch';

/**
 * Raw shape of one entry in a mass-raid / simulation JSON file, as baked by the scenario generators
 * and consumed by {@link MassRaidPre}. `ON`/`C` are the baked object-name and country codes copied
 * onto `name`/`country`. Several fields are rewritten in place before the MissileObject is built
 * (startTime, name, country, and the lat/lon/altLists when a submarine boat re-flies the bus), so
 * they are mutable. `rvTargets` is absent on legacy files, which fall back to a designator footprint.
 */
interface RawMassRaidMissile {
  ON: string;
  C: string;
  desc: string;
  active: boolean;
  type: SpaceObjectType;
  latList: Degrees[];
  lonList: Degrees[];
  altList: Kilometers[];
  startTime: number;
  name: string;
  country: string;
  rvTargets?: RvTarget[];
}

const missileArray: MissileObject[] = [];

let isMassRaidLoaded = false;

/**
 * Bound the scenario timeline to the union of every active missile in the catalog: earliest launch
 * → latest impact (each trajectory point is 1 second in the cruncher's index→time mapping).
 *
 * Recomputed whenever missiles are added, so the window expands to cover the whole mass raid, or
 * every custom missile launched so far (start = earliest of any, stop = latest of any). No-op when
 * the scenario plugin isn't loaded or no active missiles remain - clearMissiles() releases the
 * bounds in that case.
 */
const activeMissileWindow_ = (): { minStartMs: number; maxEndMs: number } => {
  const catalogManagerInstance = ServiceLocator.getCatalogManager();
  const firstMissileId = catalogManagerInstance.missileSats - settingsManager.maxMissiles;
  let minStartMs = Infinity;
  let maxEndMs = -Infinity;

  for (let id = firstMissileId; id < catalogManagerInstance.missileSats; id++) {
    const missile = catalogManagerInstance.objectCache[id] as MissileObject | undefined;

    if (!missile?.isMissile() || !missile.active || !missile.altList?.length) {
      continue;
    }

    minStartMs = Math.min(minStartMs, missile.startTime);
    maxEndMs = Math.max(maxEndMs, missile.startTime + (missile.altList.length - 1) * 1000);
  }

  return { minStartMs, maxEndMs };
};

const boundScenarioToActiveMissiles_ = (): void => {
  const scenarioPlugin = PluginRegistry.getPlugin(ScenarioManagementPlugin);

  if (!scenarioPlugin) {
    return;
  }

  const { minStartMs, maxEndMs } = activeMissileWindow_();

  if (minStartMs === Infinity) {
    return; // No active missiles to bound
  }

  scenarioPlugin.updateScenario({ startTime: new Date(minStartMs), endTime: new Date(maxEndMs) });
  PluginRegistry.getPlugin(TimeSlider)?.updateSliderPosition();
};

const collectSubEntries_ = (newMissileArray: RawMassRaidMissile[]): SubLaunchEntry[] => {
  const subEntries: SubLaunchEntry[] = [];

  for (let i = 0; i < newMissileArray.length; i++) {
    const raw = newMissileArray[i];

    if (isSubmarineLaunch(raw.desc) && raw.altList?.length >= 2) {
      const li = raw.altList.length - 1;

      subEntries.push({ index: i, desc: String(raw.desc), targetLat: raw.latList[li], targetLon: raw.lonList[li] });
    }
  }

  return subEntries;
};

const reflyFromHull_ = (raw: RawMassRaidMissile, boat: { launchLat: number; launchLon: number } | undefined): void => {
  if (boat && raw.altList?.length >= 2) {
    const li = raw.altList.length - 1;
    const traj = generateBallisticTrajectory(boat.launchLat, boat.launchLon, raw.latList[li], raw.lonList[li]);

    raw.latList = traj.latList;
    raw.lonList = traj.lonList;
    raw.altList = traj.altList;
  }
};

const rvPrimaryLabel_ = (raw: RawMassRaidMissile): string =>
  String(raw.desc ?? '')
    .split(' -> ')
    .slice(1)
    .join(' -> ');

const buildRvTracks_ = (raw: RawMassRaidMissile): (GroundTrack & { name: string })[] => {
  const rvTargets = raw.rvTargets ?? [];

  return rvTargets.length > 0
    ? expandTrajectoryToTargets(raw.latList, raw.lonList, raw.altList, rvTargets).map((r) => ({ ...r.track, name: r.name }))
    : expandTrajectoryToMirv(raw.latList, raw.lonList, raw.altList, warheadCountForDesc(raw.desc), MIRV_DEFAULT_SPREAD_KM).map((track) => ({ ...track, name: '' }));
};

const rvDescription_ = (rawDesc: string, trackName: string, launcher: string, primaryLabel: string, w: number, count: number): string => {
  let desc = rawDesc;

  // Each RV is labeled with its own distinct target ("launcher -> target"). The legacy
  // footprint path (no per-RV name) keeps the "(RV n/N)" suffix off the shared primary.
  if (trackName) {
    desc = `${launcher} -> ${trackName}`;
  } else if (count > 1) {
    desc = `${launcher} -> ${primaryLabel} (RV ${w + 1}/${count})`;
  }

  return desc;
};

interface RaidMissileArgs_ {
  raw: RawMassRaidMissile;
  track: GroundTrack & { name: string };
  x: number;
  desc: string;
  w: number;
  count: number;
  builtMissiles: MissileObject[];
}

const registerRaidMissile_ = ({ raw, track, x, desc, w, count, builtMissiles }: RaidMissileArgs_): void => {
  const catalogManagerInstance = ServiceLocator.getCatalogManager();
  const dotsManagerInstance = ServiceLocator.getDotsManager();
  const orbitManagerInstance = ServiceLocator.getOrbitManager();

  // Build the real MissileObject directly from the sim data and store that in the
  // catalog. Never stage raw JSON in the cache: a plain object has no class methods, so any
  // catalog read that runs updatePosVel() would call isStatic() on it and throw. The
  // MissileObject constructor already defaults velocity/totalVelocity to zero. (issue #1373)
  const missileObj = new MissileObject({
    id: x,
    name: `RV_${x}`,
    country: raw.country,
    desc,
    active: raw.active,
    type: raw.type,
    latList: track.latList,
    lonList: track.lonList,
    altList: track.altList,
    startTime: raw.startTime,
  } as unknown as MissileParams);

  // Children ride on top of the bus during ascent; hide them until separation.
  missileObj.hideUntilSeparation = w > 0;
  // The whole load flies as one bus until apogee, so tag every RV with the full
  // count: the visible ascent object (w === 0) then resolves to the deploy mesh
  // that shows this many reentry vehicles.
  missileObj.warheadCount = count;

  catalogManagerInstance.objectCache[x] = missileObj;
  builtMissiles.push(missileObj);

  // Seed the missile's initial position on the main thread. The position-cruncher worker
  // fills positionData asynchronously on its next cycle, but the doSearch('RV_') below runs
  // synchronously - without this seed every missile reads position {0,0,0} and is flagged as
  // "decayed" until the user searches a second time. The cruncher overwrites these with
  // matching values once it runs, so this only bridges the startup gap.
  const pv = missileObj.eci();

  if (pv && dotsManagerInstance.positionData) {
    dotsManagerInstance.positionData[x * 3] = pv.position.x;
    dotsManagerInstance.positionData[x * 3 + 1] = pv.position.y;
    dotsManagerInstance.positionData[x * 3 + 2] = pv.position.z;
  }

  catalogManagerInstance.satCruncherThread.sendNewMissile({
    id: missileObj.id,
    active: missileObj.active,
    type: missileObj.type,
    latList: missileObj.latList,
    lonList: missileObj.lonList,
    altList: missileObj.altList,
    startTime: missileObj.startTime,
  });

  orbitManagerInstance.updateOrbitBuffer(missileObj.id, missileObj);
};

// This function stalls Jest for multiple minutes.
/* istanbul ignore next */
export const MassRaidPre = async (time: number, simFile: string) => {
  missileManager.clearMissiles();

  // Preset scenario paths are app-relative (e.g. 'simulation/Exchange_...json'). Root them at the
  // install directory so they resolve identically under '/', '/app/', and subpath deployments
  // rather than against the current document URL. fetchJson then rejects with an actionable error
  // (naming the file + status) instead of the opaque "Unexpected token '<'" that results when a
  // missing file causes the SPA index.html to be served in its place.
  const url = /^(?:https?:)?\/\//u.test(simFile) || simFile.startsWith('/') ? simFile : `${settingsManager.installDirectory}${simFile}`;

  await fetchJson<RawMassRaidMissile[]>(url).then((newMissileArray) => {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const satSetLen = catalogManagerInstance.missileSats;

    // Collect the real MissileObjects we build below (not the raw JSON) so the
    // per-frame orbit redraw in the plugin's updateLoop_ reads a correct catalog
    // id off each entry. The raw JSON carries no id, and even the legacy files'
    // baked ids were stale relative to the runtime catalog slot.
    const builtMissiles: MissileObject[] = [];
    const maxMissiles = settingsManager.maxMissiles;
    const firstSlot = satSetLen - maxMissiles;
    let slotOffset = 0; // running index into the missile reservation

    // Submarine launchers are baked from a homeport placeholder over land. Plan all of them up
    // front: gather each nation's SLBM buses onto a realistic number of hulls (never more than the
    // real class fleet) placed at distinct open-ocean patrol points spread across the class's
    // basins, so the raid shows a plausible handful of well-separated boats rather than one
    // submarine per missile. Each bus then re-flies from its assigned hull to its own baked target.
    const subEntries = collectSubEntries_(newMissileArray);
    const boatPositions = planSubmarineBoats(subEntries);

    for (let i = 0; i < newMissileArray.length && slotOffset < maxMissiles; i++) {
      const raw = newMissileArray[i];

      raw.startTime = time;
      raw.name = raw.ON;
      raw.country = raw.C;

      // Re-fly this SLBM from its assigned hull to its baked primary aimpoint (the bus's last
      // sample). The primary target - and every reentry vehicle's baked target below - is
      // preserved, so each warhead's label keeps matching where it actually lands.
      reflyFromHull_(raw, boatPositions.get(i));

      // Fan the bus into one reentry vehicle per baked target: every RV shares the bus track to
      // apogee, then bends to its own distinct real aimpoint and carries that target's name, so
      // the warheads spread across separate targets instead of clustering on one. Files without
      // rvTargets (legacy) fall back to a designator-based footprint. Clamp to the slots left.
      const launcher = String(raw.desc ?? '').split(' -> ')[0];
      const primaryLabel = rvPrimaryLabel_(raw);
      const tracks = buildRvTracks_(raw);
      const count = Math.min(tracks.length, maxMissiles - slotOffset);

      for (let w = 0; w < count; w++) {
        const x = firstSlot + slotOffset;
        const track = tracks[w];

        // Each RV is labeled with its own distinct target ("launcher -> target"). The legacy
        // footprint path (no per-RV name) keeps the "(RV n/N)" suffix off the shared primary.
        const desc = rvDescription_(raw.desc, track.name, launcher, primaryLabel, w, count);

        registerRaidMissile_({ raw, track, x, desc, w, count, builtMissiles });
        slotOffset++;
      }
    }
    missileManager.missilesInUse = slotOffset;
    missileManager.missileArray = builtMissiles;
  });

  ServiceLocator.getUiManager().toast(t7e('plugins.MissileSimulatorPlugin.msgs.massRaidLoaded'), ToastMsgType.normal);
  settingsManager.searchLimit = Math.max(settingsManager.searchLimit, settingsManager.maxMissiles);
  SettingsMenuPlugin.syncOnLoad();

  isMassRaidLoaded = true;

  // Bound the scenario timeline to the raid window (launch → last impact). Outside this range the
  // cruncher has no trajectory data, so missiles would otherwise sit at the launch site; the
  // scenario plugin clamps sim time to these bounds and pauses at the edges.
  boundScenarioToActiveMissiles_();

  // The missiles were just activated in objectCache, but in worker-mode the color worker only has
  // the typed-array snapshot taken at catalog init (active=0 for these slots). Without this nudge
  // it keeps coloring them transparent, so the group orbit overlay skips them on alpha (they only
  // appear on hover, which ignores the color buffer). Rebuilds the worker's catalog + recolors.
  ServiceLocator.getColorSchemeManager().notifyObjectsChanged();

  ServiceLocator.getUiManager().doSearch('RV_');
};

export const clearMissiles = () => {
  const uiManagerInstance = ServiceLocator.getUiManager();
  const catalogManagerInstance = ServiceLocator.getCatalogManager();

  uiManagerInstance.doSearch('');
  const satSetLen = catalogManagerInstance.missileSats;

  for (let i = 0; i < settingsManager.maxMissiles; i++) {
    const x = satSetLen - settingsManager.maxMissiles + i;

    const missileObj: MissileObject = <MissileObject>catalogManagerInstance.getObject(x);

    missileObj.active = false;
    missileObj.latList = [];
    missileObj.lonList = [];
    missileObj.name = '';
    missileObj.startTime = 0;

    catalogManagerInstance.objectCache[x] = missileObj;
    // Set the velocity to 0 if it doesn't exist
    const cachedMissile = catalogManagerInstance.objectCache[x] as unknown as { velocity?: TemeVec3<KilometersPerSecond>; totalVelocity?: number };

    cachedMissile.velocity ??= { x: 0, y: 0, z: 0 } as TemeVec3<KilometersPerSecond>;
    cachedMissile.totalVelocity ??= 0;

    catalogManagerInstance.satCruncherThread.sendNewMissile({
      id: missileObj.id,
      active: missileObj.active,
      type: missileObj.type,
      latList: missileObj.latList,
      lonList: missileObj.lonList,
      altList: missileObj.altList,
      startTime: missileObj.startTime,
    });

    if (missileObj.id) {
      const orbitManagerInstance = ServiceLocator.getOrbitManager();

      orbitManagerInstance.updateOrbitBuffer(missileObj.id, missileObj);
    }
  }
  missileManager.missilesInUse = 0;

  // Release the raid's scenario timeline bounds so the user can scrub freely again. MassRaidPre
  // calls clearMissiles() before loading, then re-applies fresh bounds, so this is a no-op there.
  PluginRegistry.getPlugin(ScenarioManagementPlugin)?.updateScenario({ startTime: null, endTime: null });
  PluginRegistry.getPlugin(TimeSlider)?.updateSliderPosition();
};

/** Default footprint radius (km) over which a MIRV's reentry vehicles fan out. */
export const MIRV_DEFAULT_SPREAD_KM = 75;

/** Input contract for {@link MirvAttack}. */
export interface MirvLaunchParams {
  launchLatitude: number;
  launchLongitude: number;
  targetLatitude: number;
  targetLongitude: number;
  /** Number of reentry vehicles (1-12). 1 is equivalent to a single normal launch. */
  warheadCount: number;
  startTime: number;
  description: string;
  length?: number;
  diameter?: number;
  burnRate?: number;
  maxRangeKm: number;
  country?: string;
  minAltitudeKm?: number;
  /** Footprint radius (km); defaults to {@link MIRV_DEFAULT_SPREAD_KM}. */
  spreadKm?: number;
}

/**
 * Shared coordinate bounds check for launch + target lat/lon. Returns a
 * human-readable error string, or null when every coordinate is in range.
 */
const validateLaunchBounds_ = (launchLat: number, launchLon: number, targetLat: number, targetLon: number): string | null => {
  if (launchLat > 90 || launchLat < -90) {
    return t7e('plugins.MissileSimulatorPlugin.errorMsgs.launchLatRange');
  }
  if (launchLon > 180 || launchLon < -180) {
    return t7e('plugins.MissileSimulatorPlugin.errorMsgs.launchLonRange');
  }
  if (targetLat > 90 || targetLat < -90) {
    return t7e('plugins.MissileSimulatorPlugin.errorMsgs.targetLatRange');
  }
  if (targetLon > 180 || targetLon < -180) {
    return t7e('plugins.MissileSimulatorPlugin.errorMsgs.targetLonRange');
  }

  return null;
};

/** Great-circle distance (km) between two lat/lon points. */
const greatCircleKm_ = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dp = (lat2 - lat1) * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;

  return 2 * RADIUS_OF_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
};

/**
 * Runs the ballistic flight simulation and returns the smoothed trajectory, or a
 * toast-ready error. Encapsulates the low-apogee retry (bump the burn rate and
 * re-solve) so both the single-missile and MIRV paths share one implementation.
 *
 * The rocket-integration model in {@link MissileSimulation} was tuned for ICBMs and
 * cannot fly short regional (IRBM/SRBM) arcs: fired at a nearby target it carries too
 * much energy, overshoots, and its solver now reports an error rather than baking a
 * corrupted track (the old behaviour was a NaN-tailed "success"). For any target that
 * is inside the missile's stated range but too short for the rocket model, fall back to
 * the analytic minimum-energy ballistic arc, which is well-behaved at every range and
 * always lands on the aimpoint. Genuinely out-of-range targets keep surfacing the error.
 */
const solveTrajectory_ = (spec: MissileSpec): { trajectory: MissileTrajectory } | { error: string; errorType: ToastMsgType } => {
  const result = new MissileSimulation(spec).run();

  if (result.kind === 'success') {
    // The simulation emits a smooth, full-precision great-circle track (samples are
    // interpolated, not snapped to a 0.01deg grid), so no post-smoothing is needed.
    return { trajectory: result.trajectory };
  }

  if (result.kind === 'lowApogee') {
    return solveTrajectory_({ ...spec, burnRate: (spec.burnRate || 0.042) * result.burnMultiplier });
  }

  // result.kind is 'error' or 'tooClose'. Try the analytic fallback for in-range shots.
  const arcKm = greatCircleKm_(spec.launchLatitude, spec.launchLongitude, spec.targetLatitude, spec.targetLongitude);

  if (arcKm >= 320 && arcKm <= spec.maxRangeKm) {
    try {
      return {
        trajectory: generateBallisticTrajectory(spec.launchLatitude, spec.launchLongitude, spec.targetLatitude, spec.targetLongitude),
      };
    } catch {
      // Degenerate geometry - fall through to the solver's original error.
    }
  }

  return { error: result.errorMessage, errorType: result.errorType };
};

/**
 * Writes a finished trajectory into a single pre-allocated missile slot: mutates
 * the catalog `MissileObject`, pushes it onto the active array, hands it to the
 * cruncher + orbit buffer, and seeds its main-thread position so it renders as
 * active immediately. Returns the object, or null if the slot is missing.
 *
 * The caller owns `missilesInUse` and the scenario-bounds refresh, so this can be
 * looped over for a MIRV without re-bounding per RV.
 */
const writeMissileToSlot_ = (
  slot: number,
  latList: Degrees[],
  lonList: Degrees[],
  altList: Kilometers[],
  maxAltitudeKm: number,
  startTime: number,
  desc: string,
  country?: string
): MissileObject | null => {
  const catalogManagerInstance = ServiceLocator.getCatalogManager();
  const missileObj = catalogManagerInstance.getObject(slot) as MissileObject | null;

  if (!missileObj) {
    return null;
  }

  missileObj.altList = altList;
  missileObj.latList = latList;
  missileObj.lonList = lonList;
  missileObj.active = true;
  missileObj.type = SpaceObjectType.BALLISTIC_MISSILE;
  missileObj.id = slot;
  missileObj.name = `RV_${slot}`;
  missileObj.desc = desc;
  missileObj.maxAlt = maxAltitudeKm; // used for zoom controls
  missileObj.startTime = startTime;
  if (country) {
    missileObj.country = country;
  }

  missileArray.push(missileObj);

  catalogManagerInstance.satCruncherThread.sendNewMissile({
    id: missileObj.id,
    active: missileObj.active,
    type: missileObj.type,
    latList,
    lonList,
    altList,
    startTime,
  });

  ServiceLocator.getOrbitManager().updateOrbitBuffer(slot, { latList, lonList, altList });

  // Seed the initial position on the main thread so the missile reads as active immediately,
  // rather than "decayed" (position {0,0,0}) until the async position-cruncher's first cycle.
  const dotsManagerInstance = ServiceLocator.getDotsManager();
  const pv = missileObj.eci();

  if (pv && dotsManagerInstance.positionData) {
    dotsManagerInstance.positionData[slot * 3] = pv.position.x;
    dotsManagerInstance.positionData[slot * 3 + 1] = pv.position.y;
    dotsManagerInstance.positionData[slot * 3 + 2] = pv.position.z;
  }

  return missileObj;
};

/**
 * @warning This function stalls Jest for multiple minutes.
 *
 * Designs the flight path of an intercontinental ballistic missile (ICBM) and
 * writes the result into the catalog at `MissileObjectNum`.
 *
 * As of PR 2 of issue #914, the physics simulation has been extracted into
 * [MissileSimulation](./missile-simulation.ts). This function now owns:
 *   - Argument validation (lat/lon/warheads/range bounds).
 *   - Catalog interaction (`getObject`, `satCruncherThread.sendNewMissile`,
 *     `orbitManager.updateOrbitBuffer`).
 *   - Writing the finished trajectory to the missile object.
 *   - The low-apogee retry recursion (preserved verbatim - the bug where this
 *     path returns 0 even when the recursive call succeeded is fixed in PR 4).
 *
 * The 14-positional signature and `1` / `0` return value are preserved for
 * backward compatibility; PR 4 will switch callers to `MissileSpec` /
 * `MissileLaunchResult`.
 */
// biome-ignore lint/complexity/useMaxParams: 14-positional signature kept for backward compatibility until PR 4 of #914 switches callers to MissileSpec
export const Missile = (
  CurrentLatitude: number,
  CurrentLongitude: number,
  TargetLatitude: number,
  TargetLongitude: number,
  NumberWarheads: number,
  MissileObjectNum: number,
  CurrentTime: number,
  MissileDesc: string,
  Length: number,
  Diameter: number,
  NewBurnRate: number,
  MaxMissileRange: number,
  country: string,
  minAltitude: number
) => {
  if (isMassRaidLoaded) {
    clearMissiles();
    const satSetLen = ServiceLocator.getCatalogManager().missileSats;

    MissileObjectNum = satSetLen - settingsManager.maxMissiles;
  }

  if (missileManager.missilesInUse >= settingsManager.maxMissiles) {
    missileManager.lastMissileErrorType = ToastMsgType.critical;
    missileManager.lastMissileError = t7e('plugins.MissileSimulatorPlugin.errorMsgs.maxMissiles');

    return 0;
  }

  // Dimensions of the rocket
  Length = Length || 17; // (m)
  Diameter = Diameter || 3.1; // (m)

  if (!areLaunchArgsValid_(CurrentLatitude, CurrentLongitude, TargetLatitude, TargetLongitude, NumberWarheads)) {
    return 0;
  }

  minAltitude ??= 0;

  const spec: MissileSpec = {
    launchLatitude: CurrentLatitude,
    launchLongitude: CurrentLongitude,
    targetLatitude: TargetLatitude,
    targetLongitude: TargetLongitude,
    numberOfWarheads: NumberWarheads,
    missileObjectNum: MissileObjectNum,
    startTime: CurrentTime,
    description: MissileDesc,
    length: Length,
    diameter: Diameter,
    burnRate: NewBurnRate,
    maxRangeKm: MaxMissileRange,
    country,
    minAltitudeKm: minAltitude,
  };

  const solved = solveTrajectory_(spec);

  if ('error' in solved) {
    missileManager.lastMissileErrorType = solved.errorType;
    missileManager.lastMissileError = solved.error;

    return 0;
  }

  const { trajectory } = solved;
  const written = writeMissileToSlot_(MissileObjectNum, trajectory.latList, trajectory.lonList, trajectory.altList, trajectory.maxAltitudeKm, CurrentTime, MissileDesc, country);

  publishWrittenMissile_(written);
  missileManager.missilesInUse++;
  missileManager.lastMissileErrorType = ToastMsgType.normal;
  missileManager.lastMissileError = t7e('plugins.MissileSimulatorPlugin.msgs.missileCreated').replace('{n}', MissileObjectNum.toString());

  return 1; // Successful Launch
};

const areLaunchArgsValid_ = (launchLat: number, launchLon: number, targetLat: number, targetLon: number, numberWarheads: number): boolean => {
  const boundsError = validateLaunchBounds_(launchLat, launchLon, targetLat, targetLon);

  if (boundsError) {
    missileManager.lastMissileErrorType = ToastMsgType.critical;
    missileManager.lastMissileError = boundsError;

    return false;
  }

  return !(numberWarheads > 12 || numberWarheads % 1 > 0);
};

const publishWrittenMissile_ = (written: MissileObject | null | undefined): void => {
  if (written) {
    missileManager.missileArray = missileArray;

    // Expand the scenario timeline to cover this missile alongside every other active one
    // (earliest launch → latest impact across all custom missiles).
    boundScenarioToActiveMissiles_();
  }
};

const isMirvLaunchAllowed_ = (params: MirvLaunchParams, count: number): boolean => {
  const boundsError = validateLaunchBounds_(params.launchLatitude, params.launchLongitude, params.targetLatitude, params.targetLongitude);

  if (boundsError) {
    missileManager.lastMissileErrorType = ToastMsgType.critical;
    missileManager.lastMissileError = boundsError;

    return false;
  }

  if (missileManager.missilesInUse + count > settingsManager.maxMissiles) {
    missileManager.lastMissileErrorType = ToastMsgType.critical;
    missileManager.lastMissileError = t7e('plugins.MissileSimulatorPlugin.errorMsgs.maxMissiles');

    return false;
  }

  return true;
};

const buildBusSpec_ = (params: MirvLaunchParams, count: number): MissileSpec =>
  // The bus carries every warhead during ascent, so size its mass with the full count.
  ({
    launchLatitude: params.launchLatitude,
    launchLongitude: params.launchLongitude,
    targetLatitude: params.targetLatitude,
    targetLongitude: params.targetLongitude,
    numberOfWarheads: count,
    missileObjectNum: 0,
    startTime: params.startTime,
    description: params.description,
    length: params.length || 17,
    diameter: params.diameter || 3.1,
    burnRate: params.burnRate,
    maxRangeKm: params.maxRangeKm,
    country: params.country,
    minAltitudeKm: params.minAltitudeKm ?? 0,
  });

interface RvFanArgs_ {
  params: MirvLaunchParams;
  count: number;
  bus: { latList: number[]; lonList: number[]; altList: number[]; maxAltitudeKm: number };
  footprint: { lat: number; lon: number }[];
  base: number;
  sepIdx: number;
}

const writeRvFan_ = ({ params, count, bus, footprint, base, sepIdx }: RvFanArgs_): number => {
  let created = 0;

  for (let i = 0; i < count; i++) {
    const aim = footprint[i];
    const rv = retargetDescent(bus.latList, bus.lonList, bus.altList, sepIdx, aim.lat - params.targetLatitude, aim.lon - params.targetLongitude);
    const desc = count > 1 ? `${params.description} (RV ${i + 1}/${count})` : params.description;
    const written = writeMissileToSlot_(
      base + created,
      rv.latList as Degrees[],
      rv.lonList as Degrees[],
      rv.altList as Kilometers[],
      bus.maxAltitudeKm,
      params.startTime,
      desc,
      params.country
    );

    if (written) {
      // Every RV but the primary (index 0) rides the shared bus track during ascent,
      // so hide it until the vehicles separate at apogee: the MIRV reads as a single
      // missile on the way up and fans into N reentry vehicles after separation.
      written.hideUntilSeparation = i > 0;
      // Tag every RV with the full load so the ascent object resolves to the deploy
      // mesh that shows this many reentry vehicles.
      written.warheadCount = count;
      created++;
    }
  }

  return created;
};

/**
 * Spawns a MIRV (Multiple Independently-targetable Reentry Vehicle) attack: one
 * shared "bus" trajectory to the primary aimpoint, then `warheadCount` reentry
 * vehicles that separate at apogee and fan out across a footprint of nearby
 * aimpoints. Each RV is written to its own catalog slot (so the missile
 * reservation, settingsManager.maxMissiles, counts every RV).
 *
 * For `warheadCount <= 1` this defers to a single normal launch. Returns the
 * number of reentry vehicles actually created (0 on validation/range failure).
 */
export const MirvAttack = (params: MirvLaunchParams): number => {
  const catalogManagerInstance = ServiceLocator.getCatalogManager();

  if (isMassRaidLoaded) {
    clearMissiles();
  }

  const count = Math.max(1, Math.min(12, Math.floor(params.warheadCount)));
  if (!isMirvLaunchAllowed_(params, count)) {
    return 0;
  }

  const solved = solveTrajectory_(buildBusSpec_(params, count));

  if ('error' in solved) {
    missileManager.lastMissileErrorType = solved.errorType;
    missileManager.lastMissileError = solved.error;

    return 0;
  }

  const bus = solved.trajectory;
  const sepIdx = findSeparationIndex(bus.altList);
  const footprint = generateFootprint(params.targetLatitude, params.targetLongitude, count, params.spreadKm ?? MIRV_DEFAULT_SPREAD_KM);
  const base = catalogManagerInstance.missileSats - settingsManager.maxMissiles + missileManager.missilesInUse;
  const created = writeRvFan_({ params, count, bus, footprint, base, sepIdx });

  if (created > 0) {
    missileManager.missilesInUse += created;
    missileManager.missileArray = missileArray;
    boundScenarioToActiveMissiles_();
  }

  missileManager.lastMissileErrorType = ToastMsgType.normal;
  missileManager.lastMissileError = t7e('plugins.MissileSimulatorPlugin.msgs.mirvCreated').replace('{n}', created.toString());

  return created;
};

/**
 * Calculates the current TEARR (Target Elevation, Azimuth, Range, and Range Rate) data for a given missile object and sensor(s).
 * @param missile - The missile object for which to calculate the TEARR data.
 * @param sensors - An optional array of sensor objects to use for the calculation. If not provided, the current sensor(s) will be used.
 * @returns An object containing the current TEARR data for the missile.
 */
export const getMissileTEARR = (missile: MissileObject, sensors?: DetailedSensor[]) => {
  const now = ServiceLocator.getTimeManager().simulationTimeObj;
  const currentTEARR: MissileTearr = {
    objName: '',
    time: '',
    alt: 0 as Kilometers,
    lon: 0 as Degrees,
    lat: 0 as Degrees,
    az: 0 as Degrees,
    el: 0 as Degrees,
    rng: 0 as Kilometers,
    inView: false,
  }; // Most current TEARR data that is set in satellite object and returned.
  let j = jday(
    now.getUTCFullYear(),
    now.getUTCMonth() + 1, // NOTE:, this function requires months in range 1-12.
    now.getUTCDate(),
    now.getUTCHours(),
    now.getUTCMinutes(),
    now.getUTCSeconds()
  ); // Converts time to jday (TLEs use epoch year/day)

  j += now.getUTCMilliseconds() * MILLISECONDS_TO_DAYS;
  const gmst = Sgp4.gstime(j);
  // TODO: We should return an array
  const sensor = resolveTearrSensors_(sensors)[0];
  const curMissileTime = missileTimeIndex_(missile, now.getTime());

  // The missile is not in flight at the current sim time (pre-launch or post-impact):
  // there is no trajectory sample to read, so return the zeroed, not-in-view TEARR
  // rather than indexing the lists with `undefined` and producing NaN angles.
  if (curMissileTime === undefined) {
    return publishTearr_(currentTEARR);
  }

  fillMissileLookAngles_(currentTEARR, missile, curMissileTime, gmst, sensor);
  currentTEARR.inView = isMissileTearrInFov(sensor, currentTEARR);

  return publishTearr_(currentTEARR);
};

type MissileTearr = {
  objName: string;
  time: string;
  alt: Kilometers;
  lon: Degrees;
  lat: Degrees;
  az: Degrees;
  el: Degrees;
  rng: Kilometers;
  inView: boolean;
};

type TearrFovSensor = Pick<DetailedSensor, 'minAz' | 'maxAz' | 'minEl' | 'maxEl' | 'minRng' | 'maxRng' | 'minAz2' | 'maxAz2' | 'minEl2' | 'maxEl2' | 'minRng2' | 'maxRng2'>;

/** The sensors passed in, or the currently selected ones. */
const resolveTearrSensors_ = (sensors?: DetailedSensor[]): DetailedSensor[] => {
  if (sensors !== undefined) {
    return sensors;
  }
  const current = ServiceLocator.getSensorManager().currentSensors;

  if (current === undefined) {
    throw new TypeError('getTEARR requires a sensor or for a sensor to be currently selected.');
  }

  return current;
};

/** First trajectory index (1 s steps) after `nowMs`, or undefined when the missile is not in flight. */
const missileTimeIndex_ = (missile: MissileObject, nowMs: number): number | undefined => {
  for (let t = 0; t < missile.altList.length; t++) {
    if (missile.startTime + t * 1000 > nowMs) {
      return t;
    }
  }

  return undefined;
};

/** Store the TEARR on the sensor manager when there is one, and return it. */
const publishTearr_ = (tearr: MissileTearr): MissileTearr => {
  const sensorManagerInstance = ServiceLocator.getSensorManager();

  if (sensorManagerInstance) {
    sensorManagerInstance.currentTEARR = tearr;
  }

  return tearr;
};

/**
 * Write the geodetic position and look angles of trajectory sample `t` into `tearr` (all zero when the conversion
 * throws). The sample goes through the WGS84 geodetic llaRad2eci, the same point MissileObject.eci() draws.
 */
const fillMissileLookAngles_ = (tearr: MissileTearr, missile: MissileObject, t: number, gmst: number, sensor: DetailedSensor): void => {
  const eci = llaRad2eci(
    {
      lat: (missile.latList[t] * DEG2RAD) as Radians,
      lon: (missile.lonList[t] * DEG2RAD) as Radians,
      alt: missile.altList[t] as Kilometers,
    },
    gmst
  );

  try {
    const gpos = eci2lla(eci, gmst);
    const lookAngles = ecefRad2rae(sensor.llaRad(), eci2ecef(eci, gmst));

    tearr.alt = gpos.alt;
    tearr.lon = gpos.lon;
    tearr.lat = gpos.lat;
    tearr.az = (lookAngles.az * RAD2DEG) as Degrees;
    tearr.el = (lookAngles.el * RAD2DEG) as Degrees;
    tearr.rng = lookAngles.rng;
  } catch {
    tearr.alt = 0 as Kilometers;
    tearr.lon = 0 as Degrees;
    tearr.lat = 0 as Degrees;
    tearr.az = 0 as Degrees;
    tearr.el = 0 as Degrees;
    tearr.rng = 0 as Kilometers;
  }
};

/** Azimuth window test; a wrapping window (min > max) passes north. */
const inAzWindow_ = (az: number, min: number, max: number, wraps: boolean): boolean => (wraps ? az >= min || az <= max : az >= min && az <= max);

const inElRngWindow_ = (tearr: MissileTearr, minEl: number, maxEl: number, minRng: number, maxRng: number): boolean =>
  tearr.el >= minEl && tearr.el <= maxEl && tearr.rng <= maxRng && tearr.rng >= minRng;

const hasSecondaryFov_ = (s: TearrFovSensor): boolean => [s.minAz2, s.maxAz2, s.minEl2, s.maxEl2, s.minRng2, s.maxRng2].every((v) => v !== undefined);

/**
 * True when the TEARR az/el/rng lies in the sensor's primary or secondary field of view. Whether the azimuth windows
 * wrap through north is decided by the primary window for both, as before.
 */
export const isMissileTearrInFov = (sensor: TearrFovSensor, tearr: MissileTearr): boolean => {
  const wraps = sensor.minAz > sensor.maxAz;
  const inPrimaryFov = inAzWindow_(tearr.az, sensor.minAz, sensor.maxAz, wraps) && inElRngWindow_(tearr, sensor.minEl, sensor.maxEl, sensor.minRng, sensor.maxRng);

  return (
    inPrimaryFov ||
    (hasSecondaryFov_(sensor) &&
      inAzWindow_(tearr.az, sensor.minAz2!, sensor.maxAz2!, wraps) &&
      inElRngWindow_(tearr, sensor.minEl2!, sensor.maxEl2!, sensor.minRng2!, sensor.maxRng2!))
  );
};

export type MissileManager = typeof missileManager;
const missileManager = {
  isLoaded: true,
  lastMissileErrorType: <ToastMsgType>'',
  missilesInUse: 0,
  lastMissileError: '',
  RussianICBM,
  ChinaICBM,
  NorthKoreanBM,
  UsaICBM,
  FraSLBM,
  ukSLBM,
  globalBMTargets,
  USATargets,
  missileArray,
  clearMissiles,
  createMissile: Missile,
  createMirvAttack: MirvAttack,
  massRaidPre: MassRaidPre,
  getMissileTEARR,
};

export { missileManager };
