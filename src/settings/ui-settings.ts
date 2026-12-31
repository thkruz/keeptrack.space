/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import type { MenuMode } from '@app/engine/core/interfaces';
import { Milliseconds } from '@app/engine/ootk/src/main';
import { SatLabelMode } from '../engine/core/leaf-types';

/** Ids of the interface colour themes; each has a token set in public/css/design-tokens.css. */
export type UiThemeId = 'graphite' | 'light' | 'high-contrast' | 'night-vision' | 'christmas';

export const UI_THEME_IDS: readonly UiThemeId[] = ['graphite', 'light', 'high-contrast', 'night-vision', 'christmas'];

export { SatLabelMode };

/**
 * User Interface and display settings
 */
export class UiSettings {
  activeMenuMode: MenuMode = 0; // MenuMode.CATALOG

  /**
   * The version text and the links at the bottom of the drawer, for an app that is built on the engine.
   * Null shows KeepTrack's own; an empty list of links shows none.
   */
  drawerFooter: { version?: string; links?: { key: string; href: string; label: string }[] } | null = null;
  /** Own names for groups of the drawer, by group key (`mode-6`), for an app that is built on the engine. */
  drawerGroupNames: Record<string, string> | null = null;
  /** Own text of the banner while the browser is offline or the catalog is old. Null shows KeepTrack's own; an empty text shows no banner. */
  offlineBannerText: string | null = null;
  /** Ids of commands that the command list leaves out. A `*` at the end stands for any rest: `NightToggle.*`. */
  hiddenCommands: string[] = [];

  // UI Enable/Disable
  /**
   * Disable main user interface. Currently an all or nothing package.
   */
  disableUI = false;
  isMobileModeEnabled = false;
  /**
   * Flag to determine if the bottom menu is disabled. Do not enable this unless you have disabled
   * plugins that use the bottom menu.
   */
  isDisableBottomMenu = false;
  isEmbedMode = false;
  /**
   * Show the thin status bar along the bottom of the screen. The user's own choice (right-click the bar,
   * or the command palette) is saved and wins over this default.
   */
  isShowStatusBar = true;
  /** How many recent toasts the notification history keeps for the session (the status-bar bell panel). */
  notificationHistoryLimit = 50;
  /**
   * Colour theme of the interface (the globe is not themed). Saved with the user's other settings;
   * the theme-switcher plugin applies it as html[data-kt-theme].
   */
  theme: UiThemeId = 'graphite';

  // Splash Screen
  /**
   * Determines whether or not the splash screen images should be displayed.
   * The text and version number still appear.
   */
  isShowSplashScreen = true;
  /**
   * Whitelist of splash screen image filenames (without extension).
   * - `null` (default): Show all bundled images.
   * - `string[]`: Show only images whose filename matches an entry.
   * - `[]`: Show no splash screen background image.
   */
  splashScreenList: string[] | null = null;
  /** Flag to determine if loading hints are shown on splash screen*/
  isShowLoadingHints = true;
  /**
   * Copyright and license lines of a product with its own terms, on the loading screen and the error page.
   * They take the place of the built-in lines, the engine license line included. One entry per line.
   * `© <year>` always shows the current year.
   */
  legalLines: string[] | null = null;

  // Logos
  /**
   * Flag for showing logos floating over canvas. This is separate from the splash screen and nav bar logos.
   */
  isShowFloatingLogos = false;
  /**
   * Flag for showing the primary logo
   */
  isShowPrimaryLogo = true;
  /**
   * Flag for showing the secondary logo for partnerships
   */
  isShowSecondaryLogo = false;
  /**
   * URL for the small logo displayed in the nav bar next to the hamburger icon.
   * When empty string, an empty spacer div is used instead.
   */
  navBarLogoUrl = 'img/logo.png';

  // Top Menu
  /** Flag to determine if the watchlist is shown in the top menu */
  isWatchlistTopMenuNotification = true;
  isUseJdayOnTopMenu = true;
  /** When true, the jday label becomes a toggle button to switch between jday and date display */
  isJdayToggleable = true;

  // Maps
  /**
   * Initial resolution of the map width to increase performance
   */
  mapWidth = 800;
  /**
   * Initial resolution of the map height to increase performance
   */
  mapHeight = 600;
  /**
   * The last time the stereographic map was updated.
   *
   * TODO: This doesn't belong in the settings manager.
   */
  lastMapUpdateTime = 0;
  /**
   * Determines whether the last map that was loaded should be loaded again on the next session.
   */
  isLoadLastMap = true;

  // Sensor
  /**
   * Flag for loading the last sensor used by user
   */
  isLoadLastSensor = true;

  // Screenshots and Recording
  hiResWidth: number | null = null;
  hiResHeight: number | null = null;
  screenshotMode: string | null = null;
  lastBoxUpdateTime: number | null = null;
  /**
   * Global flag for determining if a screenshot is queued
   */
  queuedScreenshot = false;

  // HTML and CSS
  /** Ensures no html is injected into the page */
  isPreventDefaultHtml = false;
  isDisableCss: boolean | null = null;
  /**
   * Indicates whether the fallback css is enabled. This only loads if isDisableCss is true.
   */
  enableLimitedUI = true;

  // Hover and Overlay
  /**
   * Shows the orbit of the object when highlighted
   */
  enableHoverOrbits = true;
  /**
   * Shows an overlay with object information
   */
  enableHoverOverlay = true;
  isGroupOverlayDisabled: boolean | null = null;
  /**
   * How many draw calls to wait before updating orbit overlay if last draw time was greater than 50ms
   */
  updateHoverDelayLimitBig = 5;
  /**
   * How many draw calls to wait before updating orbit overlay if last draw time was greater than 20ms
   */
  updateHoverDelayLimitSmall = 3;
  /**
   * Determines whether or not to show the next pass time when hovering over an object.
   *
   * This is process intensive and should be disabled on low end devices
   */
  isShowNextPass = false;
  /**
   * Show the Epoch Age badge (and the one-time 14 day toast) when the simulation
   * time is far from the selected satellite's element-set epoch.
   */
  isShowEpochAge = true;
  /**
   * Display ECI coordinates on object hover
   */
  isEciOnHover = false;

  // Labels
  /**
   * Determines whether or not to show the satellite labels.
   * @deprecated Use satLabelMode instead. Kept for backward compatibility. Removed in v15
   */
  isSatLabelModeOn = true;
  /**
   * Controls satellite label rendering mode.
   * OFF = no labels, FOV_ONLY = labels for in-view watchlist sats, ALL = labels for all watchlist sats.
   */
  satLabelMode: SatLabelMode = SatLabelMode.FOV_ONLY;
  /**
   * Draw a GPU name label next to each active sensor. Default off. The embed's per-sensor `label` overrides it.
   */
  isShowSensorLabels = false;
  /**
   * Draw a GPU name label (with a shape prefix: [1] primary, (2) secondary, * watchlist) next to the selected, secondary and
   * watchlist objects. Default off.
   */
  isShowObjectLabels = false;
  /**
   * The maximum number of satellite labels to display on desktop devices.
   */
  desktopMaxLabels = 2000;
  /**
   * Maximum number of satellite labels to display on mobile devices
   */
  mobileMaxLabels = 100;
  /**
   * Minimum time between new satellite labels in milliseconds
   */
  minTimeBetweenSatLabels = <Milliseconds>100;

  // Responsive Design
  /**
   * The minimum width of the desktop view in pixels.
   */
  desktopMinimumWidth = 1300;
  /**
   * Determines whether the canvas should automatically resize when the window is resized.
   */
  isAutoResizeCanvas = true;
  /**
   * Global flag for determining if the application is resizing
   */
  isResizing = false;

  // Colorbox and Modals
  isPreventColorboxClose = false;
  isUseHigherFOVonMobile: boolean | null = null;

  // Orbit Display
  isOrbitOverlayVisible = false;
  isShowSatNameNotOrbit: boolean | null = null;
  /**
   * Determines whether the orbit should be shown through the Earth or not.
   */
  showOrbitThroughEarth = false;

  // Ads and Branding
  isShowAds = true;

  // Misc UI
  retro = false;
  /**
   * Allows canvas will steal focus on load
   */
  startWithFocus = false;
  /**
   * Indicates whether to show confidence levels when hovering over an object.
   */
  isShowConfidenceLevels: boolean = false;
  /**
   * Used for disabling the copyright text on screenshots and the map.
   */
  copyrightOveride = false;
  /**
   * Disable the optional ASCII catalog (only applies to offline mode)
   *
   * /tle/TLE.txt
   */
  isDisableAsciiCatalog = true;
  isDisableUrlBar: boolean | null = null;
  /**
   * Continuously rewrite the browser URL bar as the application state changes
   * (satellite selection, search, propagation rate, time). Off by default so the
   * URL bar stays clean and to avoid frequent history.replaceState churn; the
   * Share menu generates the shareable URL on demand instead. Enable this to
   * restore the legacy always-live URL behavior.
   */
  isUpdateUrlBarLive = false;
  /**
   * Determines whether or not to hide the propagation rate text on the GUI.
   */
  isAlwaysHidePropRate = false;
  /**
   * Disable Toasts During Time Machine
   */
  isDisableTimeMachineToasts = false;
  /**
   * Disable toast messages
   */
  isDisableToasts = false;
  isDisableSearchBox = false;
  isDisableClearLinesRmb = false;
  isShowExtendedUrlParams = false;
  /**
   * The container root element for the application
   * NOTE: This is for initializing it, but keepTrackApi.containerRoot will be used throughout
   * the application when looking for the container root element
   */
  containerRoot: HTMLDivElement;
}

export const defaultUiSettings = new UiSettings();
