/* eslint-disable dot-notation */
import * as isThisNodeMod from '@app/engine/utils/isThisNode';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import { SearchSettingsPlugin } from '@app/plugins/search-settings/search-settings';
import { SettingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('SearchSettingsPlugin applyType_ and syncUi_', () => {
  let plugin: SearchSettingsPlugin;
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new SearchSettingsPlugin();
    vi.spyOn(SettingsManager, 'preserveSettings').mockImplementation(() => undefined);
    vi.spyOn(PersistenceManager.getInstance(), 'saveItem').mockImplementation(() => undefined);
    document.body.insertAdjacentHTML('beforeend', plugin['buildSideMenuHtml_']());
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('applyType_ stores the checkbox state, keeps the other types and re-runs the search', () => {
    const rerun = vi.spyOn(plugin as never, 'rerunSearch_').mockImplementation(() => undefined);
    const persist = vi.spyOn(plugin as never, 'persistSettings_').mockImplementation(() => undefined);
    const before = { ...settingsManager.searchableTypes };

    input('search-settings-type-star').checked = !before.star;
    plugin['applyType_']('star');

    expect(settingsManager.searchableTypes.star).toBe(!before.star);
    expect(settingsManager.searchableTypes.missile).toBe(before.missile);
    expect(rerun).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('syncUi_ copies every setting into its control', () => {
    settingsManager.searchLimit = 77;
    settingsManager.minimumSearchCharacters = 4;
    settingsManager.isShowDecayedInSearch = true;
    settingsManager.isShowVimpelInSearch = false;
    settingsManager.searchableFields = { ...settingsManager.searchableFields, name: false };
    settingsManager.searchableTypes = { ...settingsManager.searchableTypes, planet: false, sensor: true };

    plugin['syncUi_']();

    expect(input('search-settings-maxResults').value).toBe('77');
    expect(input('search-settings-minSearchChars').value).toBe('4');
    expect(input('search-settings-showDecayed').checked).toBe(true);
    expect(input('search-settings-showVimpel').checked).toBe(false);
    expect(input('search-settings-field-name').checked).toBe(false);
    expect(input('search-settings-type-planet').checked).toBe(false);
    expect(input('search-settings-type-sensor').checked).toBe(true);

    settingsManager.isShowDecayedInSearch = false;
    settingsManager.isShowVimpelInSearch = true;
    plugin['syncUi_']();

    expect(input('search-settings-showDecayed').checked).toBe(false);
    expect(input('search-settings-showVimpel').checked).toBe(true);
  });

  it('syncUi_ and applyType_ tolerate a menu that is not in the DOM', () => {
    document.body.innerHTML = '';
    vi.spyOn(isThisNodeMod, 'isThisNode').mockReturnValue(false);
    vi.spyOn(plugin as never, 'rerunSearch_').mockImplementation(() => undefined);
    vi.spyOn(plugin as never, 'persistSettings_').mockImplementation(() => undefined);
    const defaults = settingsManager.searchableTypes.satellite;

    expect(() => plugin['syncUi_']()).not.toThrow();
    plugin['applyType_']('satellite');

    expect(settingsManager.searchableTypes.satellite).toBe(defaults);
  });
});
