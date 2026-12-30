import {
  beginCenterBodyTransition,
  CameraType,
  type CelestialBodyView,
  clearCameraPan,
  EventBus,
  EventBusEvent,
  FeatureProviders,
  getEl,
  html,
  type IBottomIconConfig,
  type ICommandPaletteCapable,
  type ICommandPaletteCommand,
  type IDragOptions,
  type IHelpConfig,
  type IKeyboardShortcut,
  type ISideMenuConfig,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  SatSelection,
  SolarBody,
  setBodyDotSize,
  setBodyOrbitPathVisible,
  setCameraMode,
  settingsManager,
  ToastMsgType,
  t7e,
  toast,
  updateCameraSettings,
  useHighestQualityBodyTexture,
  type WorldInfo,
  type WorldKind,
  type WorldRefusal,
  type WorldVisitResult,
  zoomCameraToDistance,
} from '@keeptrack/plugin-api';
import { allPlanetMoons, isInPlanetSystem, parentPlanetOf } from '@keeptrack/plugin-api/rendering';
import planetPng from '@public/img/icons/planet.png';
import { Kilometers, WGS84_A } from 'ootk';
import {
  allBodies,
  asteroids,
  type BodyCategory,
  categoryOf,
  DWARF_PLANETS,
  displayGroups,
  isEarthMoonOnly,
  isInScope,
  isKnownBody,
  isPlanned,
  isSelectableBody,
  moons,
  OTHER_CELESTIAL_BODIES,
  PLANETS,
  satellitesOf,
} from './planets-bodies';
import { type BodyViewConfig, getBodyViewConfig } from './planets-core';
import './planets-menu.css';
import { getCatalog } from '@keeptrack/plugin-api';

const WORLD_KINDS: Readonly<Record<BodyCategory, WorldKind>> = {
  planets: 'planet',
  dwarfPlanets: 'dwarf-planet',
  asteroids: 'asteroid',
  moons: 'moon',
  otherCelestialBodies: 'star',
};

/** Mean radii (km) of the two worlds that the scene does not hold as bodies. */
const EARTH_RADIUS_KM = 6371;
const SUN_RADIUS_KM = 695700;

export class PlanetsMenuPlugin extends KeepTrackPlugin implements ICommandPaletteCapable {
  readonly id = 'PlanetsMenuPlugin';
  dependencies_ = [];
  optionalDependencies_ = [];

  private t_(key: string): string {
    return t7e(`plugins.PlanetsMenuPlugin.${key}` as Parameters<typeof t7e>[0]);
  }

  readonly nameKey = isEarthMoonOnly() ? 'plugins.PlanetsMenuPlugin.earthMoon.name' : undefined;

  /** A text that says less in a build about Earth and the Moon only */
  private scoped_(key: string, earthMoonKey: string): string {
    return this.t_(isEarthMoonOnly() ? `earthMoon.${earthMoonKey}` : key);
  }

  /** The page started with planets off, on purpose. A slow computer turning them off later does not set this. */
  private isPlanetsDisabled_ = false;

  /** The centre body the highlighted row was last drawn for; see {@link syncActiveBody_}. */
  private highlightedBody_: SolarBody | null = null;

  // Body taxonomy is owned by planets-bodies.ts; these aliases keep the existing
  // references terse and let the scene-iterating helpers below read naturally.
  PLANETS = PLANETS;
  DWARF_PLANETS = DWARF_PLANETS;

  OTHER_CELESTIAL_BODIES = OTHER_CELESTIAL_BODIES;

  /**
   * Getters, unlike their neighbours, because both sets are contributed content registered
   * before the plugins load - and a plain field would snapshot whatever existed when this
   * plugin was constructed. See `body-registry.ts`.
   */
  get MOONS(): readonly SolarBody[] {
    return moons();
  }

  get ASTEROIDS(): readonly SolarBody[] {
    return asteroids();
  }

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'menu-planets',
      label: this.scoped_('bottomIconLabel', 'name'),
      image: planetPng,
      menuMode: [MenuMode.DISPLAY, MenuMode.ALL],
    };
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'planets-menu',
      title: this.scoped_('title', 'name'),
      html: this.buildSideMenuHtml_(),
      dragOptions: this.getDragOptions_(),
    };
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: this.scoped_('title', 'name'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: this.scoped_('help.overview', 'overview'),
          // The picture shows the full list.
          image: isEarthMoonOnly()
            ? undefined
            : {
                src: 'img/help/planets-menu/planets-menu.png',
                alt: this.t_('help.imgAlt'),
                caption: this.t_('help.imgCaption'),
              },
        },
        {
          heading: t7e('help.howToUse'),
          content: this.scoped_('help.howToUse', 'howToUse'),
        },
      ],
      tips: isEarthMoonOnly() ? [] : [this.t_('help.tip1')],
    };
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    const category = this.scoped_('bottomIconLabel', 'name');
    const commands: ICommandPaletteCommand[] = [
      {
        id: 'PlanetsMenuPlugin.toggleMenu',
        label: this.scoped_('commands.toggleMenu', 'toggleMenu'),
        category,
        callback: () => {
          if (keepTrackApi.getMainCamera().cameraType === CameraType.FPS) {
            return;
          }
          this.bottomMenuClicked();
        },
      },
    ];

    for (const body of allBodies()) {
      if (!isSelectableBody(body)) {
        continue;
      }
      commands.push({
        id: `PlanetsMenuPlugin.center.${body}`,
        label: this.t_('commands.centerOn').replace('{body}', this.bodyName_(body)),
        category,
        callback: () => {
          if (this.isBlocked_(body)) {
            return;
          }
          this.changePlanet(body);
        },
      });
    }

    return commands;
  }

  /** Translated display name for a solar body. */
  private bodyName_(body: string): string {
    return this.t_(`bodies.${body}`);
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'p',
        description: this.scoped_('help.shortcutToggle', 'toggleMenu'),
        callback: () => {
          if (keepTrackApi.getMainCamera().cameraType === CameraType.FPS) {
            return;
          }
          this.bottomMenuClicked();
        },
      },
      {
        key: 'Home',
        shift: true,
        // ctrl:false so Ctrl+Home stays exclusively Sensor List's snap shortcut.
        ctrl: false,
        description: this.t_('help.shortcutCenterEarth'),
        callback: () => {
          if (this.isBlocked_(SolarBody.Earth)) {
            return;
          }
          this.changePlanet(SolarBody.Earth);
        },
      },
      {
        key: 'Home',
        shift: false,
        // ctrl:false so Ctrl+Home stays exclusively Sensor List's snap shortcut.
        ctrl: false,
        description: this.t_('help.shortcutHome'),
        callback: () => {
          if (this.isBlocked_(SolarBody.Earth)) {
            return;
          }
          updateCameraSettings({ centerBody: SolarBody.Earth });
          updateCameraSettings({ minZoomDistance: (WGS84_A + 50) as Kilometers, maxZoomDistance: 1.2e6 as Kilometers }); // 1.2 million km
          // Same reason as in changePlanet: nothing else notices maxZoomDistance moved.
          this.refreshCatalogVisibility_();
          this.updateActiveBody_();
        },
      },
    ];
  }

  private getDragOptions_(): IDragOptions {
    return {
      isDraggable: true,
      minWidth: 320,
      maxWidth: 400,
    };
  }

  private buildSideMenuHtml_(): string {
    const sections = displayGroups()
      .map((group) => this.buildSectionHtml_(group.key, group.bodies))
      .join('');

    if (isEarthMoonOnly()) {
      return sections;
    }

    return html`
      <div class="planets-filter">
        <input id="planets-filter-input" type="text" class="planets-filter-input"
          placeholder="${this.t_('filterPlaceholder')}" aria-label="${this.t_('filterPlaceholder')}" autocomplete="off" spellcheck="false" />
      </div>
      <div id="planets-filter-empty" class="kt-note planets-filter-empty" style="display: none;">${this.t_('filterNoMatches')}</div>
      ${sections}
    `;
  }

  /**
   * One card: a group heading, its primary bodies in order outward from the Sun, and each
   * body's moons indented directly beneath it.
   */
  private buildSectionHtml_(sectionKey: string, bodies: readonly SolarBody[]): string {
    let rows = '';

    for (const body of bodies) {
      rows += this.buildBodyRowHtml_(body, null);
      for (const moon of satellitesOf(body)) {
        rows += this.buildBodyRowHtml_(moon, body);
      }
    }

    return html`
      <section class="kt-section">
        <div class="kt-section-label">${isEarthMoonOnly() ? this.t_('earthMoon.name') : this.t_(`sections.${sectionKey}`)}</div>
        <div class="planets-section-list">${rows}</div>
      </section>
    `;
  }

  /**
   * A single body row. A `parent` indents it under the body above, which is what turns a
   * flat 30-row list into a readable hierarchy, and lets the filter keep that parent visible.
   */
  private buildBodyRowHtml_(body: SolarBody, parent: SolarBody | null): string {
    const name = this.bodyName_(body);
    const filterKey = name.toLowerCase();
    const satelliteClass = parent ? ' planets-menu-satellite' : '';
    const parentAttr = parent ? ` data-parent="${parent}"` : '';

    if (isPlanned(body)) {
      return (
        `<button type="button" class="kt-action planets-menu-disabled${satelliteClass}" kt-tooltip="${this.t_('tooltips.plannedFuture')}" ` +
        `data-planet-name="${filterKey}"${parentAttr} aria-disabled="true" disabled><span class="kt-action-label">${name}</span></button>`
      );
    }

    const centerTooltip = this.t_('tooltips.centerCamera').replace('{body}', name);

    return (
      `<button type="button" class="kt-action waves-effect planets-menu-item${satelliteClass}" kt-tooltip="${centerTooltip}" ` +
      `data-planet="${body}" data-planet-name="${filterKey}"${parentAttr}><span class="kt-action-label">${name}</span></button>`
    );
  }

  /**
   * Upgrade a moon's planet to its own highest-quality texture alongside the moon.
   *
   * Selecting a moon frames it a few radii out, and from there the planet fills a large part
   * of the sky - Jupiter is about 20 degrees across from Io, and Mars is wider than that from
   * Phobos. But the planet is still on whatever tier it was last drawn at, which is usually
   * the low one it was given as a distant dot, and at that range the blur is the first thing
   * you notice.
   *
   * Driven by the body's own `parentBody` rather than the roster in `planet-moon-systems.ts`:
   * it is the moon object's own declaration of what it orbits, so it cannot disagree with
   * where the moon is actually drawn. It covers Earth's Moon, the planet moons, and Charon -
   * Earth's own upgrade is a no-op, since Earth always loads its highest tier first, but
   * routing it through the same path means a future Earth with real tiers needs no change here.
   */
  private upgradeParentTexture_(body: CelestialBodyView | null): void {
    const parent = body?.parentId;

    if (!parent) {
      return;
    }

    useHighestQualityBodyTexture(parent);
  }

  /** False when {@link changePlanet} would refuse this body. */
  canVisit(planetName: string): boolean {
    return isSelectableBody(planetName as SolarBody);
  }

  /** Every world the menu knows, for the plugin API's `listWorlds`. */
  private listWorlds_(): WorldInfo[] {
    const parents = new Map<SolarBody, SolarBody>();
    const primaries = [...PLANETS, ...DWARF_PLANETS, ...asteroids()];

    for (const body of primaries) {
      for (const moon of satellitesOf(body)) {
        parents.set(moon, body);
      }
    }

    return [...OTHER_CELESTIAL_BODIES, ...primaries, ...moons()].map((id) => ({
      id,
      name: this.bodyName_(id),
      kind: WORLD_KINDS[categoryOf(id) ?? 'planets'],
      parentId: id === SolarBody.Sun ? null : (parents.get(id) ?? SolarBody.Sun),
      radiusKm: PlanetsMenuPlugin.radiusKm_(id),
      canVisit: isSelectableBody(id) && this.isReachable_(id),
    }));
  }

  private static radiusKm_(id: SolarBody): number | null {
    if (id === SolarBody.Earth) {
      return EARTH_RADIUS_KM;
    }

    return id === SolarBody.Sun ? SUN_RADIUS_KM : (keepTrackApi.getScene().getBody(id)?.radiusKm ?? null);
  }

  /**
   * Whether the planets switch lets the camera go to this body. Earth and its Moon are drawn even with planets off, so
   * they stay reachable when a slow computer turned planets off. A page that starts without planets offers no travel.
   */
  private isReachable_(id: SolarBody): boolean {
    if (!settingsManager.isDisablePlanets) {
      return true;
    }

    return !this.isPlanetsDisabled_ && (id === SolarBody.Earth || id === SolarBody.Moon);
  }

  /** True, with a message for the user, when the planets switch keeps the camera from going to this body. */
  private isBlocked_(id: SolarBody): boolean {
    if (this.isReachable_(id)) {
      return false;
    }
    toast(t7e('pluginDrawer.reasonEnablePlanets'), ToastMsgType.normal);

    return true;
  }

  /** Why {@link changePlanet} would not go to this body, or null when it would. */
  private refusal_(id: SolarBody): WorldRefusal | null {
    if (!this.isReachable_(id)) {
      return 'unavailable';
    }
    if (!isKnownBody(id)) {
      return 'unknown';
    }
    if (!isSelectableBody(id)) {
      return 'not-in-this-build';
    }

    return PlanetsMenuPlugin.radiusKm_(id) === null ? 'not-loaded' : null;
  }

  private goToWorld_(id: string): WorldVisitResult {
    const reason = this.refusal_(id as SolarBody);

    if (reason) {
      return { went: false, reason };
    }
    this.changePlanet(id as SolarBody);

    return { went: true };
  }

  changePlanet(planetName: SolarBody) {
    // Reject unknown bodies and bodies that are listed but not yet loaded.
    if (!isKnownBody(planetName) || isPlanned(planetName)) {
      return;
    }

    // Old links, saved views and search can still ask for a body that this build does not go to.
    if (!isInScope(planetName)) {
      toast(this.t_('earthMoon.notHere').replace('{body}', this.bodyName_(planetName)), ToastMsgType.normal);

      return;
    }

    const scene = keepTrackApi.getScene();

    // Resolve the body object (and radius) up front; Earth and Sun do not need it.
    let selectedBody: CelestialBodyView | null = null;

    if (planetName !== SolarBody.Earth && planetName !== SolarBody.Sun) {
      selectedBody = scene.getBody(planetName);
      if (!selectedBody) {
        return;
      }
    }

    /*
     * zoomFloorRadiusKm, not RADIUS: for an irregular body the mean radius is smaller than its
     * longest axis, and the surface-zoom floor is a multiple of whatever it is handed.
     */
    const view = getBodyViewConfig(planetName, (selectedBody?.zoomFloorRadiusKm ?? 0) as Kilometers);

    // Usage signal for telemetry: which bodies people actually visit. Emitted after the
    // guards so rejected/unloaded bodies never count.
    EventBus.getInstance().emit(EventBusEvent.celestialBodySelected, planetName);

    this.applyBodyView_(planetName, view, selectedBody);
  }

  private applyBodyView_(planetName: SolarBody, view: BodyViewConfig, selectedBody: CelestialBodyView | null): void {
    if (view.clearLines) {
      // Earth and Moon views drop the heliocentric orbit paths. Lines other plugins drew (sensor fields of view, user lines) stay.
      this.clearHeliocentricOrbits();
    }

    const catalogManager = getCatalog();
    keepTrackApi.getDotsManager().updateSizeBuffer(catalogManager.objectCache.length);
    SatSelection.getInstance().select(-1);

    /*
     * Freeze the view that is on screen before the scene re-centers, so the camera blends across
     * to the new body the way selecting a satellite blends across to it. Everything below is a
     * one-frame jump otherwise: centerBody moves the world origin and the zoom limits change what
     * the (unchanged) zoom level means.
     */
    beginCenterBodyTransition();
    // A pan offset from the old view would shove the new body off center.
    clearCameraPan();

    updateCameraSettings({ centerBody: planetName });
    setCameraMode(CameraType.FIXED_TO_EARTH);
    keepTrackApi.getUiManager().hideSideMenus();

    if (view.useHighestQualityTexture) {
      if (selectedBody) {
        useHighestQualityBodyTexture(selectedBody.id);
      }
      this.upgradeParentTexture_(selectedBody);
    }
    if (view.drawOrbits) {
      this.drawOrbits_(planetName);
    }

    updateCameraSettings({ minZoomDistance: view.minZoom, maxZoomDistance: view.maxZoom });
    // Frame the body itself. Must follow the zoom limits above - they define the curve.
    zoomCameraToDistance(view.framingDistance);
    this.setAllPlanetsDotSize(view.dotSize);
    this.refreshCatalogVisibility_();

    this.updateActiveBody_();
  }

  /**
   * Force a recolor after `maxZoomDistance` changes, so the Earth catalog appears or
   * disappears with the view.
   *
   * The color schemes already blank every GP/TLE object once `maxZoomDistance` passes 2e6 km
   * - the marker for "this view is not about Earth orbit" - but neither the main-thread rule
   * nor the color worker re-reads that value on its own. Without this call the rule simply
   * never fired from the Planets menu: measured at the Sun view, 900 million km out, all
   * 52,590 satellites were still being drawn, smeared across a single pixel in front of the
   * solar system.
   */
  private refreshCatalogVisibility_(): void {
    keepTrackApi.getColorSchemeManager().calculateColorBuffers(true);
  }

  /** Off from the start, and still off: not even the Moon can be visited. */
  private isMenuOff_(): boolean {
    return !this.isReachable_(SolarBody.Moon);
  }

  showBottomIcon(): void {
    if (this.isMenuOff_()) {
      return;
    }
    super.showBottomIcon();
  }

  getDisabledReason(): string | null {
    return this.isMenuOff_() ? t7e('pluginDrawer.reasonEnablePlanets') : null;
  }

  addHtml(): void {
    super.addHtml();
    FeatureProviders.setWorlds({ list: () => this.listWorlds_(), goTo: (id) => this.goToWorld_(id) });
    this.isPlanetsDisabled_ = settingsManager.isDisablePlanets;
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.uiManagerFinal_.bind(this));
    EventBus.getInstance().on(EventBusEvent.endOfDraw, this.checkPlanetsDisabledState_.bind(this));
    EventBus.getInstance().on(EventBusEvent.endOfDraw, this.syncActiveBody_.bind(this));
    this.listenForSelection_();
  }

  /** Selection (SatSelection) routes planet dots here and tells us when it recentres on Earth. */
  private listenForSelection_(): void {
    EventBus.getInstance().on(EventBusEvent.planetSelected, (body: SolarBody) => this.changePlanet(body));
    EventBus.getInstance().on(EventBusEvent.earthCenteredForSelection, (wasOffEarth: boolean) => {
      if (wasOffEarth) {
        this.clearHeliocentricOrbits();
      }
      this.setAllPlanetsDotSize(0);
    });
  }

  private uiManagerFinal_(): void {
    if (this.isPlanetsDisabled_) {
      this.setBottomIconToDisabled();
      this.hideBottomIcon();
    }

    getEl('planets-menu')?.classList.add('kt-ui-v13');

    const contentEl = getEl('planets-menu-content');

    // One delegated listener for every body row (replaces per-row listeners).
    contentEl?.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.planets-menu-item');
      const planetName = row?.dataset.planet;

      if (!planetName) {
        return;
      }
      this.planetsMenuClick(planetName);
    });

    const filterEl = getEl('planets-filter-input') as HTMLInputElement | null;

    filterEl?.addEventListener('input', () => this.applyFilter_(filterEl.value));

    this.updateActiveBody_();
  }

  private static collectParentsOfMatches_(matches: Set<HTMLElement>): Set<string> {
    const parentsOfMatches = new Set<string>();

    for (const row of matches) {
      if (row.dataset.parent) {
        parentsOfMatches.add(row.dataset.parent);
      }
    }

    return parentsOfMatches;
  }

  private static showMatchingRows_(rows: HTMLElement[], matches: Set<HTMLElement>, parentsOfMatches: Set<string>): void {
    for (const row of rows) {
      const isParentOfMatch = Boolean(row.dataset.planet) && parentsOfMatches.has(row.dataset.planet ?? '');

      row.style.display = matches.has(row) || isParentOfMatch ? '' : 'none';
    }
  }

  /**
   * Filter the body rows by display name; hide sections that end up empty. A moon that matches
   * keeps its planet's row visible too ("Titan" alone does not say where it is), and an empty
   * result shows a "No matching bodies" note so the panel never reads as broken.
   */
  private applyFilter_(query: string): void {
    const contentEl = getEl('planets-menu-content');

    if (!contentEl) {
      return;
    }

    const q = query.trim().toLowerCase();
    const rows = Array.from(contentEl.querySelectorAll<HTMLElement>('.kt-action[data-planet-name]'));
    const matches = new Set(rows.filter((row) => q === '' || (row.dataset.planetName ?? '').includes(q)));

    PlanetsMenuPlugin.showMatchingRows_(rows, matches, PlanetsMenuPlugin.collectParentsOfMatches_(matches));

    contentEl.querySelectorAll<HTMLElement>('.kt-section').forEach((section) => {
      const sectionRows = Array.from(section.querySelectorAll<HTMLElement>('.kt-action[data-planet-name]'));
      const anyVisible = sectionRows.some((row) => row.style.display !== 'none');

      section.style.display = anyVisible ? '' : 'none';
    });

    const emptyEl = getEl('planets-filter-empty', true);

    if (emptyEl) {
      emptyEl.style.display = matches.size === 0 ? '' : 'none';
    }
  }

  /** Highlight the row matching the currently centered body. */
  private updateActiveBody_(): void {
    const active = settingsManager.centerBody;

    // Recorded even before the menu exists, so syncActiveBody_ cannot retry every frame;
    // uiManagerFinal_ and every menu open repaint the rows anyway.
    this.highlightedBody_ = active;

    const contentEl = getEl('planets-menu-content', true);

    if (!contentEl) {
      return;
    }

    contentEl.querySelectorAll<HTMLElement>('.planets-menu-item').forEach((row) => {
      row.classList.toggle('planets-menu-active', row.dataset.planet === active);
    });
  }

  /**
   * Keep the highlight on the centre body however it changed. Home, a satellite pick (which
   * re-centres on Earth in SelectSatManager), the Pro deep-space menu and the OEM reader all set
   * `centerBody` without going through this plugin, so compare once per frame instead of hooking
   * every writer. drawOrbits_ only swaps it to the Sun synchronously, so no frame sees that.
   */
  private syncActiveBody_(): void {
    if (settingsManager.centerBody !== this.highlightedBody_) {
      this.updateActiveBody_();
    }
  }

  private checkPlanetsDisabledState_(): void {
    if (!this.isPlanetsDisabled_ || settingsManager.isDisablePlanets) {
      return;
    }
    this.isPlanetsDisabled_ = false;
    this.runtimeEnableForPlanetsOn_();
  }

  private runtimeEnableForPlanetsOn_(): void {
    this.setBottomIconToEnabled();
    if (this.menuMode.includes(settingsManager.activeMenuMode)) {
      this.showBottomIcon();
    }
  }

  /**
   * Draws the full heliocentric orbit paths of the Moon, planets, and dwarf
   * planets, then restores `centerBody` to `restoreCenterBody`. Public because
   * deep-space focusing (focusDeepSpaceSatellite) draws the same context.
   */
  drawHeliocentricOrbits(restoreCenterBody: SolarBody) {
    this.drawOrbits_(restoreCenterBody);
  }

  /**
   * Removes the heliocentric orbit ellipses drawn by {@link drawHeliocentricOrbits}
   * (and by centering on a planet) without touching any other line. Selecting a
   * satellite re-centers the camera on Earth, where the interplanetary rings are
   * meaningless, but the blunt `lineManager.clear()` that changePlanet uses would
   * take unrelated lines (sensor FOVs, user-drawn lines) with it.
   */
  clearHeliocentricOrbits(): void {
    const scene = keepTrackApi.getScene();

    // Same set drawOrbits_ draws, plus the deep-space probes, whose paths the
    // pro missions menu can turn on. The Sun is excluded - it has no orbit path.
    for (const bodyId of [...this.MOONS, ...this.PLANETS, ...this.DWARF_PLANETS, ...this.ASTEROIDS]) {
      setBodyOrbitPathVisible(bodyId, false);
    }

    for (const deepSpaceSatId of scene.getDeepSpaceSatelliteIds()) {
      setBodyOrbitPathVisible(deepSpaceSatId, false);
    }
  }

  private drawOrbits_(planetName: SolarBody) {
    // NOTE: Don't use changePlanet() here to avoid infinite loop
    updateCameraSettings({ centerBody: SolarBody.Sun }); // Temporarily set to Sun to draw orbits relative to Sun

    if (setBodyOrbitPathVisible(SolarBody.Moon, true)) {
      setBodyDotSize(SolarBody.Moon, 1);
    }

    for (const bodyId of [...this.PLANETS, ...this.DWARF_PLANETS, ...this.ASTEROIDS]) {
      setBodyOrbitPathVisible(bodyId, true);
    }
    this.setAllPlanetsDotSize(1);
    this.updatePlanetMoonOrbits_(planetName);

    updateCameraSettings({ centerBody: planetName }); // Set back to selected planet
  }

  /**
   * A moon's ring is only drawn from inside its own planet's system. Enceladus's 238,000 km
   * circle is sub-pixel from anywhere else, and unlike the heliocentric paths it has to be
   * resampled to track its planet, so leaving nineteen of them on would be pure cost.
   */
  private updatePlanetMoonOrbits_(planetName: SolarBody): void {
    const scene = keepTrackApi.getScene();

    for (const bodyId of allPlanetMoons()) {
      const parent = parentPlanetOf(bodyId);

      if (!parent || !scene.getBody(bodyId)) {
        continue;
      }

      setBodyOrbitPathVisible(bodyId, isInPlanetSystem(planetName, parent));
    }
  }

  setAllPlanetsDotSize(size = 1): void {
    // Earth lives in PLANETS and every moon in MOONS, so the union already covers
    // them - no need to special-case either.
    for (const bodyId of [...this.PLANETS, ...this.DWARF_PLANETS, ...this.ASTEROIDS, ...this.MOONS, ...this.OTHER_CELESTIAL_BODIES]) {
      setBodyDotSize(bodyId, size);
    }
  }

  planetsMenuClick = (planetName: string) => {
    if (this.isBlocked_(planetName as SolarBody)) {
      return;
    }
    this.changePlanet(planetName as SolarBody);
  };

  bottomIconCallback = (): void => {
    // Refresh the active-body highlight each time the menu opens (the base
    // class opens the side menu itself).
    this.updateActiveBody_();
  };
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    PlanetsMenuPlugin: PlanetsMenuPlugin;
  }
}
