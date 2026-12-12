import { FocusTarget } from '@app/engine/core/focus-target';
import { SatSelection } from '@app/app/ui/sat-selection';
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

export interface SelectionMock {
  selectedSat?: number;
  secondarySat?: number;
  primarySatObj?: unknown;
  secondarySatObj?: unknown;
  selectSat?: (...args: never[]) => unknown;
  setSecondarySat?: (...args: never[]) => unknown;
  getSelectedSat?: (...args: never[]) => unknown;
  lastSelectedSat?: (...args: never[]) => unknown;
}

/**
 * Stand-in for the old "mock SelectSatManager" object. Sets FocusTarget ids and SatSelection objects,
 * and routes select and secondary requests (both SatSelection and FocusTarget entry points) to the given fns.
 * Restore the spies with vi.restoreAllMocks(); SatSelection.reset() clears the state.
 */
export const mockSelection = (mock: SelectionMock): void => {
  const focus = FocusTarget.getInstance();
  const selection = SatSelection.getInstance();

  if (mock.selectedSat !== undefined) {
    focus.setPrimaryId(mock.selectedSat);
  }
  if (mock.secondarySat !== undefined) {
    focus.setSecondaryId(mock.secondarySat);
  }
  if (mock.primarySatObj !== undefined) {
    selection.primarySatObj = mock.primarySatObj as never;
    vi.spyOn(focus, 'getPrimaryObject').mockImplementation((() => mock.primarySatObj) as never);
  }
  if (mock.secondarySatObj !== undefined) {
    selection.secondarySatObj = mock.secondarySatObj as never;
    vi.spyOn(focus, 'getSecondaryObject').mockImplementation((() => mock.secondarySatObj) as never);
  }
  if (mock.selectSat) {
    const fn = mock.selectSat;

    vi.spyOn(selection, 'select').mockImplementation(((...args: never[]) => fn(...args)) as never);
    vi.spyOn(focus, 'requestSelect').mockImplementation(((...args: never[]) => fn(...args)) as never);
  }
  if (mock.setSecondarySat) {
    const fn = mock.setSecondarySat;

    vi.spyOn(selection, 'setSecondary').mockImplementation(((...args: never[]) => fn(...args)) as never);
    vi.spyOn(focus, 'requestSecondary').mockImplementation(((...args: never[]) => fn(...args)) as never);
  }
  if (mock.getSelectedSat) {
    vi.spyOn(selection, 'getSelectedSat').mockImplementation(mock.getSelectedSat as never);
    vi.spyOn(focus, 'getPrimaryObject').mockImplementation(mock.getSelectedSat as never);
  }
  if (mock.lastSelectedSat) {
    vi.spyOn(selection, 'lastSelected').mockImplementation(mock.lastSelectedSat as never);
  }
};
