import { ServiceLocator } from '@app/engine/core/service-locator';
import { SideMenuKeys } from '@app/engine/input/input-manager/side-menu-keys';
import { vi } from 'vitest';

const $ = (id: string) => document.getElementById(id)!;

describe('SideMenuKeys', () => {
  let blocked = false;
  let claimed: boolean[] = [];
  const hideSideMenus = vi.fn(() => document.querySelectorAll('.side-menu-parent').forEach((el) => el.setAttribute('inert', '')));
  let keys: SideMenuKeys;

  /*
   * The app fixture already listens on window with its own SideMenuKeys, so the phases are called directly here.
   * `inControl` is what the focused control does with the key, between the capture and the bubble phase.
   */
  const press = (key: string, from: Element = document.activeElement ?? document.body, init: KeyboardEventInit = {}, inControl?: 'uses' | 'stops') => {
    const evt = new KeyboardEvent('keydown', { key, cancelable: true, ...init });

    Object.defineProperty(evt, 'target', { value: from });
    if (key === 'Escape') {
      claimed.push(keys.claimEscape(evt));
    }
    keys.enterOnTab(evt);
    if (inControl === 'uses') {
      evt.preventDefault();
    }
    if (inControl !== 'stops') {
      keys.finishEscape(evt);
    }

    return evt;
  };

  beforeAll(() => {
    vi.stubGlobal('Element', window.Element);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ hideSideMenus } as never);
    keys = new SideMenuKeys(() => blocked);
  });

  beforeEach(() => {
    blocked = false;
    claimed = [];
    hideSideMenus.mockClear();
    document.body.innerHTML = `
      <input id="outside" />
      <div id="row" class="drawer-item active" tabindex="0"></div>
      <div id="other-row" class="drawer-item" tabindex="0"></div>
      <div id="popover" role="menu"><button id="popover-item"></button></div>
      <div id="m" class="side-menu-parent" style="display:block"><button id="hidden-btn" hidden></button><button id="m-secondary-btn"></button><input id="field" /></div>
      <div id="m-secondary" class="side-menu-parent" style="display:none"><button id="m-secondary-close-btn"></button></div>`;
    $('m-secondary-close-btn').addEventListener('click', () => $('m-secondary').setAttribute('inert', ''));
  });

  afterAll(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Tab from the scene goes to the first visible control and marks the key as used', () => {
    expect(press('Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe($('m-secondary-btn'));
  });

  it('Tab from the opening row enters the menu, and Escape gives the focus back to that row', () => {
    $('row').focus();
    press('Tab');
    expect(document.activeElement).toBe($('m-secondary-btn'));
    press('Escape');
    expect(hideSideMenus).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe($('row'));
  });

  it.each(['other-row', 'field', 'outside'])('Tab from %s keeps the normal order', (id) => {
    $(id).focus();
    expect(press('Tab').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe($(id));
  });

  it('leaves Shift+Tab, a closed menu and a blocked keyboard alone', () => {
    expect(press('Tab', document.body, { shiftKey: true }).defaultPrevented).toBe(false);
    blocked = true;
    expect(press('Tab').defaultPrevented).toBe(false);
    blocked = false;
    $('m').setAttribute('inert', '');
    expect(press('Tab').defaultPrevented).toBe(false);
  });

  it('Escape closes the menu from the scene and from a field inside it', () => {
    press('Escape');
    expect(claimed).toEqual([true]);
    expect(hideSideMenus).toHaveBeenCalledTimes(1);

    $('m').removeAttribute('inert');
    $('field').focus();
    press('Escape');
    expect(hideSideMenus).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(document.body);
  });

  it('Escape closes the settings panel first, then the menu', () => {
    $('m-secondary').style.display = 'block';
    $('m-secondary-close-btn').focus();
    press('Escape');
    expect($('m-secondary').hasAttribute('inert')).toBe(true);
    expect(hideSideMenus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe($('m-secondary-btn'));
    press('Escape');
    expect(hideSideMenus).toHaveBeenCalledTimes(1);
  });

  it.each(['outside', 'popover-item'])('leaves Escape in %s alone', (id) => {
    press('Escape', $(id));
    expect(claimed).toEqual([false]);
    expect(hideSideMenus).not.toHaveBeenCalled();
  });

  it('does not close the menu when a control in it used the press, but keeps the selection', () => {
    press('Escape', $('field'), {}, 'uses');
    expect(claimed).toEqual([true]);
    expect(hideSideMenus).not.toHaveBeenCalled();
  });

  it('forgets a press that a control stopped', () => {
    press('Escape', $('field'), {}, 'stops');
    blocked = true;
    press('Escape');
    expect(hideSideMenus).not.toHaveBeenCalled();
  });

  it('does nothing while something above the menus is open', () => {
    blocked = true;
    press('Escape');
    expect(claimed).toEqual([false]);
    expect(hideSideMenus).not.toHaveBeenCalled();
  });
});
