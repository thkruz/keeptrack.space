import { OemSatellite } from '@app/app/objects/oem-satellite';
import { SatSelection } from '@app/app/ui/sat-selection';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { SolarBody, ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { hasSettingsContribution, ISettingToggleControl } from '@app/engine/plugins/core/plugin-capabilities';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { PlanetsMenuPlugin } from '@app/plugins/planets-menu/planets-menu';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { Kilometers, Satellite, SpaceObjectType, TemeVec3, WGS84_A } from '@ootk/src/main';
import { vi } from 'vitest';
import { defaultSat, defaultSensor } from '../../../../test/environment/apiMocks';
import { setupStandardEnvironment } from '../../../../test/environment/standard-env';
import { standardPluginSuite, websiteInit } from '../../../../test/generic-tests';

describe('SelectSatManager_dots', () => {
  let selectSatManager: SelectSatManager;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    selectSatManager = new SelectSatManager();
  });

  standardPluginSuite(SelectSatManager, 'SelectSatManager');

  it('emits focusChanged once per selection, after primarySatObj is set, with no primary==secondary state', () => {
    const sat = new Satellite(defaultSat);

    sat.position = { x: 10000, y: 10000, z: 10000 } as any;
    ServiceLocator.getCatalogManager().objectCache = [sat];
    ServiceLocator.getColorSchemeManager().colorData = new Array(100).fill(0) as unknown as Float32Array<ArrayBuffer>;
    ServiceLocator.getDotsManager().sizeData = new Array(100).fill(0) as unknown as Int8Array;
    ServiceLocator.getDotsManager().positionData = new Array(100).fill(0) as unknown as Float32Array;
    selectSatManager.setSecondarySat(0, true);
    const seen: [number, number, number | undefined][] = [];

    EventBus.getInstance().on(EventBusEvent.focusChanged, (p: number, s: number) => {
      seen.push([p, s, selectSatManager.primarySatObj?.id]);
    });
    selectSatManager.selectSat(0);

    expect(seen).toEqual([[0, -1, 0]]);
  });

  it('should be able to select a satellite', () => {
    const sat = new Satellite(defaultSat);

    sat.position = { x: 10000, y: 10000, z: 10000 } as any;
    ServiceLocator.getCatalogManager().objectCache = [sat];
    ServiceLocator.getColorSchemeManager().colorData = new Array(100).fill(0) as unknown as Float32Array<ArrayBuffer>;
    ServiceLocator.getDotsManager().sizeData = new Array(100).fill(0) as unknown as Int8Array;
    ServiceLocator.getDotsManager().positionData = new Array(100).fill(0) as unknown as Float32Array;

    selectSatManager.selectSat(0);
    expect(selectSatManager.selectedSat).toBe(0);

    selectSatManager.checkIfSelectSatVisible();
  });

  it('should not write past the color buffer when lastSelectedSat is stale (no buffer overflow)', () => {
    // colorData holds 5 objects (20 floats / 4). The previously-selected id (10)
    // still resolves to a real object but lies beyond the (since-shrunk) color buffer.
    const colorData = new Float32Array(20);

    ServiceLocator.getColorSchemeManager().colorData = colorData as unknown as Float32Array<ArrayBuffer>;
    ServiceLocator.getDotsManager().sizeData = new Int8Array(5) as unknown as Int8Array;
    ServiceLocator.getDotsManager().positionData = new Array(20).fill(0) as unknown as Float32Array;

    const currentSat = new Satellite({ ...defaultSat, id: 0 });

    currentSat.position = { x: 10000, y: 10000, z: 10000 } as any;
    ServiceLocator.getCatalogManager().objectCache = [currentSat];

    // getObject still returns a valid object for the stale id (simulating a reload
    // where the id is in range of the cache but not the color buffer).
    const staleSat = new Satellite({ ...defaultSat, id: 10 });

    ServiceLocator.getCatalogManager().getObject = vi.fn((id: number) => (id === 10 ? staleSat : currentSat)) as any;

    // Simulate a stale id left over from a larger catalog that has since been reloaded.
    (SatSelection.getInstance() as any).lastSelectedSat_ = 10;

    const gl = ServiceLocator.getRenderer().gl;
    const bufferSubDataSpy = vi.spyOn(gl, 'bufferSubData');

    expect(() => (SatSelection.getInstance() as any).updateDotSizeAndColor_(0)).not.toThrow();

    // No color-buffer write should target the stale (out-of-range) object's byte offset.
    const colorByteLength = colorData.length * Float32Array.BYTES_PER_ELEMENT;
    const staleOffset = 10 * 4 * Float32Array.BYTES_PER_ELEMENT;

    expect(staleOffset).toBeGreaterThanOrEqual(colorByteLength);
    for (const call of bufferSubDataSpy.mock.calls) {
      expect(call[1]).not.toBe(staleOffset);
    }
  });

  it('should be able to select a sensor dot', () => {
    selectSatManager.init();

    websiteInit(new SatInfoBox());
    ServiceLocator.getColorSchemeManager().colorData = new Array(100).fill(0) as unknown as Float32Array<ArrayBuffer>;
    ServiceLocator.getDotsManager().sizeData = new Array(100).fill(0) as unknown as Int8Array;
    ServiceLocator.getDotsManager().positionData = new Array(100).fill(0) as unknown as Float32Array;
    ServiceLocator.getCatalogManager().objectCache = [defaultSensor as DetailedSensor];
    expect(() => selectSatManager.selectSat(0)).not.toThrow();
  });
});
describe('SelectSatManager_class', () => {
  let selectSatManager: SelectSatManager;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    selectSatManager = new SelectSatManager();

    ServiceLocator.getCatalogManager().objectCache = [new Satellite(defaultSat), new Satellite({ ...defaultSat, id: 1 })];
    // Set all satellites to active
    ServiceLocator.getCatalogManager().objectCache.forEach((sat) => {
      sat.active = true;
      (sat as unknown as { position: TemeVec3 }).position = {
        x: 10000 as Kilometers,
        y: 10000 as Kilometers,
        z: 10000 as Kilometers,
      } as TemeVec3;
    });
  });

  it('should reset selected satellite when selectSatReset_ is called', () => {
    selectSatManager.selectSat(1);
    expect(selectSatManager.selectedSat).toBe(1);

    (SatSelection.getInstance() as any).selectSatReset_();
    expect(selectSatManager.selectedSat).toBe(-1);
  });

  it('clears isZoomIn on deselect so the zoom-out to Earth is not cancelled (#514)', () => {
    selectSatManager.selectSat(0);
    const cam = ServiceLocator.getMainCamera();

    cam.state.isZoomIn = true;
    cam.state.camZoomSnappedOnSat = false;
    const exitSpy = vi.spyOn(cam, 'exitFixedToSat').mockImplementation(() => undefined);

    selectSatManager.selectSat(-1);

    expect(exitSpy).toHaveBeenCalled();
    expect(cam.state.isZoomIn).toBe(false);
    expect(selectSatManager.selectedSat).toBe(-1);
  });

  it('clears primary identity when the requested object is inactive', () => {
    selectSatManager.selectSat(0);
    const inactive = ServiceLocator.getCatalogManager().objectCache[1];

    inactive.active = false;
    selectSatManager.selectSat(1);
    expect(selectSatManager.selectedSat).toBe(-1);
    expect(selectSatManager.primarySatObj.id).toBe(-1);
  });

  it('should switch primary and secondary satellites', () => {
    selectSatManager.selectSat(0);
    selectSatManager.setSecondarySat(1);

    selectSatManager.switchPrimarySecondary();

    expect(selectSatManager.selectedSat).toBe(1);
    expect(selectSatManager.secondarySat).toBe(0);
  });

  it('should refocus the camera on the new primary when swapping', () => {
    selectSatManager.selectSat(0);
    selectSatManager.setSecondarySat(1);

    // The camera refocus happens inside selectSat's full selection path, which the old
    // id-only setSelectedSat_ shortcut skipped. Assert the new primary is routed through
    // selectSat (the previous secondary), not just assigned.
    const selectSatSpy = vi.spyOn(SatSelection.getInstance(), 'select');

    selectSatManager.switchPrimarySecondary();

    expect(selectSatSpy).toHaveBeenCalledWith(1);
    expect(selectSatManager.selectedSat).toBe(1);
  });

  it('should select the previous satellite', () => {
    selectSatManager.selectSat(1);
    expect(selectSatManager.lastSelectedSat()).toBe(1);
    selectSatManager.selectPrevSat();

    expect(selectSatManager.selectedSat).toBe(0);
  });

  it('should select the next satellite', () => {
    selectSatManager.selectSat(0);
    expect(selectSatManager.lastSelectedSat()).toBe(0);
    selectSatManager.selectNextSat();

    expect(selectSatManager.selectedSat).toBe(1);
  });

  it('should handle invalid satellite selection gracefully', () => {
    ServiceLocator.getCatalogManager().getObject = vi.fn().mockReturnValue(null);

    selectSatManager.selectSat(999);
    expect(selectSatManager.selectedSat).toBe(-1);
  });

  it('should update dot size and color when a satellite is selected', () => {
    const updateDotSizeAndColorSpy = vi.spyOn(SatSelection.getInstance() as any, 'updateDotSizeAndColor_');

    ServiceLocator.getCatalogManager().objectCache = [new Satellite({ ...defaultSat, ...{ id: 0, type: SpaceObjectType.PAYLOAD } })];
    ServiceLocator.getCatalogManager().objectCache.forEach((sat) => {
      sat.active = true;
      (sat as unknown as { position: TemeVec3 }).position = {
        x: 10000 as Kilometers,
        y: 10000 as Kilometers,
        z: 10000 as Kilometers,
      } as TemeVec3;
    });

    selectSatManager.selectSat(0);

    expect(updateDotSizeAndColorSpy).toHaveBeenCalledWith(0);
  });

  it('should not select a satellite inside the Earth', () => {
    ServiceLocator.getCatalogManager().objectCache = [{ id: 0, active: true, position: { x: 0, y: 0, z: 0 }, type: SpaceObjectType.PAYLOAD } as Satellite];

    const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast');

    selectSatManager.selectSat(0);

    // The code uses t7e() for localization
    expect(toastSpy).toHaveBeenCalledWith(expect.any(String), ToastMsgType.caution);
    expect(selectSatManager.selectedSat).toBe(-1);
  });

  it('should handle switching to a non-existent secondary satellite', () => {
    expect(selectSatManager.secondarySatObj).toBe(null);
    selectSatManager.setSecondarySat(0);
    expect(selectSatManager.secondarySatObj).not.toBe(null);
    selectSatManager.setSecondarySat(999);
    expect(selectSatManager.secondarySatObj).toBe(null);
  });

  it('should clear selected orbit when deselecting a satellite', () => {
    (ServiceLocator.getCatalogManager().objectCache[0] as unknown as { position: TemeVec3 }).position = {
      x: 10000 as Kilometers,
      y: 10000 as Kilometers,
      z: 10000 as Kilometers,
    } as TemeVec3;
    const clearSelectOrbitSpy = vi.spyOn(ServiceLocator.getOrbitManager(), 'clearSelectOrbit');

    selectSatManager.selectSat(0);

    expect(selectSatManager.lastSelectedSat()).toBe(0);

    selectSatManager.selectSat(-1);
    expect(selectSatManager.lastSelectedSat()).toBe(-1);

    expect(clearSelectOrbitSpy).toHaveBeenCalled();
  });

  it('should handle satellite selection with no active satellites', () => {
    ServiceLocator.getCatalogManager().objectCache.forEach((sat) => {
      sat.active = false;
    });

    selectSatManager.selectSat(0);

    expect(selectSatManager.selectedSat).toBe(-1);
  });

  it('should handle satellite selection with no satellites in cache', () => {
    ServiceLocator.getCatalogManager().objectCache = [];

    selectSatManager.selectSat(0);

    expect(selectSatManager.selectedSat).toBe(-1);
  });

  it('should handle selectPrevSat wrapping to last satellite', () => {
    const activeSats = ServiceLocator.getCatalogManager().getActiveSats();
    const lastSatId = activeSats[activeSats.length - 1].id;

    selectSatManager.selectSat(0);
    selectSatManager.selectPrevSat();

    expect(selectSatManager.selectedSat).toBe(lastSatId);
  });

  it('should handle selectNextSat wrapping to first satellite', () => {
    const activeSats = ServiceLocator.getCatalogManager().getActiveSats();
    const lastSatId = activeSats[activeSats.length - 1].id;

    selectSatManager.selectSat(lastSatId);
    selectSatManager.selectNextSat();

    expect(selectSatManager.selectedSat).toBe(0);
  });

  it('should return correct keyboard shortcuts', () => {
    const shortcuts = selectSatManager.getKeyboardShortcuts();

    expect(shortcuts).toHaveLength(4);
    expect(shortcuts[0].key).toBe('[');
    expect(shortcuts[1].key).toBe(']');
    expect(shortcuts[2].key).toBe('{');
    expect(shortcuts[3].key).toBe('}');
  });

  it('should not select satellite when isDisableSelectSat is true', () => {
    settingsManager.isDisableSelectSat = true;

    selectSatManager.selectSat(0);

    expect(selectSatManager.selectedSat).toBe(-1);

    settingsManager.isDisableSelectSat = false;
  });

  it('should not set secondary satellite when isDisableSelectSat is true', () => {
    settingsManager.isDisableSelectSat = true;

    selectSatManager.setSecondarySat(1);

    expect(selectSatManager.secondarySat).toBe(-1);

    settingsManager.isDisableSelectSat = false;
  });

  it('should clear secondary satellite when selecting same as primary', () => {
    selectSatManager.selectSat(0);
    selectSatManager.setSecondarySat(1);

    expect(selectSatManager.secondarySat).toBe(1);

    selectSatManager.setSecondarySat(0);

    expect(selectSatManager.selectedSat).toBe(-1);
  });

  it('should clear primary satellite when setting secondary to same value', () => {
    selectSatManager.selectSat(1);
    selectSatManager.setSecondarySat(0);

    expect(selectSatManager.selectedSat).toBe(1);

    selectSatManager.setSecondarySat(1);

    expect(selectSatManager.selectedSat).toBe(-1);
    expect(selectSatManager.primarySatObj.id).toBe(-1);
  });

  it('should clear the secondary orbit when the secondary is cleared', () => {
    selectSatManager.selectSat(0);
    selectSatManager.setSecondarySat(1);
    expect(selectSatManager.secondarySat).toBe(1);

    const clearSelectOrbit = vi.spyOn(ServiceLocator.getOrbitManager(), 'clearSelectOrbit');

    selectSatManager.setSecondarySat(-1);

    expect(selectSatManager.secondarySat).toBe(-1);
    expect(selectSatManager.secondarySatObj).toBeNull();
    expect(clearSelectOrbit).toHaveBeenCalledWith(true);
  });

  it('should toast a confirmation when a secondary satellite is set', () => {
    selectSatManager.selectSat(0);

    // toast is a shared mock in the test env, so clear accumulated calls first.
    const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast');

    toastSpy.mockClear();
    selectSatManager.setSecondarySat(1);

    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining(':'), expect.anything());
  });

  it('should not toast when the secondary is cleared', () => {
    selectSatManager.selectSat(0);
    selectSatManager.setSecondarySat(1);

    const toastSpy = vi.spyOn(ServiceLocator.getUiManager(), 'toast');

    toastSpy.mockClear();
    selectSatManager.setSecondarySat(-1);

    expect(toastSpy).not.toHaveBeenCalled();
  });

  it('should handle getSelectedSat method', () => {
    selectSatManager.selectSat(0);

    const selectedSat = selectSatManager.getSelectedSat();

    expect(selectedSat).toBeDefined();
    expect(selectedSat.id).toBe(0);
  });

  it('should update lastSelectedSat when value is provided', () => {
    selectSatManager.lastSelectedSat(5);

    expect(selectSatManager.lastSelectedSat()).toBe(5);
  });

  it('should return lastSelectedSat without updating when no value provided', () => {
    selectSatManager.lastSelectedSat(3);

    const result = selectSatManager.lastSelectedSat();

    expect(result).toBe(3);
  });

  it('should handle invalid covariance matrix for primary satellite', () => {
    const invalidSat = new Satellite({
      ...defaultSat,
      id: 0,
      type: SpaceObjectType.PAYLOAD,
    });

    ServiceLocator.getCatalogManager().objectCache = [invalidSat];
    invalidSat.active = true;
    invalidSat.position = { x: 10000 as Kilometers, y: 10000 as Kilometers, z: 10000 as Kilometers };

    selectSatManager.selectSat(0);

    expect(selectSatManager.primarySatCovMatrix).toBeDefined();
  });
});

describe('SelectSatManager settings contribution', () => {
  let plugin: SelectSatManager;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new SelectSatManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('advertises a settings contribution', () => {
    expect(hasSettingsContribution(plugin)).toBe(true);
  });

  it('contributes a single toggle bound to settingsManager.isFocusOnSatelliteWhenSelected', () => {
    const contribution = plugin.getSettingsContribution();

    expect(contribution.sectionId).toBe('SelectSatManager');
    expect(contribution.controls).toHaveLength(1);
    const control = contribution.controls[0];

    expect(control.type).toBe('toggle');
    expect(control.id).toBe('focusOnSatWhenSelected');

    settingsManager.isFocusOnSatelliteWhenSelected = false;
    expect((control as ISettingToggleControl).get()).toBe(false);
    settingsManager.isFocusOnSatelliteWhenSelected = true;
    expect((control as ISettingToggleControl).get()).toBe(true);
  });

  it('set() updates settingsManager and persists to localStorage', () => {
    const control = plugin.getSettingsContribution().controls[0] as ISettingToggleControl;
    const saveSpy = vi.spyOn(PersistenceManager.getInstance(), 'saveItem').mockImplementation(() => undefined);

    control.set(false);

    expect(settingsManager.isFocusOnSatelliteWhenSelected).toBe(false);
    expect(saveSpy).toHaveBeenCalledWith(StorageKey.SETTINGS_FOCUS_ON_SAT_WHEN_SELECTED, 'false');

    control.set(true);

    expect(settingsManager.isFocusOnSatelliteWhenSelected).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith(StorageKey.SETTINGS_FOCUS_ON_SAT_WHEN_SELECTED, 'true');
  });
});

describe('SelectSatManager_planetViewCleanup', () => {
  let selectSatManager: SelectSatManager;
  let planetsMenu: PlanetsMenuPlugin;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    selectSatManager = new SelectSatManager();
    planetsMenu = new PlanetsMenuPlugin();
    PluginRegistry.addPlugin(planetsMenu);
    (planetsMenu as unknown as { listenForSelection_: () => void }).listenForSelection_();
    vi.spyOn(planetsMenu, 'setAllPlanetsDotSize').mockImplementation(() => undefined);

    ServiceLocator.getCatalogManager().objectCache = [new Satellite(defaultSat)];
    ServiceLocator.getCatalogManager().objectCache.forEach((sat) => {
      sat.active = true;
      (sat as unknown as { position: TemeVec3 }).position = {
        x: 10000 as Kilometers,
        y: 10000 as Kilometers,
        z: 10000 as Kilometers,
      } as TemeVec3;
    });
  });

  afterEach(() => {
    settingsManager.centerBody = SolarBody.Earth;
  });

  it('drops the heliocentric orbit rings when a satellite is selected from a planet view', () => {
    const clearSpy = vi.spyOn(planetsMenu, 'clearHeliocentricOrbits').mockImplementation(() => undefined);

    settingsManager.centerBody = SolarBody.Jupiter;

    selectSatManager.selectSat(0);

    expect(settingsManager.centerBody).toBe(SolarBody.Earth);
    expect(clearSpy).toHaveBeenCalled();
  });

  it('recolours the catalog at Earth scale after a pick from a planet view', () => {
    vi.spyOn(planetsMenu, 'clearHeliocentricOrbits').mockImplementation(() => undefined);
    const colorSchemeManager = ServiceLocator.getColorSchemeManager();
    const zoomAtForcedRecolour: number[] = [];

    vi.spyOn(colorSchemeManager, 'calculateColorBuffers').mockImplementation((isForceRecolor?: boolean) => {
      if (isForceRecolor) {
        zoomAtForcedRecolour.push(settingsManager.maxZoomDistance);
      }
    });

    settingsManager.centerBody = SolarBody.Jupiter;
    settingsManager.maxZoomDistance = 13e9 as Kilometers;

    selectSatManager.selectSat(0);

    // The forced recolour has to run after the ceiling drops back under 2e6 km, or the color
    // schemes keep blanking every GP/TLE object (the planet-view rule).
    expect(zoomAtForcedRecolour.some((zoom) => zoom <= 2e6)).toBe(true);
  });

  it('leaves lines alone when the camera was already Earth-centered', () => {
    const clearSpy = vi.spyOn(planetsMenu, 'clearHeliocentricOrbits').mockImplementation(() => undefined);

    settingsManager.centerBody = SolarBody.Earth;

    selectSatManager.selectSat(0);

    expect(clearSpy).not.toHaveBeenCalled();
  });
});

describe('SelectSatManager zoom floor', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const floor = (isMissile: boolean) => (SatSelection as any).zoomFloorFor_(isMissile) as number;

  it('satellite floor is 50 km above the equatorial radius', () => {
    expect(floor(false)).toBeCloseTo(6428.137, 3);
  });

  it('missile floor is the equatorial radius, never inside the ellipsoid', () => {
    expect(floor(true)).toBe(WGS84_A);
    expect(floor(true)).toBeGreaterThanOrEqual(WGS84_A);
  });
});

describe('SelectSatManager selectSatChange_', () => {
  let manager: SelectSatManager;
  let sound: { play: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
  const change = (obj: unknown) => (SatSelection.getInstance() as any).selectSatChange_(obj);

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    manager = new SelectSatManager();
    sound = { play: vi.fn(), stop: vi.fn() };
    vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue(sound as never);
    vi.spyOn(SatSelection as any, 'updateCruncher_').mockImplementation(() => undefined);
    vi.spyOn(SatSelection.getInstance() as any, 'updateDotSizeAndColor_').mockImplementation(() => undefined);
    vi.spyOn(SatSelection.getInstance() as any, 'setSelectedSat_').mockImplementation(() => undefined);
    settingsManager.centerBody = SolarBody.Earth;
    settingsManager.minZoomDistance = 1 as Kilometers;
  });

  afterEach(() => {
    settingsManager.centerBody = SolarBody.Earth;
    vi.restoreAllMocks();
  });

  it('plays the whoosh and the station chatter for NORAD 25544', () => {
    change({ id: 3, sccNum: '25544', isMissile: () => false });

    expect(sound.play).toHaveBeenCalledWith('whoosh');
    expect(sound.play).toHaveBeenCalledWith('chatter');
    expect(sound.stop).not.toHaveBeenCalled();
  });

  it('stops the chatter for any other object and forwards the id', () => {
    change({ id: 3, sccNum: '25545', isMissile: () => false });

    expect(sound.play).toHaveBeenCalledTimes(1);
    expect(sound.stop).toHaveBeenCalledWith('chatter');
    expect((SatSelection as any).updateCruncher_).toHaveBeenCalledWith(3);
    expect((SatSelection.getInstance() as any).updateDotSizeAndColor_).toHaveBeenCalledWith(3);
    expect((SatSelection.getInstance() as any).setSelectedSat_).toHaveBeenCalledWith(3);
  });

  it('uses -1 for a null object', () => {
    change(null);

    expect((SatSelection.getInstance() as any).setSelectedSat_).toHaveBeenCalledWith(-1);
    expect(sound.stop).toHaveBeenCalledWith('chatter');
  });

  it('clears the selected orbit and restores the satellite zoom floor when deselecting', () => {
    const clearSpy = vi.spyOn(ServiceLocator.getOrbitManager(), 'clearSelectOrbit').mockImplementation(() => undefined);

    (SatSelection.getInstance() as any).lastSelectedSat_ = 5;
    settingsManager.centerBody = SolarBody.Jupiter;
    change(null);

    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(settingsManager.minZoomDistance).toBeCloseTo(6428.137, 3);
    // The deselect branch leaves the centre body alone.
    expect(settingsManager.centerBody).toBe(SolarBody.Jupiter);
  });

  it('centres on Earth with the satellite zoom floor for a satellite', () => {
    const clearSpy = vi.spyOn(ServiceLocator.getOrbitManager(), 'clearSelectOrbit').mockImplementation(() => undefined);

    change({ id: 3, sccNum: '1', isMissile: () => false });

    expect(settingsManager.centerBody).toBe(SolarBody.Earth);
    expect(settingsManager.minZoomDistance).toBeCloseTo(6428.137, 3);
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it('drops the zoom floor to the equatorial radius for a missile', () => {
    change({ id: 3, isMissile: () => true });

    expect(settingsManager.minZoomDistance).toBe(WGS84_A);
  });

  it('treats a deselect with nothing previously selected like a fresh Earth-centred pick', () => {
    const clearSpy = vi.spyOn(ServiceLocator.getOrbitManager(), 'clearSelectOrbit').mockImplementation(() => undefined);

    (SatSelection.getInstance() as any).lastSelectedSat_ = -1;
    change(null);

    expect(clearSpy).not.toHaveBeenCalled();
    expect(settingsManager.minZoomDistance).toBeCloseTo(6428.137, 3);
  });

  it('leaves the centre body and zoom floor alone for an OEM satellite', () => {
    const oem = Object.create(OemSatellite.prototype) as OemSatellite;

    Object.assign(oem, { id: 7 });
    settingsManager.centerBody = SolarBody.Moon;
    change(oem);

    expect(settingsManager.centerBody).toBe(SolarBody.Moon);
    expect(settingsManager.minZoomDistance).toBe(1);
  });
});
