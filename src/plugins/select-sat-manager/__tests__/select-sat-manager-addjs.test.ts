import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SelectSatManager addJs listeners', () => {
  let manager: SelectSatManager;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    manager = new SelectSatManager();
    vi.spyOn(manager, 'checkIfSelectSatVisible').mockImplementation(() => undefined);
    manager.addJs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('checks search-box visibility on every update loop', () => {
    EventBus.getInstance().emit(EventBusEvent.updateLoop as never);

    expect(manager.checkIfSelectSatVisible).toHaveBeenCalledTimes(1);
  });

  it('caches the viewport width on window resize', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1234, configurable: true });
    window.dispatchEvent(new Event('resize'));

    expect((manager as unknown as { viewportWidth_: number }).viewportWidth_).toBe(1234);
  });
});
