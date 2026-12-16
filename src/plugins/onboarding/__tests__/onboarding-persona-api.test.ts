import { OnboardingPlugin } from '@app/plugins/onboarding/onboarding';
import { loadOnboardingState, saveOnboardingState } from '@app/plugins/onboarding/onboarding-state';
import { setupStandardEnvironment } from '@test/environment/standard-env';

describe('OnboardingPlugin persona API', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    saveOnboardingState({ ...loadOnboardingState(), persona: 'student' });
  });

  it('getPersona reads the stored persona', () => {
    expect(new OnboardingPlugin().getPersona()).toBe('student');
  });

  it('setPersona stores a known persona or null and reports success', () => {
    const plugin = new OnboardingPlugin();

    expect(plugin.setPersona('operator')).toBe(true);
    expect(plugin.getPersona()).toBe('operator');
    expect(loadOnboardingState().persona).toBe('operator');
    expect(plugin.setPersona(null)).toBe(true);
    expect(loadOnboardingState().persona).toBeNull();
  });

  it('setPersona refuses an unknown persona and changes nothing', () => {
    const plugin = new OnboardingPlugin();

    expect(plugin.setPersona('pilot' as never)).toBe(false);
    expect(loadOnboardingState().persona).toBe('student');
  });
});
