import { BreakupAnalysis } from '@app/plugins/breakup-analysis/breakup-analysis';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const loadingCallbacks: (() => void)[] = [];

vi.mock('@app/engine/utils/showLoading', () => ({
  showLoading: (cb: () => void) => {
    loadingCallbacks.push(cb);
    cb();
  },
}));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [[await import('@app/engine/utils/showLoading'), { showLoading: 'showLoading' }]]);
});

describe('BreakupAnalysis uiManagerFinal_ listeners', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment();
    loadingCallbacks.length = 0;
    document.body.innerHTML = `
      <div id="breakup-analysis-event-list"><div id="row-a" data-event-id="evt-a"><span id="cell-a"></span></div><div id="plain"></div></div>
      <button id="breakup-analysis-back-btn"></button>
      <button id="breakup-analysis-jump-btn"></button>
      <button id="breakup-analysis-parent-btn"></button>
      <button id="breakup-analysis-export-btn"></button>
      <button id="breakup-analysis-showall-btn"></button>
      <div id="breakup-analysis-dispersion"></div>`;
    plugin = new BreakupAnalysis();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('selects the event whose row was clicked and ignores clicks outside a row', () => {
    const select = vi.spyOn(plugin, 'selectEvent_').mockImplementation(() => undefined);

    plugin.uiManagerFinal_();
    document.getElementById('plain')!.click();
    expect(select).not.toHaveBeenCalled();

    document.getElementById('cell-a')!.click();
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith('evt-a');
  });

  it('wires each button to its own handler', () => {
    const back = vi.spyOn(plugin, 'showEventList_').mockImplementation(() => undefined);
    const jump = vi.spyOn(plugin, 'jumpToBreakupDate_').mockImplementation(() => undefined);
    const parent = vi.spyOn(plugin, 'selectParent_').mockImplementation(() => undefined);
    const exp = vi.spyOn(plugin, 'exportCsv_').mockImplementation(() => undefined);

    plugin.uiManagerFinal_();
    document.getElementById('breakup-analysis-back-btn')!.click();
    expect([back.mock.calls.length, jump.mock.calls.length, parent.mock.calls.length, exp.mock.calls.length]).toEqual([1, 0, 0, 0]);
    document.getElementById('breakup-analysis-jump-btn')!.click();
    document.getElementById('breakup-analysis-parent-btn')!.click();
    document.getElementById('breakup-analysis-export-btn')!.click();
    expect([back.mock.calls.length, jump.mock.calls.length, parent.mock.calls.length, exp.mock.calls.length]).toEqual([1, 1, 1, 1]);
  });

  it('toggles show-all and routes dispersion clicks', () => {
    const render = vi.spyOn(plugin, 'renderDispersion_').mockImplementation(() => undefined);
    const update = vi.spyOn(plugin, 'updateShowAllButton_').mockImplementation(() => undefined);
    const disp = vi.spyOn(plugin, 'onDispersionClick_').mockImplementation(() => undefined);

    plugin.showAllFragments_ = false;
    plugin.uiManagerFinal_();
    document.getElementById('breakup-analysis-showall-btn')!.click();
    expect(plugin.showAllFragments_).toBe(true);
    expect(render).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    document.getElementById('breakup-analysis-showall-btn')!.click();
    expect(plugin.showAllFragments_).toBe(false);

    document.getElementById('breakup-analysis-dispersion')!.click();
    expect(disp).toHaveBeenCalledTimes(1);
  });
});
