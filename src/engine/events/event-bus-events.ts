/**
 * What a plugin action was about. Feeds workflow achievements that chain tools on one subject.
 * satId is the catalog index as used by selectSatData.
 */
export interface PluginActionSubject {
  satId?: number;
  secondaryId?: number;
  sensorId?: string;
  eventId?: string;
}

/**
 * Enum containing the registrable events used in the KeepTrack API.
 */
export enum EventBusEvent {
  onHelpMenuClick = 'onHelpMenuClick',
  /** Emitted with the owning plugin id when a plugin's help content is shown */
  helpMenuShown = 'helpMenuShown',
  /**
   * Run at the end of SelectSatManager.selectSat with parameters (sat: SatObject, satId: number)
   */
  selectSatData = 'selectSatData',
  /**
   * Run at the end of catalogManager.setSecondarySat with parameters (sat: SatObject, satId: number)
   */
  setSecondarySat = 'setSecondarySat',
  /**
   * Run when the engine focus ids change (FocusTarget) with parameters (primaryId: number, secondaryId: number)
   */
  focusChanged = 'focusChanged',
  /**
   * Emitted when the user chose to go to a planet or moon (search, a link), with parameters (body: SolarBody). The planets menu switches to it.
   * A click on the dot itself emits skyObjectClicked instead, so it never moves the camera.
   */
  planetSelected = 'planetSelected',
  /**
   * Emitted by SatSelection when a star, planet, moon or far spacecraft is clicked, with parameters (object: SkyObject). The camera stays put.
   */
  skyObjectClicked = 'skyObjectClicked',
  /**
   * Emitted after a click or tap on the canvas that hit no object, with parameters (point: EmptySkyClick).
   */
  emptySkyClicked = 'emptySkyClicked',
  /**
   * Emitted by SatSelection when selecting a satellite or missile centres the view on Earth, with parameters (wasOffEarth: boolean).
   * The planets menu drops heliocentric orbits (when wasOffEarth) and planet dot sizes.
   */
  earthCenteredForSelection = 'earthCenteredForSelection',
  /**
   * Emitted by EarthPresets after a preset wrote the night and political-map settings (no parameters).
   * The Night and Political Map toggles bring their icons in step with the settings.
   */
  earthLookApplied = 'earthLookApplied',
  /**
   * Emitted by SatSelection once when a selected object is deselected (no parameters). The sat info box hides.
   */
  selectionCleared = 'selectionCleared',
  onKeepTrackReady = 'onKeepTrackReady',
  updateSelectBox = 'updateSelectBox',
  onCruncherReady = 'onCruncherReady',
  onCruncherMessage = 'onCruncherMessage',
  uiManagerInit = 'uiManagerInit',
  uiManagerOnReady = 'uiManagerOnReady',
  bottomMenuClick = 'bottomMenuClick',
  hideSideMenus = 'hideSideMenus',
  orbitManagerInit = 'orbitManagerInit',
  /**
   * Emitted when the orbit cruncher's path for one object reaches the GPU. Args: satId, the
   * anchor-relative points (x, y, z, alpha), the float64 anchor, the Julian date of sample 0 and
   * the minutes between samples (TLE satellites only, else undefined), and whether the points are
   * Earth-fixed. The points array is reused by the next response; copy what you keep.
   */
  orbitPathUpdated = 'orbitPathUpdated',
  drawManagerLoadScene = 'drawManagerLoadScene',
  drawOptionalScenery = 'drawOptionalScenery',
  /**
   * Emitted after the atmosphere and clouds, while drawing still goes to the scenery target. Use for solid models near
   * the camera that the haze of the Earth must not cover.
   */
  drawSceneryModels = 'drawSceneryModels',
  /**
   * Emitted after renderOpaque() completes. Use for transparent overlays that must draw on top of the Earth surface.
   */
  drawOverlay = 'drawOverlay',
  updateLoop = 'updateLoop',
  /**
   * Run as the default case in the rmbMenuActions event with parameters (targetId: string, clickedSat: number)
   */
  rmbMenuActions = 'rmbMenuActions',
  /**
   * Runs during inputManager.init immediately before adding the clear lines and clear screen buttons
   */
  rightBtnMenuAdd = 'rightBtnMenuAdd',
  updateDateTime = 'updateDateTime',
  propRateChanged = 'propRateChanged',
  uiManagerFinal = 'uiManagerFinal',
  resetSensor = 'resetSensor',
  /**
   * Run in the setSensor method of SensorManager instance with parameters (sensor: DetailedSensor | string, staticId: number)
   */
  setSensor = 'setSensor',
  /** A sensor was added next to the one in use, or one of several was removed. The other changes raise setSensor or resetSensor. */
  activeSensorsChanged = 'activeSensorsChanged',
  resize = 'resize',
  altCanvasResize = 'altCanvasResize',
  endOfDraw = 'endOfDraw',
  /**
   * Emitted when a multi-frame offscreen capture begins (renderer.isCapturing is true).
   * Systems that mutate camera, time, or position buffers should stand down until captureEnd.
   */
  captureStart = 'captureStart',
  /**
   * Emitted after a multi-frame offscreen capture finishes and renderer state is restored
   * (renderer.isCapturing is false again).
   */
  captureEnd = 'captureEnd',
  /**
   * Run in the updateWatchlist method of CatalogManager instance with parameters (watchlist: number[])
   */
  onWatchlistUpdated = 'onWatchlistUpdated',
  onWatchlistAdd = 'onWatchlistAdd',
  onWatchlistRemove = 'onWatchlistRemove',
  /**
   * Run in the staticOffset setter of TimeManager instance with parameters (staticOffset: number)
   */
  staticOffsetChange = 'staticOffsetChange',
  /**
   * Runs when a line is added to the line manager
   */
  onLineAdded = 'onLineAdded',
  /**
   * Runs when a sensor dot is selected but not when a sensor is selected from the sensor menu
   */
  sensorDotSelected = 'sensorDotSelected',
  canvasMouseDown = 'canvasMouseDown',
  touchStart = 'touchStart',
  ConeMeshUpdate = 'ConeMeshUpdate',
  FrustumMeshUpdate = 'FrustumMeshUpdate',
  bottomMenuModeChange = 'bottomMenuModeChange',
  saveSettings = 'saveSettings',
  /**
   * Emitted after an account sync applied cloud-newer values to local
   * persistence. Payload: the StorageKeys whose local value changed. Plugins
   * that hold live copies of synced state re-read those keys.
   */
  remoteSettingsApplied = 'remoteSettingsApplied',
  /**
   * Emitted when filter menu toggles change. ColorSchemeManager listens to
   * forward the updated filter state to the color worker.
   */
  filterChanged = 'filterChanged',
  loadSettings = 'loadSettings',
  update = 'update',
  parseGetVariables = 'parseGetVariables',
  rightBtnMenuOpen = 'rightBtnMenuOpen',
  searchUpdated = 'searchUpdated',
  layerUpdated = 'legendUpdated',
  satInfoBoxAddListeners = 'satInfoBoxAddListeners',
  satInfoBoxInit = 'satInfoBoxInit',
  satInfoBoxFinal = 'satInfoBoxFinal',
  /**
   * Emitted from SatInfoBox.show() after the panel has been switched to display: block.
   * Listeners can rely on the container having a non-zero clientWidth on the next frame.
   */
  satInfoBoxShown = 'satInfoBoxShown',
  error = 'error',
  userAccountChange = 'userAccountChange',
  userLogin = 'userSignedIn',
  userLogout = 'userLogout',
  KeyUp = 'inputEvent:keyup',
  KeyDown = 'inputEvent:keydown',
  KeyPress = 'inputEvent:keypress',
  SceneReady = 'SceneReady',
  highPerformanceRender = 'highPerformanceRender',
  onLinesCleared = 'onLinesCleared',
  selectedDateChange = 'selectedDateChange',
  calculateSimulationTime = 'calculateSimulationTime',
  soundMuteChanged = 'audio:muteChanged',
  /**
   * Emitted before default 3D background rendering. Subscribers render custom backgrounds
   * (e.g. 2D flat map). Return true from the handler to skip default 3D background.
   */
  renderCustomBackground = 'renderCustomBackground',
  /**
   * Methods-pattern event. Return true to skip Earth mesh rendering in renderOpaque.
   */
  shouldSkipEarthDraw = 'shouldSkipEarthDraw',
  /**
   * Methods-pattern event. Return true to skip 3D satellite model rendering.
   */
  shouldSkipSatelliteModels = 'shouldSkipSatelliteModels',
  /**
   * Methods-pattern event. Return true to skip transparent object rendering (search box, covariance ellipsoids).
   */
  shouldSkipTransparentObjects = 'shouldSkipTransparentObjects',
  /**
   * Emitted during screenshot compositing. Subscribers draw overlays onto the 2D canvas context.
   * Parameters: (ctx: CanvasRenderingContext2D, width: number, height: number)
   */
  screenshotComposite = 'screenshotComposite',
  /**
   * Methods-pattern event. Return true to crop screenshot to a 1:1 square.
   */
  screenshotShouldCropSquare = 'screenshotShouldCropSquare',
  /**
   * Emitted after a catalog has been reloaded via drag-and-drop or programmatic swap.
   * Plugins should use this to clear stale caches and refresh UI.
   */
  catalogReloaded = 'catalogReloaded',
  /**
   * Emitted once, trailing-debounced, after the position cruncher has marked objects inactive because their
   * TLE cannot be propagated (a catalog swap marks them over the next few seconds, one message each).
   * Views that count active objects use it to recount.
   */
  satellitesDeactivated = 'satellitesDeactivated',
  /**
   * Emitted from CatalogLoader.parse(...) after time sync and before
   * filterTLEDatabase. Pro plugins (e.g. StarsPlugin) use this hook to inject
   * static catalog objects before the TLE filter pass runs.
   *
   * Dispatched via emitAsync — listeners may be async and are awaited (fail-fast:
   * the first rejection rejects emitAsync, but every listener is still scheduled).
   *
   * Idempotency contract: parse(...) can be invoked multiple times in a single
   * session (e.g. drag-and-drop catalog swap), so listeners MUST be idempotent
   * across reloads. If a listener appends to CatalogManager.staticSet, it must
   * first strip its own prior entries — otherwise duplicates accumulate. See
   * StarsPlugin for the canonical pattern.
   */
  beforeFilterTLEDatabase = 'beforeFilterTLEDatabase',
  /**
   * Emitted when browser internet connectivity changes.
   * Parameters: (isOnline: boolean)
   */
  connectivityChange = 'connectivityChange',
  /**
   * Emitted when the login gate state changes (user logs in/out or token rotates).
   * Parameters: (isAuthenticated: boolean)
   */
  loginGateStateChange = 'loginGateStateChange',
  /**
   * Emitted when the active color scheme changes via setColorScheme().
   * Parameters: (scheme: ColorScheme)
   */
  colorSchemeChanged = 'colorSchemeChanged',
  /** Engine asks the app to refresh the URL bar. Payload: isMaxData. The app's UrlManager listens. */
  urlUpdateRequested = 'urlUpdateRequested',
  /**
   * Emitted when scenario start/end time bounds change via updateScenario().
   * Parameters: (scenario: ScenarioData)
   */
  scenarioBoundsChanged = 'scenarioBoundsChanged',
  /**
   * Emitted after any successful updateScenario() call (name, description, or time changes).
   * Parameters: (scenario: ScenarioData)
   */
  scenarioUpdated = 'scenarioUpdated',
  /**
   * Emitted when the camera type changes via changeCameraType().
   * Parameters: (cameraTypeName: string)
   */
  cameraTypeChanged = 'cameraTypeChanged',
  /**
   * Emitted when the multi-view viewport layout changes (single, split, PIP).
   * Parameters: (layout: ViewportLayout)
   */
  viewportLayoutChanged = 'viewportLayoutChanged',
  /**
   * Emitted when the color worker has new color/pickable buffers ready.
   * ColorSchemeManager consumes the data and uploads to GPU.
   */
  onColorBufferReady = 'onColorBufferReady',
  /**
   * Emitted when the FOV prediction worker has new results ready.
   * FovFadePlugin consumes the data and updates the alpha overlay.
   */
  onFovPredictionReady = 'onFovPredictionReady',
  /**
   * Emitted by StaticImages.load on each state transition (loading, retrying, loaded, failed).
   * Parameters: (status: TextureStatus)
   */
  textureStatusChanged = 'textureStatusChanged',
  /**
   * Emitted when a plugin's settings contributions change (e.g., a control's
   * isAvailable predicate flips, or a contribution is added/removed at runtime).
   * SettingsMenuPlugin re-collects ISettingsContributor.getSettingsContribution()
   * from every plugin in response. Most plugins never need to emit this — controls
   * are collected automatically the first time the settings menu opens.
   */
  settingsMenuRefresh = 'settingsMenuRefresh',
  /**
   * Emitted when the loading/splash screen has actually been dismissed and the
   * globe is visible (start button clicked or auto-start). Unlike onKeepTrackReady,
   * this is the reliable "the user can see the app" signal.
   */
  splashScreenHidden = 'splashScreenHidden',
  /**
   * Emitted by the engine as a boot step starts, with a {@link LoadingStatus} key. The app's splash
   * screen shows the matching text; with no listener nothing happens.
   */
  loadingStatus = 'loadingStatus',
  /**
   * Emitted by the color scheme manager whenever the active scheme id changes (including the first
   * one at boot), with the scheme id. The app's layers legend follows it.
   */
  colorSchemeLayerChange = 'colorSchemeLayerChange',
  /**
   * Emitted when a plugin keyboard shortcut fires (after any login gate approves).
   * Parameters: (pluginId: string, key: string)
   */
  keyboardShortcutUsed = 'keyboardShortcutUsed',
  /**
   * Emitted when a plugin's auto-wired side-menu form is submitted — the "user
   * actually ran the tool" signal, as opposed to merely opening the menu.
   * Parameters: (pluginId: string)
   */
  pluginFormSubmitted = 'pluginFormSubmitted',
  /**
   * Emitted when a user completes a plugin's main action outside the auto-wired
   * form (custom submit handlers, toggles without a bottom icon, exports, runs).
   * Feeds per-plugin achievements and usage telemetry. Emit once per action.
   * Parameters: (pluginId: string, subject?: PluginActionSubject)
   */
  pluginActionUsed = 'pluginActionUsed',
  /**
   * Emitted when a command palette command executes (excluding palette-internal
   * navigation like "Browse all commands").
   * Parameters: (commandId: string)
   */
  commandPaletteAction = 'commandPaletteAction',
  /**
   * Emitted each time the performance downgrade cascade disables one visual feature.
   * Parameters: (disabledFeature: string)
   */
  performanceDowngrade = 'performanceDowngrade',
  /**
   * Emitted when the user selects a celestial body to focus (planets menu row,
   * keyboard shortcut, or deep-space probe focus).
   * Parameters: (bodyName: string)
   */
  celestialBodySelected = 'celestialBodySelected',
  /**
   * Emitted when the UI language is changed at runtime.
   * Parameters: (language: string)
   */
  languageChanged = 'languageChanged',
  /**
   * Emitted when the user shares the app state from the Share menu.
   * Parameters: (method: string) — 'copy' or 'native'
   */
  shareAction = 'shareAction',
  /**
   * Emitted when the user changes a settings-menu control (immediate-apply).
   * Parameters: (controlId: string) — the DOM id without the 'setting-' prefix
   */
  settingsChanged = 'settingsChanged',
  /**
   * Emitted when a plugin changed settings through a Plugin API settings command.
   * Parameters: (group: string, keys: string[]) - the command group and the keys whose value changed
   */
  settingsUpdated = 'settingsUpdated',
  /**
   * Emitted when a camera mode registered through the Plugin API becomes active on the main camera.
   * Parameters: (modeName: string, cameraType: CameraType)
   */
  cameraModeActivated = 'cameraModeActivated',
  /**
   * Emitted when a camera mode registered through the Plugin API stops being active on the main camera.
   * Parameters: (modeName: string, cameraType: CameraType)
   */
  cameraModeDeactivated = 'cameraModeDeactivated',
}
