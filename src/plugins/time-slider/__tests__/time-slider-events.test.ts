import { TimeSlider } from '@app/plugins/time-slider/time-slider';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('TimeSlider attachSliderEvents', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const plugin = () => new TimeSlider() as any;
  const SLIDER_ID = 'ts-test-slider';

  /** A 200 px wide slider starting at x=100. */
  const mount = (attrs: string, withHandle = true) => {
    document.body.innerHTML = `<div id="${SLIDER_ID}" ${attrs}>${withHandle ? '<span class="ui-slider-handle"></span>' : ''}</div>`;
    const slider = document.getElementById(SLIDER_ID)!;

    slider.getBoundingClientRect = () => ({ left: 100, width: 200, right: 300, top: 0, bottom: 10, height: 10, x: 100, y: 0, toJSON: () => ({}) });

    return { slider, handle: slider.querySelector('.ui-slider-handle') as HTMLElement };
  };
  const mouse = (type: string, clientX: number) => new MouseEvent(type, { clientX, bubbles: true, cancelable: true });
  const touch = (type: string, clientX: number) => {
    const ev = new Event(type, { bubbles: true, cancelable: true }) as Event & { touches: { clientX: number }[] };

    ev.touches = [{ clientX }];

    return ev;
  };

  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('does nothing when the slider element does not exist', () => {
    document.body.innerHTML = '';

    const update = vi.fn();
    const add = vi.spyOn(document, 'addEventListener');

    plugin().attachSliderEvents('missing', update);

    expect(add).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('maps a mouse press to a stepped value and moves the handle', () => {
    const { slider, handle } = mount('data-min="0" data-max="100" data-step="5"');
    const update = vi.fn();

    plugin().attachSliderEvents(SLIDER_ID, update);
    const down = mouse('mousedown', 160);

    slider.dispatchEvent(down);

    // (160 - 100) / 200 = 30 percent of 0..100, snapped to a step of 5.
    expect(update).toHaveBeenCalledWith(30);
    expect(handle.style.left).toBe('30%');
    expect(down.defaultPrevented).toBe(true);
  });

  it('follows the mouse while pressed and stops after mouseup', () => {
    const { slider } = mount('data-min="0" data-max="100" data-step="1"');
    const update = vi.fn();

    plugin().attachSliderEvents(SLIDER_ID, update);
    slider.dispatchEvent(mouse('mousedown', 100));
    const move = mouse('mousemove', 200);

    document.dispatchEvent(move);

    expect(update).toHaveBeenLastCalledWith(50);
    expect(move.defaultPrevented).toBe(true);

    document.dispatchEvent(mouse('mouseup', 200));
    update.mockClear();
    document.dispatchEvent(mouse('mousemove', 250));

    expect(update).not.toHaveBeenCalled();
  });

  it('clamps the position to the ends of the slider', () => {
    const { slider, handle } = mount('data-min="10" data-max="20" data-step="1"');
    const update = vi.fn();

    plugin().attachSliderEvents(SLIDER_ID, update);
    slider.dispatchEvent(mouse('mousedown', -500));
    expect(update).toHaveBeenLastCalledWith(10);
    expect(handle.style.left).toBe('0%');

    slider.dispatchEvent(mouse('mousedown', 9000));
    expect(update).toHaveBeenLastCalledWith(20);
    expect(handle.style.left).toBe('100%');
  });

  it('defaults to a 0 to 59 range with a step of 1 when no data attributes are set', () => {
    const { slider } = mount('');
    const update = vi.fn();

    plugin().attachSliderEvents(SLIDER_ID, update);
    slider.dispatchEvent(mouse('mousedown', 300));

    expect(update).toHaveBeenCalledWith(59);
  });

  it('still reports values when the slider has no handle element', () => {
    const { slider } = mount('data-min="0" data-max="100" data-step="1"', false);
    const update = vi.fn();

    plugin().attachSliderEvents(SLIDER_ID, update);
    slider.dispatchEvent(mouse('mousedown', 200));

    expect(update).toHaveBeenCalledWith(50);
  });

  it('handles a touch drag and stops after touchend', () => {
    const { slider, handle } = mount('data-min="0" data-max="100" data-step="1"');
    const update = vi.fn();

    plugin().attachSliderEvents(SLIDER_ID, update);
    const start = touch('touchstart', 150);

    slider.dispatchEvent(start);
    expect(update).toHaveBeenLastCalledWith(25);
    expect(start.defaultPrevented).toBe(true);

    const move = touch('touchmove', 250);

    document.dispatchEvent(move);
    expect(update).toHaveBeenLastCalledWith(75);
    expect(handle.style.left).toBe('75%');
    expect(move.defaultPrevented).toBe(true);

    document.dispatchEvent(new Event('touchend'));
    update.mockClear();
    document.dispatchEvent(touch('touchmove', 120));

    expect(update).not.toHaveBeenCalled();
  });
});
