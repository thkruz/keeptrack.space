import { StorageKey } from '@app/engine/persistence/storage-key';
import { CustomSensorPlugin } from '@app/plugins/sensor/custom-sensor-plugin';
import * as savedSites from '@app/plugins/sensor/saved-site-activation';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

vi.mock('@app/plugins/sensor/saved-site-activation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@app/plugins/sensor/saved-site-activation')>();

  return { ...actual, getSavedSiteRows: vi.fn(() => [{ id: 'a', name: 'A' }]), makeSavedSiteCurrent: vi.fn(() => null) };
});

describe('CustomSensorPlugin plugin API (used through getPlugin by Pro plugins)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('listSavedSites returns the saved site rows', () => {
    expect(new CustomSensorPlugin().listSavedSites()).toEqual([{ id: 'a', name: 'A' }]);
  });

  it('makeSavedSiteCurrent activates a saved site by id', () => {
    new CustomSensorPlugin().makeSavedSiteCurrent('a');
    expect(savedSites.makeSavedSiteCurrent).toHaveBeenCalledWith('a');
  });

  it('holdSavesForRemoteRestore is callable on the instance and forwards to the store guard', () => {
    const hold = vi.spyOn(CustomSensorPlugin, 'holdSavesForRemoteRestore');

    new CustomSensorPlugin().holdSavesForRemote([StorageKey.CUSTOM_SENSORS]);
    expect(hold).toHaveBeenCalledWith([StorageKey.CUSTOM_SENSORS]);
  });
});
