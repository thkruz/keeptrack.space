import { focusDeepSpaceSatellite } from '@app/app/ui/deep-space-focus';
import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { FeatureProviders } from '@app/engine/core/feature-providers';
import { FocusTarget } from '@app/engine/core/focus-target';
import { SolarBody, ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DeepSpaceDesignatorEntry, DeepSpaceDesignators } from '@app/engine/data/deep-space-designators';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { KeyboardComponent } from '@app/engine/plugins/components/keyboard/keyboard-component';
import { AtmosphereSettings, EarthTextureStyle } from '@app/engine/rendering/draw-manager/earth-quality-enums';
import { GodraySamples, parseGodraySamplesParam } from '@app/engine/rendering/draw-manager/godray-samples';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { waitForCruncher } from '@app/engine/utils/waitForCruncher';
import { SettingsManager, settingsManager } from '@app/settings/settings';
import { CatalogSource, DEG2RAD, Degrees, RAD2DEG, Radians, Satellite } from '@ootk/src/main';

/*
 * Restore ordering rule: when a link carries both `search=` and `sat=`/`intldes=`, the search
 * runs first (deferred behind the position cruncher) and the selection is re-applied after it
 * completes. doSearch hides the info box, so selecting first left the object selected with the
 * info box closed. Single-parameter links behave as before.
 */
/** The parts of `window.location` that UrlManager reads. */
export interface UrlLocationSource {
  readonly search: string;
  readonly hash: string;
  readonly href: string;
}

/** The part of `window.history` that UrlManager writes through. */
export interface UrlHistorySink {
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

export abstract class UrlManager {
  private static locationSource_: UrlLocationSource | null = null;
  private static historySink_: UrlHistorySink | null = null;

  /**
   * Overrides where UrlManager reads the page URL from. Tests inject a fake so they do not touch
   * the global; pass null to go back to `window.location`.
   */
  static setLocationSource(source: UrlLocationSource | null): void {
    UrlManager.locationSource_ = source;
  }

  /** Overrides where UrlManager writes the URL bar. Pass null to go back to `window.history`. */
  static setHistorySink(sink: UrlHistorySink | null): void {
    UrlManager.historySink_ = sink;
  }

  private static getHistory_(): UrlHistorySink {
    return UrlManager.historySink_ ?? window.history;
  }

  private static getLocation_(): UrlLocationSource {
    return UrlManager.locationSource_ ?? window.location;
  }

  private static selectedSat_: Satellite | null = null;
  private static searchString_: string = '';
  private static propRate_: number;
  private static readonly MAX_URL_LENGTH_ = 2000;
  private static readonly colorSchemeDefinitions_ = {
    type: 'ObjectTypeColorScheme',
    celestrak: 'ObjectTypeColorScheme',
    country: 'CountryColorScheme',
    rcs: 'RcsColorScheme',
    mission: 'MissionColorScheme',
    confidence: 'ConfidenceColorScheme',
    orbitalplane: 'OrbitalPlaneDensityColorScheme',
    spatial: 'SpatialDensityColorScheme',
    sunlight: 'SunlightColorScheme',
    gpage: 'GpAgeColorScheme',
    source: 'SourceColorScheme',
    velocity: 'VelocityColorScheme',
    starlink: 'StarlinkColorScheme',
    smallsat: 'SmallSatColorScheme',
  };
  static lastUpdateTime_: number;

  private static readonly shareParamProviders_: Array<() => string | null> = [];

  /**
   * Lets a plugin add one `key=value` slice (already URL-safe) to the share URL, for example the Best Passes search.
   * The provider returns null when it has nothing to share. Registering the same function twice is a no-op.
   */
  static registerShareParamProvider(provider: () => string | null): Disposable {
    if (!UrlManager.shareParamProviders_.includes(provider)) {
      UrlManager.shareParamProviders_.push(provider);
    }

    return toDisposable(() => {
      const index = UrlManager.shareParamProviders_.indexOf(provider);

      if (index >= 0) {
        UrlManager.shareParamProviders_.splice(index, 1);
      }
    });
  }

  static {
    EventBus.getInstance().on(EventBusEvent.selectSatData, (sat) => {
      if (sat instanceof Satellite) {
        this.selectedSat_ = sat;
      } else {
        this.selectedSat_ = null;
      }
      this.updateURL();
    });

    EventBus.getInstance().on(EventBusEvent.propRateChanged, (propRate: number) => {
      this.propRate_ = propRate;
      this.updateURL();
    });

    EventBus.getInstance().on(EventBusEvent.searchUpdated, (searchString: string) => {
      this.searchString_ = searchString;
      this.updateURL();
    });

    EventBus.getInstance().on(EventBusEvent.urlUpdateRequested, (isMaxData: boolean) => {
      this.updateURL(isMaxData);
    });

    EventBus.getInstance().on(EventBusEvent.updateDateTime, () => {
      this.updateURL();
    });

    new KeyboardComponent('UrlManager', [
      {
        key: 'U',
        // Force-write the full state to the URL bar even when live updates are disabled.
        description: t7e('keyboard.descriptions.updateUrl' as Parameters<typeof t7e>[0]),
        callback: () => this.updateURL(true, true),
      },
    ]).init();
  }

  static getParams(): string[] {
    const loc = UrlManager.getLocation_();
    let queryStr = loc.search.substring(1);

    // if queryStr includes '#' it will break params, so we need to remove it and retry
    const hashIndex = loc.hash?.indexOf('#') ?? -1;

    if (hashIndex !== -1) {
      // The query string after the hash, if there is one. A bare hash (`#error=...`) keeps the address's own.
      queryStr = loc.hash.split('#')[1].split('?')[1] ?? queryStr;
    }

    // The settingsManagerOverride value is JSON, so its double quotes are part of the value, not quote
    // delimiters. Take it out before the quote-aware encoding below, which would drop every %22, and put it
    // back untouched (a browser encodes the JSON's quotes as %22 and Settings decodes the value).
    const overrideMatch = /(?:^|&)(settingsManagerOverride=[^&]*)/u.exec(queryStr);

    if (overrideMatch) {
      queryStr = queryStr.replace(overrideMatch[0], '').replace(/^&/u, '');
    }

    // Normalize "smart"/curly quotes (U+2018/U+2019/U+201C/U+201D) to a straight
    // double quote. Browsers and rich-text editors often substitute these when a
    // user pastes a quoted URL, and a mismatched pair (e.g. a curly opening quote
    // with a straight closing quote) breaks the quote-aware encoding below.
    queryStr = queryStr.replace(/%E2%80%9[89CD]/giu, '%22');

    // URI Encode all %22 to ensure url is not broken
    const params = queryStr
      .split('%22')
      .map((item, index) => {
        if (index % 2 === 0) {
          return item;
        }

        return encodeURIComponent(item);
      })
      .join('')
      .split('&')
      .filter((param) => !overrideMatch || param !== '');

    if (overrideMatch) {
      params.push(overrideMatch[1]);
    }

    return params;
  }

  static getKeyValuePairs(): Record<string, string> {
    const params = this.getParams();
    const keyValuePairs: Record<string, string> = {};

    params.forEach((param) => {
      // Split on the FIRST '=' only — values can legitimately contain '=' (e.g. an
      // external URL with its own query string), so param.split('=')[1] would drop
      // everything after the second '='.
      const eqIndex = param.indexOf('=');

      if (eqIndex === -1) {
        return;
      }

      const key = param.slice(0, eqIndex);
      const val = param.slice(eqIndex + 1);

      if (key && val) {
        keyValuePairs[key] = decodeURIComponent(val.replace(/\+/gu, ' '));
      }
    });

    return keyValuePairs;
  }

  static parseGetVariables(settingsManager: SettingsManager): boolean {
    let isUsingParsedVariables = false;
    const kv = this.getKeyValuePairs();

    if (Object.keys(kv).length === 0) {
      return false;
    }

    // Then Do Other Stuff
    Object.keys(kv).forEach((key) => {
      // Handle things that happen before loading (remember other components might not be ready yet)
      if (this.applyPreLoadParam_(key, kv, settingsManager)) {
        isUsingParsedVariables = true;
      }

      EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
        this.applyReadyParam_(key, kv);
      });
    });

    return isUsingParsedVariables;
  }

  /**
   * Applies a parameter that must be handled before loading.
   * @returns true when the parameter marks the URL as using parsed variables, false otherwise.
   */
  private static applyPreLoadParam_(key: string, kv: Record<string, string>, settingsManager: SettingsManager): boolean {
    const flagResult = this.applyDisableFlagParam_(key, kv[key], settingsManager);

    if (flagResult !== null) {
      return flagResult;
    }

    const dataResult = this.applyDataSourceParam_(key, kv[key], settingsManager);

    if (dataResult !== null) {
      return dataResult;
    }

    return this.applyHandlerParam_(key, kv, settingsManager) === true;
  }

  /** @returns null when the key is not a disable-flag parameter, otherwise whether it marks parsed variables. */
  private static applyDisableFlagParam_(key: string, val: string, settingsManager: SettingsManager): boolean | null {
    switch (key) {
      case 'bottomMenu':
        settingsManager.isDisableBottomMenu = val.toLowerCase() === 'false';
        return true;
      case 'canvas':
        settingsManager.isDisableCanvas = val.toLowerCase() === 'false';
        return false;
      case 'planets':
        settingsManager.isDisablePlanets = val.toLowerCase() === 'false';
        return true;
      case 'vimpel':
        settingsManager.isEnableJscCatalog = val.toLowerCase() === 'true';
        return false;
      case 'sensors':
        settingsManager.isDisableSensors = val.toLowerCase() === 'false';
        return true;
      case 'launchSites':
        settingsManager.isDisableLaunchSites = val.toLowerCase() === 'false';
        return true;
      default:
        return null;
    }
  }

  /** @returns null when the key is not a data-source parameter, otherwise whether it marks parsed variables. */
  private static applyDataSourceParam_(key: string, val: string, settingsManager: SettingsManager): boolean | null {
    switch (key) {
      case 'plugins':
        this.applyPluginsParam_(val, settingsManager);
        return true;
      case 'external-only':
        settingsManager.dataSources.externalTLEsOnly = true;
        return false;
      case 'gp':
        settingsManager.dataSources.tle = decodeURIComponent(val);
        return false;
      case 'tle':
        // Decode from UTF-8
        settingsManager.dataSources.externalTLEs = decodeURIComponent(val);
        settingsManager.dataSources.isSupplementExternal = true;
        settingsManager.isMissionDataEnabled = false;
        return false;
      case 'limitSats':
        settingsManager.limitSats = val;
        return false;
      case 'ecf':
        this.applyEcfParam_(val, settingsManager);
        return false;
      default:
        return null;
    }
  }

  /** @returns null when the key is not a handler-backed parameter, otherwise whether it marks parsed variables. */
  private static applyHandlerParam_(key: string, kv: Record<string, string>, settingsManager: SettingsManager): boolean | null {
    switch (key) {
      case 'date':
        this.handleDateParam_(kv[key]);
        return false;
      case 'rate':
        this.handleRateParam_(kv[key]);
        return false;
      case 'regime':
        this.handleRegimeParam_(kv[key]);
        return false;
      case 'earth':
        this.handleEarthParam_(kv[key]);
        return true;
      case 'sun':
        this.handleSunParam_(kv[key]);
        return true;
      case 'dots':
        return this.handleDotsParam_(kv[key]);
      case 'color':
        UrlManager.assignColorScheme_(kv, settingsManager);
        return false;
      default:
        return null;
    }
  }

  private static applyPluginsParam_(val: string, settingsManager: SettingsManager): void {
    const plugins = val.split(',');

    // Disable all plugins first
    settingsManager.plugins = {};

    plugins.forEach((plugin) => {
      settingsManager.plugins[plugin] = { enabled: true };
    });
  }

  private static applyEcfParam_(val: string, settingsManager: SettingsManager): void {
    const ecfValue = parseInt(val, 10);

    if (!isNaN(ecfValue) && ecfValue >= 0 && ecfValue <= 10) {
      settingsManager.isOrbitCruncherInEcf = !!ecfValue;
      settingsManager.numberOfEcfOrbitsToDraw = ecfValue;

      EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
        ServiceLocator.getOrbitManager().setEcfOrbitCount(settingsManager.numberOfEcfOrbitsToDraw);
      });
    }
  }

  /** Parameters consumed by other handlers (lat/lon uses date, zoom uses camDistBuffer) or read elsewhere. */
  private static readonly consumedReadyParams_ = new Set([
    'bp', // Best Passes search: read by the Best Passes plugin
    'date',
    'camDistBuffer',
    'vimpel',
    'sensors',
    'launchSites',
    'tle',
    'external-only',
    'bottomMenu',
    'earth',
    // Applied before load by applyPreLoadParam_, so the ready pass has nothing left to do
    'canvas',
    'planets',
    'plugins',
    'gp',
    'limitSats',
    'ecf',
    'regime',
    'sun',
    'dots',
    'color',
    // debugFail* are read in texture-load-registry for dev-only texture failure injection
    'debugFailTexture',
    'debugFailStatus',
    'debugFailCount',
    'renderer',
    // Read by the Kruczek Space plugin itself
    'ks-site',
    'ks-day',
    'ks-stars',
  ]);

  /** Applies a parameter once KeepTrack is ready. */
  private static applyReadyParam_(key: string, kv: Record<string, string>): void {
    if (this.consumedReadyParams_.has(key)) {
      return;
    }

    if (this.applyObjectReadyParam_(key, kv) || this.applyViewReadyParam_(key, kv)) {
      return;
    }

    errorManagerInstance.info(`Unknown URL parameter: ${key}`);
  }

  /** @returns true when the key was handled. */
  private static applyObjectReadyParam_(key: string, kv: Record<string, string>): boolean {
    switch (key) {
      case 'search':
        this.handleSearchParam_(kv.search, () => this.reapplySelectionParam_(kv));
        return true;
      case 'intldes':
        if (!this.isSearchDeferred_(kv)) {
          this.handleIntldesParam_(kv[key]);
        }
        return true;
      case 'sat':
        if (!this.isSearchDeferred_(kv)) {
          this.handleSatParam_(kv[key]);
        }
        return true;
      case 'misl':
        this.handleMislParam_(kv[key]);
        return true;
      default:
        return false;
    }
  }

  /** @returns true when the key was handled. */
  private static applyViewReadyParam_(key: string, kv: Record<string, string>): boolean {
    switch (key) {
      case 'body': {
        const body = Object.values(SolarBody).find((value) => value === kv.body);

        if (body && !kv.sat && !kv.intldes) {
          EventBus.getInstance().emit(EventBusEvent.planetSelected, body);
        }

        return true;
      }
      case 'pitch':
      case 'yaw':
        this.handlePitchYawParam_(kv);
        return true;
      case 'lat':
      case 'lon':
        this.handleLatLonParam_(kv.lat, kv.lon, kv.zoom, kv.date ?? null);
        return true;
      case 'rate':
        this.handleRateParam_(kv[key]);
        return true;
      case 'zoom':
        this.handleZoomParam_(kv[key], kv.camDistBuffer ?? null);
        return true;
      default:
        return false;
    }
  }

  private static assignColorScheme_(kv: Record<string, string>, settingsManager: SettingsManager) {
    const colorParam = kv.color?.toLowerCase();

    if (colorParam && UrlManager.colorSchemeDefinitions_[colorParam]) {
      settingsManager.defaultColorScheme = UrlManager.colorSchemeDefinitions_[colorParam];
    }
  }

  /**
   * Builds a shareable URL that captures the current application state.
   *
   * This is a pure builder: it reads live state but performs no navigation and
   * ignores the live-update / disable settings (those are the writer's concern).
   * Heavy params are progressively dropped to keep the URL under MAX_URL_LENGTH_.
   *
   * The simulation time (`date=`) is NOT pinned by default: a colleague opening the
   * link should see the same objects, search and camera at their own live time rather
   * than a frozen clock. Pass `isIncludeTime` (the Share menu's "Include current time"
   * checkbox) to re-add it. Incoming `date=` params from older links still parse.
   * @param isMaxData When true, include extended/heavy params (external TLEs, etc.).
   * @param isIncludeTime When true, pin the current simulation time with `date=`.
   * @returns The full shareable URL string.
   */
  static getShareUrl(isMaxData: boolean = true, isIncludeTime: boolean = false): string {
    const timeManagerInstance = ServiceLocator.getTimeManager();
    const mainCamera = ServiceLocator.getMainCamera();

    const arr = UrlManager.getLocation_().href.split('?');
    let url = arr[0];
    const paramSlices = [] as string[];

    // Handle Time First (opt-in only, see doc comment)
    if (isIncludeTime) {
      this.pushTimeParam_(paramSlices, timeManagerInstance);
    }

    this.pushRateParam_(paramSlices, timeManagerInstance);

    const satParamValue = UrlManager.buildSatParamValue(this.selectedSat_);

    this.pushSelectionParams_(paramSlices, satParamValue);
    this.pushCameraParams_(paramSlices, mainCamera, satParamValue);

    paramSlices.push(`zoom=${mainCamera.zoomLevel().toFixed(settingsManager.centerBody === SolarBody.Earth ? 2 : 6)}`);

    this.pushTleParams_(paramSlices, isMaxData);

    if (settingsManager.isShowExtendedUrlParams) {
      this.pushExtendedParams_(paramSlices, mainCamera);
    }

    for (const provider of UrlManager.shareParamProviders_) {
      const slice = provider();

      if (slice) {
        paramSlices.push(slice);
      }
    }

    if (paramSlices.length > 0) {
      url += `?${paramSlices.join('&')}`;
    }

    // Drop heavy params progressively to stay under the URL length limit and avoid 431 errors
    if (url.length > UrlManager.MAX_URL_LENGTH_) {
      url = this.dropHeavyParams_(url, arr[0], paramSlices);
    }

    return url;
  }

  private static pushTimeParam_(paramSlices: string[], timeManagerInstance: ReturnType<typeof ServiceLocator.getTimeManager>): void {
    const epochMs = timeManagerInstance.dynamicOffsetEpoch + timeManagerInstance.staticOffset;

    if (Number.isFinite(epochMs)) {
      paramSlices.push(`date=${new Date(epochMs).toISOString()}`);
    }
  }

  private static pushRateParam_(paramSlices: string[], timeManagerInstance: ReturnType<typeof ServiceLocator.getTimeManager>): void {
    /*
     * Read the rate from the time manager: propRate_ only updates on propRateChanged, which never fires when an
     * incoming ?rate=0 pauses a clock that was already at 0 during boot, so the paused state was dropped.
     */
    const propRate = typeof timeManagerInstance?.propRate === 'number' && Number.isFinite(timeManagerInstance.propRate) ? timeManagerInstance.propRate : this.propRate_;

    if (propRate < 0.99 || propRate > 1.01) {
      paramSlices.push(`rate=${propRate}`);
    }
  }

  private static pushSelectionParams_(paramSlices: string[], satParamValue: string | null | undefined): void {
    if (satParamValue) {
      paramSlices.push(`sat=${satParamValue}`);
    } else {
      // Deep-space probes (Voyager 1, etc.) are focused via centerBody rather than
      // selection; emit their NORAD ID so the shared URL reproduces the view.
      const deepSpaceScc = DeepSpaceDesignators.sccNumForBody(settingsManager.centerBody);

      if (deepSpaceScc) {
        paramSlices.push(`sat=${deepSpaceScc}`);
      } else if (settingsManager.centerBody !== SolarBody.Earth && Object.values(SolarBody).includes(settingsManager.centerBody)) {
        paramSlices.push(`body=${encodeURIComponent(settingsManager.centerBody)}`);
      }
    }

    if (this.searchString_ !== '') {
      paramSlices.push(`search=${this.searchString_}`);
    }

    if (settingsManager.limitSats) {
      paramSlices.push(`limitSats=${settingsManager.limitSats}`);
    }

    if (settingsManager.core.regimeFilter.length > 0) {
      paramSlices.push(`regime=${settingsManager.core.regimeFilter.join(',')}`);
    }
  }

  private static isWithin_(value: number, limit: number): boolean {
    return value > -limit && value < limit;
  }

  private static pushCameraParams_(paramSlices: string[], mainCamera: ReturnType<typeof ServiceLocator.getMainCamera>, satParamValue: string | null | undefined): void {
    if (satParamValue && !(this.isWithin_(mainCamera.state.ftsPitch, 0.1) && this.isWithin_(mainCamera.state.ftsYaw, 0.1))) {
      paramSlices.push(`pitch=${(mainCamera.state.ftsPitch * RAD2DEG).toFixed(3)}`);
      paramSlices.push(`yaw=${(mainCamera.state.ftsYaw * RAD2DEG).toFixed(3)}`);
    } else if (this.isWithin_(mainCamera.state.camPitch, 0.01) && this.isWithin_(mainCamera.state.camYaw, 0.01)) {
      // If pitch and yaw are close to zero, we don't need to include them in the URL
    } else {
      paramSlices.push(`pitch=${(mainCamera.state.camPitch * RAD2DEG).toFixed(3)}`);
      paramSlices.push(`yaw=${(mainCamera.state.camYaw * RAD2DEG).toFixed(3)}`);
    }
  }

  private static pushTleParams_(paramSlices: string[], isMaxData: boolean): void {
    if (settingsManager.dataSources.externalTLEsOnly) {
      paramSlices.push(`tle=${encodeURIComponent(settingsManager.dataSources.externalTLEs)}`);
      paramSlices.push('external-only=true');
    } else if (!settingsManager.dataSources.tle.includes('keeptrack.space') && isMaxData) {
      paramSlices.push(`tle=${encodeURIComponent(settingsManager.dataSources.tle)}`);
    }
  }

  private static pushExtendedParams_(paramSlices: string[], mainCamera: ReturnType<typeof ServiceLocator.getMainCamera>): void {
    if (settingsManager.isEnableJscCatalog === false) {
      paramSlices.push('vimpel=false');
    }

    if (this.selectedSat_) {
      paramSlices.push(`camDistBuffer=${mainCamera.state.camDistBuffer}`);
    }

    if (ServiceLocator.getColorSchemeManager().currentColorScheme.id !== 'ObjectTypeColorScheme') {
      const shorthandFromDefinition = Object.keys(UrlManager.colorSchemeDefinitions_).find(
        (key) => UrlManager.colorSchemeDefinitions_[key] === ServiceLocator.getColorSchemeManager().currentColorScheme.id
      );

      paramSlices.push(`color=${shorthandFromDefinition}`);
    }

    if (settingsManager.isOrbitCruncherInEcf && settingsManager.numberOfEcfOrbitsToDraw !== 1) {
      paramSlices.push(`ecf=${settingsManager.numberOfEcfOrbitsToDraw}`);
    }

    if (settingsManager.isDisableSensors) {
      paramSlices.push('sensors=false');
    }
    if (settingsManager.isDisableLaunchSites) {
      paramSlices.push('launchSites=false');
    }

    if (settingsManager.isDisableBottomMenu) {
      paramSlices.push('bottomMenu=false');
    }
  }

  private static dropHeavyParams_(url: string, baseUrl: string, paramSlices: string[]): string {
    const heavyKeys = ['tle', 'external-only', 'search', 'limitSats', 'bp'];

    for (const dropKey of heavyKeys) {
      const idx = paramSlices.findIndex((s) => s.startsWith(`${dropKey}=`) || s.startsWith(`${dropKey}%`));

      if (idx !== -1) {
        paramSlices.splice(idx, 1);
        url = paramSlices.length > 0 ? `${baseUrl}?${paramSlices.join('&')}` : baseUrl;
        if (url.length <= UrlManager.MAX_URL_LENGTH_) {
          break;
        }
      }
    }

    return url;
  }

  /**
   * Writes the current application state to the browser URL bar.
   *
   * Live updates are opt-in (see {@link SettingsManager.isUpdateUrlBarLive}) so the
   * URL bar is not continuously rewritten on every state change. Pass `isForce` to
   * write regardless of that setting (e.g. the 'U' shortcut or the Share menu).
   * @param isMaxData When true, include extended/heavy params in the URL.
   * @param isForce When true, bypass the live-update opt-in gate.
   */
  static updateURL(isMaxData: boolean = false, isForce: boolean = false): void {
    // Live URL-bar updates are off by default — only write when forced or explicitly enabled.
    if (!isForce && !settingsManager.isUpdateUrlBarLive) {
      return;
    }

    // Throttling navigation to prevent the browser from hanging.
    if (Date.now() - this.lastUpdateTime_ < 250) {
      return;
    }
    this.lastUpdateTime_ = Date.now();

    const uiManagerInstance = ServiceLocator.getUiManager();

    if (!uiManagerInstance?.searchManager) {
      return;
    }
    if (settingsManager.isDisableUrlBar) {
      return;
    }

    let url = this.getShareUrl(isMaxData);

    // If still too long after dropping heavy params, skip the update entirely
    if (url.length > UrlManager.MAX_URL_LENGTH_) {
      return;
    }

    if (url !== UrlManager.getLocation_().href) {
      setTimeout(() => {
        // Find any # in the URL and replace it with an empty string
        url = url.replace(/#/gu, '');
        UrlManager.getHistory_().replaceState(null, '', url);
      }, 100);
    }
  }

  /**
   * Runs the URL-driven search, but only once the position cruncher has delivered
   * a synced snapshot.
   *
   * Firing the search synchronously on `onKeepTrackReady` loses a race: the dots
   * position/color pipeline is not warm yet, so `doSearch` fills the search box and
   * builds the result group, but the group-color highlight silently no-ops against a
   * cruncher that has not sent its first frame. The user sees a filled search box with
   * nothing selected, and only a manual retype (which re-runs the search after the
   * pipeline is live) fixes it. Waiting for the cruncher makes the on-load search
   * behave like a manual one. Mirrors ColorSchemeManager.calcColorBufsNextCruncher().
   */
  private static handleSearchParam_(searchString: string, onDone?: () => void) {
    if (settingsManager.disableUI) {
      return;
    }

    const runSearch = () => {
      const uiManagerInstance = ServiceLocator.getUiManager();

      uiManagerInstance.doSearch(searchString);
      if (settingsManager.lastSearchResults.length === 0) {
        uiManagerInstance.toast(t7e('urlManager.searchFoundNothing').replace('{val}', searchString), ToastMsgType.caution, true);
        uiManagerInstance.searchManager.hideResults();
      }
      onDone?.();
    };

    const satCruncher = ServiceLocator.getCatalogManager()?.satCruncherThread?.worker;

    // No cruncher (e.g. disabled catalog, test env) — nothing to sync with, so run now.
    if (!satCruncher) {
      runSearch();

      return;
    }

    waitForCruncher({
      cruncher: satCruncher,
      cb: runSearch,
      // Every propagation message carries satPos; skip a couple so the main-thread
      // position/color buffers are in sync before the group highlight is applied.
      validationFunc: (m) => Boolean(m.satPos),
      skipNumber: 2,
      isRunCbOnFailure: true,
      maxRetries: 5,
    });
  }

  /** True when `search=` will run (deferred) and so owns applying `sat=` / `intldes=` afterwards. */
  private static isSearchDeferred_(kv: Record<string, string>): boolean {
    return typeof kv.search === 'string' && !settingsManager.disableUI;
  }

  /** Applies `intldes=` / `sat=` after the deferred search, so doSearch cannot hide the info box. */
  private static reapplySelectionParam_(kv: Record<string, string>) {
    if (typeof kv.intldes === 'string') {
      this.handleIntldesParam_(kv.intldes);
    }
    if (typeof kv.sat === 'string') {
      this.handleSatParam_(kv.sat);
    }
  }

  private static handleIntldesParam_(val: string) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();
    const urlSatId = catalogManagerInstance.intlDes2id(val.toUpperCase());

    if (urlSatId !== null && catalogManagerInstance.getObject(urlSatId)?.active) {
      FocusTarget.getInstance().requestSelect(urlSatId);

      return;
    }

    if (this.tryDeepSpaceDesignator_(DeepSpaceDesignators.lookupIntlDes(val))) {
      return;
    }

    ServiceLocator.getUiManager().toast(t7e('urlManager.intldesNotFound').replace('{val}', val.toUpperCase()), ToastMsgType.caution, true);
  }

  /** Prefix marking a `sat=` value as a JSC Vimpel altId rather than a NORAD sccNum. */
  private static readonly VIMPEL_SAT_PREFIX_ = 'JV';

  /**
   * Builds the value for the `sat=` URL parameter from the selected satellite.
   *
   * NORAD-cataloged objects use their sccNum. JSC Vimpel objects have no sccNum
   * (the catalog loader stores them with `sccNum: ''`), so they are encoded as
   * `JV<altId>` (e.g. `JV12345`), which {@link UrlManager.parseVimpelSatParam}
   * decodes on load. The prefix cannot collide with real catalog numbers:
   * alpha-5 ids are one letter plus four digits, never two letters.
   * @param sat The selected satellite (or null).
   * @returns The parameter value, or null when the object has no shareable id.
   */
  static buildSatParamValue(sat: Pick<Satellite, 'sccNum' | 'altId' | 'source'> | null): string | null {
    if (!sat) {
      return null;
    }

    if (sat.sccNum) {
      return sat.sccNum;
    }

    if (sat.source === CatalogSource.VIMPEL && sat.altId) {
      return `${UrlManager.VIMPEL_SAT_PREFIX_}${sat.altId}`;
    }

    return null;
  }

  /**
   * Extracts the Vimpel altId from a `sat=` parameter value of the form
   * `JV<altId>` (case-insensitive).
   * @param val The raw `sat=` parameter value.
   * @returns The altId, or null when the value is not in the Vimpel form.
   */
  static parseVimpelSatParam(val: string): string | null {
    const match = /^JV(.+)$/iu.exec(val.trim());
    const altId = match ? match[1].trim() : '';

    return altId !== '' ? altId : null;
  }

  private static handleSatParam_(val: string) {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    // JSC Vimpel objects deep-link as JV<altId> because they have no sccNum.
    const vimpelId = UrlManager.parseVimpelSatParam(val);

    if (vimpelId !== null) {
      const vimpelSatId = catalogManagerInstance.vimpelId2Id(vimpelId);

      if (vimpelSatId !== null) {
        FocusTarget.getInstance().requestSelect(vimpelSatId);

        return;
      }

      ServiceLocator.getUiManager().toast(t7e('urlManager.satNotFound').replace('{val}', val.toUpperCase()), ToastMsgType.caution, true);

      return;
    }

    // Pass the raw string — sccNum2Id handles numeric, alpha-5, and extended
    // forms. parseInt would turn alpha-5 ("T0001") into NaN.
    const urlSatId = catalogManagerInstance.sccNum2Id(val);

    if (urlSatId !== null) {
      FocusTarget.getInstance().requestSelect(urlSatId);

      return;
    }

    if (this.tryDeepSpaceDesignator_(DeepSpaceDesignators.lookupSccNum(val))) {
      return;
    }

    const message = t7e('urlManager.satNotFound').replace('{val}', val.toUpperCase());

    // A bookmark can outlive the orbit. Keep the user in the tracker unless
    // they explicitly choose to open the record for this exact catalog ID.
    if (/^\d{1,9}$/u.test(val) && Number(val) > 0) {
      ServiceLocator.getUiManager().toast(message, ToastMsgType.caution, true, {
        label: t7e('pluginDrawer.modeCatalog'),
        callback: () => {
          window.open(`https://keeptrack.space/satellite/${Number(val)}`, '_blank', 'noopener,noreferrer');
        },
      });

      return;
    }

    ServiceLocator.getUiManager().toast(message, ToastMsgType.caution, true);
  }

  /**
   * Deep-space objects (Voyager 1, OEM missions) have no TLE, so external links
   * like ?sat=10321 miss the catalog. When the designator registry knows the
   * object, resolve it here instead of toasting "not found".
   * @returns true when the designator was recognized (even if the object's
   * ephemeris turns out to be unavailable, in which case a specific toast names it).
   */
  private static tryDeepSpaceDesignator_(entry: DeepSpaceDesignatorEntry | null): boolean {
    if (!entry) {
      return false;
    }

    if (entry.kind === 'probe' && entry.bodyName) {
      this.focusProbeWhenReady_(entry);

      return true;
    }

    if (entry.kind === 'deferred' && entry.focus) {
      entry.focus().then((isFocused) => {
        if (!isFocused) {
          this.toastDeepSpaceUnavailable_(entry);
        }
      });

      return true;
    }

    // kind 'knownObject' (recognized, but no ephemeris available yet)
    this.toastDeepSpaceUnavailable_(entry);

    return true;
  }

  private static readonly DEEP_SPACE_RETRY_INTERVAL_MS_ = 500;
  /** ~15 s at 500 ms per attempt, enough for a slow ephemeris fetch. */
  private static readonly DEEP_SPACE_MAX_RETRIES_ = 30;

  /**
   * Chebyshev ephemeris loads asynchronously in Scene.loadScene(), which is not
   * awaited before onKeepTrackReady fires. Poll until the probe reports ready;
   * a probe deleted from the scene (failed fetch) or a timeout degrades to the
   * "ephemeris unavailable" toast.
   */
  private static focusProbeWhenReady_(entry: DeepSpaceDesignatorEntry, attempt = 0): void {
    const bodyName = entry.bodyName ?? '';
    const probe = ServiceLocator.getScene()?.deepSpaceSatellites?.[bodyName];

    if (probe?.isEphemerisReady) {
      focusDeepSpaceSatellite(bodyName);

      return;
    }

    if (!probe || attempt >= UrlManager.DEEP_SPACE_MAX_RETRIES_) {
      this.toastDeepSpaceUnavailable_(entry);

      return;
    }

    setTimeout(() => this.focusProbeWhenReady_(entry, attempt + 1), UrlManager.DEEP_SPACE_RETRY_INTERVAL_MS_);
  }

  private static toastDeepSpaceUnavailable_(entry: DeepSpaceDesignatorEntry): void {
    ServiceLocator.getUiManager().toast(t7e('urlManager.deepSpaceNoEphemeris').replace('{name}', entry.displayName), ToastMsgType.caution, true);
  }

  /** `?misl=type,attacker,target`: fills the missile simulator form and submits it. */
  private static handleMislParam_(val: string) {
    const [type, attacker, target] = val.split(',');
    const typeSelect = <HTMLSelectElement | null>getEl('ms-type', true);
    const attackerSelect = <HTMLSelectElement | null>getEl('ms-attacker', true);
    const targetSelect = <HTMLSelectElement | null>getEl('ms-target', true);
    const launchButton = getEl('MissileSimulatorPlugin-submit', true);

    // The form is absent when the missile simulator is not loaded
    if (!typeSelect || !attackerSelect || !targetSelect || !launchButton || target === undefined) {
      errorManagerInstance.info('Ignoring the misl URL parameter: it needs three values and the missile simulator');

      return;
    }

    typeSelect.value = type;
    attackerSelect.value = attacker;
    targetSelect.value = target;
    launchButton.click();

    ServiceLocator.getUiManager().toast(t7e('urlManager.missileLaunched'), ToastMsgType.normal, false);
  }

  private static handleDateParam_(val: string) {
    // There are two acceptable versions of date param:
    // 1. A unix timestamp in milliseconds (13 digits)
    // 2. An ISO 8601 date string (e.g. 2023-10-05T14:48:00.000Z)
    if (val.includes('-')) {
      const date = new Date(val);

      if (isNaN(date.getTime())) {
        errorManagerInstance.warn(t7e('urlManager.dateNotIso').replace('{val}', val));

        return;
      }

      settingsManager.simulationTime = date;
    } else {
      if (val.length !== 13) {
        errorManagerInstance.warn(t7e('urlManager.dateNotUnix').replace('{val}', val));

        return;
      }
      if (isNaN(parseInt(val))) {
        errorManagerInstance.warn(t7e('urlManager.dateNotUnix').replace('{val}', val));

        return;
      }

      settingsManager.simulationTime = new Date(parseFloat(val));
    }
  }

  private static handleRateParam_(val: string) {
    const timeManagerInstance = ServiceLocator.getTimeManager();
    let rate = parseFloat(val);

    if (isNaN(rate)) {
      errorManagerInstance.warn(t7e('urlManager.rateNotFloat').replace('{val}', String(rate)));

      return;
    }
    rate = Math.min(rate, 1000);
    // could run time backwards, but let's not!
    rate = Math.max(rate, 0);

    settingsManager.propRate = rate;
    if (timeManagerInstance) {
      timeManagerInstance.changePropRate(Number(rate));
    }
  }

  private static handleZoomParam_(val: string, camDistBuffer: string) {
    const zoom = parseFloat(val);
    const camDistBufferValue = parseFloat(camDistBuffer);

    if (isNaN(zoom)) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.zoomNotFloat').replace('{val}', val), ToastMsgType.caution, true);

      return;
    }

    const minZoom = settingsManager.centerBody && settingsManager.centerBody !== SolarBody.Earth ? 0 : 0.06;

    if (zoom < minZoom || zoom > 1) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.zoomOutOfBounds').replace('{val}', val), ToastMsgType.caution, true);

      return;
    }

    ServiceLocator.getMainCamera().state.zoomTarget = zoom;

    if (camDistBufferValue >= settingsManager.nearZoomLevel) {
      // Outside camDistBuffer
      settingsManager.selectedColor = settingsManager.selectedColorFallback;
    }
  }

  private static handlePitchYawParam_(kv: Record<string, string>) {
    const pitchNum = parseFloat(kv.pitch);
    const yawNum = parseFloat(kv.yaw);

    if (isNaN(pitchNum) || isNaN(yawNum)) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.pitchYawNotFloat'), ToastMsgType.caution, true);

      return;
    }
    if (pitchNum < -90 || pitchNum > 90) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.pitchOutOfBounds'), ToastMsgType.caution, true);

      return;
    }
    if (yawNum < -360 || yawNum > 360) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.yawOutOfBounds'), ToastMsgType.caution, true);

      return;
    }
    const mainCameraInstance = ServiceLocator.getMainCamera();

    mainCameraInstance.autoRotate(false);
    mainCameraInstance.camSnap((pitchNum * DEG2RAD) as Radians, (yawNum * DEG2RAD) as Radians);

    if (kv.sat) {
      mainCameraInstance.state.camAngleSnappedOnSat = false;
      mainCameraInstance.state.ftsPitch = (pitchNum * DEG2RAD) as Radians;
      mainCameraInstance.state.ftsYaw = (yawNum * DEG2RAD) as Radians;
    }
  }

  /** Toasts and returns false when the zoom, latitude or longitude is invalid. */
  private static isValidLatLonZoom_(latNum: Degrees, lonNum: Degrees, zoomNum: number, zoom: string): boolean {
    if (isNaN(zoomNum)) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.zoomNotFloat').replace('{val}', zoom), ToastMsgType.caution, true);

      return false;
    }

    if (isNaN(latNum) || isNaN(lonNum)) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.latLonNotFloat'), ToastMsgType.caution, true);

      return false;
    }

    if (latNum < -90 || latNum > 90 || lonNum < -360 || lonNum > 360) {
      ServiceLocator.getUiManager().toast(t7e('urlManager.latLonOutOfBounds'), ToastMsgType.caution, true);

      return false;
    }

    return true;
  }

  private static handleLatLonParam_(lat: string, lon: string, zoom: string, date: string | null) {
    const latNum = parseFloat(lat) as Degrees;
    const lonNum = parseFloat(lon) as Degrees;
    const zoomNum = parseFloat(zoom);

    if (!this.isValidLatLonZoom_(latNum, lonNum, zoomNum, zoom)) {
      return;
    }

    ServiceLocator.getMainCamera().autoRotate(false);

    if (date !== null && !isNaN(parseInt(date))) {
      setTimeout(() => {
        ServiceLocator.getMainCamera().lookAtLatLon(latNum, lonNum, zoomNum);
      }, 10500);
    } else {
      ServiceLocator.getMainCamera().lookAtLatLon(latNum, lonNum, zoomNum);
    }
  }

  static handleEarthParam_(val: string) {
    switch (val) {
      case 'satellite':
        settingsManager.earthTextureStyle = EarthTextureStyle.BLUE_MARBLE;
        settingsManager.isDrawCloudsMap = true;
        settingsManager.isDrawBumpMap = true;
        settingsManager.isDrawSpecMap = true;
        settingsManager.isEarthGrayScale = false;
        settingsManager.isDrawPoliticalMap = true;
        settingsManager.isDrawAurora = true;
        settingsManager.isDrawAtmosphere = AtmosphereSettings.ON;
        settingsManager.isEarthAmbientLighting = true;
        break;
      case 'engineer':
        settingsManager.earthTextureStyle = EarthTextureStyle.BLUE_MARBLE;
        settingsManager.isDrawCloudsMap = false;
        settingsManager.isDrawBumpMap = false;
        settingsManager.isDrawSpecMap = false;
        settingsManager.isEarthGrayScale = false;
        settingsManager.isDrawPoliticalMap = false;
        settingsManager.isDrawAurora = false;
        settingsManager.isDrawAtmosphere = AtmosphereSettings.ON;
        settingsManager.isEarthAmbientLighting = false;
        EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
          FeatureProviders.nightToggle?.showSelected();
        });
        break;
      case 'opscenter':
        settingsManager.earthTextureStyle = EarthTextureStyle.FLAT;
        settingsManager.isDrawCloudsMap = false;
        settingsManager.isDrawBumpMap = false;
        settingsManager.isDrawSpecMap = false;
        settingsManager.isEarthGrayScale = true;
        settingsManager.isDrawPoliticalMap = true;
        settingsManager.isDrawAurora = false;
        settingsManager.isDrawAtmosphere = AtmosphereSettings.OFF;
        settingsManager.isEarthAmbientLighting = false;
        EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
          FeatureProviders.nightToggle?.showSelected();
        });
        break;
      case '90s':
        settingsManager.earthTextureStyle = EarthTextureStyle.FLAT;
        settingsManager.isDrawCloudsMap = false;
        settingsManager.isDrawBumpMap = false;
        settingsManager.isDrawSpecMap = false;
        settingsManager.isEarthGrayScale = false;
        settingsManager.isDrawPoliticalMap = false;
        settingsManager.isDrawAurora = false;
        settingsManager.isDrawAtmosphere = AtmosphereSettings.OFF;
        settingsManager.isEarthAmbientLighting = false;
        EventBus.getInstance().on(EventBusEvent.onKeepTrackReady, () => {
          FeatureProviders.nightToggle?.showSelected();
        });
        break;
      default:
        break;
    }
  }

  private static handleSunParam_(val: string) {
    settingsManager.isDrawSun = true;
    settingsManager.isUseSunTexture = false;
    settingsManager.isDisableGodrays = false;

    if (val === 'off') {
      settingsManager.isDrawSun = false;
      settingsManager.isDisableGodrays = true;

      return;
    }

    // 'potato' is the sun texture without godrays; anything else names a level or a sample count.
    const samples = val === 'potato' ? GodraySamples.OFF : parseGodraySamplesParam(val);

    if (samples === null) {
      errorManagerInstance.warn(t7e('urlManager.unknownSunParam').replace('{val}', val));

      return;
    }

    settingsManager.godraysSamples = samples;
    if (samples === GodraySamples.OFF) {
      settingsManager.isUseSunTexture = true;
      settingsManager.isDisableGodrays = true;
    }
  }

  private static readonly VALID_REGIMES_ = ['vleo', 'leo', 'meo', 'geo', 'heo', 'xgeo'];

  private static handleRegimeParam_(val: string): void {
    const regimes = val
      .toLowerCase()
      .split(',')
      .map((r) => r.trim())
      .filter((r) => r.length > 0);
    const valid: string[] = [];

    for (const r of regimes) {
      if (UrlManager.VALID_REGIMES_.includes(r)) {
        valid.push(r);
      } else {
        errorManagerInstance.warn(t7e('urlManager.unknownRegime').replace('{val}', r));
      }
    }

    settingsManager.core.regimeFilter = valid;
  }

  private static handleDotsParam_(val: string): boolean {
    switch (val) {
      case 'large':
        // Override only the size-related values so new satShader fields
        // (dotStyle, isStatusMarkers, ...) keep their defaults
        settingsManager.satShader = {
          ...settingsManager.satShader,
          minSize: 15.0,
          maxSize: 70.0,
          starSize: '20.0',
          blurFactor1: '0.76',
          blurFactor2: '0.4',
        };

        return true;
      default:
        return false;
    }
  }
}
