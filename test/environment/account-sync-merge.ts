import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import type { StorageKey } from '@app/engine/persistence/storage-key';

/**
 * Run one real account-sync merge with the given account values (stamped newer than any local edit),
 * as a signed-in test account; the manager applies the changed keys live through remoteSettingsApplied.
 * Returns the changed keys. Detaches the fake provider afterwards.
 */
export const mergeAccountValues = async (values: Partial<Record<StorageKey, string | null>>): Promise<StorageKey[]> => {
  const pm = PersistenceManager.getInstance();

  if (pm.getAppliedProfile() !== 'test-account') {
    // Sign in first with an empty account, so the values below arrive as a sync and not as a profile switch
    await pm.attachAccountSyncProvider({ pull: () => Promise.resolve(new Map()), push: () => Promise.resolve() }, { accountId: 'test-account' });
  }
  const entries = Object.entries(values) as [StorageKey, string | null][];
  // Newer than the clock and than anything an earlier test stored in the test account
  const t = Math.max(Date.now(), ...entries.map(([key]) => pm.getSyncTimestamp(key))) + 60_000;
  const remote = new Map<StorageKey, AccountKvEntry>();

  for (const [key, v] of entries) {
    remote.set(key, { v, t });
  }
  const provider: AccountSyncProvider = {
    pull: () => Promise.resolve(new Map(remote)),
    push: () => Promise.resolve(),
  };
  const changed = await pm.attachAccountSyncProvider(provider, { accountId: 'test-account' });

  await pm.detachAccountSyncProvider({ flushPending: false });

  return changed;
};
