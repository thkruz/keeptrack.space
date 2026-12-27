import { CatalogManager } from '@app/app/data/catalog-manager';
import { GroupType } from '@app/app/data/object-group';
import { OemSatellite } from '@app/app/objects/oem-satellite';
import { UiManager } from '@app/app/ui/ui-manager';
import { Pickable } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import { ColorScheme } from '@app/engine/rendering/color-schemes/color-scheme';
import { ObjectTypeColorScheme } from '@app/engine/rendering/color-schemes/object-type-color-scheme';
import { DotEditLog } from '@app/engine/rendering/dot-edits';
import { DotsManager } from '@app/engine/rendering/dots-manager';
import { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import * as getEl from '@app/engine/utils/get-el';
import { settingsManager } from '@app/settings/settings';
import { BaseObject, Degrees, Satellite, SpaceObjectType, TleLine1 } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { vi } from 'vitest';

const obj1 = defaultSat.clone();

obj1.type = SpaceObjectType.DEBRIS;
obj1.inclination = 175 as Degrees;
const obj2 = defaultSat.clone();

obj2.type = SpaceObjectType.DEBRIS;
obj2.inclination = 100 as Degrees;
const obj3 = defaultSat.clone();

obj3.type = SpaceObjectType.DEBRIS;
obj3.inclination = 75 as Degrees;
const obj4 = defaultSat.clone();

obj4.id = 0;
obj4.isMissile = () => true;
const obj5 = defaultSat.clone();

obj5.isStatic = () => true;
obj5.type = SpaceObjectType.STAR;
const obj6 = obj5.clone();

obj6.vmag = 5;
const obj7 = obj5.clone();

obj7.vmag = 4;
const obj8 = obj5.clone();

obj8.vmag = 3;
const obj9 = defaultSat.clone();

obj9.isStatic = () => true;
obj9.type = SpaceObjectType.LAUNCH_FACILITY;
const obj10 = defaultSat.clone();

obj10.id = 0;
obj10.vmag = 0;
const obj11 = defaultSat.clone();

obj11.id = 0;
obj11.vmag = 3;
const obj12 = defaultSat.clone();

obj12.id = 0;
obj12.vmag = 4;
const obj13 = defaultSat.clone();

obj13.id = 0;
obj13.vmag = 6;
const obj14 = defaultSat.clone();

obj14.id = 1;
obj14.vmag = 0;
const obj15 = defaultSat.clone();

obj15.id = 1;
obj15.vmag = 3;
const obj16 = defaultSat.clone();

obj16.id = 1;
obj16.vmag = 4;
const obj17 = defaultSat.clone();

obj17.id = 1;
obj17.vmag = 6;
const obj18 = defaultSat.clone();

obj18.id = 2;
obj18.vmag = 0;
const obj19 = defaultSat.clone();

obj19.id = 2;
obj19.vmag = 3;
const obj20 = defaultSat.clone();

obj20.id = 2;
obj20.vmag = 4;
const obj21 = defaultSat.clone();

obj21.id = 2;
obj21.vmag = 6;
const obj22 = defaultSat.clone();

obj22.type = SpaceObjectType.PAYLOAD;
const obj23 = defaultSat.clone();

obj23.type = SpaceObjectType.ROCKET_BODY;
const obj24 = defaultSat.clone();

obj24.type = SpaceObjectType.DEBRIS;
const obj25 = defaultSat.clone();

obj25.type = SpaceObjectType.SPECIAL;
const obj26 = defaultSat.clone();

obj26.type = SpaceObjectType.UNKNOWN;
const obj27 = defaultSat.clone();

obj27.type = null as unknown as SpaceObjectType;
const obj28 = defaultSat.clone();

obj28.inclination = 175 as Degrees;
const obj29 = defaultSat.clone();

obj29.inclination = 100 as Degrees;
const obj30 = defaultSat.clone();

obj30.inclination = 75 as Degrees;
const obj31 = defaultSat.clone();

obj31.isMissile = () => true;
const obj32 = defaultSat.clone();

obj32.isStatic = () => true;
const obj33 = defaultSat.clone();

obj33.isMarker = () => true;
const obj34 = defaultSat.clone();

obj34.sccNum = '1';
const obj35 = defaultSat.clone();

obj35.country = 'ANALSAT';
const obj36 = defaultSat.clone();

obj36.country = 'US';
const obj37 = defaultSat.clone();

obj37.country = 'PRC';
const obj38 = defaultSat.clone();

obj38.country = 'RU';
const obj39 = defaultSat.clone();

obj39.country = 'FR';
const obj40 = defaultSat.clone();

obj40.id = 0;
const obj41 = defaultSat.clone();

obj41.id = 1;
const obj42 = defaultSat.clone();

obj42.id = 2;
const obj43 = defaultSat.clone();

obj43.rcs = 0.005;
const obj44 = defaultSat.clone();

obj44.rcs = 0.01;
const obj45 = defaultSat.clone();

obj45.rcs = 0.05;
const obj46 = defaultSat.clone();

obj46.rcs = 0.1;
const obj47 = defaultSat.clone();

obj47.rcs = 0.5;
const obj48 = defaultSat.clone();

obj48.rcs = 1;
const obj49 = defaultSat.clone();

obj49.rcs = 5;
const obj50 = defaultSat.clone();

obj50.rcs = null;
const obj51 = defaultSat.clone();

obj51.type = SpaceObjectType.PAYLOAD;
const obj52 = defaultSat.clone();

obj52.type = SpaceObjectType.ROCKET_BODY;
const obj53 = defaultSat.clone();

obj53.type = SpaceObjectType.DEBRIS;
const obj54 = defaultSat.clone();

obj54.type = SpaceObjectType.SPECIAL;
const obj55 = defaultSat.clone();

obj55.type = SpaceObjectType.UNKNOWN;
const obj56 = defaultSat.clone();

obj56.type = SpaceObjectType.PAYLOAD_MANUFACTURER;
const obj57_ = defaultSat.clone();

obj57_.tle1 = '1 25544U 58067A   60265.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj57 = obj57_.clone();
const obj58_ = defaultSat.clone();

obj58_.tle1 = '1 25544U 58067A   90265.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj58 = obj58_.clone();
const obj59_ = defaultSat.clone();

obj59_.tle1 = '1 25544U 58067A   20265.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj59 = obj59_.clone();
const obj60_ = defaultSat.clone();

obj60_.tle1 = '1 25544U 58067A   22180.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj60 = obj60_.clone();
const obj61_ = defaultSat.clone();

obj61_.tle1 = '1 25544U 58067A   22330.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj61 = obj61_.clone();
const obj62_ = defaultSat.clone();

obj62_.tle1 = '1 25544U 58067A   22360.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj62 = obj62_.clone();
const obj63_ = defaultSat.clone();

obj63_.tle1 = '1 25544U 58067A   22365.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj63 = obj63_.clone();
const obj64_ = defaultSat.clone();

obj64_.tle1 = '1 25544U 58067A   23001.51736111  .00000000  00000-0  00000-0 0  9999' as TleLine1;
const obj64 = obj64_.clone();

const listOfSatsToTest = [
  defaultSat,
  obj1,
  obj2,
  obj3,
  obj4,
  obj5,
  obj6,
  obj7,
  obj8,
  obj9,
  obj10,
  obj11,
  obj12,
  obj13,
  obj14,
  obj15,
  obj16,
  obj17,
  obj18,
  obj19,
  obj20,
  obj21,
  obj22,
  obj23,
  obj24,
  obj25,
  obj26,
  obj27,
  obj28,
  obj29,
  obj30,
  obj31,
  obj32,
  obj33,
  obj34,
  obj35,
  obj36,
  obj37,
  obj38,
  obj39,
  obj40,
  obj41,
  obj42,
  obj43,
  obj44,
  obj45,
  obj46,
  obj47,
  obj48,
  obj49,
  obj50,
  obj51,
  obj52,
  obj53,
  obj54,
  obj55,
  obj56,
  obj57,
  obj58,
  obj59,
  obj60,
  obj61,
  obj62,
  obj63,
  obj64,
] as Satellite[];

const disableAllColorThemes = (colorSchemeManager: ColorSchemeManager) => {
  for (const flag of Object.keys(colorSchemeManager.objectTypeFlags)) {
    colorSchemeManager.objectTypeFlags[flag] = false;
  }
};

const testMultipleSats = (colorSchemeManager: ColorSchemeManager, listOfSatsToTest: BaseObject[], test): void => {
  listOfSatsToTest.forEach((sat) => {
    expect(() => test(sat)).not.toThrow();
  });

  disableAllColorThemes(colorSchemeManager);
  listOfSatsToTest.forEach((sat) => {
    expect(() => test(sat)).not.toThrow();
  });
};

// Test ColorSchemeManager class
describe('ColorSchemeManager', () => {
  let colorSchemeManager: ColorSchemeManager;

  beforeEach(() => {
    colorSchemeManager = new ColorSchemeManager();
    const renderer = new WebGLRenderer();

    renderer.init(settingsManager);
    renderer.glInit();

    colorSchemeManager.init(renderer);

    const dotsManagerInstance = ServiceLocator.getDotsManager();

    dotsManagerInstance.inViewData = new Int8Array([0, 1, 1]);
    dotsManagerInstance.inSunData = new Int8Array([2, 1, 1]);

    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    catalogManagerInstance.sensorMarkerArray = [1];
  });

  it('should be able to create a new instance', () => {
    expect(colorSchemeManager).toBeDefined();
  });

  // Test age of elset color scheme
  it('should be able to get age of elset color scheme', () => {
    const test = (sat: BaseObject) =>
      colorSchemeManager.colorSchemeInstances.GpAgeColorScheme.update(sat, {
        jday: 1,
        year: 23,
      });

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test countries color scheme
  it('should be able to get countries color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.colorSchemeInstances.CountryColorScheme.update(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test default color scheme
  it('should be able to get default color scheme', () => {
    const test = (sat: BaseObject) => Object.values(colorSchemeManager.colorSchemeInstances)[0].update(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);

    const dotsManagerInstance = ServiceLocator.getDotsManager();

    dotsManagerInstance.inViewData = new Int8Array([0, 0, 0]);
    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test group color scheme
  it('should be able to get group color scheme', () => {
    const group = ServiceLocator.getGroupsManager().createGroup(GroupType.SCC_NUM, [1]);

    ServiceLocator.getGroupsManager().selectGroup(group);
    const test = (sat: BaseObject) => Object.values(colorSchemeManager.colorSchemeInstances)[0].updateGroup(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test isDebrisOff color scheme
  it('should be able to get isDebrisOff color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.isDebrisOff(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test isInViewOff color scheme
  it('should be able to get isInViewOff color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.isInViewOff(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test isOperationalPayloadOff color scheme
  it('should be able to get isOperationalPayloadOff color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.isOperationalPayloadOff(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test isNonOperationalPayloadOff color scheme
  it('should be able to get isNonOperationalPayloadOff color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.isNonOperationalPayloadOff(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test isRocketBodyOff color scheme
  it('should be able to get isRocketBodyOff color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.isRocketBodyOff(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test groupCountries color scheme
  it('should be able to get lostobjects color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.colorSchemeInstances.CountryColorScheme.updateGroup(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test rcs color scheme
  it('should be able to get rcs color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.colorSchemeInstances.RcsColorScheme.update(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test smallsats color scheme
  it('should be able to get smallsats color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.colorSchemeInstances.SmallSatColorScheme.update(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test velocity color scheme
  it('should be able to get velocity color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.colorSchemeInstances.VelocityColorScheme.update(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test sunlight color scheme
  it('should be able to get sunlight color scheme', () => {
    const test = (sat: BaseObject) => colorSchemeManager.colorSchemeInstances.SunlightColorScheme.update(sat);

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });

  // Test reloadColors
  it('should be able to reload colors', () => {
    const test = () => colorSchemeManager.reloadColors();

    expect(test).not.toThrow();
  });

  // Test neighbors color scheme
  it('should be able to get neighbors color scheme', () => {
    const orbitDensityMatrix: number[][] = [];

    for (let i = 0; i < 180; i++) {
      const innerMatrix: number[] = [];

      for (let j = 0; j < 500; j++) {
        innerMatrix.push(i);
      }
      orbitDensityMatrix.push(innerMatrix);
    }

    const test = (sat: BaseObject) =>
      colorSchemeManager.colorSchemeInstances.OrbitalPlaneDensityColorScheme.update(sat, {
        orbitalPlaneDensity: orbitDensityMatrix,
        orbitalPlaneDensityMax: 180,
      });

    testMultipleSats(colorSchemeManager, listOfSatsToTest, test);
  });
});

// Generated by Qodo Gen

describe('ColorSchemeManager Block 2', () => {
  // Setting a color scheme updates the current scheme and recalculates color buffers
  it('should update current color scheme and recalculate color buffers when setColorScheme is called', () => {
    // Arrange
    const mockRenderer = { gl: { createBuffer: vi.fn().mockReturnValue({}), bindBuffer: vi.fn(), bufferData: vi.fn(), bufferSubData: vi.fn() } };
    const mockDotsManager = { edits: new DotEditLog(), buffers: { color: null, pickability: null } };
    const mockUiManager = { colorSchemeChangeAlert: vi.fn(), toast: vi.fn() };
    const mockCatalogManager = { numObjects: 10, satCruncherThread: { worker: { postMessage: vi.fn() } } };

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(mockRenderer as unknown as WebGLRenderer);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager as unknown as DotsManager);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(mockUiManager as unknown as UiManager);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager as unknown as CatalogManager);

    const emitSpy = vi.spyOn(EventBus.getInstance(), 'emit');

    const colorSchemeManager = new ColorSchemeManager();
    const renderer = new WebGLRenderer();

    renderer.init(settingsManager);
    renderer.glInit();

    colorSchemeManager.init(renderer);
    colorSchemeManager.colorBuffer = {};
    colorSchemeManager.pickableBuffer = {};
    colorSchemeManager.calculateColorBuffers = vi.fn();

    const mockColorScheme = new ObjectTypeColorScheme();

    // Act
    colorSchemeManager.setColorScheme(mockColorScheme, true);

    // Assert
    expect(emitSpy).toHaveBeenCalledWith(EventBusEvent.colorSchemeLayerChange, mockColorScheme.id);
    expect(mockUiManager.colorSchemeChangeAlert).toHaveBeenCalledWith(mockColorScheme);
    expect(colorSchemeManager.currentColorScheme).toBe(colorSchemeManager.colorSchemeInstances[mockColorScheme.id]);
    expect(colorSchemeManager.currentColorSchemeUpdate).toBe(colorSchemeManager.colorSchemeInstances[mockColorScheme.id].update);
    expect(colorSchemeManager.calculateColorBuffers).toHaveBeenCalledWith(true);
    expect(mockDotsManager.buffers.color).toBe(colorSchemeManager.colorBuffer);
    expect(mockDotsManager.buffers.pickability).toBe(colorSchemeManager.pickableBuffer);
  });

  // Handling invalid or missing color schemes by falling back to default scheme
  it('should fall back to default color scheme when an invalid scheme is provided', () => {
    // Arrange
    const mockRenderer = { gl: { createBuffer: vi.fn().mockReturnValue({}), bindBuffer: vi.fn(), bufferData: vi.fn(), bufferSubData: vi.fn() } };
    const mockDotsManager = { edits: new DotEditLog(), buffers: { color: null, pickability: null } };
    const mockUiManager = { colorSchemeChangeAlert: vi.fn(), toast: vi.fn() };
    const mockCatalogManager = { numObjects: 10, satCruncherThread: { worker: { postMessage: vi.fn() } } };

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(mockRenderer as unknown as WebGLRenderer);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager as unknown as DotsManager);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(mockUiManager as unknown as UiManager);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager as unknown as CatalogManager);

    errorManagerInstance.log = vi.fn();

    const colorSchemeManager = new ColorSchemeManager();
    const renderer = new WebGLRenderer();

    renderer.init(settingsManager);
    renderer.glInit();

    colorSchemeManager.init(renderer);
    colorSchemeManager.colorBuffer = {};
    colorSchemeManager.pickableBuffer = {};
    colorSchemeManager.calculateColorBuffers = vi.fn();

    settingsManager.defaultColorScheme = 'DefaultColorScheme';

    // Create an invalid color scheme (not an instance of ColorScheme)
    const invalidColorScheme = { id: 'InvalidScheme' };

    // Act
    colorSchemeManager.setColorScheme(invalidColorScheme as ColorScheme, false);

    // Assert
    expect(errorManagerInstance.log).toHaveBeenCalled();
    expect(colorSchemeManager.currentColorSchemeUpdate).toBe(Object.values(colorSchemeManager.colorSchemeInstances)[0].update);
    expect(colorSchemeManager.calculateColorBuffers).toHaveBeenCalledWith(false);
  });

  // Handling partial coloring when not all objects need to be recolored
  it('should calculate color buffers partially when not all objects need recoloring', () => {
    // Arrange
    const mockRenderer = { gl: { createBuffer: vi.fn().mockReturnValue({}), bindBuffer: vi.fn(), bufferData: vi.fn(), bufferSubData: vi.fn() } };
    const mockDotsManager = { edits: new DotEditLog(), buffers: { color: null, pickability: null }, inViewData: {} };
    const mockCatalogManager = { numObjects: 10, objectCache: new Array(10).fill({}), satCruncherThread: { worker: { postMessage: vi.fn() } } };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager as unknown as DotsManager);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager as unknown as CatalogManager);
    window.settingsManager.dotsOnScreen = 10;
    window.settingsManager.dotsPerColor = 5;

    const colorSchemeManager = new ColorSchemeManager();

    colorSchemeManager.init(mockRenderer as unknown as WebGLRenderer);
    // calculateColorBuffers bails out until the typed arrays exist
    colorSchemeManager.colorData = new Float32Array(40);
    colorSchemeManager.pickableData = new Int8Array(10);
    // Same scheme as last time, so only a window of dotsPerColor dots is recolored
    colorSchemeManager.currentColorScheme =
      colorSchemeManager.colorSchemeInstances[window.settingsManager.defaultColorScheme] ?? Object.values(colorSchemeManager.colorSchemeInstances)[0];
    colorSchemeManager.lastColorScheme = colorSchemeManager.currentColorScheme;
    colorSchemeManager.isUseGroupColorScheme = false;
    const calculateBufferData = vi.fn();

    (colorSchemeManager as unknown as { calculateBufferData_: typeof calculateBufferData }).calculateBufferData_ = calculateBufferData;

    // Act
    colorSchemeManager.calculateColorBuffers(false);

    // Assert
    expect(calculateBufferData).toHaveBeenCalledTimes(5);
  });

  // Handling disabled satellites based on various settings flags
  it('should return transparent, unpickable color information for satellites hidden by a filter', () => {
    // Arrange
    const previousDebris = settingsManager.filter.debris;

    settingsManager.filter.debris = false;
    const colorSchemeManager = new ColorSchemeManager();
    const debris = { id: 1, name: 'DEBRIS', type: SpaceObjectType.DEBRIS } as unknown as BaseObject;

    try {
      // Act
      // eslint-disable-next-line dot-notation
      const result = colorSchemeManager['getColorIfDisabledSat_']([debris], 0);

      // Assert
      expect(result).toEqual({ color: [0, 0, 0, 0], pickable: Pickable.No });
    } finally {
      settingsManager.filter.debris = previousDebris;
    }
  });

  // Managing WebGL buffer creation failures
  it('should handle WebGL buffer creation failure gracefully', () => {
    // Arrange
    const mockRenderer = {
      gl: {
        createBuffer: vi.fn().mockReturnValue(null), // Simulate buffer creation failure
        bindBuffer: vi.fn(),
        bufferData: vi.fn(),
        bufferSubData: vi.fn(),
      },
    };
    const mockDotsManager = { edits: new DotEditLog(), buffers: { color: null, pickability: null } };
    const mockCatalogManager = { numObjects: 10, satCruncherThread: { worker: { postMessage: vi.fn() } } };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager as unknown as DotsManager);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager as unknown as CatalogManager);

    const colorSchemeManager = new ColorSchemeManager();

    // Act
    expect(() => colorSchemeManager.init(mockRenderer as unknown as WebGLRenderer)).not.toThrow();
    expect(() => colorSchemeManager.calculateColorBuffers(true)).not.toThrow();

    // Assert
    expect(mockRenderer.gl.createBuffer).toHaveBeenCalled();
    expect(colorSchemeManager.colorBuffer).toBeNull();
    expect(colorSchemeManager.pickableBuffer).toBeNull();
    expect(mockDotsManager.buffers.color).toBeNull();
    expect(mockDotsManager.buffers.pickability).toBeNull();
  });

  // Handling velocity-specific coloring which requires additional data
  it('should calculate buffer data with velocity when current color scheme is VelocityColorScheme', () => {
    // Arrange
    const mockRenderer = { gl: { createBuffer: vi.fn().mockReturnValue({}), bindBuffer: vi.fn(), bufferData: vi.fn(), bufferSubData: vi.fn() } };
    const mockDotsManager = { getSatVel: vi.fn().mockReturnValue(new Float32Array([1, 2, 3, 4, 5, 6])), edits: new DotEditLog(), buffers: { color: null, pickability: null } };
    const mockCatalogManager = { objectCache: [{ id: 1 }, { id: 2 }], numObjects: 2 };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager as unknown as DotsManager);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager as unknown as CatalogManager);
    window.settingsManager.dotsOnScreen = 2;
    window.settingsManager.dotsPerColor = 2;

    const colorSchemeManager = new ColorSchemeManager();

    colorSchemeManager.init(mockRenderer as unknown as WebGLRenderer);
    colorSchemeManager.colorData = new Float32Array(8);
    colorSchemeManager.pickableData = new Int8Array(2);
    colorSchemeManager.currentColorScheme = colorSchemeManager.colorSchemeInstances.VelocityColorScheme;
    colorSchemeManager.isUseGroupColorScheme = false;
    const calculateBufferData = vi.fn();

    (colorSchemeManager as unknown as { calculateBufferData_: typeof calculateBufferData }).calculateBufferData_ = calculateBufferData;

    // Act
    colorSchemeManager.calculateColorBuffers(true);

    // Assert
    expect(mockDotsManager.getSatVel).toHaveBeenCalled();
    expect(calculateBufferData).toHaveBeenCalledTimes(2);
    expect((mockCatalogManager.objectCache[0] as unknown as { totalVelocity: number }).totalVelocity).toBeCloseTo(Math.sqrt(14));
    expect((mockCatalogManager.objectCache[1] as unknown as { totalVelocity: number }).totalVelocity).toBeCloseTo(Math.sqrt(77));
  });

  // Dealing with color scheme changes during active searches or watchlist views
  it('should stop using the group color scheme when search is empty and watchlist is not active', () => {
    // Arrange
    const mockRenderer = { gl: { createBuffer: vi.fn().mockReturnValue({}), bindBuffer: vi.fn(), bufferData: vi.fn(), bufferSubData: vi.fn() } };
    const mockDotsManager = { edits: new DotEditLog(), buffers: { color: null, pickability: null } };
    const mockUiManager = { searchManager: { getCurrentSearch: vi.fn().mockReturnValue('') }, toast: vi.fn() };
    const mockCatalogManager = { numObjects: 0, objectCache: [], satCruncherThread: { worker: { postMessage: vi.fn() } } };
    const mockWatchlistMenu = { style: { transform: 'translateX(-100px)' } };

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(mockRenderer as unknown as WebGLRenderer);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(mockDotsManager as unknown as DotsManager);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(mockUiManager as unknown as UiManager);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager as unknown as CatalogManager);
    // Spy on getEl and return mockWatchlistMenu
    vi.spyOn(getEl, 'getEl').mockReturnValue(mockWatchlistMenu as HTMLElement);

    const colorSchemeManager = new ColorSchemeManager();
    const renderer = new WebGLRenderer();

    renderer.init(settingsManager);
    renderer.glInit();

    colorSchemeManager.init(renderer);
    const validScheme = Object.values(colorSchemeManager.colorSchemeInstances)[0];
    const debugSpy = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
    window.settingsManager.dotsOnScreen = 0;
    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ hoveringSat: -1 } as never);

    colorSchemeManager.currentColorScheme = validScheme;
    colorSchemeManager.colorData = new Float32Array([1, 2, 3, 4, 5]);
    colorSchemeManager.pickableData = new Int8Array(5);
    colorSchemeManager.isUseGroupColorScheme = true;
    colorSchemeManager.setColorScheme = vi.fn();

    // Act
    colorSchemeManager.calculateColorBuffers();

    // Assert
    expect(debugSpy).not.toHaveBeenCalled();
    expect(colorSchemeManager.isUseGroupColorScheme).toBe(false);
    expect(colorSchemeManager.currentColorScheme).toBe(validScheme);
  });

  it('should replace an invalid color scheme with the default one', () => {
    const mockRenderer = { gl: { createBuffer: vi.fn().mockReturnValue({}), bindBuffer: vi.fn(), bufferData: vi.fn(), bufferSubData: vi.fn() } };
    const mockCatalogManager = { numObjects: 0, objectCache: [], satCruncherThread: { worker: { postMessage: vi.fn() } } };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ edits: new DotEditLog(), buffers: { color: null, pickability: null } } as unknown as DotsManager);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(mockCatalogManager as unknown as CatalogManager);
    const debugSpy = vi.spyOn(errorManagerInstance, 'debug').mockImplementation(() => undefined);
    window.settingsManager.dotsOnScreen = 0;
    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ hoveringSat: -1 } as never);

    const colorSchemeManager = new ColorSchemeManager();

    colorSchemeManager.init(mockRenderer as unknown as WebGLRenderer);
    colorSchemeManager.currentColorScheme = 'notDefault' as unknown as ColorScheme;
    colorSchemeManager.colorData = new Float32Array([1, 2, 3, 4, 5]);
    colorSchemeManager.pickableData = new Int8Array(5);
    colorSchemeManager.isUseGroupColorScheme = false;
    colorSchemeManager.setColorScheme = vi.fn();

    colorSchemeManager.calculateColorBuffers();

    expect(debugSpy).not.toHaveBeenCalled();
    expect(colorSchemeManager.currentColorScheme).toBe(Object.values(colorSchemeManager.colorSchemeInstances)[0]);
  });

  describe('orbit-altitude filters with OemSatellite', () => {
    // OemSatellite passes isSatellite() but has no apogee/eccentricity. The
    // pre-fix filters compared `(obj as Satellite).apogee < N`, which is
    // `undefined < N` = false — the filter quietly failed to apply to OEM
    // objects. After the fix, the methods short-circuit on `instanceof Satellite`.
    let csm: ColorSchemeManager;

    beforeEach(() => {
      csm = new ColorSchemeManager();
    });

    const makeFakeOemSat = (overrides: Partial<OemSatellite> = {}): OemSatellite => {
      const fake = Object.assign(Object.create(OemSatellite.prototype) as OemSatellite, {
        id: 999,
        type: SpaceObjectType.PAYLOAD,
        sccNum: '',
        ...overrides,
      });

      return fake;
    };

    const filterMethods: (keyof ColorSchemeManager)[] = ['isvLeoSatOff', 'isLeoSatOff', 'isMeoSatOff', 'isHeoSatOff', 'isGeoSatOff', 'isXGeoSatOff'];

    filterMethods.forEach((method) => {
      it(`${method} returns false for an OemSatellite (instead of silently failing the filter)`, () => {
        const oem = makeFakeOemSat();

        settingsManager.filter = {
          vLEOSatellites: false,
          lEOSatellites: false,
          mEOSatellites: false,
          hEOSatellites: false,
          gEOSatellites: false,
          xGEOSatellites: false,
        } as typeof settingsManager.filter;

        const result = (csm[method] as (obj: BaseObject) => boolean)(oem as BaseObject);

        expect(result).toBe(false);
      });
    });
  });
});
