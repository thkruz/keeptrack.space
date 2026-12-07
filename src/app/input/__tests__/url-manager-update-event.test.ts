import { describe, expect, it, vi } from 'vitest';

describe('UrlManager urlUpdateRequested listener', () => {
  it('calls updateURL with the isMaxData payload', async () => {
    // The test environment clears EventBus listeners before each test; re-evaluate the module so its
    // static block registers them again.
    vi.resetModules();
    const { EventBus } = await import('@app/engine/events/event-bus');
    const { EventBusEvent } = await import('@app/engine/events/event-bus-events');
    const { UrlManager } = await import('@app/app/input/url-manager');
    const spy = vi.spyOn(UrlManager, 'updateURL').mockImplementation(() => undefined);

    EventBus.getInstance().emit(EventBusEvent.urlUpdateRequested, true);
    expect(spy).toHaveBeenCalledWith(true);
    EventBus.getInstance().emit(EventBusEvent.urlUpdateRequested, false);
    expect(spy).toHaveBeenLastCalledWith(false);
    spy.mockRestore();
  });
});
