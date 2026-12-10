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

export type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
/** Persisted-value store and its key names. */
export {
  /** Read, write and clear persisted values (`PersistenceManager.getInstance().saveItem(StorageKey.X, v)`). */
  PersistenceManager,
} from '@app/engine/persistence/persistence-manager';
export {
  /** Names of the app's persisted values. Do not change the string values (saved user data). */
  StorageKey,
} from '@app/engine/persistence/storage-key';
export { registerAccountMergeHook } from '@app/engine/persistence/storage-scope';
