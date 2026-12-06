import { MissileObject } from '@app/app/data/catalog-manager/MissileObject';
import { satDetailService } from '@app/app/data/catalogs/sat-detail-service';
import { OemSatellite } from '@app/app/objects/oem-satellite';
import { Planet } from '@app/app/objects/planet';
import { DetailedSensor } from '@app/app/sensors/DetailedSensor';
import { focusDeepSpaceSatellite } from '@app/app/ui/deep-space-focus';
import { SoundNames } from '@app/engine/audio/sounds';
import { CameraType } from '@app/engine/camera/camera-type';
import { CameraState } from '@app/engine/camera/state/camera-state';
import { FocusTarget } from '@app/engine/core/focus-target';
import { GetSatType, SolarBody, ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { IKeyboardShortcut, ISettingsContribution, ISettingsContributor } from '@app/engine/plugins/core/plugin-capabilities';
import { DotStatus } from '@app/engine/rendering/dots-shaders-base';
import { COVARIANCE_RADII_FALLBACK, covarianceDisplayRadii, ricSigmasFromCovarianceMatrix } from '@app/engine/rendering/draw-manager/covariance-radii';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl, hideEl, showEl } from '@app/engine/utils/get-el';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { estimateObjectRadiusKm, initialFramingDistanceKm, targetStandoffDistanceKm } from '@app/engine/utils/transforms';
import { t7e } from '@app/locales/keys';
import { BaseObject, createSampleCovarianceFromTle, Kilometers, Satellite, SpaceObjectType, TemeVec3, WGS84_A } from '@ootk/src/main';
import { vec3 } from 'gl-matrix';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';
import { PlanetsMenuPlugin } from '../planets-menu/planets-menu';
import { SatInfoBox } from '../sat-info-box/sat-info-box';
import { TopMenu } from '../top-menu/top-menu';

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
  SpaceObjectType.STAR,
]);

/**
 * This is the class that manages the selection of objects.
 */
export class SelectSatManager extends KeepTrackPlugin implements ISettingsContributor {
  readonly id = 'SelectSatManager';
  dependencies_ = [];
  optionalDependencies_ = ['PlanetsMenuPlugin', 'SatInfoBox', 'TopMenu'];

  getSettingsContribution(): ISettingsContribution {
    return {
      sectionId: this.id,
      sectionLabel: t7e('plugins.SelectSatManager.sectionLabel'),
      controls: [
        {
          type: 'toggle',
          id: 'focusOnSatWhenSelected',
          label: t7e('plugins.SelectSatManager.settings.focusOnSatWhenSelected.label'),
          helpText: t7e('plugins.SelectSatManager.settings.focusOnSatWhenSelected.helpText'),
          get: () => settingsManager.isFocusOnSatelliteWhenSelected,
          set: (next) => {
            settingsManager.isFocusOnSatelliteWhenSelected = next;
            PersistenceManager.getInstance().saveItem(StorageKey.SETTINGS_FOCUS_ON_SAT_WHEN_SELECTED, next.toString());
          },
        },
      ],
    };
  }

  lastCssStyle = '';
  /**
   * Cached viewport width. `window.innerWidth` is a layout-reading property, so
   * reading it inside the per-frame updateLoop handler (checkIfSelectSatVisible)
   * forces a synchronous reflow every frame once anything has dirtied layout
   * (e.g. the clock's textContent write). It only changes on resize, so read it
   * once and refresh on the resize event instead.
   */
  private viewportWidth_ = window.innerWidth;
  private selectedSat_ = -1;
  private secondarySat_ = -1;

  /** Primary selection id. Mirrored to the engine FocusTarget on every write. */
  get selectedSat(): number {
    return this.selectedSat_;
  }

  set selectedSat(id: number) {
    this.selectedSat_ = id;
    FocusTarget.getInstance().setPrimaryId(id);
  }

  /** Secondary selection id. Mirrored to the engine FocusTarget on every write. */
  get secondarySat(): number {
    return this.secondarySat_;
  }

  set secondarySat(id: number) {
    this.secondarySat_ = id;
    FocusTarget.getInstance().setSecondaryId(id);
  }

  private readonly noSatObj_ = <Satellite>(<unknown>{
    id: -1,
    missile: false,
    type: SpaceObjectType.UNKNOWN,
    static: false,
  });

  primarySatObj: Satellite | MissileObject | OemSatellite = this.noSatObj_;
  /** Ellipsoid radii for the primary satellite in RCI coordinates */
  primarySatCovMatrix: vec3 | null = null;
  secondarySatObj: Satellite | null = null;
  /** Ellipsoid radii for the secondary satellite in RCI coordinates */
  secondarySatCovMatrix: vec3;
  private lastSelectedSat_ = -1;
  /** Camera mode restored on the next selection. Lives on the engine FocusTarget; kept here as a forward. */
  get lastSatCameraType(): CameraType {
    return FocusTarget.getInstance().lastSatCameraType;
  }

  set lastSatCameraType(type: CameraType) {
    FocusTarget.getInstance().lastSatCameraType = type;
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: '[',
        description: t7e('keyboard.descriptions.swapPrimarySecondary' as Parameters<typeof t7e>[0]),
        callback: () => this.switchPrimarySecondary(),
      },
      {
        key: ']',
        description: t7e('keyboard.descriptions.swapPrimarySecondary' as Parameters<typeof t7e>[0]),
        callback: () => this.switchPrimarySecondary(),
      },
      {
        key: '{',
        description: t7e('keyboard.descriptions.prevSat' as Parameters<typeof t7e>[0]),
        callback: () => this.selectPrevSat(),
      },
      {
        key: '}',
        description: t7e('keyboard.descriptions.nextSat' as Parameters<typeof t7e>[0]),
        callback: () => this.selectNextSat(),
      },
    ];
  }

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.updateLoop, this.checkIfSelectSatVisible.bind(this));

    // Engine code (camera, mouse/touch input, url-manager) asks for selection changes through these events.
    EventBus.getInstance().on(EventBusEvent.selectObjectRequested, (id: number) => this.selectSat(id));
    EventBus.getInstance().on(EventBusEvent.selectSecondaryRequested, (id: number, isPreventToast?: boolean) => this.setSecondarySat(id, isPreventToast));

    // Refresh the cached viewport width off the render loop so checkIfSelectSatVisible
    // never has to read window.innerWidth (a forced-reflow trigger) each frame.
    window.addEventListener('resize', () => {
      this.viewportWidth_ = window.innerWidth;
    });

    EventBus.getInstance().on(EventBusEvent.endOfDraw, () => {
      if ((this.selectedSat ?? -1) !== -1) {
        const timeManagerInstance = ServiceLocator.getTimeManager();

        if (this.primarySatObj) {
          ServiceLocator.getUiManager().updateSelectBox(timeManagerInstance.realTime, timeManagerInstance.lastBoxUpdateTime, this.primarySatObj);
        }
      }
    });

    // Catalog swaps invalidate every cached satellite reference held here. The id-based
    // selectedSat is reset by catalog-loader's selectSat(-1) call, but the JS object
    // references aren't, so we clear them ourselves to avoid acting on a stale Satellite.
    // secondarySat (the id) is also cleared here since catalog-loader doesn't touch it,
    // and a stale id can collide with a new selection that happens to reuse the number.
    EventBus.getInstance().on(EventBusEvent.catalogReloaded, () => {
      this.primarySatObj = this.noSatObj_;
      this.primarySatCovMatrix = null;
      this.secondarySat = -1;
      this.secondarySatObj = null;
      this.secondarySatCovMatrix = vec3.create();
      this.lastSelectedSat_ = -1;
    });
  }

  checkIfSelectSatVisible() {
    if (this.optionalPlugin_('TopMenu')) {
      const searchManager = ServiceLocator.getUiManager().searchManager;
      // Dropdown visibility, not the retained query: a folded list must not leave an empty box showing
      const currentSearch = searchManager.isResultsOpen ? searchManager.getCurrentSearch() : '';

      // Base CSS Style based on if the search box is open or not
      let cssStyle = currentSearch.length > 0 ? 'display: block; max-height:auto;' : 'display: none; max-height:auto;';

      // If a satellite is selected on a desktop computer then shrink the search box
      if (this.viewportWidth_ > 1000 && this.selectedSat !== -1) {
        cssStyle = cssStyle.replace('max-height:auto', 'max-height:27%');
      }

      // Avoid unnecessary dom updates
      if (cssStyle !== this.lastCssStyle && getEl(TopMenu.SEARCH_RESULT_ID, true)) {
        this.lastCssStyle = cssStyle;
      }
    }
  }

  selectPrevSat() {
    const satId = this.selectedSat - 1;

    if (satId >= 0) {
      this.selectSat(satId);
    } else {
      const activeSats = ServiceLocator.getCatalogManager().getActiveSats();
      const lastSatId = activeSats[activeSats.length - 1].id;

      this.selectSat(lastSatId);
    }
  }

  selectNextSat() {
    const activeSats = ServiceLocator.getCatalogManager().getActiveSats();
    const lastSatId = activeSats[activeSats.length - 1].id;
    const satId = this.selectedSat + 1;

    if (satId <= lastSatId) {
      this.selectSat(satId);
    } else {
      this.selectSat(0);
    }
  }

  selectSat(satId: number) {
    // One focusChanged per selection change, emitted after primarySatObj and selectSatData are set
    FocusTarget.getInstance().batch(() => this.selectSat_(satId));
  }

  private selectSat_(satId: number) {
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

    SelectSatManager.fetchDetailIfMissing_(spaceObj);

    // Record the last selected sat
    this.lastSelectedSat(this.selectedSat);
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
    if (SelectSatManager.isInsideEarth_(obj)) {
      ServiceLocator.getUiManager().toast(t7e('SelectSatManager.objectInsideEarth'), ToastMsgType.caution);

      return false;
    }

    // Planet dots: deep-space satellites (Voyager 1, etc.) are not known to the
    // planets menu, so route them to the shared focus helper; celestial bodies
    // route to changePlanet as before.
    if (obj instanceof Planet) {
      if (ServiceLocator.getScene()?.deepSpaceSatellites?.[obj.name]) {
        focusDeepSpaceSatellite(obj.name);
      } else {
        this.optionalPlugin_('PlanetsMenuPlugin')?.changePlanet(obj.name as SolarBody);
      }

      return false;
    }

    return this.selectByType_(obj);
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
    if (PLANET_OBJECT_TYPES.has(obj.type)) {
      this.optionalPlugin_('PlanetsMenuPlugin')?.changePlanet(obj.name as SolarBody);

      return false;
    }
    // Agencies/operators (no longer drawn or selectable), launch sites (handled elsewhere) and stars do nothing.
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
    const id = obj?.id ?? -1;

    SelectSatManager.playSelectSounds_(obj);

    SelectSatManager.updateCruncher_(id);
    this.updateDotSizeAndColor_(id);
    this.setSelectedSat_(id);

    // If deselecting a satellite, clear the selected orbit
    if (id === -1 && this.lastSelectedSat_ !== -1) {
      ServiceLocator.getOrbitManager().clearSelectOrbit();
      // Restore the free-camera zoom floor (a selected missile drops it to the surface).
      settingsManager.minZoomDistance = SelectSatManager.zoomFloorFor_(false);
    } else if (!(obj instanceof OemSatellite)) {
      SelectSatManager.centerOnEarthForSelection_(obj);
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
    // Missiles fly from the surface up, so drop the zoom-in floor to the surface
    // so the camera can close in on the mesh at ANY point in the flight, including
    // the low-altitude boost phase. The per-target mesh standoff
    // (minDistanceFromTarget) still keeps the camera off the model, and because the
    // floor equals the largest ellipsoid radius the camera never dips below the surface. Satellites keep the
    // 50 km floor. Previously both used +50 km, which held the camera above a
    // boosting missile and blocked close inspection of the mesh early in flight.
    settingsManager.minZoomDistance = SelectSatManager.zoomFloorFor_(!!obj?.isMissile());
    // Restore the Earth-orbit zoom ceiling ONLY when returning from a planet view
    // (which shrinks/widens it per body). An Earth-centered selection must not
    // stomp a deployment's configured maxZoomDistance (e.g. the companion embed
    // caps it at the GEO belt).
    if (wasOffEarth) {
      settingsManager.maxZoomDistance = 1.2e6 as Kilometers; // 1.2 million km
      // The heliocentric orbit rings belong to the planet/probe view we just
      // left; centering back on Earth has to drop them the same way pressing
      // Home does, or they stay drawn around the selected satellite.
      PluginRegistry.getPlugin(PlanetsMenuPlugin)?.clearHeliocentricOrbits();
      // The color schemes blank the GP/TLE catalog while maxZoomDistance is above 2e6 km
      // and only re-read it on a forced recolour, so without this every other satellite
      // stays hidden at Earth scale. Home runs the same recolour.
      ServiceLocator.getColorSchemeManager().calculateColorBuffers(true);
    }
    PluginRegistry.getPlugin(PlanetsMenuPlugin)?.setAllPlanetsDotSize(0);
  }

  private beginCameraTransition_(): void {
    if (!settingsManager.isSmoothCameraTransitions) {
      return;
    }

    const cam = ServiceLocator.getMainCamera();
    const scene = Scene.getInstance();

    cam.transition.duration = settingsManager.cameraTransitionDuration;
    // primarySatObj is still the object being deselected at this point (it is reassigned to the
    // new target later in selectSat), so anchor the frozen "from" endpoint to it: the endpoint
    // then travels with the outgoing satellite through the blend instead of lagging behind it,
    // which is what makes small/close debris shake on a mode/target switch. A no-sat sentinel or
    // positionless object leaves the anchor unset (fixed-endpoint fallback).
    cam.transition.begin(cam.matrixWorldInverse, scene.worldShift, this.primarySatObj);
  }

  private selectSatReset_() {
    if (this.lastSelectedSat() !== -1) {
      this.selectSatChange_(null);
    }

    // Run this ONCE when clicking empty space
    if (this.lastSelectedSat() !== -1) {
      const cam = ServiceLocator.getMainCamera();

      const wasSatMode = cam.cameraType === CameraType.FIXED_TO_SAT_ECI || cam.cameraType === CameraType.FIXED_TO_SAT_LVLH;

      if (wasSatMode) {
        this.lastSatCameraType = cam.cameraType;
      }
      this.beginCameraTransition_();
      cam.exitFixedToSat();

      // The zoom-out to Earth is programmatic. A selection zoom-in leaves isZoomIn true, and the
      // zoom direction guard in updateZoom_ then cancels the zoom-out (camera stuck close on empty
      // space, black scene), so clear it whether or not the zoom was snapped to the satellite.
      cam.state.isZoomIn = false;

      // exitFixedToSat handles camDistBuffer and zoomTarget for SAT modes only.
      // For FIXED_TO_EARTH (most common), clean up snap state here so zoom works.
      if (cam.state.camZoomSnappedOnSat) {
        cam.state.camZoomSnappedOnSat = false;
        cam.state.camAngleSnappedOnSat = false;
        // Reset isZoomIn so the direction guard in updateZoom_ doesn't cancel
        // the zoom-out transition to earthCenteredLastZoom.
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

      SatInfoBox.setSearchBoxBottom('0px');
      this.optionalPlugin_('SatInfoBox')?.hide();
    }

    this.setSelectedSat_(-1);
    this.primarySatObj = this.noSatObj_;
    this.primarySatCovMatrix = null;
  }

  private selectSatObject_(sat: Satellite | MissileObject) {
    if (sat.id !== this.lastSelectedSat()) {
      this.selectSatChange_(sat);
      if (sat.id !== -1 && sat instanceof Satellite) {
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

  /**
   * Recompute the TLE-derived covariance ellipsoids for the current primary and
   * secondary selection. Call after a global change (e.g. the confidence level)
   * so the on-screen bubbles resize without re-selecting. The CovariancePlugin
   * re-applies measured covariance on top where it has data.
   */
  recalculateCovarianceBubbles(): void {
    if (this.selectedSat !== -1 && this.primarySatObj instanceof Satellite) {
      this.updatePrimaryCovBubble_(this.primarySatObj);
    }
    if (this.secondarySat !== -1 && this.secondarySatObj instanceof Satellite) {
      this.updateSecondaryCovBubble_(this.secondarySatObj);
    }
  }

  private updatePrimaryCovBubble_(sat: Satellite): void {
    const radii = SelectSatManager.computeTleCovRadii_(sat, 'SelectSatManager.updatePrimaryCovBubble_');

    this.primarySatCovMatrix = radii;

    const primaryCovBubble = ServiceLocator.getScene().primaryCovBubble;

    primaryCovBubble.setColor([1, 0, 0, 0.3]);
    primaryCovBubble.setRadii(ServiceLocator.getRenderer().gl, radii);
  }

  private updateSecondaryCovBubble_(sat: Satellite): void {
    const radii = SelectSatManager.computeTleCovRadii_(sat, 'SelectSatManager.updateSecondaryCovBubble_');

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
      return SelectSatManager.missileRadiusKm_;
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

  private switchToSatCenteredCamera_(target?: Satellite | MissileObject) {
    if (!settingsManager.isFocusOnSatelliteWhenSelected) {
      return;
    }

    const cam = ServiceLocator.getMainCamera();

    // When switching from one already-selected object to another (e.g. the [ / ] shortcuts),
    // preserve the current standoff instead of snapping to the new object's default framing -
    // otherwise a smaller target reframes closer and reads as an unwanted zoom-in even though the
    // user never changed the zoom. primarySatObj is still the OUTGOING object at this point (it is
    // reassigned to the new target later in selectSat), so a valid id means a switch, not a fresh
    // selection. The framing distance still applies on the first selection from an unfocused view.
    const wasFocusedOnObject = this.primarySatObj.id !== -1;
    const prevStandoff = cam.state.camDistBuffer;

    if (cam.cameraType === CameraType.FIXED_TO_EARTH) {
      cam.state.earthCenteredLastZoom = cam.zoomLevel();
      cam.cameraType = this.lastSatCameraType;
    }

    cam.state.camZoomSnappedOnSat = true;
    // Set the zoom-in floor to the object's size (3x radius), then frame at a comfortably larger
    // initial distance (6x radius, floored at 30 m) so selecting a satellite lands with room to
    // spare instead of at the floor - the user should never have to zoom out after selecting.
    // Missiles use a small fixed radius; only truly size-less objects fall back to the global minimum.
    const radiusKm = SelectSatManager.calcTargetRadiusKm_(target);

    if (radiusKm === null) {
      cam.state.minDistanceFromTarget = null;
      // The camDistBuffer setter clamps to the new object's min standoff, so a preserved standoff
      // that is too close for the new target is pushed out rather than clipping into it.
      cam.state.camDistBuffer = wasFocusedOnObject ? prevStandoff : cam.state.effectiveMinDistanceFromTarget;
    } else {
      let minStandoff = targetStandoffDistanceKm(radiusKm);
      let framing = initialFramingDistanceKm(radiusKm);

      if (settingsManager.isMobileModeEnabled) {
        // Pinch zoom is coarser than a mouse wheel, so keep a larger floor: the camera never lands
        // on top of the mesh (min standoff) and selecting frames the whole object with room to zoom
        // in (framing = 2x the floor). Larger objects still scale past these floors.
        const mobileFloor = settingsManager.touchMinSatDistance;

        minStandoff = Math.max(minStandoff, mobileFloor) as Kilometers;
        framing = Math.max(framing, mobileFloor * 2) as Kilometers;
      }

      cam.state.minDistanceFromTarget = minStandoff;
      cam.state.camDistBuffer = wasFocusedOnObject ? prevStandoff : framing;
    }

    if (cam.cameraType === CameraType.FIXED_TO_SAT_LVLH || cam.cameraType === CameraType.FIXED_TO_SAT_ECI) {
      // In satellite modes the LVLH/ECI frame already tracks the satellite.
      // Reset orientation to in-track alignment (ftsPitch=0, ftsYaw=0).
      cam.state.ftsRotateReset = true;
      cam.state.camAngleSnappedOnSat = false;
      cam.state.isAutoPitchYawToTarget = false;
    } else {
      cam.state.camAngleSnappedOnSat = true;
    }
  }

  lastSelectedSat(id?: number): number {
    if (typeof id !== 'undefined' && id !== null) {
      this.lastSelectedSat_ = id;
    }

    return this.lastSelectedSat_;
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
    const lastSelectedObject = this.lastSelectedSat();

    if (lastSelectedObject === -1) {
      return;
    }

    colorSchemeManagerInstance.currentColorSchemeUpdate ??=
      colorSchemeManagerInstance.colorSchemeInstances[settingsManager.defaultColorScheme]?.update ?? Object.values(colorSchemeManagerInstance.colorSchemeInstances)[0].update;

    const lastSat = ServiceLocator.getCatalogManager().getObject(lastSelectedObject);
    // Guard against a stale lastSelectedObject id that now exceeds the color buffer
    // (e.g. after a catalog reload). Writing past the GPU buffer triggers
    // "INVALID_VALUE: bufferSubData: buffer overflow".
    const isLastInColorRange = lastSelectedObject >= 0 && lastSelectedObject < colorSchemeManagerInstance.colorData.length / 4;

    if (lastSat && colorSchemeManagerInstance.colorData && isLastInColorRange) {
      const newColor = colorSchemeManagerInstance.currentColorScheme.update(lastSat).color;

      SelectSatManager.writeDotColor_(gl, colorSchemeManagerInstance.colorData, lastSelectedObject, newColor);
      SelectSatManager.restoreDotStatus_(gl, lastSelectedObject);
    }
  }

  private static writeDotColor_(gl: WebGL2RenderingContext, colorData: Float32Array, id: number, newColor: ArrayLike<number>) {
    for (let c = 0; c < 4; c++) {
      colorData[id * 4 + c] = newColor[c]; // R, G, B, A
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, id * 4 * 4, new Float32Array(newColor as number[]));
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
  }

  private highlightSelectedDot_(gl: WebGL2RenderingContext, i: number) {
    if (i === -1) {
      return;
    }
    const dotsManagerInstance = ServiceLocator.getDotsManager();
    const colorSchemeManagerInstance = ServiceLocator.getColorSchemeManager();

    // If New Select Sat Picked Color it
    if (i >= 0 && i < colorSchemeManagerInstance.colorData.length / 4) {
      gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.buffers.color); // Ensure we are using the correct buffer
      gl.bufferSubData(gl.ARRAY_BUFFER, i * 4 * Float32Array.BYTES_PER_ELEMENT, new Float32Array(settingsManager.selectedColor));
    } else {
      throw new RangeError(`bufferSubData: Index out of bounds. Provided index: ${i}, valid range: 0 to ${colorSchemeManagerInstance.colorData.length / 4 - 1}`);
    }

    dotsManagerInstance.sizeData[i] = DotStatus.Selected;
    gl.bindBuffer(gl.ARRAY_BUFFER, dotsManagerInstance.buffers.size);
    gl.bufferSubData(gl.ARRAY_BUFFER, i, new Int8Array([DotStatus.Selected]));
  }

  getSelectedSat(type = GetSatType.DEFAULT): Satellite | MissileObject {
    return ServiceLocator.getCatalogManager().getObject(this.selectedSat, type) as Satellite | MissileObject;
  }

  setSecondarySat(id: number, isPreventToast = false): void {
    FocusTarget.getInstance().batch(() => this.setSecondarySat_(id, isPreventToast));
  }

  private setSecondarySat_(id: number, isPreventToast: boolean): void {
    if (settingsManager.isDisableSelectSat) {
      return;
    }
    this.secondarySat = id;
    if (this.secondarySatObj?.id !== id && !this.resolveSecondarySatObj_(id, isPreventToast)) {
      return;
    }

    // Clearing the secondary must also wipe its orbit line, mirroring how deselecting
    // the primary clears the primary orbit. Without this the secondary orbit lingers
    // on screen after a clear-screen / deselect even though the object is gone.
    if (id === -1) {
      ServiceLocator.getOrbitManager().clearSelectOrbit(true);
    }

    if (this.secondarySat === this.selectedSat && this.selectedSat !== -1) {
      this.selectSat(-1);
      ServiceLocator.getOrbitManager().clearSelectOrbit(false);
    }

    EventBus.getInstance().emit(EventBusEvent.setSecondarySat, this.secondarySatObj, id);
  }

  /** Looks up the secondary object. Returns false when it is unsupported and setSecondarySat must stop. */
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

    if ((this.secondarySatObj?.id ?? -1) !== -1 && this.secondarySatObj instanceof Satellite) {
      this.updateSecondaryCovBubble_(this.secondarySatObj);

      // Setting a secondary neither moves the camera nor shows a dominant orbit line
      // (the hover line draws on top of the secondary orbit), so the action can look
      // like nothing happened. Give the user an explicit cue - the toast provides the
      // visual confirmation (naming the object) and plays a notification sound. A
      // primary/secondary swap suppresses it (isPreventToast): the camera refocus
      // already signals the change and [ / ] can be pressed in quick succession.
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

    if (this.selectedSat === this.secondarySat && this.selectedSat !== -1) {
      this.setSecondarySat(-1);
      ServiceLocator.getOrbitManager().clearSelectOrbit(true);
    }
  }

  switchPrimarySecondary(): void {
    const _primary = this.selectedSat;
    const _secondary = this.secondarySat;

    // Promote the old secondary to the primary through the full selection path so the
    // camera refocuses on it and the info box, orbit, sound, and covariance bubble all
    // update. The previous setSelectedSat_ shortcut only reassigned the id, leaving the
    // camera fixed on the old primary. selectSat clears _secondary as the secondary once
    // it becomes the primary, so reassign the old primary as the secondary afterward
    // (toast suppressed - the camera move is the swap's feedback).
    this.selectSat(_secondary);
    this.setSecondarySat(_primary, true);
  }
}

declare module '@app/engine/plugins/plugin-api-map' {
  interface PluginApiMap {
    SelectSatManager: SelectSatManager;
  }
}
