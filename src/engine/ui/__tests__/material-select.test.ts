import type { MaterialSelectItem } from '@app/engine/ui/material-select';
import { vi } from 'vitest';

// The global setup replaces KtDropdown with a plain object; the styled control needs the real KtDropdown.
vi.mock('@app/engine/ui/kt-dropdown', async (importOriginal) => importOriginal());

/*
 * The setup file imports settings, which pulls this module in with the mocked KtDropdown. Reload it so it binds to
 * the real Dropdown.
 */
type MaterialSelectModule = typeof import('@app/engine/ui/material-select');
let getMaterialSelectControl: MaterialSelectModule['getMaterialSelectControl'];
let getMaterialSelectItems: MaterialSelectModule['getMaterialSelectItems'];
let isMaterialSelectArrayBacked: MaterialSelectModule['isMaterialSelectArrayBacked'];
let MATERIAL_SELECT_OVERSCAN: MaterialSelectModule['MATERIAL_SELECT_OVERSCAN'];
let MATERIAL_SELECT_WINDOW_THRESHOLD: MaterialSelectModule['MATERIAL_SELECT_WINDOW_THRESHOLD'];
let refreshMaterialSelect: MaterialSelectModule['refreshMaterialSelect'];
let setMaterialSelectItems: MaterialSelectModule['setMaterialSelectItems'];

beforeAll(async () => {
  vi.resetModules();
  const mod = await import('@app/engine/ui/material-select');

  getMaterialSelectControl = mod.getMaterialSelectControl;
  getMaterialSelectItems = mod.getMaterialSelectItems;
  isMaterialSelectArrayBacked = mod.isMaterialSelectArrayBacked;
  MATERIAL_SELECT_OVERSCAN = mod.MATERIAL_SELECT_OVERSCAN;
  MATERIAL_SELECT_WINDOW_THRESHOLD = mod.MATERIAL_SELECT_WINDOW_THRESHOLD;
  refreshMaterialSelect = mod.refreshMaterialSelect;
  setMaterialSelectItems = mod.setMaterialSelectItems;
});

/** jsdom has no layout: rows measure as the 50 px fallback and the viewport is 40% of innerHeight. */
const windowSize = (): number => Math.ceil((window.innerHeight * 0.4) / 50) + 1 + 2 * MATERIAL_SELECT_OVERSCAN;

const makeItems = (n: number): MaterialSelectItem[] => Array.from({ length: n }, (_, i) => ({ value: `v${i}`, label: `Option ${i.toString().padStart(4, '0')}` }));

const mountSelect = (html: string): HTMLSelectElement => {
  const wrapper = document.createElement('div');

  wrapper.className = 'input-field';
  const holder = document.createElement('template');

  holder.innerHTML = html;
  wrapper.replaceChildren(holder.content, Object.assign(document.createElement('label'), { htmlFor: 'sel', textContent: 'Label' }));
  document.body.replaceChildren(wrapper);

  return document.getElementById('sel') as HTMLSelectElement;
};

const mountLarge = (n = 1300): HTMLSelectElement => {
  const options = makeItems(n)
    .map((item) => `<option value="${item.value}">${item.label}</option>`)
    .join('');

  return mountSelect(`<select id="sel">${options}</select>`);
};

const control = (select: HTMLSelectElement) => {
  const c = getMaterialSelectControl(select);

  if (!c) {
    throw new Error('no control');
  }

  return c;
};
const optionRows = (select: HTMLSelectElement): HTMLLIElement[] => Array.from(control(select).list.querySelectorAll<HTMLLIElement>('li[role="option"]'));
const rowIndex = (li: Element | null): number => Number((li as HTMLElement | null)?.dataset.ktRow ?? -1);
const open = (select: HTMLSelectElement): void => {
  control(select).open();
  vi.advanceTimersByTime(200);
};
const close = (select: HTMLSelectElement): void => {
  control(select).close();
  vi.advanceTimersByTime(300);
};
const key = (select: HTMLSelectElement, k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const target = (document.activeElement && control(select).list.contains(document.activeElement) ? document.activeElement : control(select).list) as HTMLElement;
  const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });

  target.dispatchEvent(event);

  return event;
};
const flushObserver = async (): Promise<void> => {
  await Promise.resolve();
};

describe('material-select lazy list', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.body.className = '';
  });

  it('builds the Materialize shell at init with no list rows', () => {
    const select = mountLarge();

    refreshMaterialSelect(select);
    const c = control(select);

    expect(Array.from(c.wrapper.children, (el) => el.tagName.toLowerCase())).toEqual(['svg', 'input', 'label', 'ul', 'div']);
    expect(c.wrapper.className).toBe('select-wrapper input-field');
    expect(c.list.classList.contains('dropdown-content')).toBe(true);
    expect(c.list.getAttribute('role')).toBe('listbox');
    expect(c.list.children.length).toBe(0);
    expect(c.input.value).toBe('Option 0000');
    expect(select.parentElement?.className).toBe('hide-select');
  });

  it('shows the label of a value set before first open and highlights that row after open', () => {
    const select = mountLarge();

    refreshMaterialSelect(select);
    select.value = 'v700';
    expect(control(select).input.value).toBe('Option 0700');
    expect(control(select).list.children.length).toBe(0);

    open(select);
    const selected = control(select).list.querySelector('li.selected');

    expect(rowIndex(selected)).toBe(700);
    expect(selected?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(selected);
  });

  it('follows selectedIndex writes, change events and the disabled attribute while closed', async () => {
    const select = mountLarge(5);

    refreshMaterialSelect(select);
    select.selectedIndex = 3;
    expect(control(select).input.value).toBe('Option 0003');

    (select.options[1] as HTMLOptionElement).selected = true;
    select.dispatchEvent(new Event('change'));
    expect(control(select).input.value).toBe('Option 0001');

    select.disabled = true;
    await flushObserver();
    expect(control(select).input.disabled).toBe(true);
    expect(control(select).wrapper.classList.contains('disabled')).toBe(true);
  });

  it('drops the rows when the close animation ends', () => {
    const select = mountLarge(10);

    refreshMaterialSelect(select);
    open(select);
    expect(optionRows(select).length).toBe(10);
    close(select);
    expect(control(select).list.children.length).toBe(0);
  });

  it('follows options added or replaced at runtime', async () => {
    const select = mountLarge(5);

    refreshMaterialSelect(select);
    select.innerHTML = '<option value="x">Xray</option><option value="y" selected>Yankee</option>';
    await flushObserver();
    expect(control(select).input.value).toBe('Yankee');

    open(select);
    expect(optionRows(select).map((li) => li.textContent)).toEqual(['Xray', 'Yankee']);

    // Replaced while open: the open list re-renders from the new options.
    select.append(new Option('Zulu', 'z'));
    await flushObserver();
    expect(optionRows(select).map((li) => li.textContent)).toEqual(['Xray', 'Yankee', 'Zulu']);
  });
});

describe('material-select windowed list', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.body.className = '';
  });

  it('opening a 1,300-option select renders at most the window size', () => {
    const select = mountLarge(1300);

    refreshMaterialSelect(select);
    open(select);
    const rows = optionRows(select);
    const spacers = control(select).list.querySelectorAll('li.kt-select-spacer');

    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(windowSize());
    expect(spacers.length).toBe(3);
    // The spacers keep the full scroll height: rendered rows + spacers = 1300 rows of 50 px.
    const spacerPx = Array.from(spacers, (li) => parseFloat((li as HTMLElement).style.height)).reduce((a, b) => a + b, 0);

    expect(spacerPx + rows.length * 50).toBe(1300 * 50);
    expect(rows[0].getAttribute('aria-setsize')).toBe('1300');
    expect(rows[0].getAttribute('aria-posinset')).toBe('1');
  });

  it('renders a list under the window threshold in full, without spacers', () => {
    const select = mountLarge(MATERIAL_SELECT_WINDOW_THRESHOLD - 1);

    refreshMaterialSelect(select);
    open(select);
    expect(optionRows(select).length).toBe(MATERIAL_SELECT_WINDOW_THRESHOLD - 1);
    expect(control(select).list.querySelector('li.kt-select-spacer')).toBeNull();
    expect(optionRows(select)[0].hasAttribute('aria-setsize')).toBe(false);
  });

  it('moves the keyboard focus across the window edge', () => {
    const select = mountLarge(1300);

    refreshMaterialSelect(select);
    open(select);
    const size = windowSize();

    // Open focuses the selected row 0; keep going past the last rendered row.
    for (let i = 0; i < size + 5; i++) {
      key(select, 'ArrowDown');
    }
    expect(rowIndex(document.activeElement)).toBe(size + 5);
    expect(optionRows(select).length).toBeLessThanOrEqual(size + 1);

    for (let i = 0; i < size + 2; i++) {
      key(select, 'ArrowUp');
    }
    expect(rowIndex(document.activeElement)).toBe(3);
    // The window followed the focus back up and still holds at most one window of rows.
    expect(rowIndex(optionRows(select)[0])).toBeLessThanOrEqual(3);
    expect(optionRows(select).length).toBeLessThanOrEqual(size + 1);
  });

  it('jumps by type-ahead to a row outside the window and selects it with Enter', () => {
    const options = makeItems(1300)
      .map((item) => `<option value="${item.value}">${item.label}</option>`)
      .join('');
    const select = mountSelect(`<select id="sel">${options}<option value="zulu">Zulu</option></select>`);

    refreshMaterialSelect(select);
    const onChange = vi.fn();

    select.addEventListener('change', onChange);
    open(select);
    key(select, 'z');
    key(select, 'u');
    expect(rowIndex(document.activeElement)).toBe(1300);
    key(select, 'Enter');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select.value).toBe('zulu');
    expect(control(select).input.value).toBe('Zulu');
  });

  it('selects a row by click and closes a single select', () => {
    const select = mountLarge(1300);

    refreshMaterialSelect(select);
    const onChange = vi.fn();

    select.addEventListener('change', onChange);
    open(select);
    for (let i = 0; i < 3; i++) {
      key(select, 'ArrowDown');
    }
    const li = document.activeElement as HTMLLIElement;

    li.click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select.value).toBe(`v${rowIndex(li)}`);
    vi.advanceTimersByTime(300);
    expect(control(select).isOpen).toBe(false);
  });

  it('keeps optgroup headers and skips them with the arrow keys', () => {
    const groups = ['Alpha', 'Bravo', 'Charlie'];
    const html = groups.map((g) => `<optgroup label="${g}">${Array.from({ length: 30 }, (_, i) => `<option value="${g}${i}">${g} ${i}</option>`).join('')}</optgroup>`).join('');
    const select = mountSelect(`<select id="sel">${html}</select>`);

    refreshMaterialSelect(select);
    open(select);
    const list = control(select).list;
    const group = list.querySelector('li.optgroup');

    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.textContent).toBe('Alpha');
    expect(list.querySelector('li.optgroup-option')?.id).toBeTruthy();
    // Focus starts on the selected row (index 1, under the first header); 30 ArrowDowns cross the "Bravo" header.
    for (let i = 0; i < 30; i++) {
      key(select, 'ArrowDown');
    }
    expect((document.activeElement as HTMLElement).textContent).toBe('Bravo 0');
  });

  it('toggles options of a multi-select without closing', () => {
    const select = mountSelect(`<select id="sel" multiple>${Array.from({ length: 80 }, (_, i) => `<option value="m${i}">M ${i}</option>`).join('')}</select>`);

    refreshMaterialSelect(select);
    open(select);
    expect(control(select).list.classList.contains('multiple-select-dropdown')).toBe(true);
    const rows = optionRows(select);

    rows[2].click();
    rows[4].click();
    vi.advanceTimersByTime(300);
    expect(Array.from(select.selectedOptions, (o) => o.value)).toEqual(['m2', 'm4']);
    expect(rows[2].querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(control(select).input.value).toBe('M 2, M 4');
    expect(control(select).isOpen).toBe(true);
  });
});

describe('material-select array-backed options', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.body.className = '';
  });

  it('holds only the selected option in the DOM and still reports value, selectedOptions and FormData', () => {
    document.body.innerHTML = '<form id="f"><select id="sel" name="pick"><option value="All">All</option></select></form>';
    const select = document.getElementById('sel') as HTMLSelectElement;
    const items = [{ value: 'All', label: 'All' }, ...makeItems(1300)];

    setMaterialSelectItems(select, items);
    refreshMaterialSelect(select);
    expect(isMaterialSelectArrayBacked(select)).toBe(true);
    expect(select.options.length).toBe(1);
    expect(select.value).toBe('All');
    expect(getMaterialSelectItems(select).length).toBe(1301);

    select.value = 'v42';
    expect(select.value).toBe('v42');
    expect(select.selectedOptions[0].text).toBe('Option 0042');
    expect(new FormData(document.getElementById('f') as HTMLFormElement).get('pick')).toBe('v42');
    expect(control(select).input.value).toBe('Option 0042');
  });

  it('fires change when a row is chosen and highlights the selected row on open', () => {
    const select = mountSelect('<select id="sel"></select>');

    setMaterialSelectItems(select, makeItems(1300), 'v900');
    refreshMaterialSelect(select);
    const onChange = vi.fn();

    select.addEventListener('change', onChange);
    open(select);
    expect(rowIndex(control(select).list.querySelector('li.selected'))).toBe(900);
    expect(optionRows(select).length).toBeLessThanOrEqual(windowSize());

    key(select, 'ArrowDown');
    key(select, 'Enter');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select.value).toBe('v901');
    expect(select.options.length).toBe(1);
  });

  it('narrows the list by data when the items are replaced, keeping a selection that survives', () => {
    const select = mountSelect('<select id="sel"></select>');
    const items = makeItems(1300);

    setMaterialSelectItems(select, items, 'v105');
    refreshMaterialSelect(select);
    setMaterialSelectItems(
      select,
      items.filter((item) => item.label.includes('10'))
    );
    expect(select.value).toBe('v105');
    open(select);
    expect(optionRows(select).every((li) => li.textContent?.includes('10'))).toBe(true);

    // Replaced while open with a list that drops the selection: a single select falls back to the first item.
    setMaterialSelectItems(select, items.slice(0, 3));
    expect(select.value).toBe('v0');
    expect(optionRows(select).map((li) => li.textContent)).toEqual(['Option 0000', 'Option 0001', 'Option 0002']);
  });

  it('renders groups from item data', () => {
    const select = mountSelect('<select id="sel"></select>');

    setMaterialSelectItems(select, [
      { value: 'a', label: 'A', group: 'G1' },
      { value: 'b', label: 'B', group: 'G1' },
      { value: 'c', label: 'C', group: 'G2' },
    ]);
    refreshMaterialSelect(select);
    open(select);
    expect(Array.from(control(select).list.children, (li) => li.textContent)).toEqual(['G1', 'A', 'B', 'G2', 'C']);
    expect(getMaterialSelectItems(select)[2]).toEqual({ value: 'c', label: 'C', group: 'G2' });
  });
});

interface FakeLayout {
  scrollTop: number;
  viewport: number;
  rowPx: number;
  groupPx: number;
  /** getBoundingClientRect calls on list rows (row measurements). */
  rectCalls: number;
}

/**
 * jsdom has no layout. Give the list a viewport and a scrollTop, give rows a height through getBoundingClientRect
 * (group headers one px taller, like Materialize's border-top) and give canvas text a width of 8 px per character.
 */
const stubLayout = (select: HTMLSelectElement, opts: Partial<FakeLayout> = {}): FakeLayout => {
  const layout: FakeLayout = { scrollTop: 0, viewport: 400, rowPx: 60, groupPx: 61, rectCalls: 0, ...opts };
  const list = control(select).list;
  const view = document.defaultView as Window & typeof globalThis;
  const originalRect = view.Element.prototype.getBoundingClientRect;

  Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => layout.viewport });
  Object.defineProperty(list, 'scrollTop', {
    configurable: true,
    get: () => layout.scrollTop,
    set: (v: number) => {
      layout.scrollTop = Math.max(0, v);
    },
  });
  vi.spyOn(view.Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
    if (this.tagName === 'LI' && !this.classList.contains('kt-select-spacer')) {
      layout.rectCalls += 1;
      const height = this.classList.contains('optgroup') ? layout.groupPx : layout.rowPx;

      return { x: 0, y: 0, top: 0, left: 0, right: 300, bottom: height, width: 300, height, toJSON: () => ({}) } as DOMRect;
    }

    return originalRect.call(this);
  });
  vi.spyOn(view.HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    font: '',
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as unknown as RenderingContext);

  return layout;
};

const spacerHeights = (select: HTMLSelectElement): number[] =>
  Array.from(control(select).list.querySelectorAll<HTMLElement>('li.kt-select-spacer'), (li) => parseFloat(li.style.height) || 0);

const scrollList = (select: HTMLSelectElement, layout: FakeLayout, top: number): void => {
  layout.scrollTop = top;
  control(select).list.dispatchEvent(new Event('scroll'));
};

describe('material-select review fixes (X4)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.body.className = '';
  });

  it('F1: indents grouped rows by their own class, also when the group header is out of the window', () => {
    const select = mountSelect('<select id="sel"></select>');

    setMaterialSelectItems(
      select,
      makeItems(400).map((item, i) => ({ ...item, label: `row${i}`, group: 'Only group' }))
    );
    refreshMaterialSelect(select);
    open(select);
    // Jump deep into the group so its header (row 0) leaves the window.
    for (const ch of 'row300') {
      key(select, ch);
    }
    const list = control(select).list;

    expect(list.querySelector('li.optgroup')).toBeNull();
    expect(optionRows(select).every((li) => li.classList.contains('optgroup-option'))).toBe(true);
  });

  it('F3: scroll events render the window at most once per animation frame', () => {
    const select = mountLarge(1300);

    refreshMaterialSelect(select);
    const layout = stubLayout(select);

    open(select);
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame');

    for (let i = 1; i <= 5; i++) {
      scrollList(select, layout, i * 1000);
    }
    expect(raf).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20);
    expect(optionRows(select).some((li) => rowIndex(li) === Math.floor(5000 / 60))).toBe(true);
  });

  it('F3/F7: measures row heights once per open (fractional px), not while scrolling, and again after a resize', () => {
    const select = mountLarge(1300);

    refreshMaterialSelect(select);
    const layout = stubLayout(select, { rowPx: 60.5 });

    open(select);
    const afterOpen = layout.rectCalls;

    expect(afterOpen).toBeGreaterThan(0);
    // Rendered rows + spacers add up to 1300 rows of 60.5 px, with no 50 px fallback left anywhere.
    const total = spacerHeights(select).reduce((a, b) => a + b, 0) + optionRows(select).length * 60.5;

    expect(total).toBeCloseTo(1300 * 60.5, 3);

    for (let i = 1; i <= 10; i++) {
      scrollList(select, layout, i * 700);
      vi.advanceTimersByTime(20);
    }
    expect(layout.rectCalls).toBe(afterOpen);

    layout.rowPx = 70;
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(20);
    expect(layout.rectCalls).toBeGreaterThan(afterOpen);
    const resized = spacerHeights(select).reduce((a, b) => a + b, 0) + optionRows(select).length * 70;

    expect(resized).toBeCloseTo(1300 * 70, 3);
  });

  it('F4: a resize that changes row height keeps the first visible row in place', () => {
    const select = mountLarge(1300);

    refreshMaterialSelect(select);
    const layout = stubLayout(select, { rowPx: 50 });

    open(select);
    scrollList(select, layout, 5000 + 20);
    vi.advanceTimersByTime(20);
    layout.rowPx = 60;
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(20);
    // Row 100 was at the top, 20 px scrolled into it; it still is.
    expect(layout.scrollTop).toBe(100 * 60 + 20);
    expect(control(select).list.style.overflowAnchor).toBe('none');
  });

  it('F5: an option disabled while the list is open is not picked', async () => {
    const select = mountSelect('<select id="sel"><option value="a">A</option><option value="b">B</option></select>');

    refreshMaterialSelect(select);
    open(select);
    const onChange = vi.fn();

    select.addEventListener('change', onChange);
    (select.options[1] as HTMLOptionElement).disabled = true;
    // Before the observer runs, the click reads the live option.
    optionRows(select)[1].click();
    expect(select.value).toBe('a');
    expect(onChange).not.toHaveBeenCalled();
    await flushObserver();
    expect(optionRows(select)[1].classList.contains('disabled')).toBe(true);
  });

  it('F6: a group header in a windowed list owns only rendered rows', () => {
    const select = mountSelect('<select id="sel"></select>');
    const items = makeItems(900).map((item, i) => ({ ...item, group: `G${Math.floor(i / 300)}` }));

    setMaterialSelectItems(select, items);
    refreshMaterialSelect(select);
    open(select);
    const check = (): number => {
      const groups = Array.from(control(select).list.querySelectorAll('li.optgroup'));

      for (const group of groups) {
        const ids = (group.getAttribute('aria-owns') ?? '').split(' ').filter(Boolean);

        expect(ids.length).toBeGreaterThan(0);
        for (const id of ids) {
          expect(document.getElementById(id)).not.toBeNull();
        }
      }

      return groups.length;
    };

    expect(check()).toBe(1);
    // Jump to the start of the second group: its header and its first rows are rendered.
    for (const ch of 'g1') {
      key(select, ch);
    }
    expect(check()).toBeGreaterThan(0);
    expect(control(select).input.getAttribute('aria-activedescendant')).toBeNull();
  });

  it('F8: a .value write that keeps the label does not rewrite the trigger', () => {
    const select = mountSelect('<select id="sel"><option value="a">A</option><option value="b">B</option></select>');

    refreshMaterialSelect(select);
    const input = control(select).input;
    const view = document.defaultView as Window & typeof globalThis;
    const native = Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value') as PropertyDescriptor;
    let writes = 0;

    Object.defineProperty(input, 'value', {
      configurable: true,
      get() {
        return native.get?.call(input);
      },
      set(v: string) {
        writes += 1;
        native.set?.call(input, v);
      },
    });
    select.value = 'a';
    select.selectedIndex = 0;
    expect(writes).toBe(0);
    select.value = 'b';
    expect(writes).toBe(1);
    expect(input.value).toBe('B');
  });

  it('F9: form.reset() restores the default of an array-backed select and its label', () => {
    document.body.innerHTML = '<form id="f"><div class="input-field"><select id="sel" name="pick"></select></div></form>';
    const select = document.getElementById('sel') as HTMLSelectElement;

    setMaterialSelectItems(select, makeItems(300), 'v3');
    refreshMaterialSelect(select);
    select.value = 'v200';
    expect(select.value).toBe('v200');
    (document.getElementById('f') as HTMLFormElement).reset();
    expect(select.value).toBe('v3');
    vi.advanceTimersByTime(1);
    expect(control(select).input.value).toBe('Option 0003');
  });

  it('type-ahead takes any letter and the buffer clears 1 s after the last character', () => {
    const select = mountSelect('<select id="sel"><option>ab</option><option>b</option><option>Émile</option><option>Érable</option></select>');

    refreshMaterialSelect(select);
    open(select);
    key(select, 'é');
    key(select, 'r');
    expect(rowIndex(document.activeElement)).toBe(3);
    vi.advanceTimersByTime(1100);

    key(select, 'a');
    expect(rowIndex(document.activeElement)).toBe(0);
    vi.advanceTimersByTime(900);
    key(select, 'b');
    expect(rowIndex(document.activeElement)).toBe(0);
    // The second character restarted the 1 s window: 900 ms later the query is still "ab".
    vi.advanceTimersByTime(900);
    key(select, 'c');
    expect(rowIndex(document.activeElement)).toBe(0);
    vi.advanceTimersByTime(1100);
    key(select, 'b');
    expect(rowIndex(document.activeElement)).toBe(1);
  });

  it('type-ahead ignores key names and modifier keys: Shift then "s" jumps to an "S" row', () => {
    const select = mountSelect('<select id="sel"><option>Alpha</option><option>Shift row</option><option>Star</option><option>Control</option></select>');

    refreshMaterialSelect(select);
    open(select);
    key(select, 'Shift');
    key(select, 'Control');
    key(select, 'Alt');
    key(select, 'Meta');
    key(select, 'CapsLock');
    key(select, 'ArrowLeft');
    key(select, 'F5');
    expect(rowIndex(document.activeElement)).not.toBe(1);
    key(select, 'S', { shiftKey: true });
    expect(rowIndex(document.activeElement)).toBe(1);
    key(select, 't');
    expect(rowIndex(document.activeElement)).toBe(2);
  });

  it('type-ahead matches non-Latin letters case-insensitively', () => {
    const select = mountSelect('<select id="sel"><option>Alpha</option><option>Éclair</option><option>Яблоко</option><option>日本</option></select>');

    refreshMaterialSelect(select);
    open(select);
    for (const [k, row] of [
      ['é', 1],
      ['я', 2],
      ['日', 3],
      ['É', 1],
      ['Я', 2],
    ] as const) {
      vi.advanceTimersByTime(1100);
      key(select, k);
      expect(rowIndex(document.activeElement)).toBe(row);
    }
  });

  it('type-ahead ignores Ctrl and Meta shortcuts but accepts AltGr characters', () => {
    const select = mountSelect('<select id="sel"><option>Alpha</option><option>Beta</option><option>Łódź</option></select>');

    refreshMaterialSelect(select);
    open(select);
    key(select, 'b');
    expect(rowIndex(document.activeElement)).toBe(1);
    vi.advanceTimersByTime(1100);
    key(select, 'a', { ctrlKey: true });
    key(select, 'a', { metaKey: true });
    key(select, 'a', { altKey: true });
    expect(rowIndex(document.activeElement)).toBe(1);
    // AltGr reports Ctrl+Alt and the AltGraph modifier state.
    const altGr = new KeyboardEvent('keydown', { key: 'Ł', ctrlKey: true, altKey: true, bubbles: true, cancelable: true });

    altGr.getModifierState = (m: string) => m === 'AltGraph';
    (document.activeElement as HTMLElement).dispatchEvent(altGr);
    expect(rowIndex(document.activeElement)).toBe(2);
  });

  it('type-ahead builds a multi-character query and Space joins it instead of picking', () => {
    const select = mountSelect('<select id="sel"><option>Star</option><option>Stardust</option><option>Star ship</option><option>Stop</option></select>');

    refreshMaterialSelect(select);
    const onChange = vi.fn();

    select.addEventListener('change', onChange);
    open(select);
    key(select, 's');
    key(select, 't');
    key(select, 'o');
    expect(rowIndex(document.activeElement)).toBe(3);
    vi.advanceTimersByTime(1100);
    key(select, 's');
    key(select, 't');
    key(select, 'a');
    key(select, 'r');
    key(select, ' ');
    expect(rowIndex(document.activeElement)).toBe(2);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1100);
    // No query in progress: Space picks the focused row.
    key(select, ' ');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('E: End is not prevented and is not typed into the query', () => {
    const select = mountSelect('<select id="sel"><option>Alpha</option><option>Endurosat</option><option>Zulu</option></select>');

    refreshMaterialSelect(select);
    open(select);
    const target = document.activeElement as HTMLElement;
    const event = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true });
    let preventedByList: boolean | null = null;

    // App-wide window listeners in the test setup may prevent it later; the list itself must not.
    control(select).list.addEventListener('keydown', (ev) => {
      preventedByList = ev.defaultPrevented;
    });
    target.dispatchEvent(event);
    expect(preventedByList).toBe(false);
    expect(rowIndex(document.activeElement)).toBe(0);
  });

  it('E: opens with the selected row in the DOM at its true offset, focused, without moving the window', () => {
    const select = mountLarge(1300);

    select.value = 'v900';
    refreshMaterialSelect(select);
    const layout = stubLayout(select);

    open(select);
    const li = control(select).list.querySelector<HTMLLIElement>('li[data-kt-row="900"]');

    expect(li).not.toBeNull();
    expect(document.activeElement).toBe(li);
    expect(document.body.classList.contains('keyboard-focused')).toBe(true);
    // The window stays at the top; a middle spacer fills the gap up to the selected row.
    const [top, mid, bottom] = spacerHeights(select);

    expect(top).toBe(0);
    expect(mid).toBeGreaterThan(0);
    const rendered = optionRows(select).length;

    expect(top + mid + bottom + rendered * 60).toBe(1300 * 60);
    expect(layout.scrollTop).toBe(0);
  });

  it('E: a windowed list reopens at the scroll position it closed at, and at the top after an option change', async () => {
    const select = mountLarge(1300);

    refreshMaterialSelect(select);
    const layout = stubLayout(select);

    open(select);
    scrollList(select, layout, 3000);
    vi.advanceTimersByTime(20);
    close(select);
    layout.scrollTop = 0;
    control(select).list.dispatchEvent(new Event('scroll'));
    open(select);
    expect(layout.scrollTop).toBe(3000);
    expect(optionRows(select).some((li) => rowIndex(li) === 50)).toBe(true);
    close(select);

    select.append(new Option('extra', 'extra'));
    await flushObserver();
    open(select);
    expect(layout.scrollTop).toBe(0);
  });

  it('E: a windowed list as wide as its widest row gets an inert strut row', () => {
    const items = makeItems(300);

    items[123] = { value: 'wide', label: 'A much, much longer option label than the rest' };
    const select = mountSelect('<select id="sel"></select>');

    setMaterialSelectItems(select, items);
    refreshMaterialSelect(select);
    stubLayout(select);
    open(select);
    const list = control(select).list;
    const strut = list.firstElementChild as HTMLLIElement;

    expect(strut.classList.contains('kt-select-strut')).toBe(true);
    expect(strut.textContent).toBe(items[123].label);
    expect(strut.getAttribute('aria-hidden')).toBe('true');
    expect(strut.hasAttribute('data-kt-row')).toBe(false);
    expect(strut.getAttribute('role')).toBeNull();
    expect(strut.style.height).toBe('0px');
    expect(strut.style.visibility).toBe('hidden');
    close(select);
    expect(list.children.length).toBe(0);
  });

  it('destroying an open control runs the close hook (no leaked open classes)', () => {
    document.body.innerHTML = '<section class="kt-section"><div class="input-field"><select id="sel"><option>a</option><option>b</option></select></div></section>';
    const select = document.getElementById('sel') as HTMLSelectElement;

    refreshMaterialSelect(select);
    open(select);
    const section = document.querySelector('.kt-section') as HTMLElement;

    expect(section.classList.contains('kt-dropdown-open')).toBe(true);
    refreshMaterialSelect(select);
    expect(section.classList.contains('kt-dropdown-open')).toBe(false);
    expect(document.querySelector('.kt-select-open')).toBeNull();
    vi.advanceTimersByTime(500);
    expect(section.classList.contains('kt-dropdown-open')).toBe(false);
  });

  it('a disabled select with aria attributes copies them to the trigger and starts disabled', () => {
    document.body.innerHTML = '<div class="input-field"><select id="sel" disabled required aria-label="Pick"><option>a</option></select></div>';
    const select = document.getElementById('sel') as HTMLSelectElement;

    refreshMaterialSelect(select);
    const input = document.querySelector('.select-dropdown') as HTMLInputElement;

    expect(input.disabled).toBe(true);
    expect(input.getAttribute('aria-label')).toBe('Pick');
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(document.querySelector('.select-wrapper')?.classList.contains('disabled')).toBe(true);
  });

  it('destroying while a type-ahead timer is pending clears it', () => {
    document.body.innerHTML = '<div class="input-field"><select id="sel"><option>alpha</option><option>beta</option></select></div>';
    const select = document.getElementById('sel') as HTMLSelectElement;

    refreshMaterialSelect(select);
    open(select);
    key(select, 'b');
    refreshMaterialSelect(select);
    vi.advanceTimersByTime(2000);
    expect(document.querySelector('.kt-select-open')).toBeNull();
  });

  it('destroys a closed control and one without an id', () => {
    document.body.innerHTML = '<div class="input-field"><select><option>a</option></select></div><div class="input-field"><select id="sel2"><option>a</option></select></div>';
    const bare = document.querySelector('select:not([id])') as HTMLSelectElement;
    const withId = document.getElementById('sel2') as HTMLSelectElement;

    refreshMaterialSelect(bare);
    refreshMaterialSelect(bare);
    refreshMaterialSelect(withId);
    refreshMaterialSelect(withId);
    expect(document.querySelectorAll('.select-wrapper')).toHaveLength(2);
  });
});
