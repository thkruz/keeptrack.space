/* eslint-disable @typescript-eslint/no-explicit-any */
import { SunStatus } from '@app/app/analysis/sat-math';
import { CameraType } from '@app/engine/camera/camera-type';
import { Pickable } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { CelestrakColorScheme } from '@app/engine/rendering/color-schemes/celestrak-color-scheme';
import { CountryColorScheme } from '@app/engine/rendering/color-schemes/country-color-scheme';
import { ObjectTypeColorScheme } from '@app/engine/rendering/color-schemes/object-type-color-scheme';
import { SunlightColorScheme } from '@app/engine/rendering/color-schemes/sunlight-color-scheme';
import { SpaceObjectType } from '@ootk/src/main';
import { vi } from 'vitest';

type Stub = Record<string, any>;

const obj = (over: Stub = {}): any => ({
  id: 1,
  type: SpaceObjectType.PAYLOAD,
  isSensor: () => false,
  isMissile: () => false,
  isStar: () => false,
  isMarker: () => false,
  isSatellite: () => true,
  isPayload: () => true,
  ...over,
});

const mockLocator = (opts: { camera?: string; inView?: ArrayLike<number> | null; inSun?: ArrayLike<number> | null; sensorType?: SpaceObjectType; sensorLoaded?: boolean } = {}) => {
  const dots = { inViewData: opts.inView ?? null, inSunData: opts.inSun ?? null };

  vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: opts.camera ?? CameraType.DEFAULT } as any);
  vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as any);
  vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ isSensorManagerLoaded: opts.sensorLoaded ?? false } as any);
  vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ currentSensors: [{ type: opts.sensorType ?? SpaceObjectType.PHASED_ARRAY_RADAR }] } as any);

  return dots;
};

const settingsBackup = { ...settingsManager };

afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(settingsManager, settingsBackup);
  document.body.innerHTML = '';
});

const layerBox = (cls: string): HTMLElement => {
  const parent = document.createElement('div');
  const box = document.createElement('div');

  box.className = cls;
  parent.appendChild(box);
  document.body.appendChild(parent);

  return parent;
};

const emitLayerUpdated = () => EventBus.getInstance().emit(EventBusEvent.layerUpdated);

describe('CelestrakColorScheme layerUpdated listener', () => {
  it('turns off and hides the sensor boxes when sensors are disabled', () => {
    const scheme = new CelestrakColorScheme();
    const sensorBox = layerBox('layers-celestrakDefaultSensor-box');
    const fovBox = layerBox('layers-celestrakDefaultFov-box');

    settingsManager.isDisableSensors = true;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.celestrakDefaultSensor).toBe(false);
    expect(scheme.objectTypeFlags.celestrakDefaultFov).toBe(false);
    expect(sensorBox.style.display).toBe('none');
    expect(fovBox.style.display).toBe('none');
  });

  it('turns off the flags without a DOM when the boxes are absent', () => {
    const scheme = new CelestrakColorScheme();

    settingsManager.isDisableSensors = true;
    settingsManager.isDisableLaunchSites = true;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.celestrakDefaultSensor).toBe(false);
    expect(scheme.objectTypeFlags.facility).toBe(false);
  });

  it('hides the launch-site box when launch sites are disabled', () => {
    const scheme = new CelestrakColorScheme();
    const box = layerBox('layers-facility-box');

    settingsManager.isDisableSensors = false;
    settingsManager.isDisableLaunchSites = true;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.facility).toBe(false);
    expect(box.style.display).toBe('none');
  });

  it('leaves the flags alone when nothing is disabled', () => {
    const scheme = new CelestrakColorScheme();
    const box = layerBox('layers-celestrakDefaultSensor-box');

    settingsManager.isDisableSensors = false;
    settingsManager.isDisableLaunchSites = false;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.celestrakDefaultSensor).toBe(true);
    expect(box.style.display).not.toBe('none');
  });
});

describe('ObjectTypeColorScheme layerUpdated listener', () => {
  it('turns off sensor and FOV flags when sensors are disabled', () => {
    const scheme = new ObjectTypeColorScheme();

    settingsManager.isDisableSensors = true;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.sensor).toBe(false);
    expect(scheme.objectTypeFlags.inFOV).toBe(false);
  });

  it('turns off the facility flag when launch sites are disabled', () => {
    const scheme = new ObjectTypeColorScheme();

    settingsManager.isDisableLaunchSites = true;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.facility).toBe(false);
  });

  it('disables and hides missiles when the missile plugin is not enabled', () => {
    const scheme = new ObjectTypeColorScheme();
    const box = layerBox('layers-missile-box');

    settingsManager.plugins = { ...settingsManager.plugins, MissileSimulatorPlugin: { enabled: false } } as any;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.missile).toBe(false);
    expect(box.style.display).toBe('none');
  });

  it('disables missiles without a DOM box and keeps them when the plugin is enabled', () => {
    const scheme = new ObjectTypeColorScheme();

    settingsManager.plugins = { ...settingsManager.plugins, MissileSimulatorPlugin: { enabled: true } } as any;
    settingsManager.isDisableSensors = false;
    settingsManager.isDisableLaunchSites = false;
    emitLayerUpdated();
    expect(scheme.objectTypeFlags.missile).not.toBe(false);

    settingsManager.plugins = { ...settingsManager.plugins, MissileSimulatorPlugin: undefined } as any;
    emitLayerUpdated();
    expect(scheme.objectTypeFlags.missile).toBe(false);
  });
});

describe('SunlightColorScheme listeners', () => {
  it('requests the sunlight stream on ready when it is the current scheme', () => {
    const scheme = new SunlightColorScheme();
    const sendSunlightViewToggle = vi.fn();

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ satCruncherThread: { sendSunlightViewToggle } } as any);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ currentColorScheme: scheme } as any);
    EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);

    expect(sendSunlightViewToggle).toHaveBeenCalledWith(true);
  });

  it('does not request the sunlight stream on ready when another scheme is current', () => {
    new SunlightColorScheme();
    const sendSunlightViewToggle = vi.fn();

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ satCruncherThread: { sendSunlightViewToggle } } as any);
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ currentColorScheme: {} } as any);
    EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);

    expect(sendSunlightViewToggle).not.toHaveBeenCalled();
  });

  it('turns off and hides the FOV option when sensors are disabled', () => {
    const scheme = new SunlightColorScheme();
    const box = layerBox('layers-sunlightFov-box');

    settingsManager.isDisableSensors = true;
    emitLayerUpdated();

    expect(scheme.objectTypeFlags.sunlightFov).toBe(false);
    expect(box.style.display).toBe('none');
  });

  it('turns off the FOV flag when the box is missing and leaves it on otherwise', () => {
    const scheme = new SunlightColorScheme();

    settingsManager.isDisableSensors = false;
    emitLayerUpdated();
    expect(scheme.objectTypeFlags.sunlightFov).toBe(true);

    settingsManager.isDisableSensors = true;
    emitLayerUpdated();
    expect(scheme.objectTypeFlags.sunlightFov).toBe(false);
  });
});

describe('ColorScheme.checkSensorVisibility_', () => {
  const scheme = new ObjectTypeColorScheme();
  const sensor = obj({ isSensor: () => true, isSatellite: () => false });

  it('returns null for a non-sensor', () => {
    mockLocator();

    expect(scheme.checkSensorVisibility_(obj(), 'sensor', 'sensor')).toBeNull();
  });

  it('shows a sensor with its own color', () => {
    mockLocator();
    settingsManager.isDisableSensors = false;
    scheme.objectTypeFlags.sensor = true;

    expect(scheme.checkSensorVisibility_(sensor, 'sensor', 'sensor')).toEqual({ color: scheme.colorTheme.sensor, pickable: Pickable.Yes });
  });

  it('deselects a sensor when sensors are disabled', () => {
    mockLocator();
    settingsManager.isDisableSensors = true;

    expect(scheme.checkSensorVisibility_(sensor, 'sensor', 'sensor')).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
  });

  it('deselects a sensor when its flag is off', () => {
    mockLocator();
    settingsManager.isDisableSensors = false;
    scheme.objectTypeFlags.sensor = false;

    expect(scheme.checkSensorVisibility_(sensor, 'sensor', 'sensor')?.pickable).toBe(Pickable.No);
    scheme.objectTypeFlags.sensor = true;
  });

  it('deselects a sensor in planetarium view', () => {
    mockLocator({ camera: CameraType.PLANETARIUM });
    settingsManager.isDisableSensors = false;
    scheme.objectTypeFlags.sensor = true;

    expect(scheme.checkSensorVisibility_(sensor, 'sensor', 'sensor')?.pickable).toBe(Pickable.No);
  });
});

describe('ColorScheme.checkInFovVisibility_', () => {
  const scheme = new ObjectTypeColorScheme();
  const sat = obj({ id: 2, vmag: 3 });
  const inView = [0, 0, 1];

  it('returns null when the satellite is not in view', () => {
    mockLocator({ inView: [0, 0, 0] });

    expect(scheme.checkInFovVisibility_(sat, 'inFOV', 'inFOV')).toBeNull();
  });

  it('returns null when there is no in-view data', () => {
    mockLocator({ inView: null });

    expect(scheme.checkInFovVisibility_(sat, 'inFOV', 'inFOV')).toBeNull();
  });

  it('returns null in planetarium view even when in view', () => {
    mockLocator({ inView, camera: CameraType.PLANETARIUM });

    expect(scheme.checkInFovVisibility_(sat, 'inFOV', 'inFOV')).toBeNull();
  });

  it('deselects an in-view satellite when the FOV flag is off', () => {
    mockLocator({ inView });
    scheme.objectTypeFlags.inFOV = false;

    expect(scheme.checkInFovVisibility_(sat, 'inFOV', 'inFOV')).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
    scheme.objectTypeFlags.inFOV = true;
  });

  it('skips an observer-sensor satellite without a magnitude', () => {
    mockLocator({ inView, sensorLoaded: true, sensorType: SpaceObjectType.OBSERVER });

    expect(scheme.checkInFovVisibility_(obj({ id: 2 }), 'inFOV', 'inFOV')).toBeNull();
  });

  it('colors an in-view satellite with the FOV color', () => {
    mockLocator({ inView, sensorLoaded: true, sensorType: SpaceObjectType.OBSERVER });

    expect(scheme.checkInFovVisibility_(sat, 'inFOV', 'inFOV')).toEqual({ color: scheme.colorTheme.inFOV, pickable: Pickable.Yes });
  });
});

describe('ColorScheme.missileColor_', () => {
  const scheme = new ObjectTypeColorScheme();
  const missile = obj({ id: 0, active: true });

  beforeEach(() => {
    scheme.objectTypeFlags.missile = true;
    scheme.objectTypeFlags.missileInview = true;
  });

  it('uses the missile color when out of view', () => {
    mockLocator({ inView: [0] });

    expect(scheme.missileColor_(missile)).toEqual({ color: scheme.colorTheme.missile, pickable: Pickable.Yes });
  });

  it('deselects an out-of-view missile when the missile flag is off', () => {
    mockLocator({ inView: [0] });
    scheme.objectTypeFlags.missile = false;

    expect(scheme.missileColor_(missile)).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
  });

  it('uses the in-view color for an active in-view missile', () => {
    mockLocator({ inView: [1] });

    expect(scheme.missileColor_(missile)).toEqual({ color: scheme.colorTheme.missileInview, pickable: Pickable.Yes });
  });

  it('deselects an in-view missile when the in-view flag is off', () => {
    mockLocator({ inView: [1] });
    scheme.objectTypeFlags.missileInview = false;

    expect(scheme.missileColor_(missile).pickable).toBe(Pickable.No);
  });

  it('deselects an inactive missile', () => {
    mockLocator({ inView: null });

    expect(scheme.missileColor_(obj({ id: 0, active: false }))).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
  });
});

describe('ColorScheme star color temperature', () => {
  const scheme = new ObjectTypeColorScheme();
  const star = (colorTemp: number, vmag: number) => obj({ colorTemp, vmag }) as any;

  beforeEach(() => {
    scheme.objectTypeFlags.starHi = true;
    scheme.objectTypeFlags.starMed = true;
    scheme.objectTypeFlags.starLow = true;
  });

  it('is fully red and blue-limited for a cool 1000 K star', () => {
    const [r, g, b, a] = scheme.starColor_(star(1000, -1)).color;

    expect(r).toBe(1);
    expect(g).toBeGreaterThanOrEqual(0);
    expect(g).toBeLessThan(0.3);
    expect(b).toBe(0);
    expect(a).toBe(1);
  });

  it('has partial blue for a 3000 K star', () => {
    const [r, g, b] = scheme.starColor_(star(3000, 1)).color;

    expect(r).toBe(1);
    expect(g).toBeGreaterThan(0.5);
    expect(g).toBeLessThan(0.8);
    expect(b).toBeGreaterThan(0);
    expect(b).toBeLessThan(0.5);
  });

  it('is white at 6600 K and scales brightness by 0.65 per magnitude', () => {
    const [r, , b, a] = scheme.starColor_(star(6600, 1)).color;

    expect(r).toBe(1);
    expect(b).toBe(1);
    expect(a).toBeCloseTo(0.65 ** 2, 5);
  });

  it('turns blue-white above 6600 K and clamps brightness at the 0.08 floor', () => {
    const [r, g, b, a] = scheme.starColor_(star(20000, 3.4)).color;

    expect(r).toBeLessThan(1);
    expect(g).toBeLessThan(1);
    expect(b).toBe(1);
    expect(a).toBeCloseTo(0.65 ** 4.4, 5);
    expect(scheme.starColor_(star(20000, 3.4)).color[3]).toBeGreaterThan(0.08);
  });

  it('floors brightness for faint stars and clamps the temperature range', () => {
    const faint = scheme.starColor_(star(100000, 7)).color;
    const hot = scheme.starColor_(star(40000, 7)).color;

    expect(faint[3]).toBe(0.08);
    expect(faint.slice(0, 3)).toEqual(hot.slice(0, 3));
  });

  it('deselects a temperature-colored star whose magnitude class is hidden', () => {
    scheme.objectTypeFlags.starHi = false;

    expect(scheme.starColor_(star(5000, 1))).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });

    scheme.objectTypeFlags.starMed = false;
    expect(scheme.starColor_(star(5000, 4)).pickable).toBe(Pickable.No);

    scheme.objectTypeFlags.starLow = false;
    expect(scheme.starColor_(star(5000, 5)).pickable).toBe(Pickable.No);
  });
});

describe('CountryColorScheme.update', () => {
  const scheme = new CountryColorScheme();
  const deselected = () => ({ color: scheme.colorTheme.deselected, pickable: Pickable.No });

  beforeEach(() => {
    mockLocator();
    settingsManager.isShowPayloads = true;
    settingsManager.isShowRocketBodies = true;
    settingsManager.isShowDebris = true;
  });

  it('deselects everything in planetarium view', () => {
    mockLocator({ camera: CameraType.PLANETARIUM });

    expect(scheme.update(obj({ country: 'US' }))).toEqual(deselected());
  });

  it('returns the facility color decision for launch sites', () => {
    settingsManager.isDisableLaunchSites = true;

    expect(scheme.update(obj({ type: SpaceObjectType.LAUNCH_FACILITY }))).toEqual(deselected());
  });

  it('hides payloads, rocket bodies and debris when their setting is off', () => {
    settingsManager.isShowPayloads = false;
    expect(scheme.update(obj({ type: SpaceObjectType.PAYLOAD, country: 'US' }))).toEqual(deselected());
    settingsManager.isShowRocketBodies = false;
    expect(scheme.update(obj({ type: SpaceObjectType.ROCKET_BODY, country: 'US' }))).toEqual(deselected());
    settingsManager.isShowDebris = false;
    expect(scheme.update(obj({ type: SpaceObjectType.DEBRIS, country: 'US' }))).toEqual(deselected());
  });

  it('colors visible objects by country', () => {
    expect(scheme.update(obj({ type: SpaceObjectType.PAYLOAD, country: 'US' }))).toEqual({ color: scheme.colorTheme.countryUS, pickable: Pickable.Yes });
    expect(scheme.update(obj({ type: SpaceObjectType.ROCKET_BODY, country: 'US' })).pickable).toBe(Pickable.Yes);
    expect(scheme.update(obj({ type: SpaceObjectType.DEBRIS, country: 'US' })).pickable).toBe(Pickable.Yes);
    expect(scheme.update(obj({ type: SpaceObjectType.UNKNOWN, country: 'US' })).pickable).toBe(Pickable.Yes);
  });
});

describe('SunlightColorScheme.getNotInViewColor_', () => {
  const scheme = new SunlightColorScheme();
  const notInView = (sunStatus: number, over: Stub = {}) => {
    const sat = obj({ id: 1, vmag: 2, ...over });

    mockLocator({ inView: [0, 0], inSun: [0, sunStatus] });

    return (scheme as any).getNotInViewColor_(sat);
  };

  beforeEach(() => {
    scheme.objectTypeFlags.satHi = true;
    scheme.objectTypeFlags.satMed = true;
    scheme.objectTypeFlags.satLow = true;
  });

  it('deselects a satellite that is in view', () => {
    mockLocator({ inView: [0, 1], inSun: [0, SunStatus.SUN] });

    expect((scheme as any).getNotInViewColor_(obj({ id: 1 }))).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
  });

  it('uses the sunlit color for a sunlit satellite', () => {
    expect(notInView(SunStatus.SUN)).toEqual({ color: scheme.colorTheme.sunlight100, pickable: Pickable.Yes });
  });

  it('deselects a sunlit satellite when the high-sun option is off', () => {
    scheme.objectTypeFlags.satHi = false;

    expect(notInView(SunStatus.SUN).pickable).toBe(Pickable.No);
  });

  it('uses the penumbral color and respects its option', () => {
    expect(notInView(SunStatus.PENUMBRAL)).toEqual({ color: scheme.colorTheme.penumbral, pickable: Pickable.Yes });
    scheme.objectTypeFlags.satMed = false;
    expect(notInView(SunStatus.PENUMBRAL)).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
  });

  it('uses the umbral color, not pickable, and respects its option', () => {
    expect(notInView(SunStatus.UMBRAL)).toEqual({ color: scheme.colorTheme.umbral, pickable: Pickable.No });
    scheme.objectTypeFlags.satLow = false;
    expect(notInView(SunStatus.UMBRAL)).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
  });

  it('deselects a satellite with an unknown sun status', () => {
    expect(notInView(SunStatus.UNKNOWN)).toEqual({ color: scheme.colorTheme.deselected, pickable: Pickable.No });
  });
});
