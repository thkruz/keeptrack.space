import { drawerRowFeatureName, renderStatusFooter, resolveImgSrc, showSignInPrompt, syncInitialUtilityState } from '@app/app/ui/plugin-drawer-helpers';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { installLoginGateHost } from '@app/engine/plugins/login-gate-host';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('plugin-drawer-helpers gates x7', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    PluginRegistry.unregisterAllPlugins();
    installLoginGateHost({ openModal: null });
    document.body.innerHTML = '';
  });

  describe('resolveImgSrc', () => {
    const plugin = (): KeepTrackPlugin => ({ bottomIconElementName: 'x7-icon', bottomIconImg: 'module.png' }) as unknown as KeepTrackPlugin;

    it('falls back to the module image when no element exists', () => {
      expect(resolveImgSrc(plugin())).toBe('module.png');
    });

    it('falls back to the module image when the element has no img', () => {
      document.body.innerHTML = '<div id="x7-icon"></div>';
      expect(resolveImgSrc(plugin())).toBe('module.png');
    });

    it('prefers the rendered img src', () => {
      document.body.innerHTML = '<div id="x7-icon"><img src="http://localhost/rendered.png"></div>';
      expect(resolveImgSrc(plugin())).toBe('http://localhost/rendered.png');
    });

    it('uses the delayedsrc attribute when src is empty', () => {
      document.body.innerHTML = '<div id="x7-icon"><img delayedsrc="late.png"></div>';
      expect(resolveImgSrc(plugin())).toBe('late.png');
    });

    it('uses the module image when the img has neither src nor delayedsrc', () => {
      document.body.innerHTML = '<div id="x7-icon"><img></div>';
      expect(resolveImgSrc(plugin())).toBe('module.png');
    });
  });

  describe('renderStatusFooter', () => {
    it('does nothing without the footer element', () => {
      renderStatusFooter();
      expect(document.body.innerHTML).toBe('');
    });

    it('renders online state without a phone link icon', () => {
      document.body.innerHTML = '<div id="drawer-status-footer"></div>';
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
      vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(null);
      renderStatusFooter();
      const footer = document.getElementById('drawer-status-footer')!;

      expect(footer.querySelector('.drawer-status-dot--offline')).toBeNull();
      expect(footer.querySelector('#drawer-phone-link')).toBeNull();
      expect(footer.querySelector('.drawer-status-version')?.textContent).toMatch(/^KeepTrack v/u);
    });

    it('shows the version and links of an app built on the engine', () => {
      document.body.innerHTML = '<div id="drawer-status-footer"></div>';
      vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(null);
      const links = () => Array.from(document.querySelectorAll<HTMLAnchorElement>('.drawer-footer-link')).map((a) => [a.textContent, a.href]);

      settingsManager.drawerFooter = { version: 'Discovery v1.0', links: [{ key: 'help', href: 'https://example.com/help', label: 'Help <b>' }] };
      renderStatusFooter();
      expect(document.querySelector('.drawer-status-version')?.textContent).toBe('Discovery v1.0');
      expect(links()).toEqual([['Help <b>', 'https://example.com/help']]);

      settingsManager.drawerFooter = { links: [] };
      renderStatusFooter();
      expect(document.querySelector('.drawer-footer-links')).toBeNull();

      settingsManager.drawerFooter = null;
      renderStatusFooter();
      expect(links()).toHaveLength(4);
    });

    it('renders offline state', () => {
      document.body.innerHTML = '<div id="drawer-status-footer"></div>';
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      vi.spyOn(PluginRegistry, 'getPluginByName').mockReturnValue(null);
      renderStatusFooter();
      const footer = document.getElementById('drawer-status-footer')!;

      expect(footer.querySelector('.drawer-status-dot--offline')).not.toBeNull();
      expect(footer.querySelector('.drawer-status-connectivity-label--offline')).not.toBeNull();
    });

    it('renders a disabled phone link when companion exists but user is signed out', () => {
      document.body.innerHTML = '<div id="drawer-status-footer"></div>';
      vi.spyOn(PluginRegistry, 'getPluginByName').mockImplementation(((name: string) => (name === 'CompanionLinkPlugin' ? {} : null)) as never);
      renderStatusFooter();
      const link = document.getElementById('drawer-phone-link')!;

      expect(link.classList.contains('drawer-phone-link--disabled')).toBe(true);
      expect(link.getAttribute('aria-disabled')).toBe('true');
    });

    it('renders an enabled phone link when signed in', () => {
      document.body.innerHTML = '<div id="drawer-status-footer"></div>';
      vi.spyOn(PluginRegistry, 'getPluginByName').mockImplementation(((name: string) => (name === 'CompanionLinkPlugin' ? {} : { cachedUser: { id: 'u1' } })) as never);
      renderStatusFooter();
      const link = document.getElementById('drawer-phone-link')!;

      expect(link.classList.contains('drawer-phone-link--disabled')).toBe(false);
      expect(link.getAttribute('aria-disabled')).toBe('false');
    });
  });

  describe('syncInitialUtilityState', () => {
    it('marks selected and disabled utility icons and skips plugins without an icon', () => {
      document.body.innerHTML = '<div id="pa-utility-icon"></div><div id="pb-utility-icon"></div>';
      const plugins = [
        { id: 'pa', isMenuButtonActive: true, isIconDisabled: false },
        { id: 'pb', isMenuButtonActive: false, isIconDisabled: true },
        { id: 'pc', isMenuButtonActive: true, isIconDisabled: true },
      ];

      vi.spyOn(PluginRegistry, 'plugins', 'get').mockReturnValue(plugins as never);
      syncInitialUtilityState();
      const a = document.getElementById('pa-utility-icon')!;
      const b = document.getElementById('pb-utility-icon')!;

      expect(a.classList.contains('bmenu-item-selected')).toBe(true);
      expect(a.classList.contains('bmenu-item-disabled')).toBe(false);
      expect(b.classList.contains('bmenu-item-selected')).toBe(false);
      expect(b.classList.contains('bmenu-item-disabled')).toBe(true);
    });

    it('mirrors top-menu nav buttons onto footer icons', () => {
      document.body.innerHTML = `
        <div id="drawer-utility-footer"><div class="drawer-utility-icon" data-top-menu-id="nav-sound"><img src="a.png"></div></div>
        <div id="nav-sound" class="bmenu-item-selected bmenu-item-error"><img src="b.png"></div>`;
      vi.spyOn(PluginRegistry, 'plugins', 'get').mockReturnValue([] as never);
      syncInitialUtilityState();
      const icon = document.querySelector('.drawer-utility-icon')!;

      expect(icon.classList.contains('bmenu-item-selected')).toBe(true);
      expect(icon.classList.contains('bmenu-item-error')).toBe(true);
      expect(icon.querySelector('img')!.getAttribute('src')).toBe('b.png');
    });
  });

  describe('showSignInPrompt', () => {
    it('builds a dialog and replaces any earlier prompt', () => {
      showSignInPrompt('Alpha');
      const overlay = showSignInPrompt('Beta');

      expect(document.querySelectorAll('#drawer-sign-in-prompt')).toHaveLength(1);
      expect(overlay.getAttribute('role')).toBe('dialog');
      expect(overlay.getAttribute('aria-modal')).toBe('true');
      expect(overlay.querySelector('.drawer-sign-in-prompt__title')?.textContent).toContain('Beta');
    });

    it('closes on cancel, backdrop click and Escape but not on card click', () => {
      let overlay = showSignInPrompt('F');

      overlay.querySelector<HTMLElement>('.drawer-sign-in-prompt__cancel')!.click();
      expect(document.body.contains(overlay)).toBe(false);

      overlay = showSignInPrompt('F');
      overlay.querySelector<HTMLElement>('.drawer-sign-in-prompt__card')!.click();
      expect(document.body.contains(overlay)).toBe(true);
      overlay.click();
      expect(document.body.contains(overlay)).toBe(false);

      overlay = showSignInPrompt('F');
      overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(document.body.contains(overlay)).toBe(true);
      overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(document.body.contains(overlay)).toBe(false);
    });

    it('closes and opens the login modal on sign in, tolerating a missing opener', () => {
      const opener = vi.fn();

      installLoginGateHost({ openModal: opener });
      let overlay = showSignInPrompt('F');

      overlay.querySelector<HTMLElement>('.drawer-sign-in-prompt__action')!.click();
      expect(opener).toHaveBeenCalledTimes(1);
      expect(document.body.contains(overlay)).toBe(false);

      installLoginGateHost({ openModal: null });
      overlay = showSignInPrompt('F');
      overlay.querySelector<HTMLElement>('.drawer-sign-in-prompt__action')!.click();
      expect(document.body.contains(overlay)).toBe(false);
    });

    it('focuses the sign in button', () => {
      const overlay = showSignInPrompt('F');

      expect(document.activeElement).toBe(overlay.querySelector('.drawer-sign-in-prompt__action'));
    });
  });

  describe('drawerRowFeatureName', () => {
    it('prefers the trimmed label', () => {
      const el = document.createElement('div');

      el.innerHTML = '<span class="drawer-item-label">  Label  </span><img alt="Alt">';
      el.setAttribute('kt-tooltip', 'Tip');
      expect(drawerRowFeatureName(el)).toBe('Label');
    });

    it('falls back to the tooltip, then the img alt, then empty', () => {
      const el = document.createElement('div');

      el.innerHTML = '<img alt="Alt">';
      el.setAttribute('kt-tooltip', 'Tip');
      expect(drawerRowFeatureName(el)).toBe('Tip');
      el.removeAttribute('kt-tooltip');
      expect(drawerRowFeatureName(el)).toBe('Alt');
      el.innerHTML = '<img>';
      expect(drawerRowFeatureName(el)).toBe('');
      el.innerHTML = '';
      expect(drawerRowFeatureName(el)).toBe('');
    });
  });
});
