import { describe, expect, it, vi } from 'vitest';
import { ExclusiveViewSlot } from '../exclusive-view';

describe('exclusive view lifecycle', () => {
  it('delivers host time, only resizes on changes, and releases once', () => {
    const slot = new ExclusiveViewSlot();
    const view = { draw: vi.fn(), dispose: vi.fn(), resize: vi.fn() };
    const time = new Date(0);
    const surface = { drawingBufferWidth: 400, drawingBufferHeight: 800 };

    slot.render(surface, time);
    expect(slot.active).toBe(false);
    const close = slot.acquire(view);

    expect(() => slot.acquire(view)).toThrow();
    slot.render(surface, time);
    slot.render(surface, time);
    expect(view.draw).toHaveBeenCalledWith(time);
    expect(view.resize).toHaveBeenCalledExactlyOnceWith(400, 800);
    slot.render({ ...surface, drawingBufferWidth: 390 }, time);
    expect(view.resize).toHaveBeenLastCalledWith(390, 800);
    close();
    close();
    slot.render(surface, time);
    expect(view.dispose).toHaveBeenCalledTimes(1);
    expect(view.draw).toHaveBeenCalledTimes(3);
    expect(slot.active).toBe(false);
  });

  it('does not let a late release tear down another owner', () => {
    const slot = new ExclusiveViewSlot();
    const first = { resize: vi.fn(), draw: vi.fn(), dispose: vi.fn() };
    const stale = slot.acquire(first);

    stale();
    const next = { ...first, dispose: vi.fn() };
    const release = slot.acquire(next);

    stale();
    expect(slot.active).toBe(true);
    expect(next.dispose).not.toHaveBeenCalled();
    release();
    expect(next.dispose).toHaveBeenCalledTimes(1);
  });
});
