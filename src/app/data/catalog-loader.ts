/* eslint-disable max-lines */

import '@app/engine/data/satellite-confidence';
import { rgbaArray, SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { bodyGlyphFor } from '@app/engine/rendering/body-glyph';
import { CelestialBody } from '@app/engine/rendering/draw-manager/celestial-bodies/celestial-body';
import { allPlanetMoons } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon-systems';
import { DetailedSensor, DetailedSensorParams } from '@app/engine/sensors/DetailedSensor';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { CruncherSat } from '@app/webworker/positionCruncher';
import {
  BaseObject,
  CatalogSource,
  LandObject,
  Marker,
  OmmDataFormat,
  PayloadStatus,
  Satellite,
  SpaceObjectType,
  Star,
  StarObjectParams,
  Tle,
  TleLine1,
  TleLine2,
} from '@ootk/src/main';
import { LandObjectParams } from '@ootk/src/objects/LandObject';
import Papa from 'papaparse';
import { refreshDockedVehicles } from '../../engine/data/docked-vehicles';
import { isStationModule } from '../../engine/data/station-modules';
import { EventBus } from '../../engine/events/event-bus';
import { EventBusEvent } from '../../engine/events/event-bus-events';
import { MissileObject } from '../../engine/objects/MissileObject';
import { Planet } from '../../engine/objects/planet';
import { SettingsManager } from '../../settings/settings';
import { apiFetch } from './api-fetch';
import { medianEpochMs, setCatalogFreshness } from './catalog-freshness';
import { CatalogManager } from './catalog-manager';
import { LaunchSite } from './catalog-manager/LaunchFacility';
import { provenanceOf, setCatalogProvenance, setElsetReceivedAt } from './catalog-provenance';
import { orgDataService } from './catalogs/org-data-service';
import { hasRealSccNum, isSyntheticVimpel } from './synthetic-vimpel';

export interface JsSat {
  TLE1: string;
  TLE2: string;
  vmag?: number;
}

interface ExtraSat {
  ON?: string;
  OT?: SpaceObjectType;
  SCC: string;
  TLE1: string;
  TLE2: string;
  vmag?: number;
}

export interface AsciiTleSat {
  ON?: string;
  OT?: SpaceObjectType;
  SCC: string;
  TLE1: TleLine1;
  TLE2: TleLine2;
}

export interface KeepTrackTLEFile {
  /** When the catalog server received this element set, in Unix seconds */
  retrievedAt?: number;
  /** First TLE line */
  tle1: TleLine1;
  /** Second TLE line */
  tle2: TleLine2;
  /** Satellite Bus */
  bus?: string;
  /** Lift vehicle configuration */
  configuration?: string;
  /** Owner country of the object */
  country?: string;
  /** Length of the object in meters */
  length?: string;
  /** Size of the object's diameter in meters */
  diameter?: string;
  /** Size of the object's width in meters */
  span?: string;
  /** Dry mass of the object in kilograms */
  dryMass?: string;
  /** Equipment on the object */
  equipment?: string;
  /** Date launched into space in YYYY-MM-DD */
  launchDate?: string;
  /**
   * Stable Date in YYYY-MM-DD.
   * This is mainly for identifying fragment creation dates
   */
  stableDate?: string;
  /** Launch mass including fuel in kilograms */
  launchMass?: string;
  /** Launch site */
  launchSite?: string;
  /** Launch Pad */
  launchPad?: string;
  /** Launch vehicle */
  launchVehicle?: string;
  /** Lifetime of the object in years */
  lifetime?: string | number;
  /** Manufacturer of the object */
  manufacturer?: string;
  /** Mission of the object */
  mission?: string;
  /** Motor of the object */
  motor?: string;
  /** Primary Name of the object */
  name: string;
  /** Alternate name of the object */
  altName?: string;
  /** Owner of the object */
  owner?: string;
  /** Payload of the object */
  payload?: string;
  /** Power information */
  power?: string;
  /** Purpose of the object */
  purpose?: string;
  /** Size of the object in Radar Cross Section (RCS) in meters squared */
  rcs?: string | null;
  /** Shape of the object */
  shape?: string;
  /** Current status of the object */
  status?: PayloadStatus;
  /** Type of the object */
  type?: SpaceObjectType;
  /** Visual magnitude of the object */
  vmag?: number | null;
  /**
   * Used internally only and deleted before saving; makes it clear that this is not saved to disk
   */
  JCAT?: string;
  altId?: string;
  /** This is added in addSccNum_ */
  sccNum?: string;
  /** This is added in parseIntlDes_ */
  intlDes?: string;
  /** This is added in this file */
  active?: boolean;
  /** This is added in this file */
  source?: CatalogSource;
  /** This is added in this file */
  id?: number;
}

interface AdditionalCatalogs_ {
  extraSats: Promise<ExtraSat[]> | null;
  asciiCatalog: Promise<AsciiTleSat[]> | null;
  jsCatalog: Promise<JsSat[]> | null;
  externalCatalog: Promise<AsciiTleSat[] | null> | null;
}

type CatalogIndexes = Pick<CatalogManager, 'sccIndex' | 'cosparIndex'>;

export class CatalogLoader {
  private static readonly BATCH_SIZE_ = 128;
  private static readonly YIELD_INTERVAL_MS_ = 12;

  static async filterTLEDatabase(resp: KeepTrackTLEFile[], extraSats: ExtraSat[] | null, asciiCatalog: AsciiTleSat[] | null, jsCatalog: JsSat[] | null): Promise<void> {
    let tempObjData: Satellite[] = [];
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    const indexes: CatalogIndexes = { sccIndex: {}, cosparIndex: {} };

    const notionalSatNum = 400000; // Start at 400,000 to avoid conflicts with real satellites
    // Keep live swaps synchronous. Only yield while building the initial catalog.
    const thread = catalogManagerInstance.satCruncherThread;
    const prepare = !settingsManager.isDisablePropagationWorkers && thread?.isAwaitingCatalog && resp.length >= 1024;
    const incremental = prepare || (!catalogManagerInstance.objectCache && resp.length >= 1024);
    let deadline = performance.now() + CatalogLoader.YIELD_INTERVAL_MS_;
    let sent = 0;

    for (let i = 0; i < resp.length; i++) {
      CatalogLoader.addSccNum_(resp, i);
      if (CatalogLoader.convertSccNum_(resp, i)) {
        CatalogLoader.processAllSats_(resp, i, indexes, tempObjData, notionalSatNum);
      }
      if (incremental && (i + 1) % CatalogLoader.BATCH_SIZE_ === 0) {
        if (prepare && tempObjData.length - sent >= 512) {
          const chunk = tempObjData.slice(sent);

          thread.prepareTles(
            chunk.map((sat) => sat.tle1),
            chunk.map((sat) => sat.tle2)
          );
          sent = tempObjData.length;
        }
        if (performance.now() >= deadline) {
          // biome-ignore lint/performance/noAwaitInLoops: sequential chunks let the loading screen repaint in catalog order.
          await CatalogLoader.yieldToBrowser_();
          deadline = performance.now() + CatalogLoader.YIELD_INTERVAL_MS_;
        }
      }
    }

    tempObjData = CatalogLoader.mergeSecondaryCatalogs_(extraSats, asciiCatalog, prepare ? null : jsCatalog, indexes, tempObjData);
    if (prepare && jsCatalog) {
      for (let i = 0; i < jsCatalog.length; i += CatalogLoader.BATCH_SIZE_) {
        CatalogLoader.processJsCatalog_(jsCatalog.slice(i, i + CatalogLoader.BATCH_SIZE_), indexes, tempObjData);
        if (performance.now() >= deadline) {
          // biome-ignore lint/performance/noAwaitInLoops: secondary rows may override earlier objects and must stay ordered.
          await CatalogLoader.yieldToBrowser_();
          deadline = performance.now() + CatalogLoader.YIELD_INTERVAL_MS_;
        }
      }
    }

    catalogManagerInstance.sccIndex = indexes.sccIndex;
    catalogManagerInstance.cosparIndex = indexes.cosparIndex;
    CatalogLoader.addNonSatelliteObjects_(catalogManagerInstance, tempObjData);

    catalogManagerInstance.objectCache = tempObjData;
  }

  private static yieldToBrowser_(): Promise<void> {
    const { scheduler } = globalThis as { scheduler?: { postTask?: (work: () => void) => Promise<void>; yield?: () => Promise<void> } };

    // Normal priority lets graphics and worker messages run between batches.
    return scheduler?.postTask?.(() => undefined) ?? scheduler?.yield?.() ?? new Promise((resolve) => setTimeout(resolve, 0));
  }

  // Synthetic Vimpel objects are merged last but contain many old, resonant orbits.
  // Give the worker a head start with the same zeroed SCC as the Satellite constructor.
  private static prepareVimpel_(rows: JsSat[], catalog: CatalogManager): void {
    const tle1s: string[] = [];
    const tle2s: string[] = [];

    for (const { TLE1, TLE2 } of rows) {
      if (typeof TLE1 === 'string' && TLE1[7] === 'V' && typeof TLE2 === 'string' && !CatalogLoader.shouldSkipRegime_(TLE2)) {
        tle1s.push(CatalogLoader.applyConfidence_(`${TLE1.slice(0, 2)}00000${TLE1.slice(7)}`, CatalogSource.VIMPEL));
        tle2s.push(`${TLE2.slice(0, 2)}00000${TLE2.slice(7)}`);
      }
    }
    catalog.satCruncherThread.prepareTles(tle1s, tle2s);
  }

  /** Converts the SCC number of one row to 6 digits; returns false when the row is malformed and must be skipped. */
  private static convertSccNum_(resp: KeepTrackTLEFile[], i: number): boolean {
    // Check if first digit is a letter. Bad upstream data (e.g. Unicode
    // lookalikes in the SCC column) can throw here — skip the row so one
    // corrupt entry doesn't abort the whole catalog load.
    try {
      resp[i].sccNum = Tle.convertA5to6Digit(resp[i]?.sccNum ?? '');
    } catch (err) {
      errorManagerInstance.info(`Skipping catalog entry ${i} with malformed SCC: ${JSON.stringify(resp[i]?.sccNum)} — ${(err as Error).message}`);

      return false;
    }

    return true;
  }

  /** True when the list exists and is not empty. */
  private static hasEntries_(list: unknown[] | null | undefined): boolean {
    return (list?.length ?? 0) > 0;
  }

  /** Merges the extra, ASCII and JS catalogs into the object list; returns the (possibly replaced) list. */
  private static mergeSecondaryCatalogs_(
    extraSats: ExtraSat[] | null,
    asciiCatalog: AsciiTleSat[] | null,
    jsCatalog: JsSat[] | null,
    catalogManagerInstance: CatalogIndexes,
    tempObjData: Satellite[]
  ): Satellite[] {
    if (CatalogLoader.hasEntries_(extraSats)) {
      CatalogLoader.processExtraSats_(extraSats as ExtraSat[], catalogManagerInstance, tempObjData);
    }

    if (CatalogLoader.hasEntries_(asciiCatalog)) {
      tempObjData = CatalogLoader.processAsciiCatalog_(asciiCatalog, catalogManagerInstance, tempObjData);
    }

    if (CatalogLoader.hasEntries_(jsCatalog)) {
      CatalogLoader.processJsCatalog_(jsCatalog as JsSat[], catalogManagerInstance, tempObjData);
    }

    return tempObjData;
  }

  /**
   *  This function will load the catalog, additional catalogs, and merge them together.
   *
   *  Primary Catalogs
   *  1. tle.json - this contains extended object information including launch location and RCS.
   *  2. tleDebris.json - this contains all non-payload data from TLE.json
   *  Secondary Catalogs
   *  1. extra.json - this contains supplemental information about the catalog in json format.
   *  2. TLE.txt - this contains a local ASCII TLE file.
   *  3. externalTLEs - this contains an external TLE file.
   *  4. vimpel.json - this contains JSC Vimpel TLE data.
   *
   *  The catalog is loaded in the above order appending/overwriting the information each step of the way.
   *
   *  If a file is missing, the function will skip it and continue loading the next file.
   *
   *  If all files are missing, the function will return an error.
   */
  static async load(sceneReady?: Promise<void>): Promise<void> {
    /*
     * At boot nothing is propagated yet and keeptrack.ts builds the buffers after this returns.
     * Called again later (Catalog Browser: Default, CelesTrak Only) it is a live catalog swap: run
     * it through the same scaffolding as the other reload paths, so the selection is cleared, the
     * buffers are rebuilt for the new size and catalogReloaded fires once the new positions exist.
     */
    if (window.settingsManager.cruncherReady) {
      await CatalogLoader.reloadWith_(() => CatalogLoader.loadSources_());

      return;
    }

    await CatalogLoader.loadSources_(sceneReady);
  }

  /** Fetches the configured catalog sources and parses them (the body of {@link load}). */
  private static async loadSources_(sceneReady?: Promise<void>): Promise<void> {
    const settingsManager: SettingsManager = window.settingsManager;

    // Loading the live catalog measures GP age against the wall clock again.
    settingsManager.catalogReferenceTime = null;
    setCatalogFreshness(null);

    // Bundled owner/manufacturer maps cover startup. Keep optional enrichment
    // off the catalog download path until the desktop or mobile splash closes.
    const splash = typeof document === 'undefined' ? null : document.getElementById('loading-screen');

    if (splash && !splash.hidden && splash.style.display !== 'none') {
      EventBus.getInstance().once(EventBusEvent.splashScreenHidden, () => orgDataService.init());
    } else {
      orgDataService.init();
    }

    try {
      // TODO: Which sources can use this should be definied in the settings (Celestrak Rebase)
      if (/^https?:\/\/(?:api\.keeptrack\.space|localhost:8787)\/v4\/sats(?:\/celestrak)?$/u.test(settingsManager.dataSources.tle)) {
        const limitSegment = settingsManager.limitSats ? `/${settingsManager.limitSats}` : '';

        settingsManager.dataSources.tle = `${settingsManager.dataSources.tle}${limitSegment}?format=keeptrack`;
      }

      const { extraSats, asciiCatalog, jsCatalog, externalCatalog } = CatalogLoader.getAdditionalCatalogs_(settingsManager);
      const catalogs = { extraSats, asciiCatalog, jsCatalog, externalCatalog };

      if (settingsManager.dataSources.externalTLEsOnly) {
        await sceneReady;
        await CatalogLoader.loadExternalOnly_(settingsManager, catalogs);
      } else if (settingsManager.isUseDebrisCatalog) {
        await sceneReady;
        await CatalogLoader.loadDebris_(settingsManager, catalogs);
      } else if (settingsManager.offlineMode) {
        await CatalogLoader.loadOffline_(settingsManager, catalogs, sceneReady);
      } else {
        await CatalogLoader.loadPrimary_(settingsManager, catalogs, sceneReady);
      }
    } catch {
      errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.catalogsLoadFailed'));
    }
  }

  /** Loads the external-only configuration (optionally supplemented by our database). */
  private static async loadExternalOnly_(settingsManager: SettingsManager, { externalCatalog }: AdditionalCatalogs_): Promise<void> {
    if (settingsManager.dataSources.isSupplementExternal) {
      // Load our database for the extra information - the satellites will be filtered out
      await apiFetch(settingsManager.dataSources.tle)
        .then((response) => response.json())
        .then((data) =>
          CatalogLoader.parse({
            keepTrackTle: data,
            externalCatalog,
          })
        )
        .catch((error) => {
          errorManagerInstance.error(error, 'tleManagerInstance.loadCatalog', t7e('errorMsgs.CatalogLoader.catalogLoadError'));
        });
    } else {
      // Load the external TLEs only
      await CatalogLoader.parse({
        externalCatalog,
      });
    }
  }

  /** Loads the debris catalog. */
  private static async loadDebris_(settingsManager: SettingsManager, { extraSats, asciiCatalog, jsCatalog }: AdditionalCatalogs_): Promise<void> {
    // Load the debris catalog
    await apiFetch(settingsManager.dataSources.tleDebris)
      .then((response) => response.json())
      .then((data) =>
        CatalogLoader.parse({
          keepTrackTle: data,
          keepTrackExtra: extraSats,
          keepTrackAscii: asciiCatalog,
          vimpelCatalog: jsCatalog,
        })
      )
      .catch((error) => {
        errorManagerInstance.error(error, 'tleManagerInstance.loadCatalog', t7e('errorMsgs.CatalogLoader.catalogLoadError'));
      });
  }

  /** Loads the bundled offline catalog. */
  private static async loadOffline_(settingsManager: SettingsManager, catalogs: AdditionalCatalogs_, sceneReady?: Promise<void>): Promise<void> {
    const response = await fetch(`${settingsManager.installDirectory}tle/tle.json`);

    await CatalogLoader.parseResponse_(response, catalogs, sceneReady, !settingsManager.offlineMode);
  }

  /** Loads the primary catalog, falling back to the offline catalog on failure. */
  private static async loadPrimary_(settingsManager: SettingsManager, catalogs: AdditionalCatalogs_, sceneReady?: Promise<void>): Promise<void> {
    const response = await apiFetch(settingsManager.dataSources.tle).catch(() => null);

    if (response?.ok) {
      try {
        await CatalogLoader.parseResponse_(response, catalogs, sceneReady);

        return;
      } catch (error) {
        // The connection can also fail while reading the response body.
        if (!(error instanceof Error && error.message === 'Failed to fetch')) {
          errorManagerInstance.error(error, 'tleManagerInstance.loadCatalog', t7e('errorMsgs.CatalogLoader.catalogLoadError'));

          return;
        }
      }
    }
    errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.usingOfflineCatalog'));
    await CatalogLoader.loadOffline_(settingsManager, catalogs, sceneReady);
  }

  private static async parseResponse_(response: Response, catalogs: AdditionalCatalogs_, sceneReady?: Promise<void>, isFallback = false): Promise<void> {
    const [data] = await Promise.all([response.json(), sceneReady]);
    const epochMs = medianEpochMs(data);

    // Judged by the data itself, so a copy from the service worker's cache or an API that stopped updating counts too.
    setCatalogFreshness(epochMs === null ? null : { epochMs, isFallback, isChosenOffline: window.settingsManager.offlineMode });

    await CatalogLoader.parse({
      keepTrackTle: data,
      keepTrackExtra: catalogs.extraSats,
      keepTrackAscii: catalogs.asciiCatalog,
      externalCatalog: catalogs.externalCatalog,
      vimpelCatalog: catalogs.jsCatalog,
    });
    setCatalogProvenance(provenanceOf(response, isFallback || window.settingsManager.offlineMode));
  }

  /**
   * Parses the satellite catalog data and filters TLEs based on the given parameters.
   * @param resp - An array of SatObject containing the satellite catalog data.
   * @param extraSats - A Promise that resolves to an array of ExtraSat objects.
   * @param altCatalog - An object containing alternate catalogs. It has the following properties:
   *    - asciiCatalog: A Promise that resolves to an array of AsciiTleSat objects.
   *    - externalCatalog: (optional) A Promise that resolves to an array of AsciiTleSat objects or void.
   * @param jsCatalog - A Promise that resolves to an array of JsSat objects.
   */
  static async parse({
    keepTrackTle: resp = [],
    keepTrackExtra: extraSats = Promise.resolve([]),
    keepTrackAscii: asciiCatalog = Promise.resolve([]),
    externalCatalog = Promise.resolve([]),
    vimpelCatalog: jsCatalog = Promise.resolve([]),
  }: {
    keepTrackTle?: KeepTrackTLEFile[];
    keepTrackExtra?: Promise<ExtraSat[]> | null;
    keepTrackAscii?: Promise<AsciiTleSat[]> | null;
    externalCatalog?: Promise<AsciiTleSat[] | null> | null;
    vimpelCatalog?: Promise<JsSat[]> | null;
  }): Promise<void> {
    await Promise.all([extraSats, asciiCatalog, externalCatalog, jsCatalog]).then(async ([extraSats, asciiCatalog, externalCatalog, jsCatalog]) => {
      // Not known for a catalog from a file or another server; parseResponse_ sets it for ours.
      setCatalogProvenance(null);
      asciiCatalog = externalCatalog || asciiCatalog;

      // Make sure everyone agrees on what time it is.
      // init() is only safe on first boot. It resets dynamicOffsetEpoch and staticOffset,
      // which would wipe the user's simulation time during a mid-session catalog swap.
      // For reloads, synchronize() alone is enough: it broadcasts the current time state
      // to the new cruncher worker without touching the offsets.
      const timeManager = ServiceLocator.getTimeManager();

      if (!timeManager.isInitialized) {
        timeManager.init();
      }
      timeManager.synchronize();

      // Allow data plugins (e.g., pro StarsPlugin) to inject static catalog data
      // before TLE filtering runs.
      await EventBus.getInstance().emitAsync(EventBusEvent.beforeFilterTLEDatabase);

      /*
       * Filter TLEs
       * Sets catalogManagerInstance.satData internally to reduce memory usage
       */
      await CatalogLoader.filterTLEDatabase(resp, extraSats, asciiCatalog, jsCatalog);

      const catalogManagerInstance = ServiceLocator.getCatalogManager();

      catalogManagerInstance.numObjects = catalogManagerInstance.objectCache.length;

      // Vehicles whose elset still matches the ISS or Tiangong are docked: hide their dots (#463).
      // Runs on every parse, so catalog and elset reloads re-evaluate it.
      refreshDockedVehicles(catalogManagerInstance.objectCache as Satellite[]);

      /** Send satDataString to satCruncher to begin propagation loop */
      if (settingsManager.isDisablePropagationWorkers) {
        // Nothing to propagate and no worker to tell. KeepTrack.start() reports the cruncher ready after the UI's
        // post-start pass, the point where a worker's first reply would have arrived.
        return;
      }
      const satDataString = CatalogLoader.getSatDataString_(catalogManagerInstance.objectCache);

      catalogManagerInstance.satCruncherThread.sendCatalogData(satDataString, catalogManagerInstance.fieldOfViewSet.length, settingsManager.lowPerf);
    });
  }

  /**
   * Parses raw TLE text content (2-line or 3-line format) into AsciiTleSat objects.
   * Supports .tce files (2-line TLE pairs) and 3LE files (name + TLE pair).
   */
  static parseTceContent(content: string): AsciiTleSat[] {
    const lines = content.split('\n');

    CatalogLoader.cleanAsciiCatalogFile_(lines);

    const catalog: AsciiTleSat[] = [];

    if (lines.length === 0 || (lines.length === 1 && lines[0].trim() === '')) {
      return catalog;
    }

    if (!CatalogLoader.isTleContent(content)) {
      throw new Error('Unrecognized TLE format: first data line must start with "1 "');
    }

    if (lines[0].startsWith('1 ')) {
      CatalogLoader.parseAsciiTLE_(lines, catalog);
    } else {
      CatalogLoader.parseAscii3LE_(lines, catalog);
    }

    CatalogLoader.sortByScc_(catalog);

    return catalog;
  }

  /**
   * {@link parseTceContent} for user-supplied files: returns null instead of throwing when the
   * text is not a usable TLE catalog (unrecognised layout, a parser fault on malformed lines, or
   * no element sets at all). Nothing is modified, so a caller can refuse the file cleanly.
   */
  static tryParseTceContent(content: string): AsciiTleSat[] | null {
    try {
      const catalog = CatalogLoader.parseTceContent(content);

      return catalog.length > 0 ? catalog : null;
    } catch {
      return null;
    }
  }

  /**
   * True when the text starts like a .tce (2-line) or 3LE file: its first or second line is a
   * TLE line 1. Lets fetch callers reject a non-TLE body (e.g. a plain-text notice from CelesTrak)
   * before {@link parseTceContent} throws on it.
   */
  static isTleContent(content: string): boolean {
    const [first, second] = content.split('\n', 2).map((line) => line.replaceAll('\r', ''));

    return first.startsWith('1 ') || (second?.startsWith('1 ') ?? false);
  }

  /**
   * Reloads the entire satellite catalog from raw TLE text content.
   * Resets all rendering subsystems and re-initializes the propagation worker.
   * Supports .tce (2-line), .tle (3-line), and .txt TLE files.
   *
   * @param vimpelCatalog Optional JSC Vimpel objects without a NORAD number, added
   * after the TLE objects through the same Vimpel pipeline as at boot (keyed by
   * their own Vimpel id). Their TLEs all carry catalog number 00000, so passing
   * them inside `tceContent` would collapse them onto one slot. Used by the
   * Scenario Management "Full Satellite Catalog" load.
   */
  static async reloadCatalog(tceContent: string, vimpelCatalog: JsSat[] = []): Promise<void> {
    const asciiCatalog = CatalogLoader.parseTceContent(tceContent);

    if (asciiCatalog.length === 0 && vimpelCatalog.length === 0) {
      throw new Error('No valid TLE data found in file');
    }

    // Must pass as externalCatalog because parse() uses `externalCatalog || asciiCatalog`
    // and externalCatalog defaults to Promise.resolve([]) which is truthy, discarding keepTrackAscii
    await CatalogLoader.reloadFromParseArgs_({
      keepTrackTle: [],
      externalCatalog: Promise.resolve(asciiCatalog),
      ...(vimpelCatalog.length > 0 ? { vimpelCatalog: Promise.resolve(vimpelCatalog) } : {}),
    });
  }

  /**
   * Reloads the catalog from raw JSC Vimpel (vimpel.json) data.
   *
   * Routes the data through the same {@link processJsCatalog_} pipeline used at
   * initial boot, so altIds, "JSC Vimpel" labels, source, and object types match.
   * Passing Vimpel data as raw TLE text to {@link reloadCatalog} instead routes it
   * through the ASCII pipeline, which cannot recover the Vimpel altId (the catalog
   * number column is blank) and ends up assigning incorrect labels and launch years.
   */
  static async reloadVimpelCatalog(jsCatalog: JsSat[]): Promise<void> {
    if (jsCatalog.length === 0) {
      throw new Error('No valid Vimpel data found');
    }

    await CatalogLoader.reloadFromParseArgs_({
      keepTrackTle: [],
      vimpelCatalog: Promise.resolve(jsCatalog),
    });
  }

  /**
   * Shared scaffolding for live catalog swaps: resets selection/orbit/hover state,
   * tears down and rebuilds the rendering subsystems, re-parses via {@link parse},
   * and keeps the loading screen up until the propagation worker reports ready.
   */
  private static async reloadFromParseArgs_(parseArgs: Parameters<typeof CatalogLoader.parse>[0]): Promise<void> {
    await CatalogLoader.reloadWith_(() => CatalogLoader.parse(parseArgs));
  }

  /**
   * The live-swap scaffolding around any catalog parse: deselects, resets the rendering
   * subsystems, runs `runParse`, rebuilds the buffers, and emits catalogReloaded once the
   * propagation worker has positions for the new catalog.
   */
  private static async reloadWith_(runParse: () => Promise<void>): Promise<void> {
    const { showLoadingSticky, hideLoading } = await import('../../engine/utils/showLoading');
    const { SatSelection } = await import('../ui/sat-selection');
    const { EventBus } = await import('../../engine/events/event-bus');
    const { EventBusEvent } = await import('../../engine/events/event-bus-events');

    showLoadingSticky();

    // Reloading from raw TLEs measures GP age against the wall clock again.
    settingsManager.catalogReferenceTime = null;
    setCatalogFreshness(null);

    try {
      // Deselect current satellite
      SatSelection.getInstance().select(-1);

      // Clear orbits and hover state
      const orbitManager = ServiceLocator.getOrbitManager();

      orbitManager.clearSelectOrbit(false);
      orbitManager.clearSelectOrbit(true);
      orbitManager.clearHoverOrbit();
      orbitManager.clearInViewOrbit();
      orbitManager.orbitCache.clear();

      // Reset hover ID so stale IDs from the old catalog don't reference
      // out-of-bounds indices in the new color data
      ServiceLocator.getHoverManager().setHoverId(-1);

      // Clear search results
      settingsManager.lastSearchResults = [];

      // Reset rendering subsystems
      const dotsManager = ServiceLocator.getDotsManager();
      const colorSchemeManager = ServiceLocator.getColorSchemeManager();

      dotsManager.resetForCatalogSwap();
      colorSchemeManager.resetForCatalogSwap();

      // Re-parse the catalog via existing pipeline
      await runParse();

      // Re-init GPU buffers with the new catalog size
      // This must run after parse (which sets objectCache/numObjects) but before
      // onCruncherReady — matching the startup flow in keeptrack.ts
      dotsManager.initBuffers();

      // Re-init orbit cruncher with new catalog TLE data and resize GL buffers
      orbitManager.resetForCatalogSwap();

      // Clear position/velocity data AGAIN after parse returns.
      // During the await inside parse(), stale worker messages from the old
      // propagation loop can set positionData/velocityData. If these persist
      // when cruncherReady is set to false below, the next stale worker message
      // would satisfy the onCruncherReady check and trigger it prematurely
      // with old catalog positions.
      dotsManager.positionData = null as unknown as Float32Array;
      dotsManager.velocityData = null as unknown as Float32Array;
      dotsManager.isReady = false;

      // Reset cruncherReady AFTER clearing stale data so that the NEXT worker
      // message (from the new OBJ_DATA) is the first to satisfy onCruncherReady
      settingsManager.cruncherReady = false;

      // Keep loading screen up until the position cruncher finishes processing
      // and onCruncherReady fires (which triggers ColorSchemeManager to rebuild colors)
      const eventBus = EventBus.getInstance();
      const onReady = () => {
        eventBus.unregister(EventBusEvent.onCruncherReady, onReady);
        eventBus.emit(EventBusEvent.catalogReloaded);
        hideLoading();
      };

      eventBus.on(EventBusEvent.onCruncherReady, onReady);
    } catch (error) {
      hideLoading();
      throw error;
    }
  }

  /** Builds a lookup map of 6-digit SCC to incoming TLE entry, skipping malformed SCCs. */
  private static buildIncomingMap_(asciiCatalog: AsciiTleSat[]): Map<string, AsciiTleSat> {
    const incomingMap = new Map<string, AsciiTleSat>();

    for (const entry of asciiCatalog) {
      let scc6: string;

      try {
        scc6 = Tle.convertA5to6Digit(entry.SCC);
      } catch (err) {
        errorManagerInstance.info(`Skipping incoming TLE entry with malformed SCC: ${JSON.stringify(entry.SCC)} — ${(err as Error).message}`);
        continue;
      }

      incomingMap.set(scc6, entry);
    }

    return incomingMap;
  }

  /** Keeps the metadata of catalog satellites that appear in the incoming TLEs and swaps in the new TLE lines. */
  private static mergeExistingSats_(catalogManager: CatalogManager, incomingMap: Map<string, AsciiTleSat>, matchedSccs: Set<string>, merged: KeepTrackTLEFile[]): void {
    for (const obj of catalogManager.objectCache) {
      if (!obj.isSatellite()) {
        continue;
      }
      const sat = obj as Satellite;
      const incoming = incomingMap.get(sat.sccNum);

      if (!incoming) {
        continue; // satellite not in new TLE → remove it
      }

      matchedSccs.add(sat.sccNum);

      // Preserve metadata, update TLE lines
      merged.push({
        tle1: incoming.TLE1,
        tle2: incoming.TLE2,
        name: sat.name,
        altName: sat.altName,
        country: sat.country,
        owner: sat.owner,
        mission: sat.mission,
        purpose: sat.purpose,
        type: sat.type,
        bus: sat.bus,
        configuration: sat.configuration,
        dryMass: sat.dryMass,
        equipment: sat.equipment,
        lifetime: sat.lifetime,
        manufacturer: sat.manufacturer,
        motor: sat.motor,
        payload: sat.payload,
        power: sat.power,
        shape: sat.shape,
        span: sat.span,
        launchDate: sat.launchDate,
        launchMass: sat.launchMass,
        launchSite: sat.launchSite,
        launchPad: sat.launchPad,
        launchVehicle: sat.launchVehicle,
        length: sat.length,
        diameter: sat.diameter,
        rcs: typeof sat.rcs === 'number' ? sat.rcs.toString() : null,
        vmag: sat.vmag ?? null,
        status: sat.status,
        altId: sat.altId,
      });
    }
  }

  /** Adds incoming satellites that were not found in the current catalog. */
  private static appendUnmatchedSats_(incomingMap: Map<string, AsciiTleSat>, matchedSccs: Set<string>, merged: KeepTrackTLEFile[]): void {
    // Add incoming satellites not found in the current catalog
    for (const [scc6, entry] of incomingMap) {
      if (matchedSccs.has(scc6)) {
        continue;
      }
      merged.push({
        tle1: entry.TLE1,
        tle2: entry.TLE2,
        name: entry.ON ?? 'Unknown',
        type: entry.OT,
      });
    }
  }

  /**
   * Merges incoming TLE data into the existing catalog, preserving satellite
   * metadata (name, country, mission, etc.) for satellites that appear in both
   * the current catalog and the incoming file.
   *
   * Satellites not present in the incoming TLE file are removed.
   * New satellites from the incoming file are added with minimal metadata.
   */
  static async mergeAndReloadCatalog(tceContent: string): Promise<void> {
    const { showLoadingSticky, hideLoading } = await import('../../engine/utils/showLoading');
    const { SatSelection } = await import('../ui/sat-selection');
    const { EventBus } = await import('../../engine/events/event-bus');
    const { EventBusEvent } = await import('../../engine/events/event-bus-events');

    showLoadingSticky();

    // Reloading from raw TLEs measures GP age against the wall clock again.
    settingsManager.catalogReferenceTime = null;
    setCatalogFreshness(null);

    try {
      // Deselect current satellite
      SatSelection.getInstance().select(-1);

      // Clear orbits and hover state
      const orbitManager = ServiceLocator.getOrbitManager();

      orbitManager.clearSelectOrbit(false);
      orbitManager.clearSelectOrbit(true);
      orbitManager.clearHoverOrbit();
      orbitManager.clearInViewOrbit();
      orbitManager.orbitCache.clear();

      ServiceLocator.getHoverManager().setHoverId(-1);
      settingsManager.lastSearchResults = [];

      // Parse the incoming TLE content
      const asciiCatalog = CatalogLoader.parseTceContent(tceContent);

      if (asciiCatalog.length === 0) {
        throw new Error('No valid TLE data found in file');
      }

      // Build lookup map: 6-digit SCC → AsciiTleSat
      const incomingMap = CatalogLoader.buildIncomingMap_(asciiCatalog);

      // Snapshot existing satellite metadata and merge with new TLEs
      const catalogManager = ServiceLocator.getCatalogManager();
      const merged: KeepTrackTLEFile[] = [];
      const matchedSccs = new Set<string>();

      CatalogLoader.mergeExistingSats_(catalogManager, incomingMap, matchedSccs, merged);

      // Add incoming satellites not found in the current catalog
      CatalogLoader.appendUnmatchedSats_(incomingMap, matchedSccs, merged);

      // Reset rendering subsystems
      const dotsManager = ServiceLocator.getDotsManager();
      const colorSchemeManager = ServiceLocator.getColorSchemeManager();

      dotsManager.resetForCatalogSwap();
      colorSchemeManager.resetForCatalogSwap();

      // Re-parse via the primary pipeline (keepTrackTle path preserves metadata)
      await CatalogLoader.parse({
        keepTrackTle: merged,
      });

      // Re-init GPU buffers with the new catalog size
      dotsManager.initBuffers();
      orbitManager.resetForCatalogSwap();

      // Clear stale position/velocity data after parse returns
      dotsManager.positionData = null as unknown as Float32Array;
      dotsManager.velocityData = null as unknown as Float32Array;
      dotsManager.isReady = false;

      settingsManager.cruncherReady = false;

      const eventBus = EventBus.getInstance();
      const onReady = () => {
        eventBus.unregister(EventBusEvent.onCruncherReady, onReady);
        eventBus.emit(EventBusEvent.catalogReloaded);
        hideLoading();
      };

      eventBus.on(EventBusEvent.onCruncherReady, onReady);
    } catch (error) {
      hideLoading();
      throw error;
    }
  }

  /**
   * Reloads the catalog from pre-built KeepTrackTLEFile data (with full metadata).
   * Use this when merging has already been done externally (e.g., against a cached catalog).
   *
   * @param vimpelCatalog Optional JSC Vimpel objects without a NORAD number, added through the
   * same Vimpel pipeline as at boot (keyed by their own Vimpel id). Their TLEs all carry catalog
   * number 00000, so passing them inside `data` collapses them onto one sccIndex slot and drops
   * all but one.
   */
  static async reloadCatalogFromData(data: KeepTrackTLEFile[], vimpelCatalog: JsSat[] = []): Promise<void> {
    const { showLoadingSticky, hideLoading } = await import('../../engine/utils/showLoading');
    const { SatSelection } = await import('../ui/sat-selection');
    const { EventBus } = await import('../../engine/events/event-bus');
    const { EventBusEvent } = await import('../../engine/events/event-bus-events');

    showLoadingSticky();

    // Default to wall-clock GP age; callers loading a historic snapshot (e.g. the
    // HistoricCatalogPlugin) re-establish settingsManager.catalogReferenceTime afterward.
    settingsManager.catalogReferenceTime = null;
    setCatalogFreshness(null);

    try {
      SatSelection.getInstance().select(-1);

      const orbitManager = ServiceLocator.getOrbitManager();

      orbitManager.clearSelectOrbit(false);
      orbitManager.clearSelectOrbit(true);
      orbitManager.clearHoverOrbit();
      orbitManager.clearInViewOrbit();
      orbitManager.orbitCache.clear();

      ServiceLocator.getHoverManager().setHoverId(-1);
      settingsManager.lastSearchResults = [];

      const dotsManager = ServiceLocator.getDotsManager();
      const colorSchemeManager = ServiceLocator.getColorSchemeManager();

      dotsManager.resetForCatalogSwap();
      colorSchemeManager.resetForCatalogSwap();

      await CatalogLoader.parse({
        keepTrackTle: data,
        ...(vimpelCatalog.length > 0 ? { vimpelCatalog: Promise.resolve(vimpelCatalog) } : {}),
      });

      dotsManager.initBuffers();
      orbitManager.resetForCatalogSwap();

      dotsManager.positionData = null as unknown as Float32Array;
      dotsManager.velocityData = null as unknown as Float32Array;
      dotsManager.isReady = false;

      settingsManager.cruncherReady = false;

      const eventBus = EventBus.getInstance();
      const onReady = () => {
        eventBus.unregister(EventBusEvent.onCruncherReady, onReady);
        eventBus.emit(EventBusEvent.catalogReloaded);
        hideLoading();
      };

      eventBus.on(EventBusEvent.onCruncherReady, onReady);
    } catch (error) {
      hideLoading();
      throw error;
    }
  }

  /**
   * Adds non-satellite objects to the catalog manager instance.
   * @param catalogManagerInstance - The catalog manager instance to add the objects to.
   * @param tempObjData - An array of temporary satellite data.
   */
  private static addNonSatelliteObjects_(catalogManagerInstance: CatalogManager, tempObjData: BaseObject[]) {
    catalogManagerInstance.orbitalSats = tempObjData.length + settingsManager.maxAnalystSats;
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    dotsManagerInstance.starIndex1 = catalogManagerInstance.starIndex1 + catalogManagerInstance.orbitalSats;
    dotsManagerInstance.starIndex2 = catalogManagerInstance.starIndex2 + catalogManagerInstance.orbitalSats;

    CatalogLoader.addStaticAndAnalystObjects_(catalogManagerInstance, tempObjData);

    catalogManagerInstance.numSatellites = tempObjData.length;

    CatalogLoader.reserveOemSlots_(catalogManagerInstance, tempObjData);

    dotsManagerInstance.planetDot1 = tempObjData.length;

    const planetList = ServiceLocator.getScene().planets;
    const dwarfPlanetList = ServiceLocator.getScene().dwarfPlanets;

    if (planetList) {
      CatalogLoader.addPlanetDots_(planetList, tempObjData);
    }

    if (dwarfPlanetList) {
      CatalogLoader.addDwarfPlanetDots_(dwarfPlanetList, tempObjData);
    }

    CatalogLoader.addAsteroidDots_(tempObjData);

    CatalogLoader.addMoonDots_(tempObjData);

    CatalogLoader.addDeepSpaceDots_(tempObjData);

    dotsManagerInstance.planetDot2 = tempObjData.length;

    /*
     * Tell the dot shaders what each body in the block actually is, so the solar-system-scale
     * marker can be a rock for an asteroid and a spacecraft for Voyager instead of Saturn's
     * rings for all of them.
     */
    dotsManagerInstance.setBodyGlyphs(
      tempObjData.slice(dotsManagerInstance.planetDot1, dotsManagerInstance.planetDot2).map((obj) => ({ name: obj.name, glyph: bodyGlyphFor(obj.type, obj.name) }))
    );

    for (const missileObj of catalogManagerInstance.missileSet) {
      tempObjData.push(missileObj);
    }

    catalogManagerInstance.missileSats = tempObjData.length; // This is the end of the missiles index

    // FOV Markers must go last!!!

    for (const fieldOfViewMarker of catalogManagerInstance.fieldOfViewSet) {
      fieldOfViewMarker.id = tempObjData.length;
      const marker = new Marker(fieldOfViewMarker);

      tempObjData.push(marker);
    }
  }

  /** Adds the static set (sensors, launch sites, stars, land objects) and the analyst satellites. */
  private static addStaticAndAnalystObjects_(catalogManagerInstance: CatalogManager, tempObjData: BaseObject[]) {
    let i = 0;

    for (const staticSat of catalogManagerInstance.staticSet) {
      staticSat.id = tempObjData.length;
      catalogManagerInstance.staticSet[i].id = tempObjData.length;
      i++;

      if (staticSat.maxRng) {
        // staticSet entries are only partially typed (StaticSetEntry); sensor entries carry
        // the full DetailedSensorParams shape at runtime, so cast per entry kind.
        const sensor = new DetailedSensor({
          ...(staticSat as unknown as DetailedSensorParams),
          id: tempObjData.length,
        });

        tempObjData.push(sensor);
      } else if (staticSat instanceof LaunchSite) {
        tempObjData.push(staticSat);
      } else if (staticSat.type === SpaceObjectType.STAR) {
        const star = new Star({
          ...(staticSat as unknown as StarObjectParams),
          id: tempObjData.length,
        });

        tempObjData.push(star);
      } else {
        const landObj = new LandObject({
          ...(staticSat as unknown as LandObjectParams),
          id: tempObjData.length,
        });

        tempObjData.push(landObj);
      }
    }
    for (const analSat of catalogManagerInstance.analSatSet) {
      analSat.id = tempObjData.length;
      tempObjData.push(analSat);
    }
  }

  /** Reserves the OEM satellite slots as unoccupied Planet placeholders. */
  private static reserveOemSlots_(catalogManagerInstance: CatalogManager, tempObjData: BaseObject[]) {
    // Reserved OEM slots start as Planet placeholders (unoccupied); reset the occupied-id
    // set so it matches this fresh reservation.
    catalogManagerInstance.oemSatelliteIds.clear();

    for (let i = 0; i < settingsManager.maxOemSatellites; i++) {
      tempObjData.push(
        new Planet({
          id: tempObjData.length,
          name: `OEM Satellite ${i + 1}`,
        })
      );
    }
  }

  /** Adds a dot for every planet plus the Earth dot. */
  private static addPlanetDots_(planetList: NonNullable<ReturnType<typeof ServiceLocator.getScene>['planets']>, tempObjData: BaseObject[]) {
    Object.keys(planetList).forEach((planet) => {
      const planetDot = new Planet({
        id: tempObjData.length,
        name: planet,
        type: planetList[planet]?.type ?? SpaceObjectType.UNKNOWN,
      });

      planetDot.color = planetList[planet]?.color ?? ([1.0, 1.0, 1.0, 1.0] as rgbaArray);
      if (planetList[planet]) {
        (planetList[planet] as CelestialBody).planetObject = planetDot;
      }

      tempObjData.push(planetDot);
    });

    // Add the Moon if Earth is present
    const earthDot = new Planet({
      id: tempObjData.length,
      name: SolarBody.Earth,
      type: SpaceObjectType.TERRESTRIAL_PLANET,
    });

    earthDot.color = (planetList[SolarBody.Earth]?.color ?? [0.0, 0.5, 1.0, 1.0]) as rgbaArray;
    ServiceLocator.getScene().earth.planetObject = earthDot;
    tempObjData.push(earthDot);

    // const moonDot = new Planet({
    //   id: tempObjData.length,
    //   name: SolarBody.Moon,
    // });

    // moonDot.color = (planetList[SolarBody.Moon]?.color ?? [1.0, 1.0, 1.0, 1.0]);
    // ServiceLocator.getScene().planets.Moon.planetObject = moonDot;

    // tempObjData.push(moonDot);
  }

  /** Adds a dot for every dwarf planet. */
  private static addDwarfPlanetDots_(dwarfPlanetList: NonNullable<ReturnType<typeof ServiceLocator.getScene>['dwarfPlanets']>, tempObjData: BaseObject[]) {
    Object.keys(dwarfPlanetList).forEach((dwarfPlanet) => {
      const dwarfPlanetDot = new Planet({
        id: tempObjData.length,
        name: dwarfPlanet,
        type: dwarfPlanetList[dwarfPlanet]?.type ?? SpaceObjectType.UNKNOWN,
      });

      dwarfPlanetDot.color = dwarfPlanetList[dwarfPlanet]?.color ?? ([1.0, 1.0, 1.0, 1.0] as rgbaArray);
      if (dwarfPlanetList[dwarfPlanet]) {
        (dwarfPlanetList[dwarfPlanet] as CelestialBody).planetObject = dwarfPlanetDot;
      }

      tempObjData.push(dwarfPlanetDot);
    });
  }

  /** Adds a dot for each of the main-belt asteroids. */
  private static addAsteroidDots_(tempObjData: BaseObject[]) {
    /*
     * The four largest main-belt asteroids. Same reasoning as the moons below: 250-520 km
     * across at 2-3 AU is a fraction of a pixel, so the dot is the only way to find or click
     * one from anywhere but point-blank range.
     */
    const asteroidList = ServiceLocator.getScene().asteroids;

    for (const asteroidKey of Object.keys(asteroidList ?? {}) as SolarBody[]) {
      const asteroid = asteroidList[asteroidKey];

      if (!asteroid) {
        continue;
      }

      const asteroidDot = new Planet({
        id: tempObjData.length,
        name: asteroidKey,
        type: asteroid.type,
      });

      asteroidDot.color = asteroid.color ?? ([1.0, 1.0, 1.0, 1.0] as rgbaArray);
      asteroid.planetObject = asteroidDot;

      tempObjData.push(asteroidDot);
    }
  }

  /** Adds a dot for each moon of the other planets. */
  private static addMoonDots_(tempObjData: BaseObject[]) {
    /*
     * Moons of the other planets. Earth's Moon is deliberately left out: it is drawn as a
     * mesh whenever it is on screen and never needs a dot to stand in for it, whereas these
     * are anywhere from 6 km to 2600 km across and sit hundreds of millions of kilometers
     * away, so without a dot they would be unfindable and unselectable from anywhere but
     * point-blank range.
     */
    const moonList = ServiceLocator.getScene().moons;

    for (const moonKey of allPlanetMoons()) {
      const moon = moonList?.[moonKey];

      if (!moon) {
        continue;
      }

      const moonDot = new Planet({
        id: tempObjData.length,
        name: moonKey,
        type: moon.type,
      });

      moonDot.color = moon.color ?? ([1.0, 1.0, 1.0, 1.0] as rgbaArray);
      moon.planetObject = moonDot;

      tempObjData.push(moonDot);
    }
  }

  /** Adds a dot for each deep-space probe. */
  private static addDeepSpaceDots_(tempObjData: BaseObject[]) {
    /*
     * Deep-space probes share the planet dot block but are spacecraft, not planets. They come
     * last so the block stays "every body, then every probe", but nothing keys off the
     * boundary any more: each dot's glyph class is published below, and the probes' is
     * BodyGlyph.Spacecraft.
     */
    const deepSpaceSatellites = ServiceLocator.getScene().deepSpaceSatellites;

    if (deepSpaceSatellites) {
      Object.keys(deepSpaceSatellites).forEach((satKey) => {
        const sat = deepSpaceSatellites[satKey];
        const satDot = new Planet({
          id: tempObjData.length,
          name: satKey,
          type: sat?.type ?? SpaceObjectType.NOTIONAL,
        });

        satDot.color = sat?.color ?? ([1.0, 1.0, 1.0, 1.0] as rgbaArray);
        if (sat) {
          sat.planetObject = satDot;
        }

        tempObjData.push(satDot);
      });
    }
  }

  /**
   * Removes any extra lines and \r characters from the given string array.
   * @param content - The string array to be cleaned.
   */
  private static cleanAsciiCatalogFile_(content: string[]) {
    // Check for extra line at the end of the file
    if (content[content.length - 1] === '') {
      content.pop();
    }

    // Remove any \r characters
    for (let i = 0; i < content.length; i++) {
      content[i] = content[i].replaceAll('\r', '');
    }
  }

  /**
   * Fix missing zeros in the SCC number.
   *
   * Only safe for legacy 5-digit numeric sccNums: the source is TLE columns 3-7,
   * which physically hold only 5 chars. Extended (7+ digit) IDs and the alpha-5
   * forms should come from CSV/OMM/JSON ingestion paths that carry the canonical
   * sccNum in a dedicated column — never through this helper.
   *
   * TODO: This should be done by the catalog-manager itself
   */
  private static addSccNum_(resp: KeepTrackTLEFile[], i: number) {
    const row = resp[i];
    const scc = row.tle1.substring(2, 7).trim().padStart(5, '0');

    row.sccNum = scc;
    // Most rows already contain the correct fixed-width number on both lines.
    if (row.tle1.substring(2, 7) !== scc) {
      row.tle1 = <TleLine1>(row.tle1.substring(0, 2) + scc + row.tle1.substring(7));
    }
    if (row.tle2.substring(2, 7) !== scc) {
      row.tle2 = <TleLine2>(row.tle2.substring(0, 2) + scc + row.tle2.substring(7));
    }
  }

  /**
   * Returns an object containing promises for extraSats, asciiCatalog, jsCatalog, and externalCatalog.
   * @param settingsManager - The settings manager object.
   * @returns An object containing promises for extraSats, asciiCatalog, jsCatalog, and externalCatalog.
   */
  private static getAdditionalCatalogs_(settingsManager: SettingsManager) {
    let extraSats: Promise<ExtraSat[]> | null = null;
    let externalCatalog: Promise<AsciiTleSat[] | null> | null = null;
    let asciiCatalog: Promise<AsciiTleSat[]> | null = null;
    let jsCatalog: Promise<JsSat[]> | null = null;

    if (settingsManager.offlineMode && !settingsManager.isDisableExtraCatalog) {
      extraSats = CatalogLoader.getExtraCatalog_(settingsManager);
    }
    if (!settingsManager.dataSources.externalTLEs && !settingsManager.isDisableAsciiCatalog) {
      asciiCatalog = CatalogLoader.getAsciiCatalog_(settingsManager);
    }
    if (settingsManager.isEnableJscCatalog) {
      jsCatalog = CatalogLoader.getJscCatalog_(settingsManager);
      // This smaller file often arrives well before the primary JSON is parsed.
      if (settingsManager.isMobileModeEnabled && !settingsManager.isDisablePropagationWorkers && !settingsManager.dataSources.externalTLEsOnly) {
        const catalog = ServiceLocator.getCatalogManager();

        if (catalog.satCruncherThread?.isAwaitingCatalog) {
          jsCatalog = jsCatalog.then((rows) => {
            CatalogLoader.prepareVimpel_(rows, catalog);

            return rows;
          });
        }
      }
    }
    if (settingsManager.dataSources.externalTLEs) {
      externalCatalog = CatalogLoader.getExternalCatalog_(settingsManager);
    }

    return { extraSats, asciiCatalog, jsCatalog, externalCatalog };
  }

  /**
   * Retrieves the ASCII catalog from the TLE.txt file in the install directory.
   * @param settingsManager - The settings manager instance.
   * @returns An array of AsciiTleSat objects representing the catalog.
   */
  private static async getAsciiCatalog_(settingsManager: SettingsManager) {
    const asciiCatalog: AsciiTleSat[] = [];
    const resp = await fetch(`${settingsManager.installDirectory}tle/TLE.txt`);

    if (resp.ok) {
      const asciiCatalogFile = await resp.text();
      const content = asciiCatalogFile.split('\n');

      for (let i = 0; i < content.length; i += 2) {
        asciiCatalog.push({
          SCC: content[i].substring(2, 7).trim().padStart(5, '0'),
          TLE1: <TleLine1>content[i],
          TLE2: <TleLine2>content[i + 1],
        });
      }

      // Sort asciiCatalog by SCC
      CatalogLoader.sortByScc_(asciiCatalog);
    }

    return asciiCatalog;
  }

  /**
   * Asynchronously retrieves an external catalog of satellite TLEs from a URL specified in the settingsManager.
   * @param {SettingsManager} settingsManager - The settings manager containing the URL for the external TLEs.
   * @returns {Promise<AsciiTleSat[]>} - A promise that resolves to an array of AsciiTleSat objects representing the satellite TLEs.
   */
  private static getExternalCatalog_(settingsManager: SettingsManager): Promise<AsciiTleSat[] | null> {
    return fetch(settingsManager.dataSources.externalTLEs)
      .then((resp) => {
        if (resp.ok) {
          const externalCatalog: AsciiTleSat[] = [];

          return resp.text().then((data) => {
            const content = data.split('\n');
            // Check if last line is empty and remove it if so

            CatalogLoader.cleanAsciiCatalogFile_(content);

            if (CatalogLoader.isCsvGpHeader_(content[0])) {
              CatalogLoader.parseAsciiCsv_(data, externalCatalog);
            } else if (content[0].startsWith('1 ')) {
              CatalogLoader.parseAsciiTLE_(content, externalCatalog);
            } else if (content[1].startsWith('1 ')) {
              CatalogLoader.parseAscii3LE_(content, externalCatalog);
            } else {
              errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.externalTlesBadFormat'));
            }

            CatalogLoader.sortByScc_(externalCatalog);

            return externalCatalog;
          });
        }
        errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.externalTlesLoadError').replace('{url}', settingsManager.dataSources.externalTLEs));
        errorManagerInstance.info('Reverting to internal TLEs');
        settingsManager.dataSources.externalTLEs = '';

        return [];
      })
      .catch(() => {
        errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.externalTlesLoadError').replace('{url}', settingsManager.dataSources.externalTLEs));
        errorManagerInstance.info('Reverting to internal TLEs');
        settingsManager.dataSources.externalTLEs = '';

        return null;
      });
  }

  /**
   * Retrieves the extra catalog from the specified install directory.
   * @param settingsManager - The settings manager instance.
   * @returns A promise that resolves to an array of ExtraSat objects.
   */
  private static async getExtraCatalog_(settingsManager: SettingsManager): Promise<ExtraSat[]> {
    return (await fetch(`${settingsManager.installDirectory}tle/extra.json`)).json().catch(() => {
      errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.fileLoadError').replace('{file}', 'extra.json'));
    });
  }

  /**
   * Retrieves the JSC catalog by fetching the `vimpel.json` file from the specified data source.
   * If the primary source fails, it attempts to load a fallback `vimpel.json` file from the offline directory.
   * Logs warnings if both the primary and/or fallback sources fail.
   *
   * @param settingsManager - An instance of `SettingsManager` containing configuration details,
   *                          including the data source URL and installation directory.
   * @returns A promise that resolves to an array of `JsSat` objects representing the catalog.
   *          If both the primary and fallback sources fail, an empty array is returned.
   * @throws An error if the fallback `vimpel.json` cannot be loaded.
   */
  private static async getJscCatalog_(settingsManager: SettingsManager): Promise<JsSat[]> {
    const vimpelJson = (await apiFetch(settingsManager.dataSources.vimpel)
      .then((response) => {
        if (response.ok) {
          return response.json();
        }
        // Any failed response (401, 429, 5xx) skips vimpel
        return [];
      })
      .catch(async () => {
        errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.usingOfflineVimpel'));

        const vimpelJson = (await fetch(`${settingsManager.installDirectory}tle/vimpel.json`)
          .then((response) => {
            if (response.ok) {
              return response.json();
            }
            throw new Error('Error loading fallback vimpel.json');
          })
          .catch(() => {
            errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.fileLoadError').replace('{file}', 'vimpel.json'));

            return [];
          })) as JsSat[];

        return vimpelJson;
      })) as JsSat[];

    return vimpelJson;
  }

  /**
   * Consolidate the satData into a string to send to satCruncher
   *
   * There is a lot of extra data that we don't need to send to satCruncher.
   */
  private static getSatDataString_(objData: BaseObject[]) {
    return JSON.stringify(
      objData.map((obj) => {
        let data: CruncherSat = {};

        // Order matters here
        if (obj.isSatellite()) {
          // The position worker only needs a slot until an edit activates it.
          if (obj.active === false) {
            return { active: false };
          }
          data = {
            tle1: (obj as Satellite).tle1,
            tle2: (obj as Satellite).tle2,
            active: obj.active,
          };
        } else if (obj.isMissile()) {
          data = {
            latList: (obj as MissileObject).latList,
            lonList: (obj as MissileObject).lonList,
            altList: (obj as MissileObject).altList,
          };
        } else if (obj.isStar()) {
          data.ra = (obj as Star).ra;
          data.dec = (obj as Star).dec;
        } else if (obj.isMarker()) {
          data = {
            isMarker: true,
          };
        } else if ((obj as DetailedSensor | LandObject).isStatic()) {
          data = {
            lat: (obj as DetailedSensor | LandObject).lat,
            lon: (obj as DetailedSensor | LandObject).lon,
            alt: (obj as DetailedSensor | LandObject).alt,
          };
        } else {
          throw new Error('Unknown object type');
        }

        return data;
      })
    );
  }

  private static makeDebris(notionalDebris: Satellite, meanAnom: number, notionalSatNum: number, tempSatData: BaseObject[]) {
    const debris = { ...notionalDebris };

    debris.id = tempSatData.length;
    debris.sccNum = notionalSatNum.toString();

    if (notionalSatNum < 1300000) {
      /*
       * ESA estimates 1300000 objects larger than 1cm
       * Random number between 0.01 and 0.1
       */
      debris.rcs = 0.01 + Math.random() * 0.09;
    } else {
      // Random number between 0.001 and 0.01
      debris.name = `${notionalDebris.name} (1mm Notional)`; // 1mm
      debris.rcs = 0.001 + Math.random() * 0.009;
    }

    notionalSatNum++;

    meanAnom = Number.parseFloat(debris.tle2.slice(43, 51)) + meanAnom;
    if (meanAnom > 360) {
      meanAnom -= 360;
    }
    if (meanAnom < 0) {
      meanAnom += 360;
    }

    debris.tle2 = (debris.tle2.slice(0, 17) + // Columns 1-18
      (Math.random() * 360).toFixed(4).padStart(8, '0') + // New RAAN
      debris.tle2.slice(25, 43) + // Columns 25-44
      meanAnom.toFixed(4).padStart(8, '0') + // New Mean Anomaly
      debris.tle2.slice(51)) as TleLine2; // Columns 51-69

    const debrisObj = new Satellite(debris);

    tempSatData.push(debrisObj);
  }

  private static parseAscii3LE_(content: string[], externalCatalog: AsciiTleSat[]) {
    for (let i = 0; i < content.length; i += 3) {
      externalCatalog.push({
        SCC: content[i + 1].substring(2, 7).trim().padStart(5, '0'),
        ON: content[i].trim(),
        TLE1: <TleLine1>content[i + 1],
        TLE2: <TleLine2>content[i + 2],
      });
    }
  }

  private static parseAsciiTLE_(content: string[], externalCatalog: AsciiTleSat[]) {
    for (let i = 0; i < content.length; i += 2) {
      externalCatalog.push({
        SCC: content[i].substring(2, 7).trim().padStart(5, '0'),
        TLE1: <TleLine1>content[i],
        TLE2: <TleLine2>content[i + 1],
      });
    }
  }

  private static isCsvGpHeader_(firstLine: string | undefined): boolean {
    if (!firstLine?.includes(',')) {
      return false;
    }
    const upper = firstLine.toUpperCase();

    return upper.includes('NORAD_CAT_ID') || upper.includes('OBJECT_NAME') || upper.includes('MEAN_MOTION');
  }

  private static parseAsciiCsv_(rawCsv: string, externalCatalog: AsciiTleSat[]) {
    const result = Papa.parse<OmmDataFormat>(rawCsv, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });

    if (result.errors.length > 0) {
      const firstError = result.errors[0];
      const rowInfo = typeof firstError.row === 'number' ? ` at row ${firstError.row}` : '';

      errorManagerInstance.info(`External CSV parse reported ${result.errors.length} error(s); first error${rowInfo}: ${firstError.code} - ${firstError.message}`);
    }

    for (const row of result.data) {
      if (!row.NORAD_CAT_ID || !row.OBJECT_NAME) {
        continue;
      }
      try {
        // ootk handles extended (7+ digit) IDs natively: the full ID stays on
        // Satellite.sccNum, and the TLE string carries the last-5-digit tail.
        const sat = Satellite.fromOmm(row);

        externalCatalog.push({
          SCC: sat.sccNum,
          ON: row.OBJECT_NAME,
          TLE1: sat.tle1,
          TLE2: sat.tle2,
        });
      } catch (err) {
        errorManagerInstance.info(`Skipping external CSV row for ${row.OBJECT_NAME ?? row.NORAD_CAT_ID}: ${(err as Error).message}`);
      }
    }
  }

  private static parseIntlDes_(TLE1: string) {
    let year = TLE1.substring(9, 17).trim().substring(0, 2); // clean up intl des for display

    if (year === '') {
      errorManagerInstance.debug(`intlDes is empty for ${TLE1}`);

      return 'None';
    }
    const prefix = Number.parseInt(year) > 50 ? '19' : '20';

    year = prefix + year;
    const rest = TLE1.substring(9, 17).trim().substring(2);

    return `${year}-${rest}`;
  }

  /** Debris-only mode keeps just rocket bodies and debris. */
  private static isRowIncluded_(row: KeepTrackTLEFile): boolean {
    return !settingsManager.isDebrisOnly || row.type === SpaceObjectType.ROCKET_BODY || row.type === SpaceObjectType.DEBRIS;
  }

  private static processAllSats_(resp: KeepTrackTLEFile[], i: number, catalogManagerInstance: CatalogIndexes, tempObjData: BaseObject[], notionalSatNum: number): void {
    if (!CatalogLoader.prepareSatRow_(resp, i)) {
      return;
    }
    if (CatalogLoader.isRowIncluded_(resp[i])) {
      resp[i].tle1 = CatalogLoader.applyConfidence_(resp[i].tle1, resp[i].source);

      const rcs = CatalogLoader.parseRcs_(resp[i].rcs);

      if (!CatalogLoader.addSatToCatalog_(resp, i, catalogManagerInstance, tempObjData, rcs)) {
        return;
      }
    }

    if (settingsManager.isNotionalDebris && resp[i].type === SpaceObjectType.DEBRIS) {
      CatalogLoader.addNotionalDebris_(resp[i], tempObjData, notionalSatNum);
    }
  }

  /** Validates and normalizes one catalog row; returns false when the row must be skipped. */
  private static prepareSatRow_(resp: KeepTrackTLEFile[], i: number): boolean {
    CatalogLoader.ensureRowName_(resp, i);
    if (CatalogLoader.isRowFiltered_(resp, i)) {
      return false;
    }

    CatalogLoader.resolveRowSource_(resp[i]);

    // Synthetic JSC Vimpel rows carry the Vimpel id in the designator field.
    const intlDes = isSyntheticVimpel(resp[i]) ? '' : CatalogLoader.parseIntlDes_(resp[i].tle1);

    resp[i].intlDes = intlDes;
    resp[i].active = true;

    return true;
  }

  /** Gives a nameless catalog row a placeholder name. */
  private static ensureRowName_(resp: KeepTrackTLEFile[], i: number): void {
    if (typeof resp[i]?.name !== 'string') {
      errorManagerInstance.debug(`Catalog entry ${i} (SCC ${resp[i]?.sccNum ?? 'unknown'}) is missing 'name'; using placeholder`);
      resp[i].name = `Unknown ${resp[i]?.sccNum ?? i}`;
    }
  }

  /** True when the row is excluded by the Starlink-only setting, the regime filter or because it is a station module. */
  private static isRowFiltered_(resp: KeepTrackTLEFile[], i: number): boolean {
    if (settingsManager.isStarlinkOnly && resp[i].name.indexOf('STARLINK') === -1) {
      return true;
    }

    if (CatalogLoader.shouldSkipRegime_(resp[i].tle2)) {
      return true;
    }

    // Attached station modules (Unity, Zvezda, ...) are merged into their host object (#459).
    return isStationModule(resp[i].sccNum);
  }

  /** Sets the catalog source of a row from the configured data sources. */
  private static resolveRowSource_(row: KeepTrackTLEFile): void {
    // If pulling from celestrak.org directly or TLE source is the celestrak endpoint of our API, assume Celestrak source
    if (settingsManager.dataSources.externalTLEs.includes('celestrak.org') || settingsManager.dataSources.tle.includes('sats/celestrak')) {
      row.source = CatalogSource.CELESTRAK;
    } else if (!row.source) {
      row.source = CatalogSource.UNKNOWN;
    }
  }

  /** Converts the catalog RCS field (size label or numeric string) to square meters. */
  private static parseRcs_(rcsField: string): number | null {
    let rcs: number | null = null;

    // TODO: Celestrak does not include these rough estimates, so we need to get them from somewhere else
    rcs = rcsField === 'LARGE' ? 5 : rcs;
    rcs = rcsField === 'MEDIUM' ? 0.5 : rcs;
    rcs = rcsField === 'SMALL' ? 0.05 : rcs;
    rcs = rcsField && !Number.isNaN(Number.parseFloat(rcsField)) ? Number.parseFloat(rcsField) : rcs;

    return rcs;
  }

  /** Adds one row to the catalog; returns false when the row was a duplicate of an existing satellite. */
  private static addSatToCatalog_(resp: KeepTrackTLEFile[], i: number, catalogManagerInstance: CatalogIndexes, tempObjData: BaseObject[], rcs: number | null): boolean {
    // Never fail just because of one bad satellite
    let isAddedToCatalog = false;

    // Canonicalize so the keepTrack-bundled TLE catalog and external
    // CelesTrak updates share a single sccIndex entry per satellite.
    const key = CatalogLoader.canonicalSccKey(resp[i].sccNum) ?? resp[i].sccNum;

    // Enforce one object per NORAD id within a single payload. The API already
    // dedupes by source priority, but a stale cached response (browser/service
    // worker holding a pre-dedup blob) can still deliver the same NORAD twice —
    // once from the primary catalog (e.g. USSF) and once from the tle_sources
    // fallback (e.g. SatNOGS). Without this guard both rows are pushed and render
    // as two dots for one satellite. Collapse into the existing slot, keeping the
    // higher-priority source (USSF > CelesTrak > CelesTrak-Sup > Vimpel > SatNOGS).

    const existingIdx = catalogManagerInstance.sccIndex[key];
    const existingSat = typeof existingIdx === 'number' ? tempObjData[existingIdx] : undefined;

    if (existingSat?.isSatellite()) {
      CatalogLoader.replaceDuplicateSat_(resp, i, existingIdx, existingSat as Satellite, rcs, tempObjData);

      // Lower or equal priority: drop the duplicate row entirely.
      return false;
    }

    try {
      const satellite = CatalogLoader.createSatellite_({
        ...resp[i],
        id: tempObjData.length,
        tle1: resp[i].tle1,
        tle2: resp[i].tle2,
        rcs,
      });

      tempObjData.push(satellite);
      isAddedToCatalog = true;
    } catch (e) {
      errorManagerInstance.log(e);
    }

    if (isAddedToCatalog) {
      catalogManagerInstance.sccIndex[key] = tempObjData.length - 1;
      if (resp[i].intlDes) {
        catalogManagerInstance.cosparIndex[`${resp[i].intlDes}`] = tempObjData.length - 1;
      }
    }

    return true;
  }

  /** Overwrites an existing satellite in place when the incoming source outranks the stored one. */
  private static replaceDuplicateSat_(resp: KeepTrackTLEFile[], i: number, existingIdx: number, existingSat: Satellite, rcs: number | null, tempObjData: BaseObject[]): void {
    if (CatalogLoader.sourcePriority_(resp[i].source) < CatalogLoader.sourcePriority_(existingSat.source)) {
      // Incoming source outranks the stored one: overwrite in place so the id
      // and array position stay stable instead of appending a second object.
      try {
        tempObjData[existingIdx] = CatalogLoader.createSatellite_({
          ...resp[i],
          id: existingIdx,
          tle1: resp[i].tle1,
          tle2: resp[i].tle2,
          rcs,
        });
      } catch (e) {
        errorManagerInstance.log(e);
      }
    }
  }

  /** Adds the 1 cm notional debris cloud for one debris row. */
  private static addNotionalDebris_(row: KeepTrackTLEFile, tempObjData: BaseObject[], notionalSatNum: number): void {
    const notionalDebris = new Satellite({
      id: 0,
      name: `${row.name} (1cm Notional)`,
      tle1: row.tle1,
      tle2: row.tle2,
      sccNum: '',
      type: SpaceObjectType.NOTIONAL,
      source: 'Notional',
      active: true,
    });

    for (let i = 0; i < 8; i++) {
      if (tempObjData.length > settingsManager.maxNotionalDebris) {
        break;
      }
      CatalogLoader.makeDebris(notionalDebris, 15 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -15 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 30 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -30 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 45 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -45 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 60 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -60 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 75 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -75 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 90 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -90 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 105 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -105 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 120 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -120 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 135 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -135 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 150 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -150 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 165 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -165 - Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, 180 + Math.random() * 15, notionalSatNum, tempObjData);
      CatalogLoader.makeDebris(notionalDebris, -180 - Math.random() * 15, notionalSatNum, tempObjData);
    }
  }

  private static processAsciiCatalogKnown_(catalogManagerInstance: CatalogIndexes, element: AsciiTleSat, tempSatData: Satellite[]) {
    // sccIndex is keyed by the canonical 6-digit numeric form. element.SCC may
    // be alpha-5 ("T0001") — canonicalize before the lookup so an external
    // update for an alpha-5 satellite still finds the existing slot instead
    // of silently inserting a duplicate via processAsciiCatalogUnknown_.
    const canonicalKey = CatalogLoader.canonicalSccKey(element.SCC);

    if (canonicalKey === null) {
      // Malformed SCC — let the unknown-path handle the error reporting.
      CatalogLoader.processAsciiCatalogUnknown_(element, tempSatData, catalogManagerInstance);

      return;
    }

    const i = catalogManagerInstance.sccIndex[canonicalKey];

    if (typeof i === 'undefined' || !tempSatData[i]) {
      CatalogLoader.processAsciiCatalogUnknown_(element, tempSatData, catalogManagerInstance);

      return;
    }

    tempSatData[i].tle2 = element.TLE2;
    tempSatData[i].name = element.ON || tempSatData[i].name || 'Unknown';
    tempSatData[i].source = settingsManager.dataSources.externalTLEs ? settingsManager.dataSources.externalTLEs.split('/')[2] : CatalogSource.TLE_TXT;
    if (settingsManager.dataSources.externalTLEs === 'https://storage.keeptrack.space/data/celestrak.txt') {
      tempSatData[i].source = CatalogSource.CELESTRAK;
    }
    // Stamp confidence after source is resolved, otherwise column 65 keeps the
    // incoming element-set-number digit and reads back as a random confidence.
    tempSatData[i].tle1 = CatalogLoader.applyConfidence_(element.TLE1, tempSatData[i].source);
    tempSatData[i].altId = 'EXTERNAL_SAT'; // TODO: This is a hack to make sure the satellite is not removed by the filter

    try {
      const satellite = new Satellite(tempSatData[i]);

      tempSatData[i] = satellite;
    } catch {
      errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.satProcessFailed').replace('{name}', element.ON).replace('{scc}', String(element.SCC)));
    }
  }

  private static processAsciiCatalogUnknown_(element: AsciiTleSat, tempSatData: BaseObject[], catalogManagerInstance: CatalogIndexes) {
    if (isStationModule(element.SCC)) {
      return;
    }

    if (CatalogLoader.shouldSkipRegime_(element.TLE2)) {
      return;
    }

    if (typeof element.ON === 'undefined') {
      element.ON = 'Unknown';
    }
    if (typeof element.OT === 'undefined') {
      element.OT = SpaceObjectType.UNKNOWN;
    }
    const intlDes = this.parseIntlDes_(element.TLE1);
    // sccNum here is the display-canonical numeric form (6-digit for alpha-5
    // inputs, passthrough otherwise). The Satellite class itself enforces
    // this invariant inside assignAlpha5Forms_, but pre-computing the
    // canonical key here lets us dedup before constructing a Satellite.
    const sccNum = CatalogLoader.canonicalSccKey(element.SCC);

    if (sccNum === null) {
      errorManagerInstance.info(`Skipping satellite with malformed SCC: ${element.ON} (${JSON.stringify(element.SCC)})`);

      return;
    }
    // If the canonical key is already claimed (e.g. by an earlier load path
    // that wrote the same satellite under either its alpha-5 or numeric form),
    // route through Known_ to update in place instead of orphaning the prior slot.
    if (typeof catalogManagerInstance.sccIndex[sccNum] !== 'undefined' && tempSatData[catalogManagerInstance.sccIndex[sccNum]]) {
      CatalogLoader.processAsciiCatalogKnown_(catalogManagerInstance, element, tempSatData as Satellite[]);

      return;
    }
    const asciiSatInfo = CatalogLoader.buildAsciiSatInfo_(element, sccNum, intlDes, tempSatData.length);

    catalogManagerInstance.sccIndex[sccNum] = tempSatData.length;
    catalogManagerInstance.cosparIndex[`${intlDes}`] = tempSatData.length;

    try {
      const satellite = new Satellite({
        ...asciiSatInfo,
        tle1: asciiSatInfo.tle1,
        tle2: asciiSatInfo.tle2,
      });

      satellite.id = tempSatData.length;
      satellite.altId = 'EXTERNAL_SAT'; // TODO: This is a hack to make sure the satellite is not removed by the filter

      tempSatData.push(satellite);
    } catch {
      errorManagerInstance.warn(t7e('errorMsgs.CatalogLoader.satProcessFailed').replace('{name}', element.ON).replace('{scc}', String(element.SCC)));
    }
  }

  /** Builds the satellite parameters for an ASCII catalog entry that is not yet in the catalog. */
  private static buildAsciiSatInfo_(element: AsciiTleSat, sccNum: string, intlDes: string, id: number) {
    const asciiSatInfo = {
      static: false,
      missile: false,
      active: true,
      // Analyst-slot detection is by the legacy 90000-99999 numeric range.
      // sccNum is already the canonical numeric form so parseInt works for
      // alpha-5 inputs too (alpha-5 sats that land in the analyst range get
      // labeled accordingly). Extended (7+ digit) IDs parse to large numbers
      // and fall through to element.ON.
      name: Number.parseInt(sccNum) >= 90000 && Number.parseInt(sccNum) <= 99999 ? `Analyst ${sccNum}` : element.ON,
      type: element.OT,
      country: 'Unknown',
      rocket: 'Unknown',
      site: 'Unknown',
      sccNum,
      tle1: element.TLE1,
      tle2: element.TLE2,
      source: settingsManager.dataSources.externalTLEs ? settingsManager.dataSources.externalTLEs.split('/')[2] : CatalogSource.TLE_TXT,
      intlDes,
      typ: 'sat', // TODO: What is this?
      id,
    };

    if (settingsManager.dataSources.externalTLEs === 'https://storage.keeptrack.space/data/celestrak.txt') {
      asciiSatInfo.source = CatalogSource.CELESTRAK;
    }

    asciiSatInfo.tle1 = CatalogLoader.applyConfidence_(asciiSatInfo.tle1, asciiSatInfo.source);

    return asciiSatInfo;
  }

  private static processAsciiCatalog_(asciiCatalog: AsciiTleSat[], catalogManagerInstance: CatalogIndexes, tempSatData: Satellite[]) {
    CatalogLoader.logAsciiCatalogSource_();

    // If asciiCatalog catalogue
    for (const element of asciiCatalog) {
      if (!element.TLE1 || !element.TLE2) {
        continue;
      } // Don't Process Bad Satellite Information

      // processAsciiCatalogKnown_ canonicalizes element.SCC before the index
      // lookup and falls through to Unknown_ if no match — so we can route
      // everything through Known_. The previous "raw element.SCC" dispatch
      // would mis-route alpha-5 updates whose canonical key was already
      // present, silently inserting duplicates.
      CatalogLoader.processAsciiCatalogKnown_(catalogManagerInstance, element, tempSatData);
    }

    tempSatData = CatalogLoader.reindexAfterExternal_(catalogManagerInstance, tempSatData);

    return tempSatData;
  }

  /** Logs which ASCII catalog source is being processed. */
  private static logAsciiCatalogSource_(): void {
    if (settingsManager.dataSources.externalTLEs) {
      if (settingsManager.dataSources.externalTLEs !== 'https://storage.keeptrack.space/data/celestrak.txt') {
        errorManagerInstance.log(`Processing ${settingsManager.dataSources.externalTLEs}`);
      }
    } else {
      errorManagerInstance.log('Processing ASCII Catalog');
    }
  }

  /** Rebuilds the id and index tables after an external TLE source was merged; returns the (possibly filtered) list. */
  private static reindexAfterExternal_(catalogManagerInstance: CatalogIndexes, tempSatData: Satellite[]): Satellite[] {
    if (settingsManager.dataSources.externalTLEs) {
      if (settingsManager.dataSources.externalTLEsOnly) {
        tempSatData = tempSatData.filter((sat) => {
          if (sat.altId === 'EXTERNAL_SAT') {
            sat.altId = ''; // Reset the altId

            return true;
          }

          return false;
        });
      }
      catalogManagerInstance.sccIndex = <{ [key: string]: number }>{};
      catalogManagerInstance.cosparIndex = <{ [key: string]: number }>{};

      for (let idx = 0; idx < tempSatData.length; idx++) {
        tempSatData[idx].id = idx;
        const key = CatalogLoader.canonicalSccKey(tempSatData[idx].sccNum) ?? tempSatData[idx].sccNum;

        catalogManagerInstance.sccIndex[key] = idx;
        if (tempSatData[idx].intlDes) {
          catalogManagerInstance.cosparIndex[`${tempSatData[idx].intlDes}`] = idx;
        }
      }
    }

    return tempSatData;
  }

  private static processExtraSats_(extraSats: ExtraSat[], catalogManagerInstance: CatalogIndexes, tempSatData: Satellite[]) {
    // If extra catalogue
    for (const element of extraSats) {
      if (!element.SCC || !element.TLE1 || !element.TLE2) {
        continue;
      } // Don't Process Bad Satellite Information
      if (isStationModule(element.SCC)) {
        continue;
      }
      const canonicalKey = CatalogLoader.canonicalSccKey(element.SCC) ?? element.SCC.toString();

      if (typeof catalogManagerInstance.sccIndex[canonicalKey] !== 'undefined') {
        CatalogLoader.updateExtraSat_(element, canonicalKey, catalogManagerInstance, tempSatData);
      } else {
        CatalogLoader.addExtraSat_(element, canonicalKey, catalogManagerInstance, tempSatData);
      }
    }
  }

  /** Applies an extra.json entry to a satellite that is already in the catalog. */
  private static updateExtraSat_(element: ExtraSat, canonicalKey: string, catalogManagerInstance: CatalogIndexes, tempSatData: Satellite[]): void {
    const i = catalogManagerInstance.sccIndex[canonicalKey];

    if (typeof tempSatData[i] === 'undefined') {
      return;
    }
    tempSatData[i].tle1 = CatalogLoader.applyConfidence_(element.TLE1, CatalogSource.EXTRA_JSON);
    tempSatData[i].tle2 = element.TLE2 as TleLine2;
    tempSatData[i].source = CatalogSource.EXTRA_JSON;
  }

  /** Adds a satellite that only exists in extra.json. */
  private static addExtraSat_(element: ExtraSat, canonicalKey: string, catalogManagerInstance: CatalogIndexes, tempSatData: Satellite[]): void {
    if (CatalogLoader.shouldSkipRegime_(element.TLE2)) {
      return;
    }

    const intlDes = CatalogLoader.parseIntlDes_(element.TLE1);
    const extrasSatInfo = {
      static: false,
      missile: false,
      active: true,
      name: element.ON ?? 'Unknown',
      type: element.OT ?? SpaceObjectType.UNKNOWN,
      country: 'Unknown',
      rocket: 'Unknown',
      site: 'Unknown',
      sccNum: element.SCC.toString(),
      tle1: CatalogLoader.applyConfidence_(element.TLE1, CatalogSource.EXTRA_JSON),
      tle2: element.TLE2 as TleLine2,
      source: 'extra.json',
      intlDes,
      typ: 'sat', // TODO: What is this?
      id: tempSatData.length,
      vmag: element.vmag,
    };

    catalogManagerInstance.sccIndex[canonicalKey] = tempSatData.length;
    catalogManagerInstance.cosparIndex[`${intlDes}`] = tempSatData.length;

    const satellite = new Satellite({
      ...extrasSatInfo,
      tle1: extrasSatInfo.tle1,
      tle2: extrasSatInfo.tle2,
    });

    satellite.id = tempSatData.length;

    tempSatData.push(satellite);
  }

  private static processJsCatalog_(jsCatalog: JsSat[], catalogManagerInstance: CatalogIndexes, tempObjData: BaseObject[]) {
    errorManagerInstance.debug(`Processing ${settingsManager.isEnableJscCatalog ? 'JSC Vimpel' : 'Extended'} Catalog`);
    // If jsCatalog catalogue
    for (const element of jsCatalog) {
      if (!element.TLE1 || !element.TLE2) {
        continue;
      } // Don't Process Bad Satellite Information
      let scc: string;

      try {
        scc = Tle.convertA5to6Digit(element.TLE1.substring(2, 7).trim());
      } catch (err) {
        errorManagerInstance.info(`Skipping jsCatalog entry with malformed SCC in TLE1: ${JSON.stringify(element.TLE1.substring(2, 7))} — ${(err as Error).message}`);
        continue;
      }

      if (isStationModule(scc)) {
        continue;
      }

      const existingIdx = catalogManagerInstance.sccIndex[`${scc}`];

      if (typeof existingIdx !== 'undefined') {
        // The catalog elset wins unless it is stale and Vimpel's is newer.
        CatalogLoader.applyVimpelOverride_(tempObjData[existingIdx], element);
      } else {
        CatalogLoader.addVimpelSat_(element, tempObjData);
      }
    }
  }

  /** Adds a synthetic JSC Vimpel satellite (skipped when it is not a Vimpel row or its regime is filtered). */
  private static addVimpelSat_(element: JsSat, tempObjData: BaseObject[]): void {
    // Check if the 8th character is 'V' for Vimpel
    const isVimpel = element.TLE1[7] === 'V';

    if (isVimpel) {
      if (CatalogLoader.shouldSkipRegime_(element.TLE2)) {
        return;
      }

      const altId = element.TLE1.substring(9, 17).trim();
      const jsSatInfo = {
        static: false,
        missile: false,
        active: true,
        name: `JSC Vimpel ${altId}`,
        type: SpaceObjectType.DEBRIS,
        country: 'Unknown',
        rocket: 'Unknown',
        site: 'Unknown',
        sccNum: '',
        TLE1: element.TLE1,
        TLE2: element.TLE2,
        source: CatalogSource.VIMPEL,
        altId,
        intlDes: '',
        id: tempObjData.length,
      };

      try {
        const satellite = new Satellite({
          tle1: CatalogLoader.applyConfidence_(jsSatInfo.TLE1, CatalogSource.VIMPEL),
          tle2: jsSatInfo.TLE2 as TleLine2,
          ...jsSatInfo,
        });

        satellite.id = tempObjData.length;
        // Never indexed into cosparIndex: the designator field holds the Vimpel id.
        CatalogLoader.clearSyntheticVimpelIntlDes_(satellite);

        tempObjData.push(satellite);
      } catch (err) {
        errorManagerInstance.info(`Skipping jsCatalog Vimpel entry (altId ${altId}): ${(err as Error).message}`);
      }
    } else {
      errorManagerInstance.debug('Skipping non-Vimpel satellite in JSC Vimpel catalog');
    }
  }

  /** Same threshold as the API (serve-keeptrack-api utils/vimpelOverride). */
  static readonly VIMPEL_OVERRIDE_MIN_CATALOG_AGE_DAYS = 30;

  /** True for a real NORAD number; synthetic JSC Vimpel objects carry '' or '00000'. */
  static hasRealSccNum(sccNum?: string | null): boolean {
    return hasRealSccNum(sccNum);
  }

  /**
   * ootk's Satellite reads intlDes from line-1 columns 10-17, but JSC Vimpel writes
   * its own object number there (55402 reads as "2055-402", 26100 as "2026-100",
   * which collides with a real designator). A synthetic Vimpel object has no
   * COSPAR ID, so blank it. Real objects on a Vimpel elset keep theirs.
   */
  private static clearSyntheticVimpelIntlDes_<T extends BaseObject>(obj: T): T {
    if (obj instanceof Satellite && isSyntheticVimpel(obj)) {
      obj.intlDes = '';
    }

    return obj;
  }

  /**
   * ootk's Satellite zeroes the TLE catalog number of every VIMPEL-source object,
   * which is right for synthetic JSC objects. A real NORAD object served from a
   * newer Vimpel elset keeps its number: build it untagged, then set the source.
   */
  private static createSatellite_(params: ConstructorParameters<typeof Satellite>[0] & { retrievedAt?: number }): Satellite {
    const satellite = CatalogLoader.buildSatellite_(params);

    setElsetReceivedAt(satellite, params.retrievedAt);

    return satellite;
  }

  private static buildSatellite_(params: ConstructorParameters<typeof Satellite>[0]): Satellite {
    if (params.source === CatalogSource.VIMPEL && CatalogLoader.hasRealSccNum(params.sccNum)) {
      const satellite = new Satellite({ ...params, source: '' });

      satellite.source = CatalogSource.VIMPEL;

      return satellite;
    }

    return CatalogLoader.clearSyntheticVimpelIntlDes_(new Satellite(params));
  }

  /**
   * vimpel.json fallback for the API rule: replace a catalog elset older than
   * VIMPEL_OVERRIDE_MIN_CATALOG_AGE_DAYS with a newer Vimpel elset for the same
   * NORAD number. The API already serves the swap in /v4/sats/brief, so this
   * only matters when the primary catalog came from an older or offline file.
   */
  private static applyVimpelOverride_(existing: BaseObject | undefined, element: JsSat): void {
    if (!existing?.isSatellite()) {
      return;
    }
    const sat = existing as Satellite;

    if (sat.source === CatalogSource.VIMPEL || !CatalogLoader.hasRealSccNum(sat.sccNum)) {
      return;
    }

    try {
      const catalogAgeDays = Tle.calcElsetAge(sat.tle1, new Date(), 'days');
      const vimpelAgeDays = Tle.calcElsetAge(element.TLE1 as TleLine1, new Date(), 'days');

      if (catalogAgeDays <= CatalogLoader.VIMPEL_OVERRIDE_MIN_CATALOG_AGE_DAYS || vimpelAgeDays >= catalogAgeDays) {
        return;
      }
      // Vimpel line 1 carries its own object number where the designator goes.
      const intlDes = sat.intlDes;

      sat.editTle(CatalogLoader.applyConfidence_(element.TLE1 as TleLine1, CatalogSource.VIMPEL), element.TLE2 as TleLine2, sat.sccNum);
      sat.intlDes = intlDes;
      sat.source = CatalogSource.VIMPEL;
    } catch (err) {
      errorManagerInstance.info(`Skipping Vimpel override for ${sat.sccNum}: ${(err as Error).message}`);
    }
  }

  private static readonly EARTH_GM_ = 398600.4415;
  private static readonly TAU_ = 2 * Math.PI;
  private static readonly SECONDS_PER_DAY_ = 86400;
  private static readonly EARTH_RADIUS_ = 6371;

  /**
   * Classify a satellite's orbital regime from raw TLE line 2 string.
   * Uses the same apogee/eccentricity thresholds as color-scheme-manager.ts.
   */
  private static getRegimeFromTle_(tle2: string): string {
    const n = Number.parseFloat(tle2.substring(52, 63)); // mean motion (rev/day)
    const ecc = Number.parseFloat(`0.${tle2.substring(26, 33).trim()}`); // eccentricity (implied decimal)

    if (Number.isNaN(n) || Number.isNaN(ecc) || n <= 0) {
      return 'unknown';
    }

    const sma = CatalogLoader.EARTH_GM_ ** (1 / 3) / ((CatalogLoader.TAU_ * n) / CatalogLoader.SECONDS_PER_DAY_) ** (2 / 3);
    const apogee = sma * (1 + ecc) - CatalogLoader.EARTH_RADIUS_;

    return CatalogLoader.classifyRegime_(apogee, ecc);
  }

  /** Maps apogee altitude (km) and eccentricity to a regime label. */
  private static classifyRegime_(apogee: number, ecc: number): string {
    if (apogee < 400) {
      return 'vleo';
    }
    if (apogee < 6000) {
      return 'leo';
    }

    return CatalogLoader.classifyBelowGeo_(apogee, ecc) ?? CatalogLoader.classifyGeoAndAbove_(apogee, ecc);
  }

  /** Classifies HEO and MEO; returns null when neither applies. */
  private static classifyBelowGeo_(apogee: number, ecc: number): string | null {
    if (ecc >= 0.1 && apogee <= 39786) {
      return 'heo';
    }
    if (ecc < 0.1 && apogee >= 6000 && apogee < 34786) {
      return 'meo';
    }

    return null;
  }

  /** Classifies GEO and above; falls back to 'unknown'. */
  private static classifyGeoAndAbove_(apogee: number, ecc: number): string {
    if (ecc < 0.1 && apogee >= 34786 && apogee < 36786) {
      return 'geo';
    }
    if ((ecc < 0.1 && apogee > 36786) || apogee > 39786) {
      return 'xgeo';
    }

    return 'unknown';
  }

  /**
   * Returns true if the satellite should be skipped based on the regime filter.
   * When regimeFilter is empty, no satellites are skipped.
   */
  private static shouldSkipRegime_(tle2: string): boolean {
    if (settingsManager.core.regimeFilter.length === 0) {
      return false;
    }

    const regime = CatalogLoader.getRegimeFromTle_(tle2);

    return !settingsManager.core.regimeFilter.includes(regime);
  }

  private static sortByScc_(catalog: AsciiTleSat[] | ExtraSat[]) {
    catalog.sort((a: { SCC: string }, b: { SCC: string }) => {
      if (a.SCC < b.SCC) {
        return -1;
      }
      if (a.SCC > b.SCC) {
        return 1;
      }

      return 0;
    });
  }

  /**
   * Canonical source ranking used to break duplicate-NORAD ties during catalog
   * load. Lower number wins. Mirrors the API's tle_sources priority
   * (USSF/spacetrack > CelesTrak > CelesTrak Supplemental > Vimpel > SatNOGS) so
   * the client resolves a stale/duplicated payload to the same source the
   * backend would have picked. Unknown/other sources rank last.
   */
  private static readonly SOURCE_PRIORITY_: Readonly<Record<string, number>> = {
    [CatalogSource.USSF]: 1,
    [CatalogSource.CELESTRAK]: 2,
    [CatalogSource.CELESTRAK_SUP]: 3,
    [CatalogSource.VIMPEL]: 4,
    [CatalogSource.SATNOGS]: 5,
  };

  private static sourcePriority_(source?: string): number {
    return CatalogLoader.SOURCE_PRIORITY_[source ?? ''] ?? 6;
  }

  /**
   * Per-source confidence baseline (0-9) written into column 65 of TLE line 1.
   *
   * USSF (Space-Track) owns the GP catalog and CelesTrak republishes that same
   * data, so the two rank equally at the top — a USSF elset is never less
   * trustworthy than the CelesTrak copy of it. Supplemental GP is operator
   * ephemeris (usually better than GP for the objects it covers, but uneven in
   * coverage and sometimes predicted rather than observed). Everything below is
   * ranked by how much independent verification the elset has had.
   *
   * Read it through `Satellite.confidence` / orbit-confidence.ts, not column 65.
   * TODO: This is provenance, not accuracy. It says nothing about elset age,
   * orbit regime, drag, or how far the object has actually drifted since epoch.
   * Replace with a computed score carried as a first-class field instead of
   * packed into the TLE string.
   */
  private static readonly SOURCE_CONFIDENCE_: Readonly<Record<string, number>> = {
    [CatalogSource.USSF]: 9,
    [CatalogSource.CELESTRAK]: 9,
    [CatalogSource.CELESTRAK_SUP]: 8,
    [CatalogSource.SATNOGS]: 5,
    [CatalogSource.TLE_TXT]: 5,
    [CatalogSource.EXTRA_JSON]: 5,
    [CatalogSource.VIMPEL]: 4,
  };

  /** Confidence for a source with no entry in the table (unknown provenance). */
  private static readonly DEFAULT_CONFIDENCE_ = 5;

  /**
   * Overwrite column 65 of TLE line 1 with the confidence digit for `source`.
   *
   * Column 65 is the leading digit of the element set number, so writing here
   * clobbers `Tle.elsetNum()` and invalidates the line checksum. Every confidence
   * consumer in the app reads that column, so the encoding stays until confidence
   * becomes a real field — but a line too short to have a column 65 is returned
   * untouched rather than being padded into a malformed elset.
   */
  private static applyConfidence_(tle1: string, source?: string): TleLine1 {
    if (tle1.length < 65) {
      return tle1 as TleLine1;
    }

    const score = CatalogLoader.SOURCE_CONFIDENCE_[source ?? ''] ?? CatalogLoader.DEFAULT_CONFIDENCE_;

    if (tle1[64] === String(score)) {
      return tle1 as TleLine1;
    }
    return `${tle1.substring(0, 64)}${score}${tle1.substring(65)}` as TleLine1;
  }

  /**
   * Returns the canonical sccIndex key for a satellite identifier, or null
   * if the input is malformed. All sccIndex reads and writes inside the
   * loader must go through this helper so alpha-5 ("T0001") and its 6-digit
   * numeric equivalent ("270001") collapse to the same key — otherwise
   * different ingestion paths would assign the same satellite to different
   * keys and silently insert duplicates.
   *
   * Canonicalization rules:
   * 1. Alpha-5 → its 6-digit numeric form via Tle.convertA5to6Digit.
   * 2. Numerics → leading zeros stripped, so "00005" and "5" share a key.
   *    Matches Satellite.sccNum's display-canonical form so plugins can
   *    use either sat.sccNum or canonicalSccKey(...) interchangeably.
   */
  static canonicalSccKey(scc: string | number): string | null {
    const raw = scc.toString();

    try {
      return Tle.convertA5to6Digit(raw).replace(/^0+(?=\d)/u, '');
    } catch {
      // Tle.convertA5to6Digit throws for IDs beyond TLE alpha-5 capacity —
      // specifically a 6-digit numeric value > 339999. These are still valid
      // "extended" catalog numbers: Satellite.assignAlpha5Forms_ catches the
      // same throw and keeps them verbatim on sat.sccNum. Return the stripped
      // numeric form here too so this key stays interchangeable with
      // sat.sccNum (as the doc promises). Only genuinely malformed
      // (non-numeric) input — e.g. Satnogs-style Unicode corruption — yields
      // null so callers can skip it.
      const trimmed = raw.trim();

      return /^\d+$/u.test(trimmed) ? trimmed.replace(/^0+(?=\d)/u, '') : null;
    }
  }
}
