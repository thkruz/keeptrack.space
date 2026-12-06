import { FocusTarget } from '@app/engine/core/focus-target';
import { SelectSatManager } from '../select-sat-manager';

describe('SelectSatManager focus mirroring', () => {
  beforeEach(() => {
    FocusTarget.getInstance().reset();
  });

  it('writes selectedSat and secondarySat through to the engine FocusTarget', () => {
    const ssm = new SelectSatManager();

    ssm.selectedSat = 12;
    ssm.secondarySat = 34;

    expect(ssm.selectedSat).toBe(12);
    expect(ssm.secondarySat).toBe(34);
    expect(FocusTarget.getInstance().primaryId).toBe(12);
    expect(FocusTarget.getInstance().secondaryId).toBe(34);

    ssm.selectedSat = -1;
    ssm.secondarySat = -1;
    expect(FocusTarget.getInstance().primaryId).toBe(-1);
    expect(FocusTarget.getInstance().secondaryId).toBe(-1);
  });
});
