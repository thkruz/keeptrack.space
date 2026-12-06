import { FocusTarget } from '@app/engine/core/focus-target';
import { vi } from 'vitest';

/**
 * Capture the selection requests engine code makes (FocusTarget.requestSelect, requestSecondary)
 * instead of handing them to SelectSatManager. Call order across both mocks is kept.
 * Restore with vi.restoreAllMocks().
 */
export const captureSelectionRequests = () => {
  const selectSat = vi.fn();
  const setSecondarySat = vi.fn();
  const focus = FocusTarget.getInstance();

  vi.spyOn(focus, 'requestSelect').mockImplementation(((...args: unknown[]) => selectSat(...args)) as never);
  vi.spyOn(focus, 'requestSecondary').mockImplementation(((...args: unknown[]) => setSecondarySat(...args)) as never);

  return { selectSat, setSecondarySat };
};

/** Make FocusTarget report this primary id. Restore with vi.restoreAllMocks(). */
export const mockPrimaryFocus = (id: number) => {
  vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(id);
};
