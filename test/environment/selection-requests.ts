import { FocusTarget } from '@app/engine/core/focus-target';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { vi } from 'vitest';

/**
 * Capture the selection requests engine code emits (selectObjectRequested, selectSecondaryRequested)
 * instead of handing them to SelectSatManager. Call order across both mocks is kept.
 * Restore with vi.restoreAllMocks().
 */
export const captureSelectionRequests = () => {
  const selectSat = vi.fn();
  const setSecondarySat = vi.fn();
  const realEmit = EventBus.getInstance().emit.bind(EventBus.getInstance());

  vi.spyOn(EventBus.getInstance(), 'emit').mockImplementation(((event: EventBusEvent, ...args: unknown[]) => {
    if (event === EventBusEvent.selectObjectRequested) {
      selectSat(...args);
    } else if (event === EventBusEvent.selectSecondaryRequested) {
      setSecondarySat(...args);
    } else {
      (realEmit as (e: EventBusEvent, ...a: unknown[]) => void)(event, ...args);
    }
  }) as never);

  return { selectSat, setSecondarySat };
};

/** Make FocusTarget report this primary id. Restore with vi.restoreAllMocks(). */
export const mockPrimaryFocus = (id: number) => {
  vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(id);
};
