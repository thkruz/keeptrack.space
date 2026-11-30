import * as materialSelect from '@app/engine/ui/material-select';
import { DebrisScreening } from '@app/plugins/debris-screening/debris-screening';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = any;

describe('DebrisScreening menu wiring', () => {
  let plugin: AnyPlugin;

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = `
      <div id="debris-screening-menu"></div>
      <div id="debris-screening-menu-secondary"></div>
      <button id="debris-screening-results-export"></button>
      <button id="ds-draw-box"></button>
      <button id="ds-clear-box"></button>
      <table><tbody id="ds-results-body"><tr id="row-1"><td id="cell-1"></td></tr></tbody></table>
      <input id="ds-show-parent" type="checkbox" />`;
    plugin = new DebrisScreening();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('marks the side menu and its secondary menu as v13', () => {
    const init = vi.spyOn(materialSelect, 'initMaterialSelects').mockImplementation(() => undefined);

    plugin.markMenusV13_();

    expect(init).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(document.getElementById('debris-screening-menu'));
    expect(document.getElementById('debris-screening-menu')!.classList.contains('kt-ui-v13')).toBe(true);
    expect(document.getElementById('debris-screening-menu-secondary')!.classList.contains('kt-ui-v13')).toBe(true);
  });

  it('wires the export, draw and clear buttons to their own handlers', () => {
    const download = vi.spyOn(plugin, 'onDownload').mockImplementation(() => undefined);
    const draw = vi.spyOn(plugin, 'drawSearchBox_').mockImplementation(() => undefined);
    const clear = vi.spyOn(plugin, 'clearSearchBox_').mockImplementation(() => undefined);

    plugin.bindMenuListeners_();
    document.getElementById('debris-screening-results-export')!.click();
    expect([download.mock.calls.length, draw.mock.calls.length, clear.mock.calls.length]).toEqual([1, 0, 0]);
    document.getElementById('ds-draw-box')!.click();
    expect([download.mock.calls.length, draw.mock.calls.length, clear.mock.calls.length]).toEqual([1, 1, 0]);
    document.getElementById('ds-clear-box')!.click();
    expect([download.mock.calls.length, draw.mock.calls.length, clear.mock.calls.length]).toEqual([1, 1, 1]);
  });

  it('selects the clicked result row and ignores clicks outside any row', () => {
    const rowClick = vi.spyOn(plugin, 'onResultsRowClick_').mockImplementation(() => undefined);

    plugin.bindMenuListeners_();
    document.getElementById('ds-results-body')!.click();
    expect(rowClick).not.toHaveBeenCalled();

    document.getElementById('cell-1')!.click();
    expect(rowClick).toHaveBeenCalledTimes(1);
    expect(rowClick).toHaveBeenCalledWith(document.getElementById('row-1'));
  });

  it('passes the show-parent checkbox state on change', () => {
    const shown = vi.spyOn(plugin, 'setParentRowShown_').mockImplementation(() => undefined);
    const box = document.getElementById('ds-show-parent') as HTMLInputElement;

    plugin.bindMenuListeners_();
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    box.checked = false;
    box.dispatchEvent(new Event('change'));

    expect(shown.mock.calls).toEqual([[true], [false]]);
  });
});
