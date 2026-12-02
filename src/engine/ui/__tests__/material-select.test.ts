import type { MaterialSelectItem } from '@app/engine/ui/material-select';
import { vi } from 'vitest';

// The global setup replaces Materialize with plain objects; the styled control needs the real Dropdown.
vi.mock('@materializecss/materialize', async (importOriginal) => importOriginal());

/*
 * The setup file imports settings, which pulls this module in with the mocked Materialize. Reload it so it binds to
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
  document.body.innerHTML = `<div class="input-field">${html}<label for="sel">Label</label></div>`;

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
const key = (select: HTMLSelectElement, k: string): void => {
  const target = (document.activeElement && control(select).list.contains(document.activeElement) ? document.activeElement : control(select).list) as HTMLElement;

  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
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
    expect(spacers.length).toBe(2);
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
