import { ServiceLocator } from '@app/engine/core/service-locator';
import { VcrPlugin } from '@app/plugins/vcr/vcr';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('VcrPlugin.onStaticOffsetChanged_', () => {
  let plugin: VcrPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let updatePausePlayBtn: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new VcrPlugin();
    updatePausePlayBtn = vi.fn();
    p().updatePausePlayBtn_ = updatePausePlayBtn;
    vi.spyOn(ServiceLocator.getTimeManager(), 'simulationTimeObj', 'get').mockReturnValue(new Date(1_000_000));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('refreshes the play button while the simulation time is inside the scenario', () => {
    vi.spyOn(p(), 'scenario_', 'get').mockReturnValue({ endTime: new Date(2_000_000) });
    p().onStaticOffsetChanged_();
    expect(updatePausePlayBtn).toHaveBeenCalledTimes(1);
  });

  it('refreshes the button when the simulation time equals the scenario end', () => {
    vi.spyOn(p(), 'scenario_', 'get').mockReturnValue({ endTime: new Date(1_000_000) });
    p().onStaticOffsetChanged_();
    expect(updatePausePlayBtn).toHaveBeenCalledTimes(1);
  });

  it('leaves the button alone once the simulation time is past the scenario end', () => {
    vi.spyOn(p(), 'scenario_', 'get').mockReturnValue({ endTime: new Date(500_000) });
    p().onStaticOffsetChanged_();
    expect(updatePausePlayBtn).not.toHaveBeenCalled();
  });

  it('leaves the button alone when there is no scenario', () => {
    vi.spyOn(p(), 'scenario_', 'get').mockReturnValue(null);
    p().onStaticOffsetChanged_();
    expect(updatePausePlayBtn).not.toHaveBeenCalled();
  });
});
