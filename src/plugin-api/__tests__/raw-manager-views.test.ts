import { ServiceLocator } from '@app/engine/core/service-locator';
import * as publicApi from '@keeptrack/plugin-api';
import * as internalApi from '@keeptrack/plugin-api/internal';
import { vi } from 'vitest';

const {
  clearGroupSelection,
  clearSelectedSensors,
  createGroup,
  getCatalog,
  getGroups,
  getInput,
  getPropagationWorker,
  getSensors,
  PluginApiUnavailableError,
  selectGroup,
  selectSensor,
  sendSatEdit,
  showSearchResults,
} = publicApi;

describe('raw managers are first-party only', () => {
  // Plugins read managers through the catalog, sensor, group and input views; the classes themselves are on neither entry.
  it.each(['CatalogManager', 'SensorManager', 'GroupsManager', 'InputManager', 'UrlManager'])('%s is on neither entry', (name) => {
    expect(name in publicApi).toBe(false);
    expect(name in internalApi).toBe(false);
  });

  // Plugins start their own workers with startPluginWorker, and the app starts the help panel (Plugin API 2.0).
  it.each(['adviceManagerInstance', 'WebWorkerThreadManager', 'BestPassThreadManager', 'FovPredictionThreadManager'])('%s is on neither entry', (name) => {
    expect(name in publicApi).toBe(false);
    expect(name in internalApi).toBe(false);
  });
});

describe('catalog, sensor, group and input views', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('read the live service on every access', () => {
    const catalog = { objectCache: [1], getObject: vi.fn(() => 'obj') };

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(catalog as never);
    expect(getCatalog().objectCache).toEqual([1]);
    catalog.objectCache = [1, 2];
    expect(getCatalog().objectCache).toEqual([1, 2]);
    expect(getCatalog().getObject(3)).toBe('obj');
    expect(catalog.getObject).toHaveBeenCalledWith(3);
  });

  it('throw PluginApiUnavailableError while the service does not exist', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(undefined as never);
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(undefined as never);
    vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue(undefined as never);
    vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue(undefined as never);
    expect(() => getCatalog().objectCache).toThrow(PluginApiUnavailableError);
    expect(() => getSensors().currentSensors).toThrow(PluginApiUnavailableError);
    expect(() => getGroups().groupList).toThrow(PluginApiUnavailableError);
    expect(() => getInput().mouse).toThrow(PluginApiUnavailableError);
    expect(() => selectSensor('COD')).toThrow(PluginApiUnavailableError);
  });

  it('sensor commands call the manager with exactly the arguments given', () => {
    const sm = { setSensor: vi.fn(), resetSensorSelected: vi.fn() };

    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(sm as never);
    selectSensor('COD');
    expect(sm.setSensor).toHaveBeenLastCalledWith('COD');
    selectSensor(null, 2);
    expect(sm.setSensor).toHaveBeenLastCalledWith(null, 2);
    clearSelectedSensors();
    expect(sm.resetSensorSelected).toHaveBeenCalledTimes(1);
  });

  it('group commands call the manager', () => {
    const gm = { createGroup: vi.fn(() => ({ ids: [1] })), selectGroup: vi.fn(), clearSelect: vi.fn() };

    vi.spyOn(ServiceLocator, 'getGroupsManager').mockReturnValue(gm as never);
    expect(createGroup(10 as never, [1, 2] as never)).toEqual({ ids: [1] });
    expect(gm.createGroup).toHaveBeenCalledWith(10, [1, 2]);
    selectGroup({ ids: [1] } as never);
    expect(gm.selectGroup).toHaveBeenCalledTimes(1);
    clearGroupSelection();
    expect(gm.clearSelect).toHaveBeenCalledTimes(1);
  });

  it('cruncher commands go to the propagation worker', () => {
    const worker = {};
    const cm = { satCruncherThread: { sendSatEdit: vi.fn(), worker } };

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(cm as never);
    sendSatEdit(1, 'a', 'b', true);
    expect(cm.satCruncherThread.sendSatEdit).toHaveBeenCalledWith(1, 'a', 'b', true);
    expect(getPropagationWorker()).toBe(worker);
  });

  it('showSearchResults reports false without a catalog or search UI', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(undefined as never);
    expect(showSearchResults([1, 2])).toBe(false);
  });
});
