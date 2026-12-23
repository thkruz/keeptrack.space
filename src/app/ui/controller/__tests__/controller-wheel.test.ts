import { ControllerWheel, WHEEL_SLOTS, wheelSlot } from '@app/app/ui/controller/controller-wheel';
import * as drawer from '@app/app/ui/plugin-drawer-helpers';
import { MenuMode } from '@app/engine/core/interfaces';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const at = (degrees: number, length = 1): [number, number] => {
  const angle = (degrees * Math.PI) / 180;

  return [Math.sin(angle) * length, -Math.cos(angle) * length];
};

describe('wheelSlot', () => {
  it('counts eight slots clockwise from the top', () => {
    for (let slot = 0; slot < WHEEL_SLOTS; slot++) {
      expect(wheelSlot(...at(slot * 45))).toBe(slot);
    }
  });

  it('reports nothing while the stick is near its center', () => {
    expect(wheelSlot(...at(90, 0.3), 2)).toBe(-1);
  });

  it('keeps the current slot just past its edge, including across the top', () => {
    expect(wheelSlot(...at(26))).toBe(1);
    expect(wheelSlot(...at(26), 0)).toBe(0);
    expect(wheelSlot(...at(334), 0)).toBe(0);
    expect(wheelSlot(...at(40), 0)).toBe(1);
  });
});

describe('ControllerWheel', () => {
  const choose = vi.fn();
  const more = vi.fn();
  const closed = vi.fn();
  let wheel: ControllerWheel;

  const items = (count: number, disabled = -1) =>
    Array.from({ length: count }, (_, i) => ({ id: `tool-${i}`, label: `Tool ${i}`, imgSrc: '', order: i, isDisabled: i === disabled }));

  const setUp = (count: number, disabled = -1) => {
    vi.spyOn(drawer, 'collectDrawerItems').mockReturnValue({ menuGroups: { [`mode-${MenuMode.SENSORS}`]: { items: items(count, disabled) } } } as never);
    vi.spyOn(drawer, 'drawerDisabledReasonText').mockReturnValue('Select a sensor first');
    wheel = new ControllerWheel({ choose, more, closed });
    wheel.open(document.body, true);
  };
  const text = () => document.querySelectorAll('.gp-hub')[1].textContent;

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });
  afterEach(() => vi.restoreAllMocks());

  it('opens the aimed tool after both sticks return to center', () => {
    setUp(8);
    wheel.aim(...at(90), ...at(135));
    wheel.aim(0, 0, 0, 0);
    wheel.commit();

    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ id: 'tool-3' }));
    expect(wheel.isOpen).toBe(false);
  });

  it('closes without opening anything when no tool was aimed at', () => {
    setUp(8);
    wheel.commit();

    expect(choose).not.toHaveBeenCalled();
    expect(wheel.isOpen).toBe(false);
  });

  it('drops the aimed tool when the category changes', () => {
    setUp(8);
    wheel.aim(...at(90), ...at(0));
    wheel.aim(0, 0, 0, 0);
    wheel.aim(...at(135), 0, 0);
    wheel.commit();

    expect(choose).not.toHaveBeenCalled();
  });

  it('puts everything past seven tools behind More', () => {
    setUp(9);
    wheel.aim(...at(90), ...at(315));
    wheel.commit();

    expect(choose).not.toHaveBeenCalled();
    expect(more).toHaveBeenCalledOnce();
  });

  it('keeps an unavailable tool in its place and says why', () => {
    setUp(8, 2);
    wheel.aim(...at(90), ...at(90));

    expect(text()).toContain('Select a sensor first');
  });

  it('works with the D-pad alone, and B leaves without choosing', () => {
    setUp(8);
    wheel.press(13);
    wheel.press(0);
    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ id: 'tool-0' }));

    choose.mockClear();
    wheel.open(document.body, true);
    wheel.press(13);
    wheel.press(1);
    expect(choose).not.toHaveBeenCalled();
    expect(wheel.isOpen).toBe(false);
  });
});
