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

/** The app's time-rate control (the date and time picker), which owns user rate changes when loaded. */
export interface PropRateControlProvider {
  /**
   * Apply a new propagation rate the user asked for (keyboard rate keys).
   * Returns false when the control is not ready yet, so the engine applies the rate itself.
   */
  updatePropRate(rate: number): boolean;
}

/** The app's night (day-lit) display toggle. */
export interface NightToggleProvider {
  /** Show the toggle's control as selected (no sound, no settings write). */
  showSelected(): void;
}

/** The app's satellite model and flag decal rules (which mesh an object gets, which flag it shows). */
export interface MeshModelProvider {
  /** Name of the model for an object (always a model name; the engine falls back to its default itself). */
  resolveModel(obj: object): string;
  /** True when the name is a model the app knows (checked for the meshOverride setting). */
  isRegisteredModel(name: string): boolean;
  /**
   * True when a plugin forced this object's model (see ModelResolver.setObjectModelOverride). The engine then
   * keeps the model upright and nose-forward (a vehicle, not tumbling debris) whatever the catalog type is.
   */
  hasModelOverride?(obj: object): boolean;
  /** Flag atlas cell [u0, v0, u1, v1] for an object, or null when it has no flag. */
  flagRect(obj: object): readonly [number, number, number, number] | null;
  /** Atlas image path relative to the install directory. */
  readonly flagAtlasPath: string;
}

/** What a world is. */
export type WorldKind = 'star' | 'planet' | 'dwarf-planet' | 'asteroid' | 'moon';

/** One world of the solar system. */
export interface WorldInfo {
  /** The `SolarBody` value. */
  readonly id: string;
  /** Name in the current language. */
  readonly name: string;
  readonly kind: WorldKind;
  /** The world this one orbits: the planet of a moon, the sun for the others, null for the sun. */
  readonly parentId: string | null;
  /** Mean radius, km; null until the scene has loaded the body. */
  readonly radiusKm: number | null;
  /** False when this build shows the world but does not go there. */
  readonly canVisit: boolean;
}

/** Why the view did not go to a world. `unavailable`: planets are switched off or the Planets menu is not loaded. */
export type WorldRefusal = 'unknown' | 'not-in-this-build' | 'not-loaded' | 'unavailable';

export type WorldVisitResult = { readonly went: true } | { readonly went: false; readonly reason: WorldRefusal };

/** The app's list of worlds and its way to center the view on one (the Planets menu). */
export interface WorldsProvider {
  list(): readonly WorldInfo[];
  /** Center the view on a world. Shows no message when it does not go. */
  goTo(id: string): WorldVisitResult;
}

/** Every slot at one moment; see {@link FeatureProviders.snapshot}. */
export interface FeatureProvidersSnapshot {
  readonly timeReplay: TimeReplayProvider | null;
  readonly watchedObjects: WatchedObjectsProvider | null;
  readonly fieldOfView: SensorOverlayProvider | null;
  readonly surveillanceFence: SensorOverlayProvider | null;
  readonly propRateControl: PropRateControlProvider | null;
  readonly nightToggle: NightToggleProvider | null;
  readonly worlds: WorldsProvider | null;
  readonly meshModel: MeshModelProvider | null;
}

/** Registry of the providers above. Each slot is null when its feature is not loaded. */
export class FeatureProviders {
  private static timeReplay_: TimeReplayProvider | null = null;
  private static watchedObjects_: WatchedObjectsProvider | null = null;
  private static fieldOfView_: SensorOverlayProvider | null = null;
  private static surveillanceFence_: SensorOverlayProvider | null = null;
  private static propRateControl_: PropRateControlProvider | null = null;
  private static nightToggle_: NightToggleProvider | null = null;
  private static worlds_: WorldsProvider | null = null;
  private static meshModel_: MeshModelProvider | null = null;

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

  static get propRateControl(): PropRateControlProvider | null {
    return FeatureProviders.propRateControl_;
  }

  static get nightToggle(): NightToggleProvider | null {
    return FeatureProviders.nightToggle_;
  }

  static get worlds(): WorldsProvider | null {
    return FeatureProviders.worlds_;
  }

  static get meshModel(): MeshModelProvider | null {
    return FeatureProviders.meshModel_;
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

  /** The app registers its time-rate control; null unregisters. */
  static setPropRateControl(provider: PropRateControlProvider | null): void {
    FeatureProviders.propRateControl_ = provider;
  }

  /** The app registers its night toggle; null unregisters. */
  static setNightToggle(provider: NightToggleProvider | null): void {
    FeatureProviders.nightToggle_ = provider;
  }

  /** The app registers its list of worlds; null unregisters. */
  static setWorlds(provider: WorldsProvider | null): void {
    FeatureProviders.worlds_ = provider;
  }

  /** The app registers its model and flag rules; null unregisters. */
  static setMeshModel(provider: MeshModelProvider | null): void {
    FeatureProviders.meshModel_ = provider;
  }

  /** True when either sensor overlay is switched on. */
  static isAnySensorOverlayActive(): boolean {
    return Boolean(FeatureProviders.fieldOfView_?.isActive() || FeatureProviders.surveillanceFence_?.isActive());
  }

  /**
   * Drop every plugin provider. Called when all plugins are unregistered. The mesh model provider
   * belongs to the app (registerRenderingHooks), not a plugin, so it survives.
   */
  static clear(): void {
    FeatureProviders.timeReplay_ = null;
    FeatureProviders.watchedObjects_ = null;
    FeatureProviders.fieldOfView_ = null;
    FeatureProviders.surveillanceFence_ = null;
    FeatureProviders.propRateControl_ = null;
    FeatureProviders.nightToggle_ = null;
    FeatureProviders.worlds_ = null;
  }

  /**
   * Every slot as it is now. A plugin's init takes one before it runs and restores it if init throws.
   * A provider set during init is live from the setter call until the plugin is added; the restore
   * only undoes it when init throws.
   */
  static snapshot(): FeatureProvidersSnapshot {
    return {
      timeReplay: FeatureProviders.timeReplay_,
      watchedObjects: FeatureProviders.watchedObjects_,
      fieldOfView: FeatureProviders.fieldOfView_,
      surveillanceFence: FeatureProviders.surveillanceFence_,
      propRateControl: FeatureProviders.propRateControl_,
      nightToggle: FeatureProviders.nightToggle_,
      worlds: FeatureProviders.worlds_,
      meshModel: FeatureProviders.meshModel_,
    };
  }

  /**
   * Undoes what one plugin's init set: every slot that init changed (`before` vs `after`) and that still holds the
   * value init left there goes back to its `before` value. Slots another plugin replaced since are left alone.
   * Used when the host destroys a plugin.
   */
  static release(before: FeatureProvidersSnapshot, after: FeatureProvidersSnapshot): void {
    const now = FeatureProviders.snapshot();
    const next = { ...now } as Record<keyof FeatureProvidersSnapshot, unknown>;

    for (const key of Object.keys(now) as (keyof FeatureProvidersSnapshot)[]) {
      if (after[key] !== before[key] && now[key] === after[key]) {
        next[key] = before[key];
      }
    }
    FeatureProviders.restore(next as unknown as FeatureProvidersSnapshot);
  }

  /** Put every slot back to a {@link snapshot}. */
  static restore(snapshot: FeatureProvidersSnapshot): void {
    FeatureProviders.timeReplay_ = snapshot.timeReplay;
    FeatureProviders.watchedObjects_ = snapshot.watchedObjects;
    FeatureProviders.fieldOfView_ = snapshot.fieldOfView;
    FeatureProviders.surveillanceFence_ = snapshot.surveillanceFence;
    FeatureProviders.propRateControl_ = snapshot.propRateControl;
    FeatureProviders.nightToggle_ = snapshot.nightToggle;
    FeatureProviders.worlds_ = snapshot.worlds;
    FeatureProviders.meshModel_ = snapshot.meshModel;
  }
}
