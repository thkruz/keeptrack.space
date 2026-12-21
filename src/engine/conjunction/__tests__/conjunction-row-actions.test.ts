import { selectPair } from '@app/engine/conjunction/conjunction-row-actions';
import { captureSelectionRequests, mockPrimaryFocus } from '@test/environment/selection-requests';
import { vi } from 'vitest';

describe('conjunction-row-actions: selectPair', () => {
  let selectSat: ReturnType<typeof vi.fn>;
  let setSecondarySat: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ({ selectSat, setSecondarySat } = captureSelectionRequests());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('selects the primary, then sets the secondary without a toast', () => {
    expect(selectPair(10, 20)).toBe(true);

    expect(selectSat).toHaveBeenCalledWith(10);
    expect(setSecondarySat).toHaveBeenCalledWith(20, true);
    expect(selectSat.mock.invocationCallOrder[0]).toBeLessThan(setSecondarySat.mock.invocationCallOrder[0]);
  });

  it('selects nothing when either id is unresolved or negative', () => {
    expect(selectPair(null, 20)).toBe(false);
    expect(selectPair(10, null)).toBe(false);
    expect(selectPair(-1, 20)).toBe(false);

    expect(selectSat).not.toHaveBeenCalled();
    expect(setSecondarySat).not.toHaveBeenCalled();
  });

  it('selects nothing for a pair of one object', () => {
    expect(selectPair(7, 7)).toBe(false);
    expect(selectSat).not.toHaveBeenCalled();
  });
});
