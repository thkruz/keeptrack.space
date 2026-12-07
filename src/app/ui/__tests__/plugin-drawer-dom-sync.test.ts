import { PluginDrawer } from '@app/app/ui/plugin-drawer';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const GROUP_HTML = (key: string, collapsed = false) =>
  `<div class="drawer-group${collapsed ? ' collapsed' : ''}" data-group-key="${key}"><div class="drawer-group-header" aria-expanded="${!collapsed}"></div></div>`;

describe('PluginDrawer DOM sync helpers', () => {
  let drawer: PluginDrawer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => drawer as any;

  beforeEach(() => {
    setupStandardEnvironment();
    PersistenceManager.getInstance().clear();
    PluginRegistry.unregisterAllPlugins();
    document.body.innerHTML = '<div id="nav-wrapper"><span id="existing"></span></div><div id="drawer-content"></div>';
    drawer = new PluginDrawer();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    PluginRegistry.unregisterAllPlugins();
    PersistenceManager.getInstance().clear();
    document.body.innerHTML = '';
  });

  describe('createHamburgerButton_', () => {
    it('prepends the hamburger button and a plain logo div before the existing nav content', () => {
      settingsManager.navBarLogoUrl = '';
      p().isMobileMode_ = false;
      p().createHamburgerButton_();

      const kids = Array.from(document.getElementById('nav-wrapper')!.children).map((c) => c.id);

      expect(kids).toEqual(['drawer-hamburger', 'nav-logo', 'existing']);
      expect(document.getElementById('nav-logo')!.tagName).toBe('DIV');
      expect(document.querySelectorAll('#drawer-hamburger .drawer-hamburger-bar')).toHaveLength(3);
      expect(document.getElementById('drawer-hamburger')!.getAttribute('role')).toBe('button');
      expect(p().hamburgerEl_).toBe(document.getElementById('drawer-hamburger'));
    });

    it('renders the configured logo as an external link on desktop', () => {
      settingsManager.navBarLogoUrl = 'https://example.test/logo.png';
      p().isMobileMode_ = false;
      vi.stubGlobal('HTMLAnchorElement', document.createElement('a').constructor);
      p().createHamburgerButton_();
      vi.unstubAllGlobals();
      settingsManager.navBarLogoUrl = '';

      const logo = document.getElementById('nav-logo') as HTMLAnchorElement;

      expect(logo.tagName).toBe('A');
      expect(logo.target).toBe('_blank');
      expect(logo.rel).toBe('noopener noreferrer');
      expect(logo.querySelector('img')!.getAttribute('src')).toBe('https://example.test/logo.png');
    });

    it('swaps in the compact bundled logo on mobile', () => {
      settingsManager.navBarLogoUrl = 'https://example.test/logo.png';
      p().isMobileMode_ = true;
      vi.stubGlobal('HTMLAnchorElement', document.createElement('a').constructor);
      p().createHamburgerButton_();
      vi.unstubAllGlobals();
      settingsManager.navBarLogoUrl = '';

      const src = document.querySelector('#nav-logo img')!.getAttribute('src');

      expect(src).not.toBe('https://example.test/logo.png');
      expect(document.getElementById('nav-wrapper')!.firstElementChild!.id).toBe('drawer-hamburger');
    });

    it('still records the button when the nav wrapper is missing', () => {
      document.body.innerHTML = '';
      p().createHamburgerButton_();

      expect(p().hamburgerEl_.id).toBe('drawer-hamburger');
      expect(document.getElementById('drawer-hamburger')).toBeNull();
    });
  });

  describe('reasons and disabled state', () => {
    const addRow = (pluginId: string, attr = 'data-plugin-id') => {
      document.getElementById('drawer-content')!.insertAdjacentHTML('beforeend', `<div class="drawer-item" ${attr}="${pluginId}"></div>`);
    };
    const addIcon = (id: string, cls: string) => {
      document.body.insertAdjacentHTML('beforeend', `<div id="${id}" class="${cls}"></div>`);
    };
    const registerGated = (id: string) => {
      PluginRegistry.addPlugin({
        id,
        bottomIconElementName: id,
        isRequireSatelliteSelected: true,
        verifySatelliteSelected: () => false,
        getDisabledReason: () => '',
      } as never);
    };

    it('syncRenderedReasons_ writes a reason on rows whose icon is disabled and leaves enabled rows clean', () => {
      registerGated('plug-a');
      registerGated('plug-b');
      addRow('plug-a');
      addRow('plug-b', 'data-recent-plugin-id');
      addIcon('plug-a', 'bmenu-item-disabled');
      addIcon('plug-b', '');

      p().syncRenderedReasons_();

      const a = document.querySelector('[data-plugin-id="plug-a"]')!;
      const b = document.querySelector('[data-recent-plugin-id="plug-b"]')!;

      expect(a.querySelector('.drawer-item-reason')!.textContent).not.toBe('');
      expect(b.querySelector('.drawer-item-reason')).toBeNull();
    });

    it('syncRenderedReasons_ falls back to the row disabled class when there is no bottom icon', () => {
      registerGated('plug-c');
      addRow('plug-c');
      document.querySelector('[data-plugin-id="plug-c"]')!.classList.add('disabled');

      p().syncRenderedReasons_();

      expect(document.querySelector('[data-plugin-id="plug-c"] .drawer-item-reason')!.textContent).not.toBe('');
    });

    it('syncDisabledState_ mirrors the icon disabled class onto rows and refreshes the footer', () => {
      registerGated('plug-a');
      addRow('plug-a');
      addRow('plug-z');
      addIcon('plug-a', 'bmenu-item-disabled');
      const footer = vi.spyOn(p(), 'syncUtilityFooterState_').mockImplementation(() => undefined);

      p().syncDisabledState_();

      expect(document.querySelector('[data-plugin-id="plug-a"]')!.classList.contains('disabled')).toBe(true);
      expect(document.querySelector('[data-plugin-id="plug-z"]')!.classList.contains('disabled')).toBe(false);
      expect(footer).toHaveBeenCalledTimes(1);

      document.getElementById('plug-a')!.classList.remove('bmenu-item-disabled');
      p().syncDisabledState_();

      expect(document.querySelector('[data-plugin-id="plug-a"]')!.classList.contains('disabled')).toBe(false);
      expect(document.querySelector('[data-plugin-id="plug-a"] .drawer-item-reason')!.textContent).toBe('');
    });
  });

  describe('populateDrawerItems_', () => {
    const stubRender = () => {
      vi.spyOn(p(), 'buildRecentGroup_').mockReturnValue(undefined);
      vi.spyOn(p(), 'renderMenuGroups_').mockImplementation(() => undefined);
      vi.spyOn(p(), 'renderUtilityFooter_').mockImplementation(() => undefined);
      vi.spyOn(p(), 'renderStatusFooter_').mockImplementation(() => undefined);
      vi.spyOn(p(), 'syncInitialUtilityState_').mockImplementation(() => undefined);
    };

    it('marks the drawer and hamburger empty and skips rail mode when nothing was collected', () => {
      stubRender();
      const rail = vi.spyOn(p(), 'enterRailMode_').mockImplementation(() => undefined);

      p().drawerEl_ = document.createElement('div');
      p().hamburgerEl_ = document.createElement('div');
      p().isRailMode_ = true;
      p().isMobileMode_ = false;
      p().allDrawerItems_.clear();

      p().populateDrawerItems_();

      expect(p().hasItems_).toBe(false);
      expect(p().drawerEl_.classList.contains('drawer-empty')).toBe(true);
      expect(p().hamburgerEl_.classList.contains('drawer-empty')).toBe(true);
      expect(rail).not.toHaveBeenCalled();
      expect(document.documentElement.style.getPropertyValue('--bottom-menu-top')).toBe('0px');
    });

    it('enters rail mode on desktop when items exist and not on mobile', () => {
      stubRender();
      const rail = vi.spyOn(p(), 'enterRailMode_').mockImplementation(() => undefined);

      p().allDrawerItems_.set('x', {});
      p().isRailMode_ = true;
      p().isMobileMode_ = false;
      p().populateDrawerItems_();

      expect(p().hasItems_).toBe(true);
      expect(rail).toHaveBeenCalledTimes(1);

      p().isMobileMode_ = true;
      p().populateDrawerItems_();

      expect(rail).toHaveBeenCalledTimes(1);
    });
  });

  describe('group expansion', () => {
    beforeEach(() => {
      document.getElementById('drawer-content')!.innerHTML = GROUP_HTML('sensors') + GROUP_HTML('analysis', true) + GROUP_HTML('recent');
    });

    const groupEl = (key: string) => document.querySelector(`[data-group-key="${key}"]`) as HTMLElement;
    const header = (key: string) => groupEl(key).querySelector('.drawer-group-header') as HTMLElement;

    it('wireGroupHeader_ toggles on click, updates aria-expanded and persists the choice', () => {
      p().wireGroupHeader_(groupEl('sensors'));

      header('sensors').click();

      expect(groupEl('sensors').classList.contains('collapsed')).toBe(true);
      expect(header('sensors').getAttribute('aria-expanded')).toBe('false');
      expect(p().groupStates_.sensors).toBe(false);
      expect(PersistenceManager.getInstance().getItem(StorageKey.DRAWER_GROUP_STATES)).toContain('"sensors":false');

      header('sensors').click();

      expect(p().groupStates_.sensors).toBe(true);
      expect(header('sensors').getAttribute('aria-expanded')).toBe('true');
    });

    it('wireGroupHeader_ toggles on Enter and Space but not on other keys', () => {
      p().wireGroupHeader_(groupEl('sensors'));
      const press = (key: string) => {
        const evt = new KeyboardEvent('keydown', { key, cancelable: true });

        header('sensors').dispatchEvent(evt);

        return evt;
      };

      expect(press('Enter').defaultPrevented).toBe(true);
      expect(groupEl('sensors').classList.contains('collapsed')).toBe(true);
      press(' ');
      expect(groupEl('sensors').classList.contains('collapsed')).toBe(false);
      expect(press('a').defaultPrevented).toBe(false);
      expect(groupEl('sensors').classList.contains('collapsed')).toBe(false);
    });

    it('wireGroupHeader_ does not persist a group without a key', () => {
      const el = document.createElement('div');

      el.innerHTML = '<div class="drawer-group-header"></div>';
      const save = vi.spyOn(p(), 'saveGroupStates_');

      p().wireGroupHeader_(el);
      (el.querySelector('.drawer-group-header') as HTMLElement).click();

      expect(el.classList.contains('collapsed')).toBe(true);
      expect(save).not.toHaveBeenCalled();
    });

    it('setGroupExpanded collapses and expands a rendered group and stores the choice', () => {
      drawer.setGroupExpanded('sensors', false);

      expect(groupEl('sensors').classList.contains('collapsed')).toBe(true);
      expect(header('sensors').getAttribute('aria-expanded')).toBe('false');
      expect(p().groupStates_.sensors).toBe(false);

      drawer.setGroupExpanded('analysis', true);

      expect(groupEl('analysis').classList.contains('collapsed')).toBe(false);
      expect(header('analysis').getAttribute('aria-expanded')).toBe('true');
    });

    it('setGroupExpanded stores the choice even when the group is not rendered', () => {
      drawer.setGroupExpanded('missing', true);

      expect(p().groupStates_.missing).toBe(true);
    });

    it('applyDefaultsToDom_ opens the extra default groups but leaves user-chosen groups alone', () => {
      p().groupStates_ = { sensors: true };
      p().extraOpenGroups_ = ['analysis'];

      p().applyDefaultsToDom_();

      expect(groupEl('analysis').classList.contains('collapsed')).toBe(false);
      expect(header('analysis').getAttribute('aria-expanded')).toBe('true');
      expect(groupEl('sensors').classList.contains('collapsed')).toBe(false);
      expect(PersistenceManager.getInstance().getItem(StorageKey.DRAWER_GROUP_STATES)).toBeNull();
    });

    it('applyDefaultsToDom_ leaves an empty drawer content untouched', () => {
      document.getElementById('drawer-content')!.innerHTML = '';
      p().applyDefaultsToDom_();

      expect(document.getElementById('drawer-content')!.children).toHaveLength(0);
    });

    it('setDefaultOpenGroups stores the keys and re-applies defaults to the DOM', () => {
      drawer.setDefaultOpenGroups(['analysis']);

      expect(p().extraOpenGroups_).toEqual(['analysis']);
      expect(groupEl('analysis').classList.contains('collapsed')).toBe(false);
    });
  });

  describe('showSignInPromptFor_', () => {
    it('plays the click sound, closes the drawer and shows a prompt naming the feature', () => {
      const play = vi.fn();

      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as never);
      const close = vi.spyOn(drawer, 'close').mockImplementation(() => undefined);
      const row = document.createElement('div');

      row.innerHTML = '<span class="drawer-item-label">Best Passes</span>';
      p().drawerEl_ = document.createElement('div');
      p().drawerEl_.classList.add('rail-hover');

      p().showSignInPromptFor_(row);

      expect(play).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(p().drawerEl_.classList.contains('rail-hover')).toBe(false);
      expect(document.getElementById('drawer-sign-in-prompt')!.textContent).toContain('Best Passes');
    });
  });
});
