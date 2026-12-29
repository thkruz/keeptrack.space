import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import {
  AtmosphereSettings,
  EarthCloudTextureQuality,
  EarthDayTextureQuality,
  EarthNightTextureQuality,
  EarthTextureStyle,
} from '@app/engine/rendering/draw-manager/earth-quality-enums';
import { startHighResEarth } from '@app/engine/rendering/graphics-startup';
import { currentKeepTrack } from '@app/keeptrack-instance';
import { isMobileDevice } from '@app/settings/mobile-device';
import { Kilometers, Radians } from '@ootk/src/main';
import { errorManagerInstance } from '../../engine/utils/errorManager';
import { getEl, hideEl } from '../../engine/utils/get-el';
import { MobileZoomButtons } from './mobile-zoom-buttons';

export class MobileManager {
  static readonly MOBILE_ORBIT_LIMIT = 1500;

  /** Plugins that keep their configured state on phones; every other plugin is switched off. */
  static readonly MOBILE_PLUGINS: readonly (keyof typeof settingsManager.plugins)[] = [
    'SoundToggle',
    'SelectSatManager',
    'SatInfoBoxCore',
    'SatInfoBoxObject',
    'SatInfoBoxOrbital',
    'SatInfoBoxMission',
    'SatInfoBoxLinks',
    'TopMenu',
    'DateTimeManager',
    'ScenarioManagementPlugin',
    'TimeSlider',
    'CountriesMenu',
    'FilterMenuPlugin',
    'Reentries',
    'OperationsOverviewPlugin',
    'TimeMachine',
    'NaturalEventsPlugin',
    'SeismicActivityPlugin',
    'DeepSpaceMissionsPlugin',
    'NightToggle',
    'GraticuleToggle',
    'CloudsToggle',
    'TheSpaceDevLaunchCalendarPlugin',
    // Added for phones 2026-10-30: list and share menus that fit a narrow screen.
    'ShareMenuPlugin',
    'SatConstellations',
    'WatchlistPlugin',
    'KtocNoticesPlugin',
    'ColorMenu',
    'Screenshot',
    'FindSatPlugin',
    'SatellitePhotos',
    // Added for phones 2026-11-12 (issues #153, #157): sign-in row, sensors group, command palette button.
    'UserAccountPlugin',
    'CommandPalettePlugin',
    'SensorListPlugin',
    'SensorInfoPlugin',
    'CustomSensorPlugin',
    'LookAnglesPlugin',
    'BestPassPlugin',
    // Added 2026-11-13 (#191): info circles and icon-only buttons need TooltipsPlugin, which supports tap on touch.
    'TooltipsPlugin',
    // Added 2026-11-13 (Z21, #206): Settings menu reachable from the phone drawer.
    'SettingsMenuPlugin',
    // Added 2026-11-14 (#303): curated Pro set. In: ObservabilityPlanner (single-column form plus a results table that
    // scrolls inside its own box) and SatInfoBoxDoppler (an info-box section, no side menu of its own). Out: the wide
    // multi-pane analysis menus (Coverage, Link Budget, Multi-view, Polar/Flat map), which need a desktop pointer or width.
    'ObservabilityPlanner',
    'SatInfoBoxDoppler',
    // Added 2026-11-13 (#157): the access timeline strip has no other entry point; phone CSS gives it 44 px targets.
    'AccessTimelinePlugin',
    // Added 2026-11-14 (#367): the clock label opens the rewind/play/forward popover; the plugin must exist on phones.
    'VcrPlugin',
    // Added 2026-11-14 (#383): without it the welcome tour never starts on phones (plugin config was forced to false).
    'OnboardingPlugin',
    // Added 2026-11-15 (#539): Reset to Start sits in the clock popover; long-press opens Reset / Set / Clear.
    'ResetToStart',
    // Added 2026-11-15 (#1463): a ranked list that fits a narrow screen (44 px rows, no horizontal scroll at 320 px).
    'MostTracked',
    // The tracker hides its own entry outside December.
    'SantaTrackerPlugin',
    // Added 2026-11-16 (#1468): built for phones first (casual users, 44 px rows, location from the phone).
    'VisibleTonight',
  ];

  /**
   * The streamed Earth tiles, and the plugin that streams the cloud tiles. Phones try them first; they stay off after
   * they broke in this browser tab, and the low resolution maps show in their place (see startHighResEarth).
   */
  static readonly HIGH_RES_EARTH_PLUGINS: readonly (keyof typeof settingsManager.plugins)[] = ['TiledEarth', 'EarthAtmosphere'];

  private static applyMobileCoreSettings_() {
    settingsManager.isMobileModeEnabled = true;
    settingsManager.disableWindowTouchMove = false;
    settingsManager.isShowLoadingHints = false;
    settingsManager.isDisableBottomMenu = false;
    settingsManager.maxOrbitsDisplayed = MobileManager.MOBILE_ORBIT_LIMIT;
    settingsManager.enableHoverOverlay = false;
    settingsManager.cameraMovementSpeed = settingsManager.touchCameraMovementSpeed;
    settingsManager.cameraMovementSpeedMin = settingsManager.touchCameraMovementSpeed;
    settingsManager.zoomSpeed = 0.025;

    if (settingsManager.isUseHigherFOVonMobile) {
      settingsManager.fieldOfView = settingsManager.fieldOfViewMax as Radians;
    } else {
      settingsManager.fieldOfView = 0.6 as Radians;
    }
    settingsManager.maxLabels = settingsManager.mobileMaxLabels;
  }

  private static disableDesktopPlugins_() {
    // Mobile mode has a lot of desktop-only plugins that are not optimized for mobile and would cause performance issues, so we disable them by default.
    // However, we allow users to re-enable any plugins they want in the settings.
    const cachePlugins = { ...settingsManager.plugins };

    // Disable desktop only plugins
    Object.keys(settingsManager.plugins).forEach((key) => {
      settingsManager.plugins[key] = false;
    });
    // The direct Santa flight uses the theme switcher even without the desktop status bar.
    if (cachePlugins.SantaTrackerPlugin && new URLSearchParams(window.location.search).get('santa') === 'follow') {
      settingsManager.plugins.ThemeSwitcher = cachePlugins.ThemeSwitcher;
    }
    const kept = startHighResEarth() ? [...MobileManager.MOBILE_PLUGINS, ...MobileManager.HIGH_RES_EARTH_PLUGINS] : MobileManager.MOBILE_PLUGINS;

    for (const key of kept) {
      (settingsManager.plugins as Record<string, unknown>)[key] = cachePlugins[key];
    }
  }

  private static applyMobileLogoSettings_() {
    // Get the size of keeptrack-root
    const keeptrackRoot = getEl('keeptrack-root');

    if ((keeptrackRoot?.clientWidth ?? 601) < 600) {
      settingsManager.isShowPrimaryLogo = false;
      settingsManager.isShowSecondaryLogo = false;
    }
  }

  private static applyMobileOverrides_() {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const constrained = memory !== undefined && memory <= 2;

    Object.assign(settingsManager, {
      isEnableJscCatalog: true,
      noMeshManager: false,
      isShowSplashScreen: true,
      // isDisableSelectSat: true,
      isDisableKeyboard: true,
      isShowLoadingHints: false,
      isBlockPersistence: true,
      isDisableBottomMenu: false,
      isDrawSun: true,
      isDrawMilkyWay: true,
      isDisableGodrays: true,
      godraysSamples: -1,
      isDisableMoon: false,
      // Earth, its shells and picking all share these subdivisions. Keep the
      // canvas at its configured resolution and respect smaller custom meshes.
      earthNumLatSegs: Math.min(settingsManager.earthNumLatSegs, constrained ? 80 : 96),
      earthNumLonSegs: Math.min(settingsManager.earthNumLonSegs, constrained ? 48 : 64),
      earthDayTextureQuality: EarthDayTextureQuality.HIGH,
      earthNightTextureQuality: EarthNightTextureQuality.HIGH,
      isDrawNightAsDay: false,
      // earthSpecTextureQuality: '1k',
      isDrawSpecMap: false,
      // earthBumpTextureQuality: '1k',
      isDrawBumpMap: false,
      // earthCloudTextureQuality: '1k',
      isDrawCloudsMap: true,
      earthCloudTextureQuality: EarthCloudTextureQuality.HIGH,
      // earthPoliticalTextureQuality: '1k',
      isDrawPoliticalMap: false,
      earthTextureStyle: EarthTextureStyle.BLUE_MARBLE,
      isDrawAtmosphere: AtmosphereSettings.ON,
      isDisableSkybox: false,
      isDisableSearchBox: false,
      isDrawCovarianceEllipsoid: false,
      isDisableAsyncReadPixels: true,
      pickingDotSize: '32.0',
      isDisableStars: true,
      isDisableControlSites: true,
      isDisableSensors: true,
      isDisableLaunchSites: true,
    });

    Object.assign(settingsManager.satShader, {
      minSize: 8,
      maxAllowedSize: 45,
      maxSize: 70,
    });
  }

  private static applyMobileListenersAndLimits_() {
    EventBus.getInstance().on(EventBusEvent.selectSatData, () => {
      ServiceLocator.getUiManager().searchManager.closeSearch();
      hideEl('actions-section');
    });

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      MobileZoomButtons.init();
      // Chrome can shrink and pan the visual viewport for the keyboard without resizing the layout viewport.
      MobileManager.syncViewport_();
      window.visualViewport?.addEventListener('resize', MobileManager.syncViewport_);
      window.visualViewport?.addEventListener('scroll', MobileManager.syncViewport_);
    });

    settingsManager.maxAnalystSats = 1;
    settingsManager.maxFieldOfViewMarkers = 1;
    settingsManager.maxMissiles = 1;
    settingsManager.minDistanceFromSatellite = <Kilometers>25;
    settingsManager.isLoadLastSensor = false;
  }

  private static syncViewport_(): void {
    const viewport = window.visualViewport;

    if (viewport) {
      // A landscape keyboard can leave just 170px for the header and the active panel.
      document.body.classList.toggle('kt-short-viewport', viewport.height < 240);
      document.body.style.setProperty('--mobile-visible-top', `${viewport.offsetTop}px`);
      document.body.style.setProperty('--mobile-visible-bottom', `${viewport.offsetTop + viewport.height}px`);
    }
  }

  private static applyDesktopSettings_() {
    if (typeof settingsManager.enableHoverOverlay === 'undefined') {
      settingsManager.enableHoverOverlay = true;
    }

    settingsManager.isDisableGodrays = false;
    settingsManager.isDisableSkybox = false;
    settingsManager.isDisablePlanets = false;

    settingsManager.isMobileModeEnabled = false;
    settingsManager.cameraMovementSpeed = 0.003;
    settingsManager.cameraMovementSpeedMin = 0.005;
    if (settingsManager.isUseHigherFOVonMobile) {
      settingsManager.fieldOfView = settingsManager.fieldOfViewMax;
    } else {
      settingsManager.fieldOfView = 0.6 as Radians;
    }
    settingsManager.maxLabels = settingsManager.desktopMaxLabels;
  }

  static checkMobileMode() {
    try {
      // Don't become mobile after initialization
      if (!currentKeepTrack?.isInitialized) {
        if (MobileManager.checkIfMobileDevice()) {
          MobileManager.applyMobileCoreSettings_();
          MobileManager.disableDesktopPlugins_();

          settingsManager.defaultColorScheme = 'ObjectTypeColorScheme';
          settingsManager.isDisablePlanets = true;

          MobileManager.applyMobileLogoSettings_();

          MobileManager.applyMobileOverrides_();

          MobileManager.applyMobileListenersAndLimits_();
        } else {
          MobileManager.applyDesktopSettings_();
        }
      } else {
        errorManagerInstance.debug('MobileManager.checkMobileMode() called after initialization!');
      }
    } catch (e) {
      errorManagerInstance.log(e);
    }
  }

  static checkIfMobileDevice() {
    return isMobileDevice();
  }
}

export const mobileManager = new MobileManager();
