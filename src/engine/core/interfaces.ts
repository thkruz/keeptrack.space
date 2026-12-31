import type { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { BaseObject, Degrees, Kilometers, Meters, Milliseconds, Radians, Satellite, SpaceObjectType, Vec3Flat, ZoomValue } from '@ootk/src/main';
import type { ColorSchemeParams } from '../rendering/color-schemes/color-scheme';

/** Array of ECI Coordinates [x, y, z] */
export type EciArr3 = Vec3Flat<number>;

/** Array of ECF Coordinates [x, y, z] */
export type EcfArr3 = Vec3Flat<number>;

// biome-ignore lint/suspicious/noExplicitAny: generic constructor helper must accept any argument list; unknown[] would reject concrete constructor signatures
export type Constructor<I> = new (...args: any[]) => I;

export interface SatShader {
  blurFactor1: string;
  blurFactor2: string;
  blurFactor3: string;
  blurFactor4: string;
  depthPullFactor: string;
  depthPullMaxKm: string;
  distanceBeforeGrow: string;
  dotStyle: number;
  dynamicSizeScalar: number;
  isStatusMarkers: boolean;
  isUseDynamicSizing: boolean;
  largeObjectMaxZoom: number;
  largeObjectMinZoom: number;
  maxAllowedSize: number;
  maxSizePlanetarium: number;
  minSizePlanetarium: number;
  starMinSize: number;
  starSize: string;
}

export enum GetSatType {
  DEFAULT = 0,
  EXTRA_ONLY = 1,
  POSITION_ONLY = 2,
  SKIP_POS_VEL = 3,
}

export type MissileParams = {
  desc: string;
  active: boolean;
  latList: Degrees[];
  lonList: Degrees[];
  altList: Kilometers[];
  timeList: number[];
  startTime: number;
  maxAlt: number;
  country: string;
  launchVehicle: string;
};

export type EChartsData = {
  name: string;
  satId?: number;
  country?: string;
  value?: [number, number, number, string?, string?][];
  data?: [number, number, number?][];
}[];

export type rgbaArray = [number, number, number, number];

export interface SatCruncherMessageData {
  data: {
    typ?: string;
    time?: number;
    propRate?: number;
    staticOffset?: number;
    dynamicOffsetEpoch?: number;
    badSatNumber?: number;
  };
}

export interface SensorObjectCruncher {
  alt: Kilometers;
  beamwidth?: Degrees;
  changeObjectInterval?: Milliseconds;
  country: string;
  lat: Degrees;
  linkAehf?: boolean;
  linkWgs?: boolean;
  lon: Degrees;
  name: string;
  observerGd: {
    lat: Radians;
    lon: Radians;
    alt: Kilometers;
  };
  maxAz: Degrees;
  maxAz2?: Degrees;
  maxEl: Degrees;
  maxEl2?: Degrees;
  maxRng: Kilometers;
  maxRng2?: Kilometers;
  minAz: Degrees;
  minAz2?: Degrees;
  minEl: Degrees;
  minEl2?: Degrees;
  minRng: Kilometers;
  minRng2?: Kilometers;
  shortName: string;
  sensorId: number;
  sun: string;
  type?: SpaceObjectType;
  url?: string;
  volume: boolean;
  zoom: ZoomValue;
  objName: string;
  uiName: string;
  system: string;
  operator: string;
}

export type lookanglesRow = {
  START_DTG: number | string | null;
  SATELLITE_ID: string | null;
  SENSOR: string | null;
  PASS_SCORE: string | null;
  START_DATE: Date | string | null;
  START_TIME: Date | string | null;
  START_AZIMUTH: string | null;
  START_ELEVATION: string | null;
  START_RANGE: string | null;
  STOP_DATE: Date | string | null;
  STOP_TIME: Date | string | null;
  STOP_AZIMTUH: string | null;
  STOP_ELEVATION: string | null;
  STOP_RANGE: string | null;
  TIME_IN_COVERAGE_SECONDS: number | null;
  MINIMUM_RANGE: string | null;
  MAXIMUM_ELEVATION: string | null;
  /** Epoch ms at which MAXIMUM_ELEVATION occurs (optional; set by findPassesForSat). */
  MAXIMUM_ELEVATION_DTG?: number | null;
  /**
   * True when the pass's AOS or LOS was produced by the sensor's horizon mask rather than
   * its flat minimum elevation (optional; set by findPassesForSat).
   */
  MASK_LIMITED?: boolean;
  /** True when the satellite was already in view at the window start, so the real AOS is earlier (optional). */
  START_CLIPPED?: boolean;
  /** True when the satellite was still in view at the window end, so the real LOS is later (optional). */
  END_CLIPPED?: boolean;
  /** True when the sensor carried an azimuth-dependent horizon mask for this search. */
  MASK_APPLIED?: boolean;
  /** Site-local wall-clock date/time of AOS and LOS and of the peak (Best Passes "site local" report mode). */
  START_DATE_LOCAL?: string;
  START_TIME_LOCAL?: string;
  STOP_DATE_LOCAL?: string;
  STOP_TIME_LOCAL?: string;
  MAXIMUM_ELEVATION_TIME_LOCAL?: string;
  SENSOR_TO_SUN_AZIMUTH: string | null;
  SENSOR_TO_SUN_ELEVATION: string | null;
};

export type SatPassTimes = {
  sat: Satellite;
  time: Date;
  /** The sensor that sees the pass */
  sensor?: DetailedSensor;
};

export enum ToastMsgType {
  standby = 'standby',
  normal = 'normal',
  caution = 'caution',
  serious = 'serious',
  critical = 'critical',
  error = 'error',
}

/**
 * Optional action button on a toast (e.g. "Undo"). The toast stays up at least
 * ToastAction display time, the button is a real focusable <button>, and the
 * callback runs at most once before the toast closes.
 */
export interface ToastAction {
  /** Visible button text; the caller localizes it. */
  label: string;
  /** Runs once when the button is clicked or activated from the keyboard. */
  callback: () => void;
  /** Override for how long the toast stays up, in ms (default UiManager.TOAST_ACTION_MIN_MS). */
  durationMs?: number;
}

export type GeolocationPosition = {
  coords: {
    latitude: Degrees | number;
    longitude: Degrees | number;
    altitude: Meters | number;
  };
};

export interface SensorGeolocation {
  alt: Kilometers | null;
  lat: Degrees | null;
  lon: Degrees | null;
  maxaz: Degrees | null;
  maxel: Degrees | null;
  maxrange: Kilometers | null;
  minaz: Degrees | null;
  minel: Degrees | null;
  minrange: Kilometers | null;
}

export interface ObjectTypeFlags {
  age1: boolean;
  age2: boolean;
  age3: boolean;
  age4: boolean;
  age5: boolean;
  age6: boolean;
  age7: boolean;
  countryCIS: boolean;
  countryOther: boolean;
  countryPRC: boolean;
  countryUS: boolean;
  debris: boolean;
  densityHi: boolean;
  densityLow: boolean;
  densityMed: boolean;
  densityOther: boolean;
  densityPayload: boolean;
  facility: boolean;
  inFOV: boolean;
  inViewAlt: boolean;
  missile: boolean;
  missileInview: boolean;
  payload: boolean;
  pink: boolean;
  rcsLarge: boolean;
  rcsMed: boolean;
  rcsSmall: boolean;
  rcsUnknown: boolean;
  rocketBody: boolean;
  satGEO: boolean;
  satHi: boolean;
  satLEO: boolean;
  satLow: boolean;
  satMed: boolean;
  satSmall: boolean;
  sensor: boolean;
  starHi: boolean;
  starLow: boolean;
  starMed: boolean;
  velocityFast: boolean;
  velocityMed: boolean;
  velocitySlow: boolean;
}

export enum Pickable {
  Yes = 1,
  No = 0,
}

export enum MenuMode {
  CATALOG,
  SENSORS,
  EVENTS,
  CREATE,
  ANALYSIS,
  CONJUNCTIONS,
  DISPLAY,
  TOOLS,
  SETTINGS,
  EXPERIMENTAL,
  ALL,
}

export type ColorInformation = {
  color: [number, number, number, number];
  marker?: boolean;
  pickable: Pickable;
};

export interface ColorRuleParams {
  satInSun?: Int8Array;
  satInView?: Int8Array;
}

export type ColorRuleSet = (obj: BaseObject, params?: ColorSchemeParams) => ColorInformation;

/**
 ***********************************************************
 * Singletons
 *
 * Using these interfaces will allow us to create replaceable
 * singletons. In the future, we can create new classes that
 * implement these interfaces and replace the singletons with
 * the new classes. Example: A new class that implements the
 * CatalogManager interface but is more resource intensive
 * for better accuracy.
 *
 * *********************************************************
 */

export enum Singletons {
  CatalogManager = 'CatalogManager',
  OrbitManager = 'OrbitManager',
  GroupsManager = 'GroupManager',
  UiManager = 'UiManager',
  ColorSchemeManager = 'ColorScheme',
  HoverManager = 'HoverManager',
  LineManager = 'LineManager',
  StarManager = 'StarManager',
  TimeManager = 'TimeManager',
  WebGLRenderer = 'DrawManager',
  DotsManager = 'DotsManager',
  SensorManager = 'SensorManager',
  SelectSatManager = 'SelectSatManager',
  InputManager = 'InputManager',
  SoundManager = 'SoundManager',
  SensorMath = 'SensorMathManager',
  MainCamera = 'MainCamera',
  ViewportManager = 'ViewportManager',
  PersistenceManager = 'PersistenceManager',
  Scene = 'Scene',
  MeshManager = 'MeshManager',
  SatLabelManager = 'SatLabelManager',
}
export enum SolarBody {
  Sun = 'Sun',
  Mercury = 'Mercury',
  Venus = 'Venus',
  Earth = 'Earth',
  Moon = 'Moon',
  Mars = 'Mars',
  Phobos = 'Phobos',
  Deimos = 'Deimos',
  Jupiter = 'Jupiter',
  Saturn = 'Saturn',
  Uranus = 'Uranus',
  Neptune = 'Neptune',
  Pluto = 'Pluto',
  Makemake = 'Makemake',
  Eris = 'Eris',
  Haumea = 'Haumea',
  Ceres = 'Ceres',
  Sedna = 'Sedna',
  Quaoar = 'Quaoar',
  Orcus = 'Orcus',
  Gonggong = 'Gonggong',
  Charon = 'Charon',
  // Main-belt asteroids. Ceres, listed above, is both the largest of these and a dwarf planet.
  Vesta = 'Vesta',
  Pallas = 'Pallas',
  Juno = 'Juno',
  Hygiea = 'Hygiea',
  // Moons, grouped by parent and listed outward from it.
  Io = 'Io',
  Europa = 'Europa',
  Ganymede = 'Ganymede',
  Callisto = 'Callisto',
  Mimas = 'Mimas',
  Enceladus = 'Enceladus',
  Tethys = 'Tethys',
  Dione = 'Dione',
  Rhea = 'Rhea',
  Titan = 'Titan',
  Iapetus = 'Iapetus',
  Miranda = 'Miranda',
  Ariel = 'Ariel',
  Umbriel = 'Umbriel',
  Titania = 'Titania',
  Oberon = 'Oberon',
  Triton = 'Triton',
}
