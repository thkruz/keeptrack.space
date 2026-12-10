import { KtDropdown } from '@app/engine/ui/kt-dropdown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/engine/ui/kt-dropdown', async (importOriginal) => importOriginal());

type Box = { left: number; top: number; width: number; height: number };

const rect = (b: Box): DOMRect => ({ ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top, toJSON: () => b }) as DOMRect;

const setup = (
  opts: ConstructorParameters<typeof KtDropdown>[1] = {},
  trigger: Box = { left: 100, top: 100, width: 200, height: 40 },
  list: Box = { left: 0, top: 0, width: 200, height: 300 }
) => {
  document.body.replaceChildren();
  const wrap = document.createElement('div');
  const btn = document.createElement('input');
  const ul = document.createElement('ul');

  btn.dataset.target = 'dd-list';
  ul.id = 'dd-list';
  ul.className = 'dropdown-content';
  const li = document.createElement('li');

  ul.append(li);
  wrap.append(btn, ul);
  document.body.append(wrap);
  vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue(rect(trigger));
  vi.spyOn(ul, 'getBoundingClientRect').mockReturnValue(rect(list));
  const dd = new KtDropdown(btn, opts);

  return { dd, btn, ul, li, wrap };
};

describe('KtDropdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('prepares the list: popover, tabindex, aria-expanded', () => {
    const { btn, ul, li } = setup();

    expect(ul.tabIndex).toBe(0);
    expect(li.getAttribute('tabindex')).toBe('0');
    expect(btn.ariaExpanded).toBe('false');
    expect(btn.nextElementSibling).toBe(ul);
  });

  it('moves the list into the container when one is given', () => {
    const portal = document.createElement('div');

    document.body.append(portal);
    const { ul } = setup({ container: portal });

    expect(ul.parentElement).toBe(portal);
  });

  it('opens on trigger click, calls the callbacks and closes on a second click', () => {
    const onOpenStart = vi.fn();
    const onOpenEnd = vi.fn();
    const onCloseStart = vi.fn();
    const onCloseEnd = vi.fn();
    const { dd, btn, ul } = setup({ onOpenStart, onOpenEnd, onCloseStart, onCloseEnd });

    btn.click();
    expect(dd.isOpen).toBe(true);
    expect(onOpenStart).toHaveBeenCalledOnce();
    expect(ul.style.display).toBe('block');
    expect(btn.ariaExpanded).toBe('true');
    vi.advanceTimersByTime(200);
    expect(onOpenEnd).toHaveBeenCalledOnce();
    expect(ul.style.opacity).toBe('1');

    btn.click();
    expect(dd.isOpen).toBe(false);
    expect(onCloseStart).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(300);
    expect(onCloseEnd).toHaveBeenCalledOnce();
    expect(ul.style.display).toBe('');
  });

  it('opens on ArrowDown and Enter but not on other keys', () => {
    const { dd, btn } = setup();

    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', cancelable: true }));
    expect(dd.isOpen).toBe(false);
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
    expect(dd.isOpen).toBe(true);
    dd.close();
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(dd.isOpen).toBe(true);
  });

  it('open is a no-op when already open or destroyed, close a no-op when closed', () => {
    const onOpenStart = vi.fn();
    const { dd } = setup({ onOpenStart });

    dd.close();
    dd.open();
    dd.open();
    expect(onOpenStart).toHaveBeenCalledOnce();
    dd.close();
    dd.destroy();
    dd.open();
    expect(onOpenStart).toHaveBeenCalledOnce();
  });

  it('closes on an outside click one tick later but not on a click inside the list', () => {
    const { dd, ul, li } = setup();

    dd.open();
    vi.advanceTimersByTime(5);
    li.click();
    vi.advanceTimersByTime(5);
    expect(dd.isOpen).toBe(true);
    expect(ul.contains(li)).toBe(true);
    document.body.click();
    vi.advanceTimersByTime(5);
    expect(dd.isOpen).toBe(false);
  });

  it('attaches the list keydown handler while open only', () => {
    const onListKeydown = vi.fn();
    const { dd, ul } = setup({ onListKeydown });

    dd.open();
    vi.advanceTimersByTime(5);
    ul.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    expect(onListKeydown).toHaveBeenCalledOnce();
    dd.removeOpenHandlers();
    ul.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    expect(onListKeydown).toHaveBeenCalledOnce();
  });

  it('places the list under the trigger when it fits', () => {
    const { dd, ul } = setup();

    dd.open();
    expect(dd.isScrollable).toBe(false);
    expect(ul.style.top).toBe('140px');
    expect(ul.style.left).toBe('100px');
    expect(ul.style.transformOrigin).toBe('0 0');
  });

  it('flips above the trigger when there is no room below', () => {
    const { dd, ul } = setup({}, { left: 100, top: 600, width: 200, height: 40 });

    dd.open();
    expect(dd.isScrollable).toBe(false);
    expect(ul.style.transformOrigin).toBe('0 100%');
  });

  it('cuts the list off and scrolls when neither side has room', () => {
    const { dd, ul } = setup({}, { left: 100, top: 300, width: 200, height: 40 }, { left: 0, top: 0, width: 200, height: 900 });

    dd.open();
    expect(dd.isScrollable).toBe(true);
    expect(Number.parseFloat(ul.style.height)).toBeLessThan(900);
  });

  it('aligns to the right edge when the list would overflow the right side', () => {
    const { dd, ul } = setup({}, { left: 1100, top: 100, width: 100, height: 40 }, { left: 0, top: 0, width: 300, height: 200 });

    dd.open();
    expect(ul.style.transformOrigin.startsWith('100%')).toBe(true);
  });

  it('re-places an open list on recalculateDimensions and on window resize', () => {
    const { dd, ul } = setup();

    dd.recalculateDimensions();
    expect(ul.style.top).toBe('');
    dd.open();
    vi.advanceTimersByTime(5);
    ul.style.top = '1px';
    dd.recalculateDimensions();
    expect(ul.style.top).toBe('140px');
    window.dispatchEvent(new Event('resize'));
    expect(dd.isOpen).toBe(true);
  });

  it('skips overflow ancestors when placing inside a scrolling container', () => {
    const { dd, ul, wrap } = setup();

    wrap.style.overflow = 'auto';
    vi.spyOn(wrap, 'getBoundingClientRect').mockReturnValue(rect({ left: 0, top: 0, width: 1000, height: 700 }));
    dd.open();
    expect(ul.style.top).not.toBe('');
  });

  it('stops reacting to the trigger after destroy', () => {
    const { dd, btn } = setup();

    dd.destroy();
    btn.click();
    expect(dd.isOpen).toBe(false);
  });

  it('cuts off at the top when there is more room above than below', () => {
    const { dd, ul } = setup({}, { left: 100, top: 500, width: 200, height: 40 }, { left: 0, top: 0, width: 200, height: 900 });

    dd.open();
    expect(dd.isScrollable).toBe(true);
    expect(ul.style.transformOrigin).toBe('0 100%');
  });

  it('widens toward the side with more room when the list is wider than the window', () => {
    const wide = setup({}, { left: 600, top: 100, width: 200, height: 40 }, { left: 0, top: 0, width: 1500, height: 100 });

    wide.dd.open();
    expect(wide.ul.style.transformOrigin.startsWith('100%')).toBe(true);
    const narrowSide = setup({}, { left: 100, top: 100, width: 200, height: 40 }, { left: 0, top: 0, width: 1500, height: 100 });

    narrowSide.dd.open();
    expect(narrowSide.ul.style.transformOrigin.startsWith('0')).toBe(true);
  });
});
