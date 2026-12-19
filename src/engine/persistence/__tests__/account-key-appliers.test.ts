import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import {
  ACCOUNT_KEY_TABLE,
  applyAccountKey,
  applyAccountKeys,
  getAccountKeyEntry,
  hasAccountKeyApplier,
  registerAccountKeyApplier,
} from '@app/engine/persistence/account-key-appliers';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { ACCOUNT_STORAGE_KEYS, STORAGE_KEY_SCOPES, StorageScope } from '@app/engine/persistence/storage-scope';
import { applyPersistedSetting, captureSettingDefaults, PERSISTED_SETTINGS_TABLE } from '@app/settings/persisted-settings-table';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('account key table (drift guard)', () => {
  it('has a row for every Account key and no row for any other key', () => {
    const tableKeys = new Set<string>(ACCOUNT_KEY_TABLE.map((entry) => entry.key));
    const accountKeys = new Set<string>(ACCOUNT_STORAGE_KEYS);

    expect([...accountKeys].filter((key) => !tableKeys.has(key))).toEqual([]);
    expect([...tableKeys].filter((key) => !accountKeys.has(key))).toEqual([]);
    expect(tableKeys.size).toBe(ACCOUNT_KEY_TABLE.length);
  });

  it('names a default source and an owner on every row', () => {
    for (const entry of ACCOUNT_KEY_TABLE) {
      expect(entry.defaultSource.length).toBeGreaterThan(0);
      expect(['oss', 'pro', 'unused']).toContain(entry.owner);
    }
  });

  it('says on every row whether the key holds something the user made, which the start-up reset keeps', () => {
    const content = ACCOUNT_KEY_TABLE.filter((entry) => entry.kind === 'content').map((entry) => entry.key);

    for (const entry of ACCOUNT_KEY_TABLE) {
      expect(['setting', 'content']).toContain(entry.kind);
    }
    expect(content.sort()).toEqual(
      [
        StorageKey.ACHIEVEMENT_COUNTERS,
        StorageKey.COLOR_SCHEME_OVERRIDES,
        StorageKey.CUSTOM_SENSORS,
        StorageKey.CUSTOM_SITE_REGISTRY,
        StorageKey.FAVORITES_LIST,
        StorageKey.FIND_SAT_PRO_SAVED_SEARCHES,
        StorageKey.NEIGHBORHOOD_WATCH_LIST,
        StorageKey.OBSERVATION_STATIONS,
        StorageKey.SATELLITE_LISTS,
        StorageKey.SAVED_LAYOUTS,
        StorageKey.SCENARIO_LIBRARY,
        StorageKey.SHORTCUT_OVERRIDES,
        StorageKey.SYMBOLOGY_CONFIG,
        StorageKey.WATCHLIST_LIST,
      ].sort()
    );
  });

  it('is built from keys that are Account scoped in the scope list', () => {
    for (const entry of ACCOUNT_KEY_TABLE) {
      expect(STORAGE_KEY_SCOPES[entry.key]).toBe(StorageScope.Account);
    }
  });
});

describe('account key appliers', () => {
  const deviceKey = Object.values(StorageKey).find((key) => STORAGE_KEY_SCOPES[key] === StorageScope.Device)!;

  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    vi.restoreAllMocks();
  });

  it('refuses to register a handler for a Device key and runs none for it', () => {
    const applier = vi.fn();

    expect(() => registerAccountKeyApplier(deviceKey, applier)).toThrow();
    expect(applyAccountKey(deviceKey, 'x')).toBe(false);
    expect(hasAccountKeyApplier(deviceKey)).toBe(false);
    EventBus.getInstance().emit(EventBusEvent.remoteSettingsApplied, [deviceKey]);
    expect(applier).not.toHaveBeenCalled();
  });

  it('passes the stored value, or null when absent, and runs each batch finalizer once', () => {
    const seen: (string | null)[] = [];
    const finalizer = vi.fn();
    const first = registerAccountKeyApplier(StorageKey.SETTINGS_DRAW_ORBITS, (raw) => {
      seen.push(raw);

      return finalizer;
    });
    const second = registerAccountKeyApplier(StorageKey.SETTINGS_DRAW_SUN, () => finalizer);

    vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockImplementation((key) => (key === StorageKey.SETTINGS_DRAW_ORBITS ? 'false' : null));
    applyAccountKeys([StorageKey.SETTINGS_DRAW_ORBITS, StorageKey.SETTINGS_DRAW_SUN]);

    expect(seen).toEqual(['false']);
    expect(finalizer).toHaveBeenCalledTimes(1);

    vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockReturnValue(null);
    EventBus.getInstance().emit(EventBusEvent.remoteSettingsApplied, [StorageKey.SETTINGS_DRAW_ORBITS]);
    expect(seen).toEqual(['false', null]);

    first.dispose();
    second.dispose();
    expect(hasAccountKeyApplier(StorageKey.SETTINGS_DRAW_ORBITS)).toBe(false);
  });

  it('keeps going when one applier throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ok = vi.fn();
    const a = registerAccountKeyApplier(StorageKey.SETTINGS_DRAW_ORBITS, () => {
      throw new Error('boom');
    });
    const b = registerAccountKeyApplier(StorageKey.SETTINGS_DRAW_SUN, ok);

    applyAccountKeys([StorageKey.SETTINGS_DRAW_ORBITS, StorageKey.SETTINGS_DRAW_SUN]);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    a.dispose();
    b.dispose();
  });

  it('has a table row for the keys the registry hands out entries for', () => {
    expect(getAccountKeyEntry(StorageKey.WATCHLIST_LIST)?.owner).toBe('oss');
    expect(getAccountKeyEntry(deviceKey)).toBeUndefined();
  });
});

describe('settings table: apply a non-default value, then null, restores the default', () => {
  beforeEach(() => {
    captureSettingDefaults(settingsManager);
  });

  const alternates = (raw: string): string[] => {
    if (raw === 'true') {
      return ['false'];
    }
    if (raw === 'false') {
      return ['true'];
    }
    if (/^-?\d+(\.\d+)?$/u.test(raw)) {
      return [String(Number(raw) + 1), String(Number(raw) === 1 ? 2 : 1)];
    }

    return [];
  };

  it.each(PERSISTED_SETTINGS_TABLE.map((entry) => [entry.key, entry] as const))('%s', (_key, entry) => {
    const defaultRaw = entry.serialize(settingsManager);

    for (const alternate of alternates(defaultRaw)) {
      applyPersistedSetting(settingsManager, entry.key, alternate);
      if (entry.serialize(settingsManager) === defaultRaw) {
        continue;
      }
      applyPersistedSetting(settingsManager, entry.key, null);
      expect(entry.serialize(settingsManager)).toBe(defaultRaw);

      return;
    }
    // Structured values: applying null leaves the default in place
    applyPersistedSetting(settingsManager, entry.key, null);
    expect(entry.serialize(settingsManager)).toBe(defaultRaw);
  });
});
