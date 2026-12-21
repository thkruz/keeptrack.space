import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { OnboardingPlugin } from '@app/plugins/onboarding/onboarding';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

interface LaunchInternals {
  missions_: unknown[];
  launchMission_: (id: string) => void;
  startMissionEngine_: (steps: unknown[], id: string) => void;
}

describe('OnboardingPlugin.launchMission_ routing', () => {
  let plugin: OnboardingPlugin;
  let internal: LaunchInternals;

  beforeEach(() => {
    localStorage.clear();
    PersistenceManager.resetInstance();
    setupStandardEnvironment();
    plugin = new OnboardingPlugin();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    internal = plugin as unknown as LaunchInternals;
  });

  afterEach(() => {
    document.getElementById('kt-tour-root')?.remove();
    vi.restoreAllMocks();
  });

  it('ignores an unknown mission id without starting anything', () => {
    const engineSpy = vi.spyOn(internal, 'startMissionEngine_');

    internal.launchMission_('does-not-exist');

    expect(engineSpy).not.toHaveBeenCalled();
    expect(document.getElementById('kt-tour-root')).toBeNull();
  });

  it('opens the feature directly when no step is available', () => {
    const launch = vi.fn();
    const engineSpy = vi.spyOn(internal, 'startMissionEngine_');

    internal.missions_ = [{ id: 'x', label: () => 'X', launch, buildSteps: () => [{ id: 's', isAvailable: () => false }] }];
    internal.launchMission_('x');

    expect(launch).toHaveBeenCalledTimes(1);
    expect(engineSpy).not.toHaveBeenCalled();
  });

  it('opens the feature directly when the mission has no guided steps', () => {
    const launch = vi.fn();

    internal.missions_ = [{ id: 'x', label: () => 'X', launch }];
    internal.launchMission_('x');

    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('starts the guided engine with the mission id when a step is available', () => {
    const launch = vi.fn();
    const engineSpy = vi.spyOn(internal, 'startMissionEngine_').mockImplementation(() => undefined);
    const steps = [{ id: 's', isAvailable: () => true }];

    internal.missions_ = [{ id: 'x', label: () => 'X', launch, buildSteps: () => steps }];
    internal.launchMission_('x');

    expect(engineSpy).toHaveBeenCalledWith(steps, 'x');
    expect(launch).not.toHaveBeenCalled();
  });
});
