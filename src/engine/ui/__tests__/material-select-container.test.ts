import { vi } from 'vitest';

// The global setup replaces KtDropdown with a plain object; the styled control needs the real KtDropdown.
vi.mock('@app/engine/ui/kt-dropdown', async (importOriginal) => importOriginal());

/*
 * The setup file imports settings, which pulls this module in with the mocked KtDropdown. Reload it so it binds to
 * the real Dropdown.
 */
type MaterialSelectModule = typeof import('@app/engine/ui/material-select');
let getMaterialSelectControl: MaterialSelectModule['getMaterialSelectControl'];
let refreshMaterialSelect: MaterialSelectModule['refreshMaterialSelect'];

beforeAll(async () => {
  vi.resetModules();
  const mod = await import('@app/engine/ui/material-select');

  getMaterialSelectControl = mod.getMaterialSelectControl;
  refreshMaterialSelect = mod.refreshMaterialSelect;
});

const openAndSettle = (select: HTMLSelectElement): void => {
  getMaterialSelectControl(select)?.open();
  vi.advanceTimersByTime(200);
};

describe('refreshMaterialSelect container option (#266)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('attaches the dropdown to a fixed portal, never to <body> itself, inside a data-select-container="body" ancestor', () => {
    document.body.innerHTML = '<table data-select-container="body"><tr><td><select id="s1"><option>a</option></select></td></tr></table>';
    const select = document.getElementById('s1') as HTMLSelectElement;

    refreshMaterialSelect(select);
    const list = getMaterialSelectControl(select)?.list as HTMLUListElement;
    const container = list.parentElement as HTMLElement;

    // Materialize sets position: relative on a static container; on <body> that blanked the whole app.
    expect(container).not.toBe(document.body);
    expect(container.id).toBe('kt-select-portal');
    expect(container.style.position).toBe('fixed');
    expect(container.parentElement).toBe(document.body);
  });

  it('leaves the list inside the wrapper elsewhere', () => {
    document.body.innerHTML = '<div><select id="s2"><option>a</option></select></div>';
    const select = document.getElementById('s2') as HTMLSelectElement;

    refreshMaterialSelect(select);
    const control = getMaterialSelectControl(select);

    expect(control?.list.parentElement).toBe(control?.wrapper);
    expect(document.getElementById('kt-select-portal')).toBeNull();
  });
});

describe('refreshMaterialSelect open/close callbacks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('toggles kt-select-open on every enclosing input-field and kt-dropdown-open on the section', () => {
    document.body.innerHTML = '<div class="kt-section"><div class="input-field" id="outer"><select id="s3"><option>a</option></select></div></div>';
    const select = document.getElementById('s3') as HTMLSelectElement;

    refreshMaterialSelect(select);
    const inner = getMaterialSelectControl(select)?.wrapper as HTMLElement;

    openAndSettle(select);
    expect(document.getElementById('outer')?.classList.contains('kt-select-open')).toBe(true);
    expect(inner.classList.contains('kt-select-open')).toBe(true);
    expect(document.querySelector('.kt-section')?.classList.contains('kt-dropdown-open')).toBe(true);
    getMaterialSelectControl(select)?.close();
    vi.advanceTimersByTime(300);
    expect(document.getElementById('outer')?.classList.contains('kt-select-open')).toBe(false);
    expect(inner.classList.contains('kt-select-open')).toBe(false);
    expect(document.querySelector('.kt-section')?.classList.contains('kt-dropdown-open')).toBe(false);
  });
});
