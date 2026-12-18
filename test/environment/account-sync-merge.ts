import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import type { StorageKey } from '@app/engine/persistence/storage-key';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';

/**
 * Run one real account-sync merge with the given account values (stamped newer than any local edit),
 * then raise remoteSettingsApplied with the keys the merge changed, as the account session does.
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
  const changed = await pm.attachAccountSyncProvider(provider);

  await pm.detachAccountSyncProvider({ flushPending: false });
  if (changed.length > 0) {
    EventBus.getInstance().emit(EventBusEvent.remoteSettingsApplied, changed);
  }

  return changed;
};
