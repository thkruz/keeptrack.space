/**
 * Public views of the catalog-side singletons and the persisted-value store (see `member-views.ts`). Each lists what a
 * plugin reads or commands and leaves out attaching a delegate, replacing or clearing the whole state, resetting the
 * singleton and loading the catalog. The real classes are on `@keeptrack/plugin-api/internal`.
 */
import { AnalystSlotReservations as HostAnalystSlotReservations } from '@app/app/data/analyst-slot-reservations';
import { ScenarioWindow as HostScenarioWindow } from '@app/app/data/scenario-window';
import { WatchlistStore as HostWatchlistStore, type WatchlistEntry } from '@app/app/data/watchlist-store';
import {
  getSensorNetworks,
  notifySensorNetworksReloaded,
  onSensorNetworksChanged,
  removeSensorNetwork,
  saveSensorNetwork,
  sensorNetworkSelection,
} from '@app/app/sensors/sensor-network-registry';
import { DeepSpaceDesignators as HostDeepSpaceDesignators } from '@app/engine/data/deep-space-designators';
import { PersistenceManager as HostPersistenceManager } from '@app/engine/persistence/persistence-manager';
import { memberView } from './member-views';

const watchlistKeys_ = ['add', 'count', 'has', 'hasAnyInView', 'ids', 'remove', 'serialize', 'serializeEntries', 'set'] as const;

/** The watchlist: read it and add, remove or replace ids. The watchlist plugin attaches its delegate and persists. */
export type WatchlistStoreView = Readonly<Pick<HostWatchlistStore, (typeof watchlistKeys_)[number]>> & { readonly entries: ReadonlyArray<Readonly<WatchlistEntry>> };

const watchlistView_ = memberView(() => HostWatchlistStore.getInstance(), [...watchlistKeys_, 'entries'] as const) as unknown as WatchlistStoreView;

export type WatchlistStore = WatchlistStoreView;

export const WatchlistStore: Readonly<{ getInstance(): WatchlistStoreView }> = Object.freeze({ getInstance: () => watchlistView_ });

const scenarioKeys_ = ['endTime', 'isAttached', 'scenario', 'setScenario', 'startTime', 'update'] as const;

/** The scenario time window: read it, set it, update it. The scenario plugin attaches the defaults. */
export type ScenarioWindowView = Readonly<Pick<HostScenarioWindow, (typeof scenarioKeys_)[number]>>;

const scenarioView_: ScenarioWindowView = memberView(() => HostScenarioWindow.getInstance(), scenarioKeys_);

export const ScenarioWindow: Readonly<{ getInstance(): ScenarioWindowView }> = Object.freeze({ getInstance: () => scenarioView_ });

/** Which satellite numbers a plugin holds for its own generated objects. The host clears the table. */
export const AnalystSlotReservations: Readonly<
  Pick<typeof HostAnalystSlotReservations, 'normalize' | 'reserve' | 'release' | 'releaseAll' | 'isReserved' | 'canWrite' | 'holderOf' | 'reserved'>
> = memberView(() => HostAnalystSlotReservations, ['normalize', 'reserve', 'release', 'releaseAll', 'isReserved', 'canWrite', 'holderOf', 'reserved'] as const);

/** Deep-space object designators: register and look up. The host resets the table. */
export const DeepSpaceDesignators: Readonly<Pick<typeof HostDeepSpaceDesignators, 'register' | 'registerSeed' | 'lookupSccNum' | 'lookupIntlDes' | 'sccNumForBody'>> = memberView(
  () => HostDeepSpaceDesignators,
  ['register', 'registerSeed', 'lookupSccNum', 'lookupIntlDes', 'sccNumForBody'] as const
);

/** One of the user's own sensor networks: a name and the ids of its saved custom sites. */
export interface SensorNetworkView {
  id: string;
  name: string;
  siteIds: string[];
}

/** The user's own sensor networks. Select one with `selectSensor(SensorNetworks.selectionName(id))`. */
export const SensorNetworks: Readonly<{
  getAll(): SensorNetworkView[];
  /** Adds a network (no `id`) or changes one; null without a name, a site or a known id. */
  save(source: { id?: string; name: string; siteIds: readonly string[] }): SensorNetworkView | null;
  remove(id: string): boolean;
  /** Returns the function that stops the calls. */
  onChanged(listener: () => void): () => void;
  /** Tell the listeners that the stored networks were replaced from outside (account sync). */
  notifyReloaded(): void;
  /** The name a network is selected by, where a built-in network uses its own name. */
  selectionName(id: string): string;
}> = Object.freeze({
  getAll: getSensorNetworks,
  save: saveSensorNetwork,
  remove: removeSensorNetwork,
  onChanged: onSensorNetworksChanged,
  notifyReloaded: notifySensorNetworksReloaded,
  selectionName: sensorNetworkSelection,
});

const persistenceKeys_ = [
  'checkIfEnabled',
  'getItem',
  'getSyncTimestamp',
  'hasAccountSyncProvider',
  'isAccountProfileApplied',
  'readStoredItem',
  'removeItem',
  'saveItem',
  'storage',
  'syncAccountNow',
  'validateStorage',
  'verifyStorage',
] as const;

/** The persisted-value store: read, write and remove one key. Clearing everything and the account sync wiring belong to the host. */
export type PersistenceManagerView = Readonly<Pick<HostPersistenceManager, (typeof persistenceKeys_)[number]>>;

const persistenceView_: PersistenceManagerView = memberView(() => HostPersistenceManager.getInstance(), persistenceKeys_);

export const PersistenceManager: Readonly<{ getInstance(): PersistenceManagerView }> = Object.freeze({ getInstance: () => persistenceView_ });
