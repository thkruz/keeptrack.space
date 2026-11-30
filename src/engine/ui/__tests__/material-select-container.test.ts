import { refreshMaterialSelect } from '@app/engine/ui/material-select';
import { FormSelect } from '@materializecss/materialize';
import { vi } from 'vitest';

describe('refreshMaterialSelect container option (#266)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('attaches the dropdown to a fixed portal, never to <body> itself, inside a data-select-container="body" ancestor', () => {
    document.body.innerHTML = '<table data-select-container="body"><tr><td><select id="s1"><option>a</option></select></td></tr></table>';
    const init = vi.spyOn(FormSelect, 'init').mockReturnValue(undefined as never);

    refreshMaterialSelect(document.getElementById('s1') as HTMLSelectElement);
    const container = init.mock.calls.at(-1)?.[1]?.dropdownOptions?.container as HTMLElement;

    // Materialize sets position: relative on a static container; on <body> that blanked the whole app.
    expect(container).not.toBe(document.body);
    expect(container.id).toBe('kt-select-portal');
    expect(container.style.position).toBe('fixed');
    expect(container.parentElement).toBe(document.body);
  });

  it('leaves the container unset elsewhere', () => {
    document.body.innerHTML = '<div><select id="s2"><option>a</option></select></div>';
    const init = vi.spyOn(FormSelect, 'init').mockReturnValue(undefined as never);

    refreshMaterialSelect(document.getElementById('s2') as HTMLSelectElement);
    expect(init.mock.calls.at(-1)?.[1]?.dropdownOptions?.container).toBeUndefined();
  });
});

describe('refreshMaterialSelect open/close callbacks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('toggles kt-select-open on every enclosing input-field and kt-dropdown-open on the section', () => {
    document.body.innerHTML =
      '<div class="kt-section"><div class="input-field" id="outer"><div class="select-wrapper input-field" id="inner"><select id="s3"><option>a</option></select></div></div></div>';
    const init = vi.spyOn(FormSelect, 'init').mockReturnValue(undefined as never);

    refreshMaterialSelect(document.getElementById('s3') as HTMLSelectElement);
    const opts = init.mock.calls.at(-1)?.[1]?.dropdownOptions as { onOpenStart: () => void; onCloseEnd: () => void };

    opts.onOpenStart();
    expect(document.getElementById('outer')?.classList.contains('kt-select-open')).toBe(true);
    expect(document.getElementById('inner')?.classList.contains('kt-select-open')).toBe(true);
    expect(document.querySelector('.kt-section')?.classList.contains('kt-dropdown-open')).toBe(true);
    opts.onCloseEnd();
    expect(document.getElementById('outer')?.classList.contains('kt-select-open')).toBe(false);
    expect(document.getElementById('inner')?.classList.contains('kt-select-open')).toBe(false);
    expect(document.querySelector('.kt-section')?.classList.contains('kt-dropdown-open')).toBe(false);
  });
});
