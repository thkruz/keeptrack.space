import { FeatureProviders } from '@app/engine/core/feature-providers';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { TimeManager } from '@app/engine/core/time-manager';
import { userActionGate } from '@app/engine/core/user-action-gate';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Priv = {
  guardTimeChange_: (change?: { timeMs?: number; rate?: number }) => boolean;
  applyPropRate_: (rate: number) => void;
};

describe('TimeManager keyboard guards', () => {
  let tm: TimeManager;
  let priv: Priv;

  beforeEach(() => {
    setupStandardEnvironment();
    tm = ServiceLocator.getTimeManager();
    priv = tm as unknown as Priv;
  });

  afterEach(() => {
    FeatureProviders.clear();
    vi.restoreAllMocks();
  });

  it('guardTimeChange_ toasts and refuses while time changing is disabled', () => {
    const toast = vi.fn();

    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
    const allow = vi.spyOn(userActionGate, 'allowTime');

    tm.isTimeChangingEnabled = false;

    expect(priv.guardTimeChange_({ timeMs: 1 })).toBe(false);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(allow).not.toHaveBeenCalled();
  });

  it('guardTimeChange_ lets rate keys through without consulting the gate', () => {
    const allow = vi.spyOn(userActionGate, 'allowTime');

    tm.isTimeChangingEnabled = true;

    expect(priv.guardTimeChange_()).toBe(true);
    expect(allow).not.toHaveBeenCalled();
  });

  it('guardTimeChange_ defers to the user-action gate for a time change', () => {
    const allow = vi.spyOn(userActionGate, 'allowTime').mockReturnValueOnce(false).mockReturnValueOnce(true);

    tm.isTimeChangingEnabled = true;

    expect(priv.guardTimeChange_({ timeMs: 5 })).toBe(false);
    expect(priv.guardTimeChange_({ timeMs: 6 })).toBe(true);
    expect(allow).toHaveBeenNthCalledWith(1, { timeMs: 5 });
  });

  it('applyPropRate_ routes through the rate control when the date-time plugin provides one', () => {
    const updatePropRate = vi.fn(() => true);
    const change = vi.spyOn(tm, 'changePropRate');

    FeatureProviders.setPropRateControl({ updatePropRate });
    priv.applyPropRate_(4);

    expect(updatePropRate).toHaveBeenCalledWith(4);
    expect(change).not.toHaveBeenCalled();
  });

  it('applyPropRate_ changes the rate directly when no calendar and the gate allows', () => {
    const change = vi.spyOn(tm, 'changePropRate').mockImplementation(() => undefined);
    const allow = vi.spyOn(userActionGate, 'allowTime').mockReturnValue(true);

    FeatureProviders.setPropRateControl(null);
    priv.applyPropRate_(8);

    expect(allow).toHaveBeenCalledWith({ rate: 8 });
    expect(change).toHaveBeenCalledWith(8);
  });

  it('applyPropRate_ does nothing when the gate refuses', () => {
    const change = vi.spyOn(tm, 'changePropRate').mockImplementation(() => undefined);

    vi.spyOn(userActionGate, 'allowTime').mockReturnValue(false);
    FeatureProviders.setPropRateControl(null);
    priv.applyPropRate_(8);

    expect(change).not.toHaveBeenCalled();
  });

  it('applyPropRate_ falls back to the gate when the rate control is not ready', () => {
    const change = vi.spyOn(tm, 'changePropRate').mockImplementation(() => undefined);
    const allow = vi.spyOn(userActionGate, 'allowTime').mockReturnValue(true);

    FeatureProviders.setPropRateControl({ updatePropRate: () => false });
    priv.applyPropRate_(3);

    expect(allow).toHaveBeenCalledWith({ rate: 3 });
    expect(change).toHaveBeenCalledWith(3);
  });
});
