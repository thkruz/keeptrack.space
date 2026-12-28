import { satDetailService } from '@app/app/data/catalogs/sat-detail-service';
import { OemSatellite } from '@app/app/objects/oem-satellite';
import { focusDeepSpaceSatellite } from '@app/app/ui/deep-space-focus';
import { describeSkyObject } from '@app/app/ui/sky-object-facts';
import { SoundNames } from '@app/engine/audio/sounds';
import type { Camera } from '@app/engine/camera/camera';
import { CameraType } from '@app/engine/camera/camera-type';
import { CameraState } from '@app/engine/camera/state/camera-state';
import { FocusTarget, NO_FOCUS_ID } from '@app/engine/core/focus-target';
import { GetSatType, SolarBody, ToastMsgType } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { isOemObject } from '@app/engine/objects/oem-object';
import { Planet } from '@app/engine/objects/planet';
import { DotStatus } from '@app/engine/rendering/dots-shaders-base';
import { COVARIANCE_RADII_FALLBACK, covarianceDisplayRadii, ricSigmasFromCovarianceMatrix } from '@app/engine/rendering/draw-manager/covariance-radii';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl, hideEl, showEl } from '@app/engine/utils/get-el';
import { estimateObjectRadiusKm, initialFramingDistanceKm, targetStandoffDistanceKm } from '@app/engine/utils/transforms';
import { BaseObject, createSampleCovarianceFromTle, Kilometers, Satellite, SpaceObjectType, TemeVec3, WGS84_A } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';

const SENSOR_OBJECT_TYPES: ReadonlySet<SpaceObjectType> = new Set([
  SpaceObjectType.MECHANICAL,
  SpaceObjectType.PHASED_ARRAY_RADAR,
  SpaceObjectType.OPTICAL,
  SpaceObjectType.OBSERVER,
  SpaceObjectType.BISTATIC_RADIO_TELESCOPE,
  SpaceObjectType.GROUND_SENSOR_STATION,
]);
const SATELLITE_OBJECT_TYPES: ReadonlySet<SpaceObjectType> = new Set([
  SpaceObjectType.PAYLOAD,
  SpaceObjectType.ROCKET_BODY,
  SpaceObjectType.DEBRIS,
  SpaceObjectType.SPECIAL,
  SpaceObjectType.NOTIONAL,
  SpaceObjectType.UNKNOWN,
]);
const PLANET_OBJECT_TYPES: ReadonlySet<SpaceObjectType> = new Set([
  SpaceObjectType.TERRESTRIAL_PLANET,
  SpaceObjectType.GAS_GIANT,
  SpaceObjectType.ICE_GIANT,
  SpaceObjectType.DWARF_PLANET,
  SpaceObjectType.ASTEROID,
  SpaceObjectType.MOON,
]);
const IGNORED_OBJECT_TYPES: ReadonlySet<SpaceObjectType> = new Set([
  SpaceObjectType.PAYLOAD_OWNER,
  SpaceObjectType.SUBORBITAL_PAYLOAD_OPERATOR,
  SpaceObjectType.PAYLOAD_MANUFACTURER,
  SpaceObjectType.METEOROLOGICAL_ROCKET_LAUNCH_AGENCY_OR_MANUFACTURER,
  SpaceObjectType.INTERGOVERNMENTAL_ORGANIZATION,
  SpaceObjectType.LAUNCH_SITE,
]);

export interface SelectOptions {
  /**
   * false keeps the camera where it is instead of switching to a satellite-centred camera
   * (as if isFocusOnSatelliteWhenSelected were off for this one call). Default true.
   */
  recenter?: boolean;
}

export interface SecondaryOptions {
  /** Suppress the "secondary object set" toast (used by the primary/secondary swap). */
  silent?: boolean;
}

/**
 * The app's selection logic: type routing, camera transition, dot highlight, covariance bubbles,
 * last-selected history, secondary handling and next/prev. It writes the ids to the engine
 * FocusTarget (read those there) and registers itself as FocusTarget's selection handler.
 * The SelectSatManager plugin keeps the keyboard shortcuts, settings and menu wiring.
 */
export class SatSelection {
  private static instance_: SatSelection | null = null;

  /** "Nothing selected" placeholder kept in primarySatObj so readers never see null. */
  private readonly noSatObj_ = <Satellite>(<unknown>{
    id: NO_FOCUS_ID,
    missile: false,
    type: SpaceObjectType.UNKNOWN,
    static: false,
  });

  /** Primary object, or the no-selection placeholder (id -1). */
  primarySatObj: Satellite | MissileObject | OemSatellite = this.noSatObj_;
  /** Ellipsoid radii for the primary satellite in RCI coordinates */
  primarySatCovMatrix: vec3 | null = null;
  secondarySatObj: Satellite | null = null;
  /** Ellipsoid radii for the secondary satellite in RCI coordinates */
  secondarySatCovMatrix: vec3 = vec3.create();
  private lastSelectedSat_ = NO_FOCUS_ID;
  /** Recentre flag of the select() call in progress. */
  private isRecenter_ = true;

  static getInstance(): SatSelection {
    SatSelection.instance_ ??= new SatSelection();

    return SatSelection.instance_;
  }

  /** Test helper: drop the singleton so the next getInstance() starts from "nothing selected". */
  static reset(): void {
    SatSelection.instance_ = null;
  }

  private constructor() {
    //
  }

  /** Draws the select box each frame while something is selected. */
  private readonly onEndOfDraw_ = (): void => {
    if ((this.selectedSat ?? NO_FOCUS_ID) !== NO_FOCUS_ID) {
      const timeManagerInstance = ServiceLocator.getTimeManager();

      if (this.primarySatObj) {
        ServiceLocator.getUiManager().updateSelectBox(timeManagerInstance.realTime, timeManagerInstance.lastBoxUpdateTime, this.primarySatObj);
      }
    }
  };

  /*
   * Catalog swaps invalidate every cached satellite reference held here. The id-based
   * selectedSat is reset by catalog-loader's select(-1) call, but the JS object
   * references aren't, so we clear them ourselves to avoid acting on a stale Satellite.
   * secondarySat (the id) is also cleared here since catalog-loader doesn't touch it,
   * and a stale id can collide with a new selection that happens to reuse the number.
   */
  private readonly onCatalogReloaded_ = (): void => {
    this.primarySatObj = this.noSatObj_;
    this.primarySatCovMatrix = null;
    this.secondarySat = NO_FOCUS_ID;
    this.secondarySatObj = null;
    this.secondarySatCovMatrix = vec3.create();
    this.lastSelectedSat_ = NO_FOCUS_ID;
  };

  /**
   * Registers as FocusTarget's selection handler and subscribes to the draw and catalog events.
   * Called at app startup and again from SelectSatManager.addJs. Idempotent: a listener already
   * on the EventBus is not added twice (a reset EventBus gets them again).
   */
  init(): void {
    // Engine code (camera, mouse/touch input, url-manager) asks for selection changes through FocusTarget.
    FocusTarget.getInstance().setSelectionHandler({
      select: (id: number) => this.select(id),
      selectSecondary: (id: number, isPreventToast?: boolean) => this.setSecondary(id, { silent: isPreventToast }),
    });

    const bus = EventBus.getInstance();

    if (!bus.events[EventBusEvent.endOfDraw]?.some((e) => e.cb === this.onEndOfDraw_)) {
      bus.on(EventBusEvent.endOfDraw, this.onEndOfDraw_);
    }

    if (!bus.events[EventBusEvent.catalogReloaded]?.some((e) => e.cb === this.onCatalogReloaded_)) {
      bus.on(EventBusEvent.catalogReloaded, this.onCatalogReloaded_);
    }
  }

  /** Primary selection id (FocusTarget holds it). */
  get selectedSat(): number {
    return FocusTarget.getInstance().primaryId;
  }

  set selectedSat(id: number) {
    FocusTarget.getInstance().setPrimaryId(id);
  }

  /** Secondary selection id (FocusTarget holds it). */
  get secondarySat(): number {
    return FocusTarget.getInstance().secondaryId;
  }

  set secondarySat(id: number) {
    FocusTarget.getInstance().setSecondaryId(id);
  }

  /** Camera mode restored on the next selection (FocusTarget holds it). */
  get lastSatCameraType(): CameraType {
    return FocusTarget.getInstance().lastSatCameraType;
  }

  set lastSatCameraType(type: CameraType) {
    FocusTarget.getInstance().lastSatCameraType = type;
  }

  /** The selected object looked up with the given catalog type (DEFAULT updates its position). */
  getSelectedSat(type = GetSatType.DEFAULT): Satellite | MissileObject {
    return ServiceLocator.getCatalogManager().getObject(this.selectedSat, type) as Satellite | MissileObject;
  }

  /** Last selected id; pass an id to record it. */
  lastSelected(id?: number): number {
    if (typeof id !== 'undefined' && id !== null) {
      this.lastSelectedSat_ = id;
    }

    return this.lastSelectedSat_;
  }

  selectPrev(): void {
    const satId = this.selectedSat - 1;

    if (satId >= 0) {
      this.select(satId);
    } else {
      const activeSats = ServiceLocator.getCatalogManager().getActiveSats();
      const lastSatId = activeSats[activeSats.length - 1].id;

      this.select(lastSatId);
    }
  }

  selectNext(): void {
    const activeSats = ServiceLocator.getCatalogManager().getActiveSats();
    const lastSatId = activeSats[activeSats.length - 1].id;
    const satId = this.selectedSat + 1;

    if (satId <= lastSatId) {
      this.select(satId);
    } else {
      this.select(0);
    }
  }

  /** Select id as the primary object; -1 clears the selection. */
  select(satId: number, opts: SelectOptions = {}): void {
    const wasRecenter = this.isRecenter_;

    this.isRecenter_ = opts.recenter ?? true;
    try {
      // One focusChanged per selection change, emitted after primarySatObj and selectSatData are set
      FocusTarget.getInstance().batch(() => this.select_(satId));
    } finally {
      this.isRecenter_ = wasRecenter;
    }
  }

  /** Set the secondary object; -1 clears it. */
  setSecondary(id: number, opts: SecondaryOptions = {}): void {
    FocusTarget.getInstance().batch(() => this.setSecondary_(id, opts.silent ?? false));
  }

  /** Swap primary and secondary through the full selection path. */
  switchPrimarySecondary(): void {
    const primary = this.selectedSat;
    const secondary = this.secondarySat;

    /*
     * Promote the old secondary to the primary through the full selection path so the
     * camera refocuses on it and the info box, orbit, sound, and covariance bubble all
     * update. select clears the old secondary once it becomes the primary, so reassign the
     * old primary as the secondary afterward (toast suppressed - the camera move is the
     * swap's feedback).
     */
    this.select(secondary);
    this.setSecondary(primary, { silent: true });
  }

  /**
   * Recompute the TLE-derived covariance ellipsoids for the current primary and
   * secondary selection. Call after a global change (e.g. the confidence level)
   * so the on-screen bubbles resize without re-selecting. The CovariancePlugin
   * re-applies measured covariance on top where it has data.
   */
  recalculateCovarianceBubbles(): void {
    if (this.selectedSat !== NO_FOCUS_ID && this.primarySatObj instanceof Satellite) {
      this.updatePrimaryCovBubble_(this.primarySatObj);
    }
    if (this.secondarySat !== NO_FOCUS_ID && this.secondarySatObj instanceof Satellite) {
      this.updateSecondaryCovBubble_(this.secondarySatObj);
    }
  }

  private select_(satId: number) {
    if (settingsManager.isDisableSelectSat) {
      return;
    }

    const obj = ServiceLocator.getCatalogManager().getObject(satId);

    if (!obj || !obj.active) {
      this.selectSatReset_();
    } else if (!this.routeActiveObject_(obj)) {
      return;
    }

    const spaceObj = obj?.active ? (obj as Satellite | MissileObject) : undefined;

    // Set the primary sat
    this.primarySatObj = spaceObj ?? this.noSatObj_;

    // Run any other callbacks
    EventBus.getInstance().emit(EventBusEvent.selectSatData, spaceObj, spaceObj?.id);

    SatSelection.fetchDetailIfMissing_(spaceObj);

    // Record the last selected sat
    this.lastSelected(this.selectedSat);
  }

  /** Lazy-load satellite detail data if not already present. */
  private static fetchDetailIfMissing_(spaceObj: Satellite | MissileObject | undefined): void {
    if (spaceObj?.isSatellite() && !satDetailService.hasDetail(spaceObj as Satellite)) {
      satDetailService.fetchSatDetail(spaceObj as Satellite);
    }
  }

  /** An object at position (0,0,0) is inside Earth - only checked for objects with a position property. */
  private static isInsideEarth_(obj: BaseObject): boolean {
    const objWithPos = obj as unknown as { position: TemeVec3; name: string };

    return !!objWithPos.position && objWithPos.position.x === 0 && objWithPos.position.y === 0 && objWithPos.position.z === 0 && objWithPos.name !== SolarBody.Earth;
  }

  /** Returns true when selection should continue with the object as the primary. */
  private routeActiveObject_(obj: BaseObject): boolean {
    if (SatSelection.isInsideEarth_(obj)) {
      ServiceLocator.getUiManager().toast(t7e('SelectSatManager.objectInsideEarth'), ToastMsgType.caution);

      return false;
    }

    // A click on a planet, a far spacecraft or a star only says what it is: the camera stays where the user put it.
    if (SatSelection.isSkyObject(obj)) {
      EventBus.getInstance().emit(EventBusEvent.skyObjectClicked, describeSkyObject(obj));

      return false;
    }

    return this.selectByType_(obj);
  }

  /** Planets, moons, far spacecraft (all drawn as Planet dots) and stars. */
  static isSkyObject(obj: BaseObject): boolean {
    return obj instanceof Planet || PLANET_OBJECT_TYPES.has(obj.type) || obj.type === SpaceObjectType.STAR;
  }

  /**
   * Moves the camera to a planet, moon or far spacecraft. Only for a deliberate choice (search, a link), never for a
   * click on the dot. Far spacecraft (Voyager 1, etc.) are not known to the planets menu, so they have their own helper.
   */
  static flyToBody(name: string): void {
    if (ServiceLocator.getScene()?.deepSpaceSatellites?.[name]) {
      focusDeepSpaceSatellite(name);
    } else {
      EventBus.getInstance().emit(EventBusEvent.planetSelected, name as SolarBody);
    }
  }

  /** First thing we need to do is determine what type of SpaceObjectType we have. Returns true to continue selecting. */
  private selectByType_(obj: BaseObject): boolean {
    if (SENSOR_OBJECT_TYPES.has(obj.type)) {
      this.selectSensorObject_(obj as DetailedSensor);
      ServiceLocator.getSoundManager()?.play(SoundNames.WHOOSH);

      return false;
    }
    if (SATELLITE_OBJECT_TYPES.has(obj.type)) {
      showEl('actions-section');
      showEl('draw-line-links');
      this.selectSatObject_(obj as Satellite);

      return true;
    }
    if (obj.type === SpaceObjectType.BALLISTIC_MISSILE) {
      hideEl('actions-section');
      hideEl('draw-line-links');
      this.selectSatObject_(obj as MissileObject);

      return true;
    }
    // Agencies/operators (no longer drawn or selectable) and launch sites (handled elsewhere) do nothing.
    if (!IGNORED_OBJECT_TYPES.has(obj.type)) {
      errorManagerInstance.log(`SelectSatManager.selectSat: Unknown SpaceObjectType: ${obj.type}`);
    }

    return false;
  }

  private selectSensorObject_(sensor: DetailedSensor) {
    // All sensors should have a sensorId
    if (!sensor.isSensor()) {
      errorManagerInstance.log(t7e('plugins.SelectSatManager.errorMsgs.sensorWithoutId').replace('{sensor}', String(sensor)));

      return;
    }

    // stop rotation if it is on
    ServiceLocator.getMainCamera().autoRotate(false);
    ServiceLocator.getMainCamera().state.panCurrent = {
      x: 0,
      y: 0,
      z: 0,
    };

    if (ServiceLocator.getMainCamera().cameraType === CameraType.FIXED_TO_EARTH) {
      ServiceLocator.getMainCamera().state.earthCenteredLastZoom = ServiceLocator.getMainCamera().zoomLevel();
      EventBus.getInstance().emit(EventBusEvent.sensorDotSelected, sensor);
    }

    this.selectSatReset_();
    EventBus.getInstance().emit(EventBusEvent.selectSatData, undefined, undefined);
    getEl('menu-sensor-info', true)?.classList.remove('bmenu-item-disabled');
    getEl('menu-fov-bubble', true)?.classList.remove('bmenu-item-disabled');
    getEl('menu-surveillance', true)?.classList.remove('bmenu-item-disabled');
    getEl('menu-planetarium', true)?.classList.remove('bmenu-item-disabled');
    getEl('menu-astronomy', true)?.classList.remove('bmenu-item-disabled');
  }

  private selectSatChange_(obj = null as Satellite | MissileObject | null) {
    const id = obj?.id ?? NO_FOCUS_ID;

    SatSelection.playSelectSounds_(obj);

    SatSelection.updateCruncher_(id);
    this.updateDotSizeAndColor_(id);
    this.setSelectedSat_(id);

    // If deselecting a satellite, clear the selected orbit
    if (id === NO_FOCUS_ID && this.lastSelectedSat_ !== NO_FOCUS_ID) {
      ServiceLocator.getOrbitManager().clearSelectOrbit();
      // Restore the free-camera zoom floor (a selected missile drops it to the surface).
      settingsManager.minZoomDistance = SatSelection.zoomFloorFor_(false);
    } else if (!(obj instanceof OemSatellite)) {
      SatSelection.centerOnEarthForSelection_(obj);
    }
  }

  private static playSelectSounds_(obj: Satellite | MissileObject | null): void {
    ServiceLocator.getSoundManager()?.play(SoundNames.WHOOSH);

    if ((obj as Satellite)?.sccNum === '25544') {
      ServiceLocator.getSoundManager()?.play(SoundNames.CHATTER);
    } else {
      ServiceLocator.getSoundManager()?.stop(SoundNames.CHATTER);
    }
  }

  private static centerOnEarthForSelection_(obj: Satellite | MissileObject | null): void {
    // Currently Satellites and Missiles assume Earth center
    const wasOffEarth = settingsManager.centerBody !== SolarBody.Earth;

    settingsManager.centerBody = SolarBody.Earth;
    /*
     * Missiles fly from the surface up, so drop the zoom-in floor to the surface
     * so the camera can close in on the mesh at ANY point in the flight, including
     * the low-altitude boost phase. The per-target mesh standoff
     * (minDistanceFromTarget) still keeps the camera off the model, and because the
     * floor equals the largest ellipsoid radius the camera never dips below the surface. Satellites keep the
     * 50 km floor.
     */
    settingsManager.minZoomDistance = SatSelection.zoomFloorFor_(!!obj?.isMissile());
    /*
     * Restore the Earth-orbit zoom ceiling ONLY when returning from a planet view
     * (which shrinks/widens it per body). An Earth-centered selection must not
     * stomp a deployment's configured maxZoomDistance (e.g. the companion embed
     * caps it at the GEO belt).
     */
    if (wasOffEarth) {
      settingsManager.maxZoomDistance = 1.2e6 as Kilometers; // 1.2 million km
      /*
       * The heliocentric orbit rings belong to the planet/probe view we just
       * left; centering back on Earth has to drop them the same way pressing
       * Home does, or they stay drawn around the selected satellite. The planets
       * menu does that on earthCenteredForSelection (emitted first, as before the recolour).
       */
      EventBus.getInstance().emit(EventBusEvent.earthCenteredForSelection, true);
      /*
       * The color schemes blank the GP/TLE catalog while maxZoomDistance is above 2e6 km
       * and only re-read it on a forced recolour, so without this every other satellite
       * stays hidden at Earth scale. Home runs the same recolour.
       */
      ServiceLocator.getColorSchemeManager().calculateColorBuffers(true);
    } else {
      EventBus.getInstance().emit(EventBusEvent.earthCenteredForSelection, false);
    }
  }

  private beginCameraTransition_(): void {
    if (!settingsManager.isSmoothCameraTransitions) {
      return;
    }

    const cam = ServiceLocator.getMainCamera();
    const scene = Scene.getInstance();

    cam.transition.duration = settingsManager.cameraTransitionDuration;
    /*
     * primarySatObj is still the object being deselected at this point (it is reassigned to the
     * new target later in select), so anchor the frozen "from" endpoint to it: the endpoint
     * then travels with the outgoing satellite through the blend instead of lagging behind it,
     * which is what makes small/close debris shake on a mode/target switch. A no-sat sentinel or
     * positionless object leaves the anchor unset (fixed-endpoint fallback).
     */
    cam.transition.begin(cam.matrixWorldInverse, scene.worldShift, this.primarySatObj);
  }

  private selectSatReset_() {
    if (this.lastSelected() !== NO_FOCUS_ID) {
      this.selectSatChange_(null);
    }

    // Run this ONCE when clicking empty space
    if (this.lastSelected() !== NO_FOCUS_ID) {
      const cam = ServiceLocator.getMainCamera();

      const wasSatMode = cam.cameraType === CameraType.FIXED_TO_SAT_ECI || cam.cameraType === CameraType.FIXED_TO_SAT_LVLH;

      // An object with its own camera mode (Santa) must not set the mode for the next satellite.
      if (wasSatMode && SatSelection.followCameraTypeOf_(this.primarySatObj) === null) {
        this.lastSatCameraType = cam.cameraType;
      }
      this.beginCameraTransition_();
      cam.exitFixedToSat();

      /*
       * The zoom-out to Earth is programmatic. A selection zoom-in leaves isZoomIn true, and the
       * zoom direction guard in updateZoom_ then cancels the zoom-out (camera stuck close on empty
       * space, black scene), so clear it whether or not the zoom was snapped to the satellite.
       */
      cam.state.isZoomIn = false;

      /*
       * exitFixedToSat handles camDistBuffer and zoomTarget for SAT modes only.
       * For FIXED_TO_EARTH (most common), clean up snap state here so zoom works.
       */
      if (cam.state.camZoomSnappedOnSat) {
        cam.state.camZoomSnappedOnSat = false;
        cam.state.camAngleSnappedOnSat = false;
        // Reset isZoomIn so the direction guard in updateZoom_ doesn't cancel the zoom-out transition to earthCenteredLastZoom.
        cam.state.isZoomIn = false;
        // Restore the global minimum standoff now that no sized target is selected.
        cam.state.minDistanceFromTarget = null;
        settingsManager.selectedColor = settingsManager.selectedColorFallback;

        if (!wasSatMode) {
          // FIXED_TO_EARTH: exitFixedToSat returned early, restore zoom ourselves
          cam.state.camDistBuffer = CameraState.MAX_CAM_DIST_BUFFER;
          cam.state.zoomTarget = cam.state.earthCenteredLastZoom;
        }
      }

      // The info box resets the search box offset and hides itself.
      EventBus.getInstance().emit(EventBusEvent.selectionCleared);
    }

    this.setSelectedSat_(NO_FOCUS_ID);
    this.primarySatObj = this.noSatObj_;
    this.primarySatCovMatrix = null;
  }

  private selectSatObject_(sat: Satellite | MissileObject) {
    if (sat.id !== this.lastSelected()) {
      this.selectSatChange_(sat);
      if (sat.id !== NO_FOCUS_ID && sat instanceof Satellite) {
        this.updatePrimaryCovBubble_(sat);
      }
    }

    // stop rotation if it is on
    ServiceLocator.getMainCamera().autoRotate(false);
    ServiceLocator.getMainCamera().state.panCurrent = {
      x: 0,
      y: 0,
      z: 0,
    };

    this.beginCameraTransition_();
    this.switchToSatCenteredCamera_(sat);
    this.setSelectedSat_(sat.id);
  }

  private updatePrimaryCovBubble_(sat: Satellite): void {
    const radii = SatSelection.computeTleCovRadii_(sat, 'SelectSatManager.updatePrimaryCovBubble_');

    this.primarySatCovMatrix = radii;

    const primaryCovBubble = ServiceLocator.getScene().primaryCovBubble;

    primaryCovBubble.setColor([1, 0, 0, 0.3]);
    primaryCovBubble.setRadii(ServiceLocator.getRenderer().gl, radii);
  }

  private updateSecondaryCovBubble_(sat: Satellite): void {
    const radii = SatSelection.computeTleCovRadii_(sat, 'SelectSatManager.updateSecondaryCovBubble_');

    this.secondarySatCovMatrix = radii;

    const secondaryCovBubble = ServiceLocator.getScene().secondaryCovBubble;

    secondaryCovBubble.setColor([0, 0, 1, 0.4]);
    secondaryCovBubble.setRadii(ServiceLocator.getRenderer().gl, radii);
  }

  /** TLE-derived covariance ellipsoid radii, falling back to the capped default on failure. */
  private static computeTleCovRadii_(sat: Satellite, logContext: string): vec3 {
    let radii: vec3 = [...COVARIANCE_RADII_FALLBACK] as vec3;

    try {
      const covMatrix = createSampleCovarianceFromTle(sat.tle1, sat.tle2).matrix.elements;
      const computed = covarianceDisplayRadii(ricSigmasFromCovarianceMatrix(covMatrix), settingsManager.covarianceConfidenceLevel);

      if (computed && computed[0] && computed[1] && computed[2]) {
        radii = computed;
      } else {
        errorManagerInstance.log(t7e('plugins.SelectSatManager.errorMsgs.invalidCovariance').replace('{context}', logContext));
      }
    } catch {
      errorManagerInstance.log(t7e('plugins.SelectSatManager.errorMsgs.covarianceFromTleFailed').replace('{context}', logContext));
    }

    return radii;
  }

  /**
   * Approximate bounding radius (km) of a missile/RV mesh. Missiles carry no
   * span/length/diameter catalog metadata, so a fixed small radius lets the
   * camera close in on the model at true scale (like small debris) instead of
   * being held at the global 0.75 km floor.
   */
  private static readonly missileRadiusKm_ = 0.01 as Kilometers;

  /**
   * Per-target bounding radius (km) estimated from the object's physical size, used to scale both
   * the zoom-in floor and the initial framing distance. Returns null only for objects with no size
   * basis at all, which fall back to the global minimum.
   */
  private static calcTargetRadiusKm_(target?: Satellite | MissileObject): Kilometers | null {
    if (target instanceof MissileObject) {
      return SatSelection.missileRadiusKm_;
    }

    if (!(target instanceof Satellite)) {
      return null;
    }

    return estimateObjectRadiusKm({
      span: target.span,
      length: target.length,
      diameter: target.diameter,
      rcs: target.rcs,
      isRocketBody: target.type === SpaceObjectType.ROCKET_BODY,
      isPayload: target.type === SpaceObjectType.PAYLOAD,
    });
  }

  /** Center the camera on the selected satellite or missile, even when selecting does not normally move it. */
  followSelected(): void {
    const target = this.getSelectedSat();

    if (this.selectedSat >= 0 && target) {
      this.switchToSatCenteredCamera_(target, true);
    }
  }

  private switchToSatCenteredCamera_(target?: Satellite | MissileObject, isForced = false) {
    if (!isForced && (!settingsManager.isFocusOnSatelliteWhenSelected || !this.isRecenter_)) {
      return;
    }

    const cam = ServiceLocator.getMainCamera();

    /*
     * When switching from one already-selected object to another (e.g. the [ / ] shortcuts),
     * preserve the current standoff instead of snapping to the new object's default framing -
     * otherwise a smaller target reframes closer and reads as an unwanted zoom-in even though the
     * user never changed the zoom. primarySatObj is still the OUTGOING object at this point (it is
     * reassigned to the new target later in select), so a valid id means a switch, not a fresh
     * selection. The framing distance still applies on the first selection from an unfocused view.
     */
    const wasFocusedOnObject = this.primarySatObj.id !== NO_FOCUS_ID;
    const prevStandoff = cam.state.camDistBuffer;

    if (cam.cameraType === CameraType.FIXED_TO_EARTH) {
      cam.state.earthCenteredLastZoom = cam.zoomLevel();
      cam.cameraType = this.lastSatCameraType;
    }
    this.applyFollowCameraType_(cam, target);

    cam.state.camZoomSnappedOnSat = true;
    /*
     * Set the zoom-in floor to the object's size (3x radius), then frame at a comfortably larger
     * initial distance (6x radius, floored at 30 m) so selecting a satellite lands with room to
     * spare instead of at the floor - the user should never have to zoom out after selecting.
     * Missiles use a small fixed radius; only truly size-less objects fall back to the global minimum.
     */
    const radiusKm = SatSelection.calcTargetRadiusKm_(target);

    if (radiusKm === null) {
      cam.state.minDistanceFromTarget = null;
      /*
       * The camDistBuffer setter clamps to the new object's min standoff, so a preserved standoff
       * that is too close for the new target is pushed out rather than clipping into it.
       */
      cam.state.camDistBuffer = wasFocusedOnObject ? prevStandoff : cam.state.effectiveMinDistanceFromTarget;
    } else {
      let minStandoff = targetStandoffDistanceKm(radiusKm);
      let framing = initialFramingDistanceKm(radiusKm);

      if (settingsManager.isMobileModeEnabled) {
        /*
         * Pinch zoom is coarser than a mouse wheel, so keep a larger floor: the camera never lands
         * on top of the mesh (min standoff) and selecting frames the whole object with room to zoom
         * in (framing = 2x the floor). Larger objects still scale past these floors.
         */
        const mobileFloor = settingsManager.touchMinSatDistance;

        minStandoff = Math.max(minStandoff, mobileFloor) as Kilometers;
        framing = Math.max(framing, mobileFloor * 2) as Kilometers;
      }

      cam.state.minDistanceFromTarget = minStandoff;
      cam.state.camDistBuffer = wasFocusedOnObject ? prevStandoff : framing;
    }

    if (cam.cameraType === CameraType.FIXED_TO_SAT_LVLH || cam.cameraType === CameraType.FIXED_TO_SAT_ECI) {
      // In satellite modes the LVLH/ECI frame already tracks the satellite. Reset orientation to in-track alignment (ftsPitch=0, ftsYaw=0).
      cam.state.ftsRotateReset = true;
      cam.state.camAngleSnappedOnSat = false;
      cam.state.isAutoPitchYawToTarget = false;
    } else {
      cam.state.camAngleSnappedOnSat = true;
    }
  }

  /** The camera mode an object asks to be followed in, or null for the user's last satellite mode. */
  private static followCameraTypeOf_(obj?: BaseObject | null): CameraType | null {
    return isOemObject(obj) ? (obj.followCameraType ?? null) : null;
  }

  /** Enter the target's own camera mode, or go back to the user's satellite mode when leaving an object that had one. */
  private applyFollowCameraType_(cam: Camera, target?: Satellite | MissileObject): void {
    if (cam.cameraType !== CameraType.FIXED_TO_SAT_ECI && cam.cameraType !== CameraType.FIXED_TO_SAT_LVLH) {
      return;
    }
    const wanted = SatSelection.followCameraTypeOf_(target);

    if (wanted !== null) {
      if (SatSelection.followCameraTypeOf_(this.primarySatObj) === null) {
        this.lastSatCameraType = cam.cameraType;
      }
      cam.cameraType = wanted;
    } else if (SatSelection.followCameraTypeOf_(this.primarySatObj) !== null) {
      cam.cameraType = this.lastSatCameraType;
    }
  }

  /**
   * Camera zoom-in floor measured from Earth centre. A missile may close to the
   * equatorial radius (the largest ellipsoid radius, so never inside the mesh);
   * everything else keeps the 50 km standoff above it.
   */
  private static zoomFloorFor_(isMissile: boolean): Kilometers {
    return (isMissile ? WGS84_A : WGS84_A + 50) as Kilometers;
  }

  private static updateCruncher_(i: number) {
    ServiceLocator.getCatalogManager().satCruncherThread.sendSatelliteSelected([i]);
  }

  private updateDotSizeAndColor_(i: number) {
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();
    const { gl, isContextLost } = ServiceLocator.getRenderer();

    if (isContextLost) {
      return;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, colorSchemeManagerInstance.colorBuffer);
    this.restoreLastSelectedDot_(gl);
    this.highlightSelectedDot_(gl, i);
  }

  private restoreLastSelectedDot_(gl: WebGL2RenderingContext) {
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();
    // If Old Select Sat Picked Color it Correct Color
    const lastSelectedObject = this.lastSelected();

    if (lastSelectedObject === NO_FOCUS_ID) {
      return;
    }

    colorSchemeManagerInstance.currentColorSchemeUpdate ??=
      colorSchemeManagerInstance.colorSchemeInstances[settingsManager.defaultColorScheme]?.update ?? Object.values(colorSchemeManagerInstance.colorSchemeInstances)[0].update;

    const lastSat = ServiceLocator.getCatalogManager().getObject(lastSelectedObject);
    /*
     * Guard against a stale lastSelectedObject id that now exceeds the color buffer
     * (e.g. after a catalog reload). Writing past the GPU buffer triggers
     * "INVALID_VALUE: bufferSubData: buffer overflow".
     */
    const isLastInColorRange = lastSelectedObject >= 0 && lastSelectedObject < colorSchemeManagerInstance.colorData.length / 4;

    if (lastSat && colorSchemeManagerInstance.colorData && isLastInColorRange) {
      const newColor = colorSchemeManagerInstance.currentColorScheme.update(lastSat).color;

      SatSelection.writeDotColor_(gl, colorSchemeManagerInstance.colorData, lastSelectedObject, newColor);
      SatSelection.restoreDotStatus_(gl, lastSelectedObject);
    }
  }

  private static writeDotColor_(gl: WebGL2RenderingContext, colorData: Float32Array, id: number, newColor: ArrayLike<number>) {
    for (let c = 0; c < 4; c++) {
      colorData[id * 4 + c] = newColor[c]; // R, G, B, A
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, id * 4 * 4, new Float32Array(newColor as number[]));
    ServiceLocator.getDotsManager().edits.onColorChanged(id, newColor);
  }

  private static restoreDotStatus_(gl: WebGL2RenderingContext, id: number) {
    const dotsManagerInstance = ServiceLocator.getDotsManager();

    /*
     * Restore the search status (not just "big") so the dot keeps its
     * search ring after deselection; always write since the selected
     * status code differs from the searched one. sizeData is an Int8Array,
     * so the element index is also the byte offset - upload the one byte
     * that changed rather than the whole catalog (see HoverManager).
     */
    const restoredStatus = settingsManager.lastSearchResults.includes(id) ? DotStatus.Searched : DotStatus.None;

    dotsManagerInstance.sizeData[id] = restoredStatus;
    gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.buffers.size);
    gl.bufferSubData(gl.ARRAY_BUFFER, id, new Int8Array([restoredStatus]));
    dotsManagerInstance.edits.onStatusChanged();
  }

  private highlightSelectedDot_(gl: WebGL2RenderingContext, i: number) {
    if (i === NO_FOCUS_ID) {
      return;
    }
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();

    // If New Select Sat Picked Color it
    if (i >= 0 && i < colorSchemeManagerInstance.colorData.length / 4) {
      gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.buffers.color); // Ensure we are using the correct buffer
      gl.bufferSubData(gl.ARRAY_BUFFER, i * 4 * Float32Array.BYTES_PER_ELEMENT, new Float32Array(settingsManager.selectedColor));
      dotsManagerInstance.edits.onColorChanged(i, settingsManager.selectedColor);
    } else {
      throw new RangeError(`bufferSubData: Index out of bounds. Provided index: ${i}, valid range: 0 to ${colorSchemeManagerInstance.colorData.length / 4 - 1}`);
    }

    dotsManagerInstance.sizeData[i] = DotStatus.Selected;
    gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.buffers.size);
    gl.bufferSubData(gl.ARRAY_BUFFER, i, new Int8Array([DotStatus.Selected]));
    dotsManagerInstance.edits.onStatusChanged();
  }

  private setSecondary_(id: number, isPreventToast: boolean): void {
    if (settingsManager.isDisableSelectSat) {
      return;
    }
    this.secondarySat = id;
    if (this.secondarySatObj?.id !== id && !this.resolveSecondarySatObj_(id, isPreventToast)) {
      return;
    }

    /*
     * Clearing the secondary must also wipe its orbit line, mirroring how deselecting
     * the primary clears the primary orbit. Without this the secondary orbit lingers
     * on screen after a clear-screen / deselect even though the object is gone.
     */
    if (id === NO_FOCUS_ID) {
      ServiceLocator.getOrbitManager().clearSelectOrbit(true);
    }

    if (this.secondarySat === this.selectedSat && this.selectedSat !== NO_FOCUS_ID) {
      this.select(NO_FOCUS_ID);
      ServiceLocator.getOrbitManager().clearSelectOrbit(false);
    }

    EventBus.getInstance().emit(EventBusEvent.setSecondarySat, this.secondarySatObj, id);
  }

  /** Looks up the secondary object. Returns false when it is unsupported and setSecondary must stop. */
  private resolveSecondarySatObj_(id: number, isPreventToast: boolean): boolean {
    this.secondarySatObj = ServiceLocator.getCatalogManager().getObject(id) as Satellite;

    if (!this.secondarySatObj) {
      this.secondarySatObj = null;
    }

    if (this.secondarySatObj instanceof MissileObject) {
      this.secondarySatObj = null;

      errorManagerInstance.warn(t7e('plugins.SelectSatManager.errorMsgs.missileSecondaryUnsupported'));

      return false;
    }

    if ((this.secondarySatObj?.id ?? NO_FOCUS_ID) !== NO_FOCUS_ID && this.secondarySatObj instanceof Satellite) {
      this.updateSecondaryCovBubble_(this.secondarySatObj);

      /*
       * Setting a secondary neither moves the camera nor shows a dominant orbit line
       * (the hover line draws on top of the secondary orbit), so the action can look
       * like nothing happened. Give the user an explicit cue - the toast provides the
       * visual confirmation (naming the object) and plays a notification sound. A
       * primary/secondary swap suppresses it (silent): the camera refocus
       * already signals the change and [ / ] can be pressed in quick succession.
       */
      if (!isPreventToast) {
        ServiceLocator.getUiManager().toast(t7e('SelectSatManager.secondaryObjectSet').replace('{name}', this.secondarySatObj.name), ToastMsgType.normal);
      }
    }

    return true;
  }

  private setSelectedSat_(id: number): void {
    if (settingsManager.isDisableSelectSat || id === null) {
      return;
    }
    this.selectedSat = id;

    if (this.selectedSat === this.secondarySat && this.selectedSat !== NO_FOCUS_ID) {
      this.setSecondary(NO_FOCUS_ID);
      ServiceLocator.getOrbitManager().clearSelectOrbit(true);
    }
  }
}
