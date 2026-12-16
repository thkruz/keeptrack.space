import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('PersistenceManager.initialize (cross-tab sync)', () => {
  let pm: any;
  let provider: Record<string, ReturnType<typeof vi.fn>>;
  let listener: (key: string, value: string | null) => void;
  let original: boolean;

  beforeEach(() => {
    original = settingsManager.isBlockPersistence;
    settingsManager.isBlockPersistence = false;
    localStorage.clear();
    PersistenceManager.resetInstance();
    pm = PersistenceManager.getInstance();
    provider = {
      initialize: vi.fn(async () => undefined),
      write: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
      subscribe: vi.fn((cb: (key: string, value: string | null) => void) => {
        listener = cb;

        return () => undefined;
      }),
    };
    pm.primary_ = provider;
  });

  afterEach(() => {
    settingsManager.isBlockPersistence = original;
  });

  it('initializes the provider and subscribes once', async () => {
    await pm.initialize();
    await pm.initialize();

    expect(provider.initialize).toHaveBeenCalledTimes(1);
    expect(provider.subscribe).toHaveBeenCalledTimes(1);
  });

  it('applies cross-tab writes to the cache', async () => {
    await pm.initialize();

    listener(StorageKey.COLOR_SCHEME, 'CelestrakColorScheme');

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('CelestrakColorScheme');
  });

  it('removes a key from the cache when another tab deletes it', async () => {
    pm.cache_.set(StorageKey.COLOR_SCHEME, 'x');
    await pm.initialize();

    listener(StorageKey.COLOR_SCHEME, null);

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBeNull();
  });

  it('ignores cross-tab changes to keys that are not storage keys', async () => {
    await pm.initialize();
    const before = new Map(pm.cache_);

    listener('someone-elses-key', 'v');
    listener('someone-elses-key', null);

    expect(pm.cache_).toEqual(before);
  });
});
