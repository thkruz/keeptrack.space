/**
 * Engine-owned contracts for optional app features the engine reacts to.
 *
 * The engine does not know which plugins exist. An app feature that the engine has to consult
 * (a replay that holds the group color scheme, a watch list whose objects get labels, the sensor
 * coverage overlays) registers a small provider here when it initialises and clears it when it
 * goes away. With no provider registered the engine behaves as if the feature were not loaded.
 *
 * Providers are plain objects created once at registration, so the per-frame reads below are a
 * static field load and a call, with no allocation.
 */

/** A time replay the app runs (a historical launch replay). */
export interface TimeReplayProvider {
  /** True while the replay is open or playing, so the engine keeps the group color scheme. */
  isActive(): boolean;
  /** Stop a running replay (Clear Screen). Leaves the menu state alone. */
  stop(): void;
}

/** One object on the user's watch list. */
export interface WatchedObject {
  readonly id: number;
  readonly inView?: boolean;
}

/** The user's watch list (the watch list feature and any subclass of it). */
export interface WatchedObjectsProvider {
  /** The live list. The engine only reads it and never keeps the reference past the call. */
  readonly entries: readonly WatchedObject[];
  /** True when any watched object is in view of the current sensor. */
  hasAnyInView(): boolean;
}

/** A sensor coverage overlay the user can switch on (field of view or surveillance fence). */
export interface SensorOverlayProvider {
  /** True while the user has the overlay switched on. */
  isActive(): boolean;
  /** Switch the overlay off, as if the user had clicked its control. */
  disable(): void;
}

/** Registry of the providers above. Each slot is null when its feature is not loaded. */
export class FeatureProviders {
  private static timeReplay_: TimeReplayProvider | null = null;
  private static watchedObjects_: WatchedObjectsProvider | null = null;
  private static fieldOfView_: SensorOverlayProvider | null = null;
  private static surveillanceFence_: SensorOverlayProvider | null = null;

  static get timeReplay(): TimeReplayProvider | null {
    return FeatureProviders.timeReplay_;
  }

  static get watchedObjects(): WatchedObjectsProvider | null {
    return FeatureProviders.watchedObjects_;
  }

  /** Sensor field-of-view overlay. */
  static get fieldOfView(): SensorOverlayProvider | null {
    return FeatureProviders.fieldOfView_;
  }

  /** Sensor surveillance-fence overlay. */
  static get surveillanceFence(): SensorOverlayProvider | null {
    return FeatureProviders.surveillanceFence_;
  }

  /** The app registers its replay; null unregisters. */
  static setTimeReplay(provider: TimeReplayProvider | null): void {
    FeatureProviders.timeReplay_ = provider;
  }

  /** The app registers its watch list; null unregisters. */
  static setWatchedObjects(provider: WatchedObjectsProvider | null): void {
    FeatureProviders.watchedObjects_ = provider;
  }

  /** The app registers its field-of-view overlay; null unregisters. */
  static setFieldOfView(provider: SensorOverlayProvider | null): void {
    FeatureProviders.fieldOfView_ = provider;
  }

  /** The app registers its surveillance-fence overlay; null unregisters. */
  static setSurveillanceFence(provider: SensorOverlayProvider | null): void {
    FeatureProviders.surveillanceFence_ = provider;
  }

  /** True when either sensor overlay is switched on. */
  static isAnySensorOverlayActive(): boolean {
    return Boolean(FeatureProviders.fieldOfView_?.isActive() || FeatureProviders.surveillanceFence_?.isActive());
  }

  /** Drop every provider. Called when all plugins are unregistered. */
  static clear(): void {
    FeatureProviders.timeReplay_ = null;
    FeatureProviders.watchedObjects_ = null;
    FeatureProviders.fieldOfView_ = null;
    FeatureProviders.surveillanceFence_ = null;
  }
}
