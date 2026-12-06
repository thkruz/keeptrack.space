import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { vi } from 'vitest';

describe('FocusTarget', () => {
  beforeEach(() => {
    FocusTarget.getInstance().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is a singleton that starts with nothing focused', () => {
    expect(FocusTarget.getInstance()).toBe(FocusTarget.getInstance());
    expect(FocusTarget.getInstance().primaryId).toBe(-1);
    expect(FocusTarget.getInstance().secondaryId).toBe(-1);
  });

  it('stores primary and secondary ids and emits focusChanged with both', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');
    const focus = FocusTarget.getInstance();

    focus.setPrimaryId(5);
    focus.setSecondaryId(9);

    expect(focus.primaryId).toBe(5);
    expect(focus.secondaryId).toBe(9);
    expect(emit).toHaveBeenNthCalledWith(1, EventBusEvent.focusChanged, 5, -1);
    expect(emit).toHaveBeenNthCalledWith(2, EventBusEvent.focusChanged, 5, 9);
  });

  it('does not emit when the id is unchanged', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    FocusTarget.getInstance().setPrimaryId(-1);
    FocusTarget.getInstance().setSecondaryId(-1);

    expect(emit).not.toHaveBeenCalled();
  });

  it('looks the primary object up in the engine catalog, and returns null for none', () => {
    const obj = { id: 7 };
    const getObject = vi.fn().mockReturnValue(obj);

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject } as never);
    const focus = FocusTarget.getInstance();

    expect(focus.getPrimaryObject()).toBeNull();
    expect(getObject).not.toHaveBeenCalled();

    focus.setPrimaryId(7);
    expect(focus.getPrimaryObject()).toBe(obj);
    expect(getObject).toHaveBeenCalledWith(7);
  });

  it('returns null when the catalog does not know the id', () => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: () => undefined } as never);
    FocusTarget.getInstance().setPrimaryId(3);

    expect(FocusTarget.getInstance().getPrimaryObject()).toBeNull();
  });
});
