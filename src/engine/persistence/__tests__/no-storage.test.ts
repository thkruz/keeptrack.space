import { t7e } from '@app/engine/locales/keys';
import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * A browser that gives the page no storage at all (blocked by a privacy setting or extension): every localStorage access
 * throws. Values live in memory for the session; signing in has nothing to move and must not say it paused a move.
 */

const provider = (kv: Map<StorageKey, AccountKvEntry>): AccountSyncProvider => ({
  pull: () => Promise.resolve(new Map(kv)),
  push: (batch) => {
    for (const [key, entry] of batch) {
      kv.set(key, { ...entry });
    }

    return Promise.resolve();
  },
});

describe('a device without storage', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubGlobal('localStorage', undefined);
    PersistenceManager.resetInstance();
    warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    PersistenceManager.resetInstance();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps a saved value in memory for the session instead of reverting it', () => {
    const pm = PersistenceManager.getInstance();

    pm.saveItem(StorageKey.SETTINGS_THEME, 'light');
    expect(pm.getItem(StorageKey.SETTINGS_THEME)).toBe('light');
    pm.removeItem(StorageKey.SETTINGS_THEME);
    expect(pm.getItem(StorageKey.SETTINGS_THEME)).toBeNull();
  });

  it('a sign-in, and each retry of it, shows no notice about a paused move of settings', async () => {
    const pm = PersistenceManager.getInstance();
    const kv = new Map<StorageKey, AccountKvEntry>([[StorageKey.SETTINGS_THEME, { v: 'dark', t: 10 }]]);

    for (let attempt = 0; attempt < 3; attempt++) {
      await pm.attachAccountSyncProvider(provider(kv), { accountId: 'account-a' }).catch(() => undefined);
    }

    const texts = warn.mock.calls.map(([msg]) => String(msg));

    expect(texts).not.toContain(t7e('errorMsgs.Persistence.migrationPaused'));
    expect(texts.length).toBeLessThanOrEqual(1);
  });
});
