import { removeSavedSite, saveSites } from '@app/app/sensors/custom-site-registry';
import {
  getSensorNetworks,
  isSensorNetworkSelection,
  onSensorNetworksChanged,
  removeSensorNetwork,
  resolveSensorNetwork,
  saveSensorNetwork,
  sensorNetworkSelection,
} from '@app/app/sensors/sensor-network-registry';
import { SensorManager } from '@app/app/sensors/sensorManager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { makeSiteSource, mockPersistence } from '@app/plugins/sensor/__tests__/saved-site-test-utils';
import { CustomSensorPlugin } from '@app/plugins/sensor/custom-sensor-plugin';
import { deactivateSavedSite, getSavedSiteState, makeSavedSiteCurrent } from '@app/plugins/sensor/saved-site-activation';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'Custom Sensor-aaa';
const B = 'Custom Sensor-bbb';

describe('own sensor networks', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    setupStandardEnvironment();
    store = mockPersistence();
    saveSites([makeSiteSource(A, 'Alpha', 40), makeSiteSource(B, 'Bravo', 50)]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('store', () => {
    it('adds, changes and removes a network and tells listeners each time', () => {
      const listener = vi.fn();
      const stop = onSensorNetworksChanged(listener);
      const made = saveSensorNetwork({ name: '  Mine ', siteIds: [A, B, A] })!;

      expect(getSensorNetworks()).toEqual([{ id: made.id, name: 'Mine', siteIds: [A, B] }]);
      saveSensorNetwork({ id: made.id, name: 'Renamed', siteIds: [B] });
      expect(getSensorNetworks()).toEqual([{ id: made.id, name: 'Renamed', siteIds: [B] }]);
      expect(removeSensorNetwork(made.id)).toBe(true);
      expect(removeSensorNetwork(made.id)).toBe(false);
      expect(store.has(StorageKey.CUSTOM_SENSOR_NETWORKS)).toBe(false);
      expect(listener).toHaveBeenCalledTimes(3);
      stop();
    });

    it('refuses a network without a name, without a site, or with an unknown id', () => {
      expect(saveSensorNetwork({ name: ' ', siteIds: [A] })).toBeNull();
      expect(saveSensorNetwork({ name: 'X', siteIds: [] })).toBeNull();
      expect(saveSensorNetwork({ id: 'gone', name: 'X', siteIds: [A] })).toBeNull();
      expect(getSensorNetworks()).toEqual([]);
    });

    it.each(['not json', 'null', '[]', '{"version":99,"networks":[{"id":"a","name":"b","siteIds":[]}]}', '{"version":1,"networks":{}}'])(
      'ignores the damaged document %s',
      (doc) => {
        store.set(StorageKey.CUSTOM_SENSOR_NETWORKS, doc);
        expect(getSensorNetworks()).toEqual([]);
      }
    );

    it('keeps the good records of a partly damaged document', () => {
      store.set(
        StorageKey.CUSTOM_SENSOR_NETWORKS,
        JSON.stringify({ version: 1, networks: [null, { id: 'x' }, { id: 'ok', name: 'Good', siteIds: [A, 5, null] }, { id: 'ok', name: 'Twice', siteIds: [B] }] })
      );
      expect(getSensorNetworks()).toEqual([{ id: 'ok', name: 'Good', siteIds: [A] }]);
    });
  });

  it('builds the same sensor objects again until a site is changed', () => {
    const name = sensorNetworkSelection(saveSensorNetwork({ name: 'Mine', siteIds: [A, B] })!.id);
    const first = resolveSensorNetwork(name)!.sensors;

    expect(resolveSensorNetwork(name)!.sensors[0]).toBe(first[0]);
    saveSites([makeSiteSource(A, 'Alpha', 41)]);
    const second = resolveSensorNetwork(name)!.sensors;

    expect(second[0].lat).toBe(41);
    expect(second[1]).toBe(first[1]);
    removeSavedSite(A);
    expect(resolveSensorNetwork(name)!.sensors).toEqual([first[1]]);
    removeSavedSite(B);
    expect(resolveSensorNetwork(name)).toBeNull();
  });

  describe('selection', () => {
    let sm: SensorManager;
    let selection: string;
    let id: string;

    beforeEach(() => {
      sm = new SensorManager();
      vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(sm);
      id = saveSensorNetwork({ name: 'Mine', siteIds: [A, B] })!.id;
      selection = sensorNetworkSelection(id);
    });

    it('selects every site like a built-in network and stores the network by its id', () => {
      sm.setSensor(selection);

      expect(sm.currentSensors.map((s) => s.objName)).toEqual([A, B]);
      expect(sm.sensorTitle).toBe('Mine');
      expect(sm.selectedNetworkId).toBe(id);
      expect(sm.getSensorList(selection)).toHaveLength(2);
      expect(isSensorNetworkSelection(JSON.parse(store.get(StorageKey.CURRENT_SENSOR)!)[0])).toBe(true);
    });

    it('comes back after a reload', () => {
      sm.setSensor(selection);
      const later = new SensorManager();

      later.loadSensorJson();
      expect(later.selectedNetworkId).toBe(id);
      expect(later.currentSensors.map((s) => s.objName)).toEqual([A, B]);
    });

    it('selects nothing when the network was removed', () => {
      sm.setSensor(selection);
      removeSensorNetwork(id);
      sm.setSensor(selection);

      expect(sm.currentSensors).toEqual([]);
      expect(sm.selectedNetworkId).toBeNull();
      expect(sm.getSensorList(selection)).toEqual([]);
      expect(store.get(StorageKey.CURRENT_SENSOR) ?? '').not.toContain('custom-network');
    });

    it('does not keep a site twice when it was also in use on its own', () => {
      sm.addSecondarySensor(resolveSensorNetwork(selection)!.sensors[0], true);
      sm.setSensor(selection);

      expect(sm.getAllActiveSensors().map((s) => s.objName)).toEqual([A, B]);
    });

    it('is no longer the selection once one site is made current', () => {
      sm.setSensor(selection);
      expect([getSavedSiteState(A), getSavedSiteState(B)]).toEqual(['active', 'active']);
      makeSavedSiteCurrent(A);

      expect(sm.selectedNetworkId).toBeNull();
      expect(sm.getAllActiveSensors().map((s) => s.objName)).toEqual([A]);
      expect(getSavedSiteState(A)).toBe('current');
      expect(getSavedSiteState(B)).toBe('saved');
    });

    it('is no longer the selection once one of its sites is taken out, and the rest come back after a reload', () => {
      const C = 'Custom Sensor-ccc';

      saveSites([makeSiteSource(C, 'Charlie', 60)]);
      saveSensorNetwork({ id, name: 'Mine', siteIds: [A, B, C] });
      CustomSensorPlugin.restoreCustomSensors();
      sm.setSensor(selection);
      expect(deactivateSavedSite(A)).toBe(true);

      expect(sm.selectedNetworkId).toBeNull();
      expect(sm.getAllActiveSensors().map((s) => s.objName)).toEqual([B, C]);
      expect(store.get(StorageKey.CURRENT_SENSOR)).not.toContain(id);
      expect(JSON.parse(store.get(StorageKey.CUSTOM_SENSORS)!).sensors.map((s: { objName: string }) => s.objName)).toEqual([B, C]);
      expect(getSensorNetworks()[0].siteIds).toEqual([A, B, C]);
      Object.assign(ServiceLocator.getCatalogManager().satCruncherThread, { sendSensorUpdate: vi.fn() });
      deactivateSavedSite(B);
      deactivateSavedSite(C);
      expect(sm.getAllActiveSensors()).toEqual([]);
    });

    it('is not also stored as single custom sites', () => {
      sm.setSensor(selection);
      const persistence = PersistenceManager.getInstance();

      persistence.removeItem(StorageKey.CUSTOM_SENSORS);
      CustomSensorPlugin.restoreCustomSensors();
      CustomSensorPlugin.saveCustomSensors();
      expect(store.has(StorageKey.CUSTOM_SENSORS)).toBe(false);
      expect(sm.selectedNetworkId).toBe(id);
    });
  });
});
