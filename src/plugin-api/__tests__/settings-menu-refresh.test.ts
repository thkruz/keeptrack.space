import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { requestSettingsMenuRefresh } from '@keeptrack/plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('requestSettingsMenuRefresh', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('asks the settings and graphics menus to re-render, with no payload', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    requestSettingsMenuRefresh();

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.settingsMenuRefresh);
  });

  it('is idempotent: calling it twice only asks twice for the same re-render', () => {
    const seen: unknown[][] = [];
    const sub = EventBus.getInstance().on(EventBusEvent.settingsMenuRefresh, (...args: unknown[]) => seen.push(args));

    requestSettingsMenuRefresh();
    requestSettingsMenuRefresh();
    sub?.dispose?.();

    expect(seen).toEqual([[], []]);
  });

  it('ignores arguments a caller passes by mistake', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    (requestSettingsMenuRefresh as (...a: unknown[]) => void)({ force: true });

    expect(emit).toHaveBeenCalledWith(EventBusEvent.settingsMenuRefresh);
  });
});
