/**
 * The user's own sensor networks: named sets of saved custom sites that are selected as one, like the
 * built-in networks (SSN, missile warning).
 *
 * A network stores the ids of its sites, not copies, so editing or renaming a site changes every network
 * that has it. A site that was removed from the saved sites is skipped; its id stays in the network, so
 * the site is back in it when an account sync brings the site back.
 *
 * @license AGPL-3.0-or-later
 */

import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { customSensorParamsFromRecord } from './custom-sensor-persistence';
import { getSavedSites } from './custom-site-registry';

/** Bump when the stored document changes incompatibly; older documents are ignored. */
export const SENSOR_NETWORKS_VERSION = 1;

/** Prefix of the name a network is selected and stored by, so it never meets a built-in network or sensor name. */
const SELECTION_PREFIX = 'custom-network:';

export interface SensorNetwork {
  id: string;
  name: string;
  /** Ids of saved custom sites. */
  siteIds: string[];
}

const listeners = new Set<() => void>();

/** Subscribe to network changes (add, edit, remove, account sync). Returns an unsubscribe function. */
export function onSensorNetworksChanged(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** Tell the listeners the stored networks were replaced from outside (profile switch, account sync). */
export function notifySensorNetworksReloaded(): void {
  for (const listener of listeners) {
    listener();
  }
}

function toNetwork(value: unknown): SensorNetwork | null {
  const rec = value as Partial<SensorNetwork> | null;

  if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || !rec.id || typeof rec.name !== 'string' || !Array.isArray(rec.siteIds)) {
    return null;
  }

  return { id: rec.id, name: rec.name, siteIds: [...new Set(rec.siteIds.filter((id): id is string => typeof id === 'string' && id.length > 0))] };
}

/** Every stored network, in the order they were made. Damaged records are skipped. */
export function getSensorNetworks(): SensorNetwork[] {
  const json = PersistenceManager.getInstance().getItem(StorageKey.CUSTOM_SENSOR_NETWORKS);

  if (!json) {
    return [];
  }
  let doc: { version?: unknown; networks?: unknown } | null;

  try {
    doc = JSON.parse(json);
  } catch {
    return [];
  }
  if (!doc || typeof doc !== 'object' || doc.version !== SENSOR_NETWORKS_VERSION || !Array.isArray(doc.networks)) {
    return [];
  }
  const seen = new Set<string>();

  return doc.networks.map(toNetwork).filter((network): network is SensorNetwork => {
    if (!network || seen.has(network.id)) {
      return false;
    }
    seen.add(network.id);

    return true;
  });
}

function write(networks: SensorNetwork[]): void {
  const persistence = PersistenceManager.getInstance();

  if (networks.length === 0) {
    persistence.removeItem(StorageKey.CUSTOM_SENSOR_NETWORKS);
  } else {
    persistence.saveItem(StorageKey.CUSTOM_SENSOR_NETWORKS, JSON.stringify({ version: SENSOR_NETWORKS_VERSION, networks }));
  }
  notifySensorNetworksReloaded();
}

/** Add a network (no `id`) or change one. Returns the stored network, or null without a name, a site or a known id. */
export function saveSensorNetwork(source: { id?: string; name: string; siteIds: readonly string[] }): SensorNetwork | null {
  const network = toNetwork({ id: source.id ?? crypto.randomUUID(), name: source.name.trim(), siteIds: source.siteIds });

  if (!network?.name || network.siteIds.length === 0) {
    return null;
  }
  const networks = getSensorNetworks();
  const index = networks.findIndex((n) => n.id === network.id);

  if (source.id === undefined) {
    networks.push(network);
  } else if (index === -1) {
    return null;
  } else {
    networks[index] = network;
  }
  write(networks);

  return network;
}

/** Delete a network. Its sites stay saved. Returns true when it existed. */
export function removeSensorNetwork(id: string): boolean {
  const networks = getSensorNetworks();
  const next = networks.filter((n) => n.id !== id);

  if (next.length === networks.length) {
    return false;
  }
  write(next);

  return true;
}

/** The name to select network `id` by, where a built-in network uses its group name. */
export function sensorNetworkSelection(id: string): string {
  return `${SELECTION_PREFIX}${id}`;
}

export function isSensorNetworkSelection(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(SELECTION_PREFIX);
}

/** Built once per site definition, so selecting a network again reuses the sensors and their field of view meshes. */
const builtSensors = new Map<string, { definition: string; sensor: DetailedSensor }>();

/** The network a selection name stands for and its sensors, or null when it is unknown or none of its sites is saved. */
export function resolveSensorNetwork(selection: string): { network: SensorNetwork; sensors: DetailedSensor[] } | null {
  const network = getSensorNetworks().find((n) => sensorNetworkSelection(n.id) === selection);

  if (!network) {
    return null;
  }
  const sites = new Map(getSavedSites().map((site) => [site.id, site]));
  const sensors: DetailedSensor[] = [];

  for (const id of network.siteIds) {
    const site = sites.get(id);

    if (!site) {
      continue;
    }
    const definition = JSON.stringify(site);
    let built = builtSensors.get(id);

    if (built?.definition !== definition) {
      built = { definition, sensor: new DetailedSensor(customSensorParamsFromRecord(site)) };
      builtSensors.set(id, built);
    }
    sensors.push(built.sensor);
  }

  return sensors.length > 0 ? { network, sensors } : null;
}
