import {
  blameGraphicsTrials,
  cancelGraphicsTrial,
  failGraphicsTrial,
  hasGraphicsTrialFailed,
  passGraphicsTrial,
  resetGraphicsTrialsForTest,
  startGraphicsTrial,
} from '@app/engine/rendering/graphics-trial';

describe('graphics trials', () => {
  beforeEach(() => {
    sessionStorage.clear();
    resetGraphicsTrialsForTest();
  });

  it('blames an effect on trial for a lost device, also in the next page of the tab', () => {
    startGraphicsTrial('a');
    startGraphicsTrial('b');
    passGraphicsTrial('b');

    expect(blameGraphicsTrials()).toBe(true);
    resetGraphicsTrialsForTest();
    expect(hasGraphicsTrialFailed('a')).toBe(true);
    expect(hasGraphicsTrialFailed('b')).toBe(false);
  });

  it('finds nobody to blame when no effect is on trial', () => {
    startGraphicsTrial('a');
    cancelGraphicsTrial('a');
    expect(blameGraphicsTrials()).toBe(false);
    failGraphicsTrial('a');
    resetGraphicsTrialsForTest();
    // The effect was left out of this page, so a crash now has another cause.
    expect(blameGraphicsTrials()).toBe(false);
  });

  it('blames an effect that failed just before the device was lost', () => {
    startGraphicsTrial('a');
    failGraphicsTrial('a');
    expect(blameGraphicsTrials()).toBe(true);
  });

  it('forgets a failure when the effect works after all', () => {
    failGraphicsTrial('a');
    failGraphicsTrial('b');
    startGraphicsTrial('a');
    passGraphicsTrial('a');
    expect(hasGraphicsTrialFailed('a')).toBe(false);
    expect(hasGraphicsTrialFailed('b')).toBe(true);
  });

  it('works in the page when storage is blocked', () => {
    const blocked = () => {
      throw new Error('SecurityError');
    };

    vi.stubGlobal('sessionStorage', { getItem: blocked, setItem: blocked, removeItem: blocked, clear: () => undefined });
    failGraphicsTrial('a');
    expect(hasGraphicsTrialFailed('a')).toBe(true);
    vi.unstubAllGlobals();
  });
});
