import { GroupType } from '@app/app/data/object-group';
import { SatSelection } from '@app/app/ui/sat-selection';
import { CameraType } from '@app/engine/camera/camera-type';
import { GetSatType, SolarBody } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { userActionGate } from '@app/engine/core/user-action-gate';
import { type Radians, SpaceObjectType } from '@app/engine/ootk/src/main';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { hasCommandPaletteCommands } from '@app/engine/plugins/core/plugin-capabilities';
import { settingsManager } from '@app/settings/settings';
import categoryPng from '@public/img/icons/category.png';
import cloudPng from '@public/img/icons/cloud.png';
import constellationPng from '@public/img/icons/constellation.png';
import dayNightPng from '@public/img/icons/day-night.png';
import fastForwardPng from '@public/img/icons/fast-forward.png';
import flagPng from '@public/img/icons/flag.png';
import globePng from '@public/img/icons/globe.png';
import gpsPng from '@public/img/icons/gps.png';
import historyPng from '@public/img/icons/history.png';
import layersPng from '@public/img/icons/layers.png';
import mapPng from '@public/img/icons/map.png';
import orbitPng from '@public/img/icons/orbit.png';
import palettePng from '@public/img/icons/palette.png';
import pausePng from '@public/img/icons/pause.png';
import planetPng from '@public/img/icons/planet.png';
import planetariumPng from '@public/img/icons/planetarium.png';
import playPng from '@public/img/icons/play.png';
import publicPng from '@public/img/icons/public.png';
import rewindPng from '@public/img/icons/rewind.png';
import rocketPng from '@public/img/icons/rocket.png';
import rocketLaunchPng from '@public/img/icons/rocket-launch.png';
import satellitePng from '@public/img/icons/satellite.png';
import satelliteAltPng from '@public/img/icons/satellite-alt.png';
import searchPng from '@public/img/icons/search.png';
import spaceStationPng from '@public/img/icons/space-station.png';
import telescopePng from '@public/img/icons/telescope.png';
import videocamPng from '@public/img/icons/videocam.png';
import viewInAirPng from '@public/img/icons/view-in-air.png';
import visibilityPng from '@public/img/icons/visibility.png';

export type ViewId = 'orbit' | 'follow' | 'ride' | 'eye' | 'stand' | 'fly';

export interface DemoItem {
  id: string;
  label: string;
  icon?: string;
  /** Round color swatch instead of an icon. */
  color?: string;
  /** Selected choice, or the state of an on/off item. */
  isActive?: boolean;
  isToggle?: boolean;
  /** Why the item cannot be used now; empty when it can. */
  reason: string;
  run: () => void;
}

export interface DemoCategory {
  id: string;
  label: string;
  icon: string;
  items: DemoItem[];
}

// The app layer cannot import plugin classes, so name only the members used here.
type GroupsPlugin = KeepTrackPlugin & { getMemberIds(groupName: string): readonly number[] };
type PresetsPlugin = KeepTrackPlugin & { getAppliedPresetId(): string | null; captureLook(): () => void };

const UNAVAILABLE = 'Not available here';
const RATES = [-3600, -60, -10, -1, 0, 1, 10, 60, 3600];
const HOUR_MS = 3_600_000;
/** Tilt toward Earth when looking out of a satellite. */
const EYE_PITCH = <Radians>0.45;
/** Ground site for "Stand on Earth" when the visitor has none: the Maui telescopes. */
const DEFAULT_SITE = 'GEODDSMAU';

const VIEWS: { id: ViewId; label: string; type: CameraType; plugin?: string; icon: string }[] = [
  { id: 'orbit', label: 'Orbit Earth', type: CameraType.FIXED_TO_EARTH, icon: globePng },
  { id: 'follow', label: 'Follow satellite', type: CameraType.FIXED_TO_SAT_ECI, plugin: 'SatelliteEciView', icon: videocamPng },
  { id: 'ride', label: 'Ride along', type: CameraType.FIXED_TO_SAT_LVLH, plugin: 'SatelliteFixedView', icon: satellitePng },
  { id: 'eye', label: 'Satellite’s eye', type: CameraType.SATELLITE_FIRST_PERSON, plugin: 'SatelliteViewPlugin', icon: visibilityPng },
  { id: 'stand', label: 'Stand on Earth', type: CameraType.PLANETARIUM, plugin: 'Planetarium', icon: planetariumPng },
  { id: 'fly', label: 'Free flight', type: CameraType.FPS, plugin: 'FpsView', icon: viewInAirPng },
];

const SATELLITES = [
  { scc: '25544', label: 'Space Station', icon: spaceStationPng },
  { scc: '20580', label: 'Hubble', icon: telescopePng },
  { scc: '48274', label: 'Tiangong', icon: spaceStationPng },
  { scc: '5', label: 'Vanguard 1', icon: satelliteAltPng },
  { scc: '49260', label: 'Landsat 9', icon: satellitePng },
  { scc: '60133', label: 'GOES 19', icon: cloudPng },
];

const PLANETS: [SolarBody, string][] = [
  [SolarBody.Earth, '#4f8fe0'],
  [SolarBody.Moon, '#b9bcc4'],
  [SolarBody.Mars, '#d2683c'],
  [SolarBody.Jupiter, '#d8a878'],
  [SolarBody.Saturn, '#e3c98a'],
  [SolarBody.Neptune, '#4a6cf0'],
  [SolarBody.Venus, '#f0e0b0'],
  [SolarBody.Sun, '#ffc93c'],
];

const GROUPS = [
  { slug: 'SpaceStations', label: 'Space stations', icon: spaceStationPng },
  { slug: 'GPSGroup', label: 'GPS', icon: gpsPng },
  { slug: 'GalileoGroup', label: 'Galileo', icon: gpsPng },
  { slug: 'starlink', label: 'Starlink', icon: satellitePng },
  { slug: 'oneweb', label: 'OneWeb', icon: satellitePng },
  { slug: 'iridium', label: 'Iridium', icon: satelliteAltPng },
  { slug: 'AmateurRadio', label: 'Ham radio', icon: satelliteAltPng },
];

const COLORS = [
  { scheme: 'ObjectTypeColorScheme', label: 'By type' },
  { scheme: 'CountryColorScheme', label: 'By country' },
  { scheme: 'VelocityColorScheme', label: 'By speed' },
  { scheme: 'SunlightColorScheme', label: 'In sunlight' },
  { scheme: 'MissionColorScheme', label: 'By mission' },
  { scheme: 'RcsColorScheme', label: 'By size' },
  { scheme: 'StarlinkColorScheme', label: 'Starlink' },
  { scheme: 'SpatialDensityColorScheme', label: 'Crowded areas' },
];

const LAYERS: { command: string; label: string; icon: string; isOn?: () => boolean }[] = [
  { command: 'CloudsToggle.toggle', label: 'Clouds', icon: cloudPng, isOn: () => settingsManager.isDrawCloudsMap },
  { command: 'PoliticalMapToggle.toggle', label: 'Borders', icon: flagPng, isOn: () => settingsManager.isDrawPoliticalMap },
  { command: 'PoliticalMapToggle.toggleLabels', label: 'Country names', icon: mapPng, isOn: () => settingsManager.isDrawPoliticalLabels },
  { command: 'GraticuleToggle.toggle', label: 'Grid lines', icon: publicPng },
  { command: 'NightToggle.toggle', label: 'Light the night', icon: dayNightPng },
  {
    command: 'StarsPlugin.toggleConstellations',
    label: 'Constellations',
    icon: constellationPng,
    isOn: () => Boolean((PluginRegistry.getPluginById('StarsPlugin') as unknown as { isConstellationsShown?: boolean } | null)?.isConstellationsShown),
  },
  { command: 'FilterMenuPlugin.toggleDebris', label: 'Debris', icon: categoryPng, isOn: () => Boolean(settingsManager.filter.debris) },
  { command: 'FilterMenuPlugin.toggleRocketBodies', label: 'Rocket bodies', icon: rocketPng, isOn: () => Boolean(settingsManager.filter.rocketBodies) },
];

/** Commands of one plugin that can run now. Never opens a plugin's desktop form. */
const commandsOf = (pluginId: string) => {
  const plugin = PluginRegistry.getPluginById(pluginId);

  if (!plugin || plugin.isIconDisabled || !plugin.isGateOpen() || !hasCommandPaletteCommands(plugin)) {
    return [];
  }

  return plugin.getCommandPaletteCommands();
};
const command = (id: string) => commandsOf(id.split('.')[0]).find((entry) => entry.id === id && (!entry.isAvailable || entry.isAvailable()));
const isUsable = (pluginId: string) => Boolean(PluginRegistry.getPluginById(pluginId)?.isGateOpen());

/** Everything a visitor can do from the pad: views, satellites, planets, looks and time. No analysis and no tools. */
// TODO(i18n): translate the labels in the GamepadPlugin locales.
export class ControllerDemo {
  private restoreGroup_?: () => void;
  private restoreLook_?: () => void;
  private originalScheme_ = '';
  private originalLayers_?: Map<string, boolean>;
  private frameBeforeEye_ = CameraType.FIXED_TO_SAT_ECI;
  private lastSat_ = -1;
  private isOwnSite_ = false;
  private isStandPending_ = false;
  /** Satellites the previous and next buttons step through; empty means the showcase. */
  private ids_: number[] = [];
  private group_ = '';

  constructor(private readonly search_: () => void) {}

  /** Remember how the page looked before the visitor changed anything. */
  begin(): void {
    this.originalLayers_ ??= new Map(LAYERS.map((layer) => [layer.command, ControllerDemo.isLayerOn_(layer)]));
    this.originalScheme_ ||= ServiceLocator.getColorSchemeManager().currentColorScheme?.id ?? '';
  }

  // ---- State ----

  get view(): ViewId {
    if (this.isStandPending_) {
      return 'stand';
    }
    const type = ServiceLocator.getMainCamera().cameraType;

    return VIEWS.find((view) => view.type === type)?.id ?? 'orbit';
  }

  get body(): string {
    return settingsManager.centerBody || SolarBody.Earth;
  }

  get isAwayFromEarth(): boolean {
    return this.body !== SolarBody.Earth;
  }

  get viewLabel(): string {
    return this.isAwayFromEarth ? this.body : VIEWS.find((view) => view.id === this.view)!.label;
  }

  get selected(): number {
    return SatSelection.getInstance().selectedSat;
  }

  get isGroupShown(): boolean {
    return Boolean(this.restoreGroup_);
  }

  get groupLabel(): string {
    return this.group_;
  }

  /** The satellite, group and clock speed in a few words. */
  get status(): string {
    const { propRate } = ServiceLocator.getTimeManager();
    const name = ServiceLocator.getCatalogManager().getSat(this.selected, GetSatType.EXTRA_ONLY)?.name;

    return [this.viewLabel, name ?? this.group_, propRate === 0 ? 'Paused' : `${String(propRate).replace('-', '−')}×`].filter(Boolean).join('  ·  ');
  }

  // ---- Satellites ----

  setResults(ids: number[]): void {
    this.showAll();
    this.ids_ = ids;
  }

  track(id: number): void {
    if (!ServiceLocator.getCatalogManager().getSat(id)?.active || !userActionGate.allowSelection(id)) {
      return;
    }
    const view = this.view;

    this.leaveView_();
    if (this.isGroupShown && !this.ids_.includes(id)) {
      this.showAll();
    }
    this.follow_(id);
    if (view === 'eye') {
      this.setView('eye');
    }
  }

  cycle(direction: number): void {
    const ids = this.ids_.length ? this.ids_ : this.showcase_();

    if (!ids.length) {
      return;
    }
    let index = ids.indexOf(this.selected);

    if (index < 0) {
      index = direction > 0 ? -1 : ids.length;
    }
    for (let tries = 0; tries < ids.length; tries++) {
      index = (index + direction + ids.length) % ids.length;
      if (ControllerDemo.hasPosition_(ids[index])) {
        this.track(ids[index]);

        return;
      }
    }
  }

  /** Jump to a random satellite, never debris or a rocket body. */
  surprise(): void {
    const sats = ServiceLocator.getCatalogManager()
      .getActiveSats()
      .filter((sat) => sat.sccNum && sat.type === SpaceObjectType.PAYLOAD && Number(sat.id) !== this.selected);

    while (sats.length) {
      const [sat] = sats.splice(Math.floor(Math.random() * sats.length), 1);

      if (ControllerDemo.hasPosition_(Number(sat.id))) {
        this.track(Number(sat.id));

        return;
      }
    }
  }

  /** About one catalog payload in ten has decayed or has no valid orbit now. Those sit at 0,0,0 and cannot be selected. */
  private static hasPosition_(id: number): boolean {
    const position = ServiceLocator.getCatalogManager().getSat(id)?.position;

    return !!position && (position.x !== 0 || position.y !== 0 || position.z !== 0);
  }

  private showcase_(): number[] {
    const catalog = ServiceLocator.getCatalogManager();

    return SATELLITES.map(({ scc }) => ControllerDemo.idOf_(scc)).filter((id) => id >= 0 && catalog.getSat(id, GetSatType.EXTRA_ONLY)?.active);
  }

  private static idOf_(scc: string): number {
    return ServiceLocator.getCatalogManager().sccNum2Id(scc.padStart(5, '0')) ?? -1;
  }

  private follow_(id: number): void {
    const selection = SatSelection.getInstance();

    if (selection.selectedSat !== id) {
      selection.select(id);
    }
    if (selection.selectedSat === id) {
      this.lastSat_ = id;
      selection.followSelected();
    }
  }

  // ---- Groups ----

  /** Show only these satellites, without touching the desktop search or the saved Hide Others setting. */
  showOnly(ids: number[], label: string): void {
    this.showAll();
    const groups = ServiceLocator.getGroupsManager();
    const colors = ServiceLocator.getColorSchemeManager();
    const previous = groups.selectedGroup;
    const scheme = colors.currentColorScheme;
    const useGroup = colors.isUseGroupColorScheme;
    const alpha = settingsManager.colors.transparent;
    const overlay = settingsManager.isGroupOverlayDisabled;
    const group = groups.createGroup(GroupType.ID_LIST, ids);

    group.isOverlayHidden = true;
    settingsManager.colors.transparent = [0, 0, 0, 0];
    groups.selectGroup(group);
    colors.calculateColorBuffers(true);
    colors.reloadColors();
    this.ids_ = ids;
    this.group_ = label;
    this.restoreGroup_ = () => {
      settingsManager.colors.transparent = alpha;
      if (groups.selectedGroup === group) {
        groups.clearSelect();
        if (previous) {
          groups.selectGroup(previous);
        }
        settingsManager.isGroupOverlayDisabled = overlay;
        colors.isUseGroupColorScheme = useGroup;
        colors.setColorScheme(scheme, true);
      }
      colors.calculateColorBuffers(true);
      colors.reloadColors();
    };
  }

  showAll(): void {
    this.restoreGroup_?.();
    this.restoreGroup_ = undefined;
    this.group_ = '';
    this.ids_ = [];
  }

  private showGroup_(slug: string, label: string): void {
    const catalog = ServiceLocator.getCatalogManager();
    const plugin = PluginRegistry.getPluginById('SatConstellations') as GroupsPlugin | null;
    const ids = (plugin?.getMemberIds(slug) ?? []).filter((id) => catalog.getSat(id, GetSatType.EXTRA_ONLY)?.active);

    if (ids.length) {
      this.setView('orbit');
      this.showOnly(ids, label);
    }
  }

  // ---- Camera views ----

  /** Next or previous camera view that this build has. */
  cycleView(direction: number): void {
    const views = VIEWS.filter((view) => !view.plugin || isUsable(view.plugin));
    const index = this.isAwayFromEarth ? 0 : views.findIndex((view) => view.id === this.view);

    this.setView(views[(index + direction + views.length) % views.length].id);
  }

  setView(id: ViewId): void {
    if (id === this.view && !this.isAwayFromEarth) {
      return;
    }
    const view = VIEWS.find((entry) => entry.id === id)!;
    const isSatView = id === 'follow' || id === 'ride' || id === 'eye';
    const target = isSatView ? this.viewTarget_() : -1;

    if ((isSatView && target < 0) || !userActionGate.allowSelection(target)) {
      return;
    }
    if (this.selected >= 0) {
      this.lastSat_ = this.selected;
    }
    this.leaveView_();
    if (isSatView) {
      this.follow_(target);
    } else {
      this.deselect_();
    }
    const camera = ServiceLocator.getMainCamera();

    if (id === 'eye') {
      this.frameBeforeEye_ = camera.cameraType === CameraType.FIXED_TO_SAT_LVLH ? CameraType.FIXED_TO_SAT_LVLH : CameraType.FIXED_TO_SAT_ECI;
    } else if (id === 'stand' && !ServiceLocator.getSensorManager().isSensorSelected()) {
      command(`SensorListPlugin.setSensor.${DEFAULT_SITE}`)?.callback();
      this.isOwnSite_ = true;
    }
    if (id === 'stand') {
      // The pad is read after the renderer placed the ground site for this frame, and a ground view without a
      // site falls back to Earth. Switch between frames, as a mouse click does.
      this.isStandPending_ = true;
      setTimeout(() => {
        if (this.isStandPending_) {
          this.isStandPending_ = false;
          command('Planetarium.activate')?.callback();
        }
      });
    } else if (view.plugin && camera.cameraType !== view.type) {
      command(`${view.plugin}.activate`)?.callback();
    }
    if (id === 'eye') {
      // Start with the horizon in sight; straight ahead shows only black sky.
      camera.state.ftsRotateReset = false;
      camera.state.camYaw = <Radians>0;
      camera.state.camPitch = EYE_PITCH;
    }
  }

  /** Step back one level: special view, then planet, then group, then selection. */
  back(): void {
    const view = this.view;

    if (view === 'eye') {
      this.leaveView_();
    } else if (view === 'stand' || view === 'fly') {
      this.setView(this.lastSat_ >= 0 ? 'follow' : 'orbit');
    } else if (this.isAwayFromEarth) {
      this.leaveView_();
    } else if (this.selected >= 0) {
      this.setView('orbit');
    } else {
      this.showAll();
    }
  }

  private viewTarget_(): number {
    if (this.selected >= 0) {
      return this.selected;
    }

    return this.lastSat_ >= 0 ? this.lastSat_ : (this.ids_[0] ?? this.showcase_()[0] ?? -1);
  }

  /** Undo what the current view changed, so the next one starts from an ordinary Earth or satellite view. */
  private leaveView_(): void {
    this.isStandPending_ = false;
    const camera = ServiceLocator.getMainCamera();

    if (camera.cameraType === CameraType.PLANETARIUM || camera.cameraType === CameraType.FPS) {
      // Both commands are toggles, and leaving through them restores what they hid.
      command(camera.cameraType === CameraType.FPS ? 'FpsView.activate' : 'Planetarium.activate')?.callback();
    } else if (camera.cameraType === CameraType.SATELLITE_FIRST_PERSON) {
      camera.cameraType = this.frameBeforeEye_;
      camera.state.ftsRotateReset = true;
    }
    if (this.isOwnSite_) {
      this.isOwnSite_ = false;
      command('SensorListPlugin.resetSensor')?.callback();
    }
    if (this.isAwayFromEarth) {
      command(`PlanetsMenuPlugin.center.${SolarBody.Earth}`)?.callback();
    }
  }

  private deselect_(): void {
    if (this.selected >= 0) {
      SatSelection.getInstance().select(-1);
    }
    const camera = ServiceLocator.getMainCamera();

    if (camera.cameraType !== CameraType.FIXED_TO_EARTH) {
      camera.cameraType = CameraType.FIXED_TO_EARTH;
    }
  }

  private visit_(body: SolarBody, isEverything = body !== SolarBody.Earth): void {
    this.setView('orbit');
    if (isEverything) {
      this.showAll();
    }
    if (body !== SolarBody.Earth) {
      command(`PlanetsMenuPlugin.center.${body}`)?.callback();
    }
  }

  resetCamera(): void {
    const { state } = ServiceLocator.getMainCamera();

    state.isPanReset = true;
    state.isLocalRotateReset = true;
    state.ftsRotateReset = true;
  }

  // ---- Time ----

  changeSpeed(direction: number): void {
    const { propRate } = ServiceLocator.getTimeManager();
    const rate = direction > 0 ? RATES.find((r) => r > propRate) : [...RATES].reverse().find((r) => r < propRate);

    if (rate !== undefined) {
      this.setSpeed_(rate);
    }
  }

  pause(): void {
    const clock = ServiceLocator.getTimeManager();

    if (clock.isTimeChangingEnabled) {
      clock.toggleTime();
    }
  }

  live(): void {
    const clock = ServiceLocator.getTimeManager();

    if (clock.isTimeChangingEnabled && userActionGate.allowTime({ rate: 1, timeMs: Date.now() })) {
      clock.changePropRate(1);
      clock.changeStaticOffset(0);
    }
  }

  private setSpeed_(rate: number): void {
    const clock = ServiceLocator.getTimeManager();

    if (clock.isTimeChangingEnabled && userActionGate.allowTime({ rate })) {
      clock.changePropRate(rate);
    }
  }

  private skip_(ms: number): void {
    const clock = ServiceLocator.getTimeManager();
    const timeMs = clock.simulationTimeObj.getTime() + ms;

    if (clock.isTimeChangingEnabled && userActionGate.allowTime({ timeMs })) {
      clock.changeSimulationTime(timeMs);
    }
  }

  // ---- Looks ----

  private static isLayerOn_({ command: id, isOn }: (typeof LAYERS)[number]): boolean {
    return isOn?.() ?? Boolean(PluginRegistry.getPluginById(id.split('.')[0])?.isMenuButtonActive);
  }

  private setLook_(id: string): void {
    this.restoreLook_ ??= (PluginRegistry.getPluginById('EarthPresetsPlugin') as PresetsPlugin | null)?.captureLook();
    command(id)?.callback();
  }

  private resetLook_(): void {
    this.restoreLook_?.();
    this.restoreLook_ = undefined;
  }

  private setColors_(scheme: string): void {
    this.showAll();
    command(`ColorMenu.setColorScheme.${scheme}`)?.callback();
  }

  /** Put everything back for the next visitor. */
  startOver(): void {
    this.showAll();
    this.setView('orbit');
    this.deselect_();
    this.lastSat_ = -1;
    this.live();
    this.resetLook_();
    if (this.originalScheme_ && ServiceLocator.getColorSchemeManager().currentColorScheme?.id !== this.originalScheme_) {
      this.setColors_(this.originalScheme_);
    }
    for (const layer of LAYERS) {
      if (this.originalLayers_?.has(layer.command) && this.originalLayers_.get(layer.command) !== ControllerDemo.isLayerOn_(layer)) {
        command(layer.command)?.callback();
      }
    }
    this.resetCamera();
    ServiceLocator.getMainCamera().state.zoomTarget = settingsManager.initZoomLevel;
  }

  // ---- Menu content ----

  // Slot order never changes: position is what the player learns.
  categories(): DemoCategory[] {
    return [
      { id: 'cameras', label: 'Cameras', icon: videocamPng, items: this.viewItems_() },
      { id: 'satellites', label: 'Satellites', icon: satellitePng, items: this.satelliteItems_() },
      { id: 'planets', label: 'Planets', icon: planetPng, items: this.planetItems_() },
      { id: 'groups', label: 'Groups', icon: orbitPng, items: this.groupItems_() },
      { id: 'looks', label: 'Earth looks', icon: globePng, items: this.lookItems_() },
      { id: 'layers', label: 'Layers', icon: layersPng, items: this.layerItems_() },
      { id: 'colors', label: 'Colors', icon: palettePng, items: this.colorItems_() },
      { id: 'time', label: 'Time', icon: historyPng, items: this.timeItems_() },
    ];
  }

  item(id: string): DemoItem | undefined {
    return this.categories()
      .flatMap((category) => category.items)
      .find((item) => item.id === id);
  }

  private viewItems_(): DemoItem[] {
    return VIEWS.map(({ id, label, icon, plugin }) => ({
      id: `view.${id}`,
      label,
      icon,
      isActive: !this.isAwayFromEarth && this.view === id,
      reason: !plugin || isUsable(plugin) ? '' : UNAVAILABLE,
      run: () => this.setView(id),
    }));
  }

  private satelliteItems_(): DemoItem[] {
    const showcase = SATELLITES.map(({ scc, label, icon }): DemoItem => {
      const id = ControllerDemo.idOf_(scc);

      return { id: `satellite.${scc}`, label, icon, isActive: id >= 0 && id === this.selected, reason: id >= 0 ? '' : UNAVAILABLE, run: () => this.track(id) };
    });

    return [
      ...showcase,
      { id: 'satellite.surprise', label: 'Surprise me', icon: rocketLaunchPng, reason: '', run: () => this.surprise() },
      { id: 'satellite.search', label: 'Search', icon: searchPng, reason: '', run: () => this.search_() },
    ];
  }

  private planetItems_(): DemoItem[] {
    const hasPlanets = !settingsManager.isDisablePlanets;

    const isOffered = (body: SolarBody) => __PRODUCT_SCOPE__ !== 'earth-moon' || body === SolarBody.Earth || body === SolarBody.Moon;

    return PLANETS.filter(([body]) => isOffered(body)).map(([body, color]) => ({
      id: `planet.${body}`,
      label: body,
      color,
      isActive: this.body === body,
      reason: hasPlanets && command(`PlanetsMenuPlugin.center.${body}`) ? '' : UNAVAILABLE,
      run: () => this.visit_(body),
    }));
  }

  private groupItems_(): DemoItem[] {
    const commands = commandsOf('SatConstellations');

    return [
      { id: 'group.all', label: 'Everything', icon: globePng, isActive: !this.group_, reason: '', run: () => this.visit_(SolarBody.Earth, true) },
      ...GROUPS.map(({ slug, label, icon }) => ({
        id: `group.${slug}`,
        label,
        icon,
        isActive: this.group_ === label,
        reason: commands.some((entry) => entry.id === `SatConstellations.${slug}`) ? '' : UNAVAILABLE,
        run: () => this.showGroup_(slug, label),
      })),
    ];
  }

  private lookItems_(): DemoItem[] {
    const applied = (PluginRegistry.getPluginById('EarthPresetsPlugin') as PresetsPlugin | null)?.getAppliedPresetId();
    const presets = commandsOf('EarthPresetsPlugin').filter((entry) => entry.id.startsWith('EarthPresetsPlugin.preset.'));

    return [
      { id: 'look.original', label: 'Original', icon: globePng, isActive: !this.restoreLook_, reason: '', run: () => this.resetLook_() },
      ...presets.slice(0, 7).map((preset) => ({
        id: `look.${preset.id}`,
        label: preset.label,
        icon: publicPng,
        isActive: Boolean(this.restoreLook_) && preset.id === `EarthPresetsPlugin.preset.${applied}`,
        reason: '',
        run: () => this.setLook_(preset.id),
      })),
    ];
  }

  private layerItems_(): DemoItem[] {
    return LAYERS.map((layer) => ({
      id: `layer.${layer.command}`,
      label: layer.label,
      icon: layer.icon,
      isToggle: true,
      isActive: ControllerDemo.isLayerOn_(layer),
      reason: command(layer.command) ? '' : UNAVAILABLE,
      run: () => command(layer.command)?.callback(),
    }));
  }

  private colorItems_(): DemoItem[] {
    const current = ServiceLocator.getColorSchemeManager().currentColorScheme?.id;

    return COLORS.map(({ scheme, label }) => ({
      id: `color.${scheme}`,
      label,
      icon: palettePng,
      isActive: scheme === current,
      reason: command(`ColorMenu.setColorScheme.${scheme}`) ? '' : UNAVAILABLE,
      run: () => this.setColors_(scheme),
    }));
  }

  private timeItems_(): DemoItem[] {
    const { propRate, isTimeChangingEnabled } = ServiceLocator.getTimeManager();
    const reason = isTimeChangingEnabled ? '' : UNAVAILABLE;
    const speed = (rate: number, label: string, icon: string): DemoItem => ({
      id: `time.${rate}`,
      label,
      icon,
      isActive: propRate === rate,
      reason,
      run: () => this.setSpeed_(rate),
    });

    return [
      { id: 'time.live', label: 'Live', icon: playPng, reason, run: () => this.live() },
      speed(10, 'Fast', fastForwardPng),
      speed(60, 'Faster', fastForwardPng),
      speed(3600, 'Fastest', fastForwardPng),
      { id: 'time.pause', label: propRate === 0 ? 'Play' : 'Pause', icon: propRate === 0 ? playPng : pausePng, reason, run: () => this.pause() },
      speed(-60, 'Rewind', rewindPng),
      { id: 'time.back', label: 'Back 1 hour', icon: historyPng, reason, run: () => this.skip_(-HOUR_MS) },
      { id: 'time.ahead', label: 'Ahead 1 hour', icon: historyPng, reason, run: () => this.skip_(HOUR_MS) },
    ];
  }
}
