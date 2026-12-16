import { Reentries } from '@app/plugins/reentries/reentries';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

vi.mock('@app/engine/utils/showLoading', () => ({
  showLoading: (cb: () => void) => cb(),
  showLoadingSticky: vi.fn(),
  hideLoading: vi.fn(),
}));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [[await import('@app/engine/utils/showLoading'), { hideLoading: 'hideLoading', showLoading: 'showLoading' }]]);
});

describe('Reentries click routing', () => {
  let plugin: any;

  const rowIn = (cls: string, data: Record<string, string>) => {
    const tr = document.createElement('tr');
    const td = document.createElement('td');

    tr.className = cls;
    Object.assign(tr.dataset, data);
    tr.appendChild(td);
    document.body.appendChild(tr);

    return td;
  };
  const clickOn = (target: HTMLElement) => {
    const evt = new MouseEvent('click', { bubbles: true });

    Object.defineProperty(evt, 'target', { value: target });

    return evt;
  };

  beforeEach(() => {
    document.body.innerHTML = '';
    setupStandardEnvironment();
    plugin = new Reentries();
    plugin.tipEventClicked_ = vi.fn();
    plugin.reentryEventClicked_ = vi.fn();
  });

  it('a TIP row click selects that TIP row by its data-row index', () => {
    plugin.onMenuClick_(clickOn(rowIn('tip-object', { row: '7' })));

    expect(plugin.tipEventClicked_).toHaveBeenCalledWith(7);
    expect(plugin.reentryEventClicked_).not.toHaveBeenCalled();
  });

  it('a TIP row without a data-row does nothing', () => {
    plugin.onMenuClick_(clickOn(rowIn('tip-object', {})));

    expect(plugin.tipEventClicked_).not.toHaveBeenCalled();
  });

  it('a reentry row click selects the object id', () => {
    plugin.onMenuClick_(clickOn(rowIn('reentry-object', { objectId: '42' })));

    expect(plugin.reentryEventClicked_).toHaveBeenCalledWith(42);
    expect(plugin.tipEventClicked_).not.toHaveBeenCalled();
  });

  it('a reentry row with an empty object id does nothing', () => {
    plugin.onMenuClick_(clickOn(rowIn('reentry-object', { objectId: '' })));

    expect(plugin.reentryEventClicked_).not.toHaveBeenCalled();
  });

  it('a click on any other element does nothing', () => {
    plugin.onMenuClick_(clickOn(rowIn('other', { row: '1', objectId: '1' })));

    expect(plugin.tipEventClicked_).not.toHaveBeenCalled();
    expect(plugin.reentryEventClicked_).not.toHaveBeenCalled();
  });

  it('uiManagerFinal_ registers the side-menu click listener that routes row clicks', () => {
    vi.spyOn(plugin, 'bindToolbarListeners_').mockImplementation(() => undefined);
    vi.spyOn(plugin, 'initResponsiveLayout_').mockImplementation(() => undefined);
    vi.spyOn(plugin, 'bindReentryTabListeners_').mockImplementation(() => undefined);
    const menu = document.createElement('div');

    menu.id = plugin.sideMenuElementName;
    document.body.appendChild(menu);
    const tr = document.createElement('tr');

    tr.className = 'tip-object';
    tr.dataset.row = '4';
    tr.appendChild(document.createElement('td'));
    menu.appendChild(tr);

    plugin.uiManagerFinal_();
    tr.firstElementChild!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(plugin.tipEventClicked_).toHaveBeenCalledWith(4);
  });
});

describe('Reentries analysis tab listeners', () => {
  let plugin: any;

  beforeEach(() => {
    setupStandardEnvironment();
    document.body.innerHTML = '<div id="reentries-tabs"><a id="a1" href="#reentries-analysis-tab">x</a><a id="a2" href="#other">y</a></div><div id="reentries-analysis-tab"></div>';
    plugin = new Reentries();
    plugin.populateReentryTable_ = vi.fn();
    plugin.bindReentryTabListeners_();
  });

  const click = (id: string) => document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

  it('opening the analysis tab populates the table once when the list is empty', () => {
    click('reentries-analysis-tab');

    expect(plugin.populateReentryTable_).toHaveBeenCalledTimes(1);
  });

  it('does not repopulate when the list already has rows', () => {
    plugin.reentryList_ = [{}];
    click('reentries-analysis-tab');
    click('a1');

    expect(plugin.populateReentryTable_).not.toHaveBeenCalled();
  });

  it('the analysis tab header link populates, other links do not', () => {
    click('a2');
    expect(plugin.populateReentryTable_).not.toHaveBeenCalled();

    click('a1');
    expect(plugin.populateReentryTable_).toHaveBeenCalledTimes(1);
  });
});
