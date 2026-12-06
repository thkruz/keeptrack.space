import { CameraType } from '@app/engine/camera/camera-type';
import { FocusTarget } from '@app/engine/core/focus-target';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { vi } from 'vitest';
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

  it('forwards lastSatCameraType to the FocusTarget', () => {
    const ssm = new SelectSatManager();

    ssm.lastSatCameraType = CameraType.FIXED_TO_SAT_LVLH;
    expect(FocusTarget.getInstance().lastSatCameraType).toBe(CameraType.FIXED_TO_SAT_LVLH);
    FocusTarget.getInstance().lastSatCameraType = CameraType.FIXED_TO_SAT_ECI;
    expect(ssm.lastSatCameraType).toBe(CameraType.FIXED_TO_SAT_ECI);
  });

  it('handles engine selection requests synchronously', () => {
    const ssm = new SelectSatManager();
    const selectSat = vi.spyOn(ssm, 'selectSat').mockImplementation(() => undefined);
    const setSecondarySat = vi.spyOn(ssm, 'setSecondarySat').mockImplementation(() => undefined);

    ssm.addJs();
    EventBus.getInstance().emit(EventBusEvent.selectObjectRequested, 9);
    EventBus.getInstance().emit(EventBusEvent.selectSecondaryRequested, 4, true);

    expect(selectSat).toHaveBeenCalledWith(9);
    expect(setSecondarySat).toHaveBeenCalledWith(4, true);
  });
});
