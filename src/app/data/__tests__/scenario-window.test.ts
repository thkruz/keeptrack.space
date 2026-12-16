import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ScenarioWindow } from '../scenario-window';

const defaults = () => ({ name: 'n', description: 'd', startTime: null, endTime: null });

describe('ScenarioWindow', () => {
  beforeEach(() => {
    ScenarioWindow.reset();
  });

  it('does nothing and emits nothing while no plugin is attached', () => {
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    expect(ScenarioWindow.getInstance().update({ startTime: new Date(0), endTime: new Date(1000) })).toBe(false);
    expect(ScenarioWindow.getInstance().scenario).toBeNull();
    expect(ScenarioWindow.getInstance().startTime).toBeNull();
    expect(emit).not.toHaveBeenCalled();
    emit.mockRestore();
  });

  it('emits boundsChanged only when the bounds change, and updated every time', () => {
    const win = ScenarioWindow.getInstance();
    const emit = vi.spyOn(EventBus.getInstance(), 'emit');

    win.attach(defaults());
    expect(win.update({ startTime: new Date(0), endTime: new Date(1000) })).toBe(true);
    expect(emit).toHaveBeenCalledWith(EventBusEvent.scenarioBoundsChanged, expect.anything());
    emit.mockClear();
    expect(win.update({ name: 'other' })).toBe(true);
    expect(emit).not.toHaveBeenCalledWith(EventBusEvent.scenarioBoundsChanged, expect.anything());
    expect(emit).toHaveBeenCalledWith(EventBusEvent.scenarioUpdated, expect.anything());
    emit.mockRestore();
  });

  it('rejects a start after the end and a single bound, and clears with explicit nulls', () => {
    const win = ScenarioWindow.getInstance();

    win.attach(defaults());
    expect(win.update({ startTime: new Date(1000), endTime: new Date(0) })).toBe(false);
    expect(win.update({ startTime: new Date(0) })).toBe(false);
    expect(win.update({ startTime: new Date(0), endTime: new Date(1000) })).toBe(true);
    expect(win.update({ startTime: null, endTime: null })).toBe(true);
    expect(win.endTime).toBeNull();
  });
});
