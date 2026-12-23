import { ControllerForm } from '@app/app/ui/controller/controller-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** jsdom has no layout: give every control its own 20 px row. */
const layOut = () => {
  document.querySelectorAll<HTMLElement>('#menu input, #menu select, #menu button').forEach((el, i) => {
    const rect = { x: 0, y: i * 30, left: 0, top: i * 30, right: 100, bottom: i * 30 + 20, width: 100, height: 20 } as DOMRect;

    el.getBoundingClientRect = () => rect;
    el.getClientRects = () => [rect] as unknown as DOMRectList;
    el.scrollIntoView = vi.fn();
  });
};

describe('ControllerForm', () => {
  let form: ControllerForm;
  const hint = vi.fn();
  const focused = () => document.querySelector('.gp-focus')?.id;

  beforeEach(() => {
    document.body.innerHTML =
      '<div id="menu" class="side-menu-parent"><input id="count" type="number" value="5" min="0" max="20"><input id="on" type="checkbox"><button id="go" class="kt-action">Go</button></div>';
    const menu = document.getElementById('menu')!;

    menu.getClientRects = () => [{}] as unknown as DOMRectList;
    menu.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 500, width: 200, height: 500 }) as DOMRect;
    layOut();
    form = new ControllerForm({ hint, type: vi.fn(), close: vi.fn() });
    form.open('menu');
    form.refresh();
  });
  afterEach(() => vi.restoreAllMocks());

  it('starts on the first field and moves down', () => {
    expect(focused()).toBe('count');
    form.press(13);
    expect(focused()).toBe('on');
  });

  it('names a chip button by its chip instead of its icon', () => {
    document.getElementById('go')!.outerHTML = '<span class="kt-chip"><span class="kt-chip-label">Eglin AFB</span><button id="go">×</button></span>';
    layOut();
    form.press(13);
    form.press(13);
    expect(hint).toHaveBeenLastCalledWith(expect.stringMatching(/^Remove Eglin AFB\n/u));
  });

  it('moves down to a wide field that starts under a narrow button', () => {
    const place = (id: string, left: number, top: number, width: number) => {
      const rect = { left, top, right: left + width, bottom: top + 20, width, height: 20 } as DOMRect;

      document.getElementById(id)!.getBoundingClientRect = () => rect;
    };

    place('count', 70, 0, 10);
    place('on', 0, 40, 500);
    place('go', 65, 100, 20);
    form.press(13);
    expect(focused()).toBe('on');
  });

  it('A edits a number, left and right step it, A keeps it', () => {
    const input = document.getElementById('count') as HTMLInputElement;

    form.press(0);
    form.press(15);
    form.press(15);
    form.press(14);
    form.press(0);
    expect(input.value).toBe('6');
    form.press(13);
    expect(focused()).toBe('on');
  });

  it('B puts the old value back while editing', () => {
    const input = document.getElementById('count') as HTMLInputElement;

    form.press(0);
    form.press(15);
    form.press(1);
    expect(input.value).toBe('5');
  });

  it('A flips a checkbox and Y runs the main action', () => {
    const go = vi.fn();

    document.getElementById('go')!.addEventListener('click', go);
    form.press(13);
    form.press(0);
    expect((document.getElementById('on') as HTMLInputElement).checked).toBe(true);
    form.press(3);
    expect(go).toHaveBeenCalledOnce();
  });
});
