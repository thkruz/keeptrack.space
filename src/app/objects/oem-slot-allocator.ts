import { SatSelection } from '@app/app/ui/sat-selection';
import { FocusTarget } from '@app/engine/core/focus-target';
import { GetSatType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { settingsManager } from '@app/settings/settings';
import { Planet } from '../../engine/objects/planet';
import { OemSatellite } from './oem-satellite';

/**
 * Allocates object-cache slots for OEM-backed satellites.
 *
 * The catalog loader reserves `settingsManager.maxOemSatellites` placeholder slots
 * starting at `catalogManager.numSatellites`. Several plugins (OEM Reader, Deep Space
 * Missions, New Launch trajectories) create OemSatellite instances in these slots.
 * They must share one allocator: independent per-plugin counters hand out the same id
 * twice, and the second `objectCache[id] = sat` silently overwrites the first.
 *
 * A slot is occupied when its cache entry is an OemSatellite (PhasedOrbitSatellite
 * extends OemSatellite). Removing an OEM satellite resets the slot to its Planet
 * placeholder, which automatically frees it for reuse here.
 */
export class OemSlotAllocator {
  /**
   * Returns the id of the first free OEM slot, or null when every reserved slot is
   * already occupied. Callers must handle the null case (toast/throw) instead of
   * writing past the reserved range.
   */
  static allocate(): number | null {
    const catalogManager = ServiceLocator.getCatalogManager();
    const firstSlot = catalogManager.numSatellites;

    for (let i = 0; i < settingsManager.maxOemSatellites; i++) {
      if (!(catalogManager.objectCache[firstSlot + i] instanceof OemSatellite)) {
        // Track the slot so DotsManager.interpolatePositionsOfOemSatellites can iterate
        // only occupied slots. The caller assigns the OemSatellite right after; if it
        // does not, the stale id is harmless (the interpolation re-checks instanceof).
        catalogManager.oemSatelliteIds.add(firstSlot + i);

        return firstSlot + i;
      }
    }

    return null;
  }

  /**
   * Frees the slot occupied by an OEM-backed satellite, reversing {@link allocate}.
   *
   * Deselects the object first (so the mesh manager never dereferences a slot that
   * is about to be swapped out), removes its orbit history and full-orbit path, then
   * resets the slot to the unused Planet placeholder the catalog loader originally
   * reserved. Resetting to a Planet (not an OemSatellite) is what makes the slot
   * reusable by {@link allocate}.
   */
  static free(oemSat: OemSatellite): void {
    const catalogManager = ServiceLocator.getCatalogManager();
    const occupant = catalogManager.objectCache[oemSat.id];

    // A delayed unload must not free a different spacecraft that reused this slot.
    if (occupant instanceof OemSatellite && occupant !== oemSat) {
      return;
    }

    // Deselect BEFORE swapping the cache entry to prevent the mesh manager from
    // accessing a null/replaced object.
    if (FocusTarget.getInstance().getPrimaryObject(GetSatType.DEFAULT)?.id === oemSat.id) {
      SatSelection.getInstance().select(-1);
    }

    oemSat.removeOrbitHistory();
    oemSat.removeFullOrbitPath();

    // Free the slot from the occupied-id set (reverses the add in allocate()).
    catalogManager.oemSatelliteIds.delete(oemSat.id);

    // Reset the slot back to its original unused Planet placeholder
    const oemSlotNum = oemSat.id - catalogManager.numSatellites + 1;

    catalogManager.objectCache[oemSat.id] = new Planet({
      id: oemSat.id,
      name: `OEM Satellite ${oemSlotNum}`,
    });
  }
}
