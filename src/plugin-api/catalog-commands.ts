/**
 * Catalog commands (Plugin API 2.0, v14). Plugins change the catalog only through these functions; the catalog
 * itself stays readable through `getCatalogManager()` (reads), but writing `objectCache[i]`, `staticSet` or the
 * catalog flags directly is not part of the contract.
 *
 * Each command validates its input, keeps the derived state in step (position worker, orbit buffers, dot positions,
 * colour buffers) and, where a plugin adds temporary objects, returns a `Disposable` that puts back what was there
 * before. Pass it to `this.scope_.track(...)` so plugin teardown removes the objects.
 *
 * Availability: every command needs a loaded catalog. Before the catalog manager exists (an embed page before load,
 * or a unit test without the app) they throw {@link PluginApiUnavailableError}. Call them from `init()` hooks,
 * event handlers and menu actions, never at module load.
 *
 * Stability: stable from Plugin API 2.0.
 */

import { AnalystSlotReservations } from '@app/app/data/analyst-slot-reservations';
import { CatalogManager, type StaticSetEntry } from '@app/app/data/catalog-manager';
import { SatSelection } from '@app/app/ui/sat-selection';
import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { FocusTarget } from '@app/engine/core/focus-target';
import { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatMath } from '@app/engine/math/sat-math';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { getEl } from '@app/engine/utils/get-el';
import { settingsManager } from '@app/settings/settings';
import { BaseObject, Satellite, type SatelliteRecord, Sgp4, SpaceObjectType, type TleLine1, type TleLine2 } from '@ootk/src/main';

/** Thrown by a Plugin API command whose host service is not there yet (catalog not loaded, no renderer). */
export class PluginApiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginApiUnavailableError';
  }
}

const catalog_ = (fn: string): CatalogManager => {
  const catalogManager = ServiceLocator.getCatalogManager();

  if (!catalogManager) {
    throw new PluginApiUnavailableError(`${fn}: the catalog is not loaded yet; call it from init() hooks or later.`);
  }

  return catalogManager;
};

const checkId_ = (fn: string, id: number): void => {
  if (!Number.isSafeInteger(id) || id < 0) {
    throw new RangeError(`${fn}: id ${String(id)} is not a catalog index (a non-negative integer)`);
  }
};

const checkFinite_ = (fn: string, name: string, values: ArrayLike<number>, length: number): void => {
  if (values?.length !== length || !Array.from(values).every(Number.isFinite)) {
    throw new RangeError(`${fn}: ${name} must be ${length} finite numbers`);
  }
};

const hasTle_ = (obj: BaseObject): obj is Satellite => obj instanceof Satellite && typeof obj.tle1 === 'string' && typeof obj.tle2 === 'string' && obj.tle1.length === 69;

/** Write an object's current ECI position into the dots buffer (non-satellite objects that propagate themselves). */
const seedOwnPosition_ = (id: number, obj: BaseObject): void => {
  const eci = (obj as unknown as { eci?: () => { position: { x: number; y: number; z: number } } | null | false }).eci;

  if (typeof eci !== 'function') {
    return;
  }
  const pv = eci.call(obj);
  if (pv) {
    setDotPosition(id, pv.position);
  }
};

/**
 * Write one object's ECI position (km) into the dots buffer, so the dot shows there before the position cruncher's
 * next cycle (a missile or interceptor that propagates itself, an exposure frame that pins satellites to a frame time).
 * Returns false when the dots buffer does not exist yet or `id` is past its end. Throws `RangeError` for an id that is not
 * a non-negative integer and `TypeError` for a position that is not three finite numbers.
 */
export function setDotPosition(id: number, position: { readonly x: number; readonly y: number; readonly z: number }): boolean {
  checkId_('setDotPosition', id);
  if (!position || ![position.x, position.y, position.z].every(Number.isFinite)) {
    throw new TypeError('setDotPosition: position must have finite x, y and z (km)');
  }
  const positionData = ServiceLocator.getDotsManager()?.positionData;

  if (!positionData || id * 3 + 2 >= positionData.length) {
    return false;
  }
  positionData[id * 3] = position.x;
  positionData[id * 3 + 1] = position.y;
  positionData[id * 3 + 2] = position.z;

  return true;
}

/**
 * Set the sensor frame the dot shader uses for sensor-relative views: the sensor's ECEF position (km, 3 numbers) and
 * the ECEF-to-ENU rotation (9 numbers, column order as the shader expects). Call it when the sensor changes. Throws
 * `RangeError` for a frame of the wrong length or with a non-finite value; nothing is written then.
 */
export function setDotSensorFrame(sensorEcef: ArrayLike<number>, ecefToEnu: ArrayLike<number>): void {
  checkFinite_('setDotSensorFrame', 'sensorEcef', sensorEcef, 3);
  checkFinite_('setDotSensorFrame', 'ecefToEnu', ecefToEnu, 9);
  const dots = ServiceLocator.getDotsManager();

  dots.sensorEcef.set(sensorEcef);
  dots.ecefToEnu.set(ecefToEnu);
}

/**
 * Make `primary` the current sensor and set the secondary sensors in one step (the secondaries are in place before the
 * sensor change event, so listeners and the persisted sensor store see the full set). Throws `TypeError` when a value is
 * not a sensor and `RangeError` when `primary` is also listed as a secondary or a secondary repeats; nothing changes
 * then. Throws {@link PluginApiUnavailableError} before the sensor manager exists.
 */
export function replaceActiveSensors(primary: DetailedSensor, secondaries: readonly DetailedSensor[]): void {
  if (!(primary instanceof DetailedSensor)) {
    throw new TypeError('replaceActiveSensors: primary must be a DetailedSensor');
  }
  if (!Array.isArray(secondaries) || !secondaries.every((s) => s instanceof DetailedSensor)) {
    throw new TypeError('replaceActiveSensors: secondaries must be an array of DetailedSensor');
  }
  if (secondaries.includes(primary) || new Set(secondaries).size !== secondaries.length) {
    throw new RangeError('replaceActiveSensors: a sensor is listed twice');
  }
  const sm = ServiceLocator.getSensorManager();

  if (!sm) {
    throw new PluginApiUnavailableError('replaceActiveSensors: the sensor manager is not ready yet; call it from init() hooks or later.');
  }
  sm.secondarySensors = [...secondaries];
  sm.addSecondarySensor(primary, true);
}

/** A free analyst slot: its catalog index and the catalog number reserved for it. */
export interface AnalystSlot {
  readonly id: number;
  readonly sccNum: string;
}

/**
 * The next free analyst slot, or null when every slot in the range is in use. Reserves nothing: the slot is taken
 * when {@link addAnalystObject} or {@link replaceCatalogObject} fills it.
 *
 * @param range.startOffset - First slot to consider, counted from the first analyst slot. Default 500.
 * @param range.endOffset - Slot after the last one to consider. Default 2500.
 */
export function getNextAnalystSlot(range: { startOffset?: number; endOffset?: number } = {}): AnalystSlot | null {
  const catalogManager = catalog_('getNextAnalystSlot');
  const slot = catalogManager.getNextAvailableAnalystSat(range.startOffset, range.endOffset);

  return slot ? Object.freeze({ id: slot.id, sccNum: slot.sccNum }) : null;
}

/** A TLE-defined analyst satellite to put into an analyst slot. */
export interface AnalystObjectInit {
  /** Catalog index of the slot, usually from {@link getNextAnalystSlot}. */
  readonly id: number;
  /** TLE line 1, 69 characters. */
  readonly tle1: string;
  /** TLE line 2, 69 characters. */
  readonly tle2: string;
  /** Catalog number to show; recommended for 6+ digit numbers, which the TLE columns cannot hold. */
  readonly sccNum?: string;
}

/**
 * Put a TLE satellite into an analyst slot and make it live: the position worker, the orbit buffer, the dot position
 * and the colour buffers are updated before this returns, so a search right after finds it at its real position.
 *
 * @returns The new satellite, or null when the elements do not propagate or the orbit is below the surface (the app
 * shows its usual warning). Throws on a TLE line that is not 69 characters or an id that is not a catalog index.
 */
export function addAnalystObject(init: AnalystObjectInit): Satellite | null {
  const catalogManager = catalog_('addAnalystObject');

  checkId_('addAnalystObject', init.id);
  if (typeof init.tle1 !== 'string' || typeof init.tle2 !== 'string') {
    throw new TypeError('addAnalystObject: tle1 and tle2 must be strings');
  }

  return catalogManager.addAnalystSat(init.tle1, init.tle2, init.id, init.sccNum);
}

/** Options for {@link replaceCatalogObject}. */
export interface ReplaceCatalogObjectOptions {
  /**
   * Update the derived state for the new object (default true): for a TLE satellite, the position worker
   * (`active` as given), the orbit buffer and, when active, the dot position and colours; for an object that
   * propagates itself (missile, ephemeris), the dot position. Pass false when the caller updates the workers itself.
   */
  readonly sync?: boolean;
  /** Whether the position worker treats a TLE satellite as active. Default: the object's own `active` flag, else true. */
  readonly active?: boolean;
}

const syncObject_ = (catalogManager: CatalogManager, id: number, obj: BaseObject, active: boolean): void => {
  if (hasTle_(obj)) {
    catalogManager.satCruncherThread.sendSatEdit(id, obj.tle1, obj.tle2, active);
    ServiceLocator.getOrbitManager().changeOrbitBufferData(id, obj.tle1, obj.tle2);
    if (active) {
      catalogManager.seedDotPosition(id);
    }
  } else {
    seedOwnPosition_(id, obj);
  }
};

/**
 * Put `next` into catalog slot `id` (an analyst or reserved ephemeris slot the plugin obtained, or an object it is
 * editing) and keep the derived state in step (see {@link ReplaceCatalogObjectOptions.sync}). `next.id` must equal
 * `id`.
 *
 * @returns A Disposable that puts back the object that was in the slot before, with the same sync, if the slot still
 * holds `next`. Track it with `this.scope_.track(...)` for temporary objects; ignore it for permanent edits.
 */
export function replaceCatalogObject(id: number, next: BaseObject, options: ReplaceCatalogObjectOptions = {}): Disposable {
  const catalogManager = catalog_('replaceCatalogObject');

  checkId_('replaceCatalogObject', id);
  if (!(next instanceof BaseObject)) {
    throw new TypeError('replaceCatalogObject: next must be a catalog object (BaseObject)');
  }
  if (next.id !== id) {
    throw new RangeError(`replaceCatalogObject: next.id ${String(next.id)} does not match slot ${id}`);
  }

  const previous = catalogManager.objectCache[id];
  const sync = options.sync ?? true;

  catalogManager.objectCache[id] = next;
  if (sync) {
    syncObject_(catalogManager, id, next, options.active ?? next.active ?? true);
  }

  return toDisposable(() => {
    const current = ServiceLocator.getCatalogManager();

    if (current?.objectCache?.[id] !== next || !previous) {
      return;
    }
    current.objectCache[id] = previous;
    if (sync) {
      syncObject_(current, id, previous, previous.active ?? false);
    }
  });
}

/**
 * Seed the dot positions of objects the caller just created or edited (and refresh the colour buffers once), so a
 * search or selection right after does not read the placeholder position as decayed. Use it after
 * {@link replaceCatalogObject} with `sync: false`; the other commands seed by themselves.
 */
export function seedCatalogPositions(ids: readonly number[]): void {
  const catalogManager = catalog_('seedCatalogPositions');

  for (const id of ids) {
    checkId_('seedCatalogPositions', id);
  }
  if (ids.length === 1) {
    catalogManager.seedDotPosition(ids[0]);
  } else if (ids.length > 1) {
    catalogManager.seedDotPositions([...ids]);
  }
}

/** Result of {@link applySatelliteTle}. */
export type ApplySatelliteTleResult = 'applied' | 'satrec-error' | 'too-low';

/**
 * Give an existing catalog satellite a new TLE: the position cruncher, the orbit buffer and the object itself are
 * updated, and its dot is seeded. Returns `satrec-error` when SGP4 cannot read the TLE and `too-low` when the orbit
 * is at or below 1 km now; nothing changes in either case. The caller reports those outcomes.
 */
export function applySatelliteTle(id: number, tle1: TleLine1, tle2: TleLine2, options: { country?: string } = {}): ApplySatelliteTleResult {
  const catalogManager = catalog_('applySatelliteTle');

  checkId_('applySatelliteTle', id);
  let satrec: SatelliteRecord;

  try {
    satrec = Sgp4.createSatrec(tle1, tle2);
  } catch {
    return 'satrec-error';
  }
  if (SatMath.altitudeCheck(satrec, ServiceLocator.getTimeManager().simulationTimeObj) <= 1) {
    return 'too-low';
  }
  catalogManager.satCruncherThread.sendSatEdit(id, tle1, tle2, true);
  ServiceLocator.getOrbitManager().changeOrbitBufferData(id, tle1, tle2);
  const obj = catalogManager.getObject(id, GetSatType.EXTRA_ONLY);

  if (obj?.isSatellite()) {
    const sat = obj as Satellite;

    sat.active = true;
    sat.editTle(tle1, tle2);
    if (typeof options.country === 'string') {
      sat.country = options.country;
    }
  }
  seedCatalogPositions([id]);

  return 'applied';
}

/**
 * Tell the colour buffers that catalog objects changed in place (name, status, type), without moving them.
 * One colour refresh per call; call it once after a batch, not per object.
 */
export function notifyCatalogChanged(): void {
  catalog_('notifyCatalogChanged');
  ServiceLocator.getColorSchemeManager()?.notifyObjectsChanged?.();
}

/** Name prefix the breakup simulation gives its debris pieces. */
export const BREAKUP_PIECE_NAME_PREFIX = 'Breakup Piece';

/** What put an analyst satellite in its slot: a maneuver clone, a breakup piece, or a satellite the user created. */
export type AnalystSatKind = 'breakup' | 'maneuver' | 'created';

/** The kind of an analyst satellite: a clone of another object is a maneuver, a "Breakup Piece" is breakup debris. */
export function classifyAnalystSat(sat: Satellite): AnalystSatKind {
  if (sat.derivedFromSccNum) {
    return 'maneuver';
  }

  return sat.name.startsWith(BREAKUP_PIECE_NAME_PREFIX) ? 'breakup' : 'created';
}

/**
 * Read-only view: the active analyst satellites, optionally of one kind, in slot order. Slots reserved by another
 * object (a New Launch trajectory) are skipped. Do not change the returned objects; use {@link replaceCatalogObject}.
 */
export function listAnalystSats(kind?: AnalystSatKind): readonly Satellite[] {
  const catalogManager = catalog_('listAnalystSats');
  const first = catalogManager.sccNum2Id(CatalogManager.ANALYST_START_ID);
  const found: Satellite[] = [];

  if (first === null || first < 0) {
    return found;
  }
  for (let i = 0; i < settingsManager.maxAnalystSats; i++) {
    const obj = catalogManager.objectCache[first + i];

    if (!(obj instanceof Satellite) || !obj.active || AnalystSlotReservations.isReserved(obj.sccNum)) {
      continue;
    }
    if (!kind || classifyAnalystSat(obj) === kind) {
      found.push(obj);
    }
  }

  return found;
}

/**
 * Give analyst slots back: each satellite in `ids` is deactivated and turns back into the inactive payload
 * placeholder the slot held before it was filled. Ids that do not hold a satellite are skipped.
 */
export function releaseAnalystSlots(ids: readonly number[]): void {
  const catalogManager = catalog_('releaseAnalystSlots');

  for (const id of ids) {
    checkId_('releaseAnalystSlots', id);
  }
  for (const id of ids) {
    const obj = catalogManager.objectCache[id];

    if (!(obj instanceof Satellite)) {
      continue;
    }
    replaceCatalogObject(id, new Satellite({ ...obj, id, active: false, type: SpaceObjectType.PAYLOAD }), { active: false });
  }
}

/**
 * Remove analyst satellites from the scene: deselect them if they are the primary or secondary selection, release
 * their slots ({@link releaseAnalystSlots}), clear a search that may list them, and refresh the colours once.
 */
export function clearAnalystSats(ids: readonly number[]): void {
  if (ids.length === 0) {
    return;
  }
  catalog_('clearAnalystSats');
  if (ids.includes(FocusTarget.getInstance().secondaryId)) {
    SatSelection.getInstance().setSecondary(-1, { silent: true });
  }
  if (ids.includes(FocusTarget.getInstance().primaryId)) {
    SatSelection.getInstance().select(-1);
  }
  releaseAnalystSlots(ids);

  const searchInput = getEl('search', true) as HTMLInputElement | null;

  if (searchInput && searchInput.value.trim() !== '') {
    searchInput.value = '';
    ServiceLocator.getUiManager().doSearch('');
  }
  ServiceLocator.getColorSchemeManager()?.notifyObjectsChanged?.();
}

/** A static (non-orbiting) catalog entry: a star, sensor, launch or control site. */
export type StaticObjectEntry = StaticSetEntry | (Partial<StaticSetEntry> & { readonly name: string; readonly type: SpaceObjectType });

const syncStarFlag_ = (catalogManager: CatalogManager): void => {
  catalogManager.isStarManagerLoaded = catalogManager.staticSet.some((entry) => entry.type === SpaceObjectType.STAR);
};

/**
 * Remove the static entries `remove` matches, then append `add`. Static entries are turned into catalog objects
 * when the catalog is (re)built, so call this from a `beforeFilterTLEDatabase` handler or before the catalog loads.
 * The star-catalog flag follows the entries: it is set while any star entry is present.
 *
 * @returns A Disposable that removes the appended entries again (the removed ones are not put back).
 */
export function replaceStaticObjects(remove: ((entry: Readonly<StaticObjectEntry>) => boolean) | null, add: readonly StaticObjectEntry[] = []): Disposable {
  const catalogManager = catalog_('replaceStaticObjects');

  if (remove !== null && typeof remove !== 'function') {
    throw new TypeError('replaceStaticObjects: remove must be a function or null');
  }
  for (const entry of add) {
    if (typeof entry?.name !== 'string' || typeof entry.type !== 'number') {
      throw new TypeError('replaceStaticObjects: each entry needs a name and a type');
    }
  }
  if (remove) {
    catalogManager.staticSet = catalogManager.staticSet.filter((entry) => !remove(entry));
  }
  const added = new Set<StaticObjectEntry>(add);

  catalogManager.staticSet.push(...(add as StaticSetEntry[]));
  syncStarFlag_(catalogManager);

  return toDisposable(() => {
    const current = ServiceLocator.getCatalogManager();

    if (!current?.staticSet || added.size === 0) {
      return;
    }
    current.staticSet = current.staticSet.filter((entry) => !added.has(entry));
    syncStarFlag_(current);
  });
}

/** File formats {@link exportCatalog} writes. */
export type CatalogExportFormat = 'tle-csv' | 'tle-txt' | 'tce' | 'fov-csv';

/** Options for {@link exportCatalog}. */
const EXPORT_FORMATS_: ReadonlySet<string> = new Set<CatalogExportFormat>(['tle-csv', 'tle-txt', 'tce', 'fov-csv']);

export interface CatalogExportOptions {
  /** `tle-txt` only: 2 (TLE lines) or 3 (name line first). Default 2. */
  readonly linesPerObject?: 2 | 3;
  /** Leave analyst satellites in the file. Default false (they are dropped), as in the catalog menu. */
  readonly includeAnalysts?: boolean;
}

/**
 * Download catalog objects as a file in `format` (the browser's save dialog). `ids` are catalog indices, written in
 * the order given; leave it out to write the whole catalog. `fov-csv` lists the objects in the current sensor's field
 * of view; the others write the objects' element sets.
 *
 * Input errors throw synchronously: an unknown format (`RangeError`), `ids` that is not an array (`TypeError`), an id
 * with no catalog object (`RangeError`), no catalog yet ({@link PluginApiUnavailableError}). The exporter module loads
 * on first use, so the returned promise settles once the file has been handed to the browser.
 */
export function exportCatalog(format: CatalogExportFormat, ids?: readonly number[], options: CatalogExportOptions = {}): Promise<void> {
  if (!EXPORT_FORMATS_.has(format)) {
    throw new RangeError(`exportCatalog: unknown format ${String(format)}`);
  }
  if (ids !== undefined && !Array.isArray(ids)) {
    throw new TypeError('exportCatalog: ids must be an array of catalog indices or left out');
  }
  const catalogManager = catalog_('exportCatalog');
  let list: BaseObject[];

  if (ids === undefined) {
    list = catalogManager.objectCache;
  } else {
    list = ids.map((id) => {
      checkId_('exportCatalog', id);
      const obj = catalogManager.objectCache[id];

      if (!obj) {
        throw new RangeError(`exportCatalog: no catalog object at id ${id}`);
      }

      return obj;
    });
  }
  const isDeleteAnalysts = !(options.includeAnalysts ?? false);

  return import('@app/app/data/catalog-exporter').then(({ CatalogExporter }) => {
    switch (format) {
      case 'tle-csv':
        CatalogExporter.exportTle2Csv(list, isDeleteAnalysts);
        break;
      case 'tle-txt':
        CatalogExporter.exportTle2Txt(list, options.linesPerObject ?? 2, isDeleteAnalysts);
        break;
      case 'tce':
        CatalogExporter.exportTce(list, isDeleteAnalysts);
        break;
      case 'fov-csv':
        CatalogExporter.exportSatInFov2Csv(list);
        break;
      default:
        break;
    }
  });
}
