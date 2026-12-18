import { EventBus } from '@app/engine/events/event-bus';
import { applyAccountKey, applyAccountKeys } from '@app/engine/persistence/account-key-appliers';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { SearchSettingsPlugin } from '@app/plugins/search-settings/search-settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('SearchSettingsPlugin applied across a profile switch', () => {
  let defaults: { limit: number; minChars: number; decayed: boolean; vimpel: boolean; fields: string; types: string };

  beforeEach(() => {
    setupStandardEnvironment();
    defaults = {
      limit: settingsManager.searchLimit,
      minChars: settingsManager.minimumSearchCharacters,
      decayed: settingsManager.isShowDecayedInSearch,
      vimpel: settingsManager.isShowVimpelInSearch,
      fields: JSON.stringify(settingsManager.searchableFields),
      types: JSON.stringify(settingsManager.searchableTypes),
    };
    new SearchSettingsPlugin().addJs();
  });

  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    vi.restoreAllMocks();
  });

  it('shows a stored value, then the starting value when the next profile stores none', () => {
    applyAccountKey(StorageKey.SETTINGS_SEARCH_LIMIT, String(defaults.limit + 7));
    applyAccountKey(StorageKey.SETTINGS_MINIMUM_SEARCH_CHARACTERS, String(defaults.minChars + 1));
    applyAccountKey(StorageKey.SETTINGS_SHOW_DECAYED_IN_SEARCH, String(!defaults.decayed));
    applyAccountKey(StorageKey.SETTINGS_SHOW_VIMPEL_IN_SEARCH, String(!defaults.vimpel));

    expect(settingsManager.searchLimit).toBe(defaults.limit + 7);
    expect(settingsManager.minimumSearchCharacters).toBe(defaults.minChars + 1);
    expect(settingsManager.isShowDecayedInSearch).toBe(!defaults.decayed);
    expect(settingsManager.isShowVimpelInSearch).toBe(!defaults.vimpel);

    applyAccountKeys([
      StorageKey.SETTINGS_SEARCH_LIMIT,
      StorageKey.SETTINGS_MINIMUM_SEARCH_CHARACTERS,
      StorageKey.SETTINGS_SHOW_DECAYED_IN_SEARCH,
      StorageKey.SETTINGS_SHOW_VIMPEL_IN_SEARCH,
      StorageKey.SETTINGS_SEARCHABLE_FIELDS,
      StorageKey.SETTINGS_SEARCHABLE_TYPES,
    ]);

    expect(settingsManager.searchLimit).toBe(defaults.limit);
    expect(settingsManager.minimumSearchCharacters).toBe(defaults.minChars);
    expect(settingsManager.isShowDecayedInSearch).toBe(defaults.decayed);
    expect(settingsManager.isShowVimpelInSearch).toBe(defaults.vimpel);
    expect(JSON.stringify(settingsManager.searchableFields)).toBe(defaults.fields);
    expect(JSON.stringify(settingsManager.searchableTypes)).toBe(defaults.types);
  });

  it('restores the default fields and types after a stored selection', () => {
    applyAccountKey(StorageKey.SETTINGS_SEARCHABLE_FIELDS, JSON.stringify({ ...settingsManager.searchableFields, name: false }));
    applyAccountKey(StorageKey.SETTINGS_SEARCHABLE_TYPES, JSON.stringify({ ...settingsManager.searchableTypes, star: !settingsManager.searchableTypes.star }));
    expect(JSON.stringify(settingsManager.searchableFields)).not.toBe(defaults.fields);

    applyAccountKey(StorageKey.SETTINGS_SEARCHABLE_FIELDS, null);
    applyAccountKey(StorageKey.SETTINGS_SEARCHABLE_TYPES, null);
    expect(JSON.stringify(settingsManager.searchableFields)).toBe(defaults.fields);
    expect(JSON.stringify(settingsManager.searchableTypes)).toBe(defaults.types);
  });
});
