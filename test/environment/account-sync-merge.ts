import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import type { StorageKey } from '@app/engine/persistence/storage-key';

/**
 * Run one real account-sync merge with the given account values (stamped newer than any local edit),
 * as a signed-in test account; the manager applies the changed keys live through remoteSettingsApplied.
 * Returns the changed keys. Detaches the fake provider afterwards.
 */
export const mergeAccountValues = async (values: Partial<Record<StorageKey, string | null>>): Promise<StorageKey[]> => {
  const remote = new Map<StorageKey, AccountKvEntry>();
  const t = Date.now() + 60_000;

  for (const [key, v] of Object.entries(values) as [StorageKey, string | null][]) {
    remote.set(key, { v, t });
  }
  const provider: AccountSyncProvider = {
    pull: () => Promise.resolve(new Map(remote)),
    push: () => Promise.resolve(),
  };
  const pm = PersistenceManager.getInstance();
  const changed = await pm.attachAccountSyncProvider(provider, { accountId: 'test-account' });

  await pm.detachAccountSyncProvider({ flushPending: false });

  return changed;
};
