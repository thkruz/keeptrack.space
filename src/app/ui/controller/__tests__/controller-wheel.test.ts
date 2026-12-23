import { ControllerWheel, WHEEL_SLOTS, wheelSlot } from '@app/app/ui/controller/controller-wheel';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  const closed = vi.fn();
  let wheel: ControllerWheel;

  const category = (id: string, count: number, unavailable = -1) => ({
    id,
    label: id,
    icon: '',
    items: Array.from({ length: count }, (_, i) => ({ id: `${id}-${i}`, label: `${id} ${i}`, reason: i === unavailable ? 'Not available here' : '', run: vi.fn() })),
  });

  const open = (unavailable = -1) => wheel.open(document.body, [category('views', 6), category('planets', 8, unavailable)], true, 'xbox');
  const setUp = (unavailable = -1) => {
    wheel = new ControllerWheel({ choose, closed });
    open(unavailable);
  };
  const text = () => document.querySelectorAll('.gp-hub')[1].textContent;

  beforeEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('chooses the aimed item after both sticks return to center', () => {
    setUp();
    wheel.aim(...at(45), ...at(135));
    wheel.aim(0, 0, 0, 0);
    wheel.commit();

    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ id: 'planets-3' }));
    expect(wheel.isOpen).toBe(false);
  });

  it('keeps the right wheel closed until the left stick picks a category', () => {
    setUp();
    const items = document.querySelector('[data-wheel="items"]')!;

    wheel.aim(0, 0, ...at(90));
    wheel.press(13);
    expect(items.classList).toContain('gp-closed');
    wheel.aim(...at(45), 0, 0);
    expect(items.classList).not.toContain('gp-closed');
    expect(document.querySelectorAll('[data-wheel="categories"] .gp-slice.gp-aimed')).toHaveLength(1);
    wheel.commit();

    expect(choose).not.toHaveBeenCalled();
  });

  it('closes without choosing when nothing was aimed at', () => {
    setUp();
    wheel.commit();

    expect(choose).not.toHaveBeenCalled();
    expect(wheel.isOpen).toBe(false);
  });

  it('drops the aimed item when the category changes', () => {
    setUp();
    wheel.aim(...at(45), ...at(0));
    wheel.aim(0, 0, 0, 0);
    wheel.aim(...at(0), 0, 0);
    wheel.commit();

    expect(choose).not.toHaveBeenCalled();
  });

  it('keeps an unavailable item in its place, says why, and does not choose it', () => {
    setUp(2);
    wheel.aim(...at(45), ...at(90));
    expect(text()).toContain('Not available here');
    wheel.commit();

    expect(choose).not.toHaveBeenCalled();
  });

  it('works with the D-pad alone, and B leaves without choosing', () => {
    setUp();
    wheel.press(15);
    wheel.press(13);
    wheel.press(0);
    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ id: 'views-0' }));

    choose.mockClear();
    open();
    wheel.press(15);
    wheel.press(13);
    wheel.press(1);
    expect(choose).not.toHaveBeenCalled();
    expect(wheel.isOpen).toBe(false);
  });
});
