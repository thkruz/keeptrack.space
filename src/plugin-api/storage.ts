/**
 * `@keeptrack/plugin-api/storage`: the app's persisted-value store.
 *
 * `PersistenceManager` reads and writes the user's saved settings (local storage, or the account when
 * signed in); `StorageKey` names every key. The key values are stable: they are the names users already
 * have saved, so a plugin must not rename one. Plugins that only need their own namespaced values should
 * use `createPluginStorage` from `@keeptrack/plugin-api` instead.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

import { registerAccountKeyApplier as registerAccountKeyApplierImpl } from '@app/engine/persistence/account-key-appliers';
import type { StorageKey as StorageKeyType } from '@app/engine/persistence/storage-key';
import { AUTH_SESSION_STORAGE_KEY as AUTH_SESSION_STORAGE_KEY_IMPL } from '@app/engine/persistence/stored-session';

/**
 * Applies one account-synced key to the running app. It receives the stored value, or null when the profile now shown
 * never stored the key (null means "restore the default"). A returned function runs once after the batch of keys.
 */
export type AccountKeyApplier = (raw: string | null) => void | (() => void);

/**
 * Register the function that applies one account-synced key to the running app. It receives the stored value, or null
 * when the profile now shown never stored the key; null means "restore the default", so a profile switch leaves no
 * value of the previous profile behind. `part` names an extra applier for the same key (another plugin's side effect);
 * the main applier has no `part` and runs first; the same key and `part` registered again replaces the earlier one.
 * Returns a handle with `dispose()`.
 */
export function registerAccountKeyApplier(key: StorageKeyType, applier: AccountKeyApplier, part = ''): { dispose(): void } {
  return registerAccountKeyApplierImpl(key, applier, part);
}
export type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
export {
  /** Names of the app's persisted values. Do not change the string values (saved user data). */
  StorageKey,
} from '@app/engine/persistence/storage-key';
export { registerAccountMergeHook } from '@app/engine/persistence/storage-scope';
/** The storage key the account's auth client keeps its session under (read by the start-up reset and the session checks). */
export const AUTH_SESSION_STORAGE_KEY: string = AUTH_SESSION_STORAGE_KEY_IMPL;
/** Persisted-value store and its key names. */
/** Read, write and remove persisted values (`PersistenceManager.getInstance().saveItem(StorageKey.X, v)`). */
export { PersistenceManager, type PersistenceManagerView } from './catalog-views';
