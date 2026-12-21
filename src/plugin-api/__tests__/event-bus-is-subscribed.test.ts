import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { EventBus } from '@keeptrack/plugin-api';
import { afterEach, describe, expect, it } from 'vitest';

describe('EventBus.isSubscribed', () => {
  afterEach(() => {
    HostEventBus.getInstance().unregisterAllEvents();
  });

  it('follows on, unregister and a host listener reset', () => {
    const bus = EventBus.getInstance();
    const cb = (): void => undefined;
    const other = (): void => undefined;

    expect(bus.isSubscribed(EventBusEvent.userLogin, cb)).toBe(false);

    bus.on(EventBusEvent.userLogin, cb);
    expect(bus.isSubscribed(EventBusEvent.userLogin, cb)).toBe(true);
    expect(bus.isSubscribed(EventBusEvent.userLogin, other)).toBe(false);
    expect(bus.isSubscribed(EventBusEvent.userLogout, cb)).toBe(false);

    bus.unregister(EventBusEvent.userLogin, cb);
    expect(bus.isSubscribed(EventBusEvent.userLogin, cb)).toBe(false);

    bus.on(EventBusEvent.userLogin, cb);
    HostEventBus.getInstance().unregisterAllEvents();
    expect(bus.isSubscribed(EventBusEvent.userLogin, cb)).toBe(false);
  });

  it('returns false for a value that is not a function', () => {
    expect(EventBus.getInstance().isSubscribed(EventBusEvent.userLogin, null as unknown as () => void)).toBe(false);
  });
});
