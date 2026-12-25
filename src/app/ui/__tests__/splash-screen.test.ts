import { MobileManager } from '@app/app/ui/mobileManager';
import { SplashScreen } from '@app/app/ui/splash-screen';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ACCOUNT_KEY_TABLE } from '@app/engine/persistence/account-key-appliers';
import { hasSignedInState } from '@app/engine/persistence/local-reset';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { AUTH_SESSION_STORAGE_KEY } from '@app/engine/persistence/stored-session';
import { getCopyrightLines } from '@app/engine/utils/copyright-notice';
import { getEl } from '@app/engine/utils/get-el';
import { PersistenceManager } from '@app/engine/utils/persistence-manager';
import { KeepTrack } from '@app/keeptrack';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('SplashScreen_class', () => {
  let previousContainerRoot: HTMLDivElement;

  beforeEach(() => {
    // getEl() resolves via document.getElementById, which does not pierce
    // shadow roots, so the splash screen must be attached to the live document.
    document.body.innerHTML = '';
    previousContainerRoot = KeepTrack.getInstance().containerRoot;
    KeepTrack.getInstance().containerRoot = document.body as unknown as HTMLDivElement;
    SplashScreen.initLoadingScreen(document.body);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    KeepTrack.getInstance().containerRoot = previousContainerRoot;
  });

  it('shows the "Since 2016" mark with the logo and hides it with the logo when the app starts', () => {
    expect(getEl('logo-edition-wrapper')?.contains(getEl('logo-since'))).toBe(true);
    SplashScreen.hideLoadingScreenElements();
    expect(getEl('logo-since')?.style.display).toBe('none');
  });

  it('shows the lab, its three engines and the legal text in the first draw, and hides them when the app starts', () => {
    const logos = [...getEl('loading-engines')!.querySelectorAll('[role="img"]')].map((logo) => logo.getAttribute('aria-label'));

    expect(logos).toEqual(['Kruczek Labs', 'OOTK', 'RFTK', 'KLGS']);
    expect(getEl('loading-engines-legal')?.textContent).toContain('trademarks of Kruczek Labs LLC');
    expect(getEl('loading-engines-legal')?.textContent).toContain('GNU Affero General Public License');
    expect(getEl('loading-engines-legal')?.querySelectorAll('.legal-line')).toHaveLength(getCopyrightLines().length + 1);
    expect(getEl('loading-screen')?.querySelectorAll('.legal-line br')).toHaveLength(0);
    SplashScreen.hideLoadingScreenElements();
    expect(getEl('loading-engines')?.style.display).toBe('none');
  });

  // Tests that the loading screen is hidden immediately when running on mobile
  it('test_hide_splash_screen_mobile', () => {
    MobileManager.checkMobileMode = vi.fn().mockReturnValue(true);
    SplashScreen.hideSplashScreen();
    // Wait for timers to finish
    vi.advanceTimersByTime(1000);
    expect(getEl('loading-screen')?.style.display).toBe('');
  });

  // #383: the welcome tour waits for splashScreenHidden; phone boot hides the loading screen itself and must announce it.
  it('emits splashScreenHidden once when mobile mode hides the loading screen without auto start', () => {
    const emitSpy = vi.spyOn(EventBus.getInstance(), 'emit');
    const prevAuto = settingsManager.isAutoStart;
    const prevMobile = settingsManager.isMobileModeEnabled;
    const prevCheck = MobileManager.checkMobileMode;

    MobileManager.checkMobileMode = vi.fn();
    settingsManager.isMobileModeEnabled = true;
    settingsManager.isAutoStart = false;
    SplashScreen.hideSplashScreen();
    expect(emitSpy.mock.calls.filter((c) => c[0] === EventBusEvent.splashScreenHidden)).toHaveLength(1);
    MobileManager.checkMobileMode = prevCheck;
    settingsManager.isMobileModeEnabled = prevMobile;
    settingsManager.isAutoStart = prevAuto;
    emitSpy.mockRestore();
  });

  // Tests that the loading screen is resized and hidden after a timeout when running on desktop
  it('test_hide_splash_screen_desktop', () => {
    SplashScreen.hideSplashScreen();
    // Wait for timers to finish
    vi.advanceTimersByTime(1000);
    expect(getEl('loading-screen')?.style.display).toBe('');
  });

  // Tests that loadStr() does nothing when the loader text element is not found
  it('test_load_str_element_not_found', () => {
    KeepTrack.getInstance().containerRoot.innerHTML = '<div id="loader-text"></div>';
    SplashScreen.loadStr('test');
    expect(getEl('loader-text')?.textContent).toBe('test');
  });

  describe('hints', () => {
    afterEach(() => {
      KeyboardShortcutRegistry.clear();
    });

    it('builds shortcut tips from described registry entries and skips undocumented ones', () => {
      KeyboardShortcutRegistry.clear();
      KeyboardShortcutRegistry.register('CameraInputHandler', [
        { key: 'ArrowUp', description: 'Pan the camera', callback: () => undefined },
        { key: 'ArrowDown', description: 'Pan the camera', callback: () => undefined },
        { key: 'x', callback: () => undefined },
      ]);
      KeyboardShortcutRegistry.registerInfo('PluginDrawer', [{ key: 'Tab', description: 'Toggle the plugin drawer', callback: () => undefined }]);

      const hints = SplashScreen.collectHints();
      const shortcutHints = hints.filter((h) => h.startsWith('Press '));

      expect(shortcutHints).toEqual(['Press ↑: Pan the camera', 'Press ↓: Pan the camera', 'Press Tab: Toggle the plugin drawer']);
      // The static tips that named keys are gone; only key-free ones remain.
      expect(hints.some((h) => /Press the '[A-Z]' key/u.test(h))).toBe(false);
      expect(hints.length).toBeGreaterThan(shortcutHints.length);
    });

    it('keeps the first hint when the UI comes up', () => {
      const first = getEl('loading-hint-text')?.textContent;

      KeyboardShortcutRegistry.clear();
      KeyboardShortcutRegistry.register('OrbitManager', [{ key: 'L', description: 'Toggle orbit lines', callback: () => undefined }]);
      vi.spyOn(Math, 'random').mockReturnValue(0.999999);
      EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);

      expect(first?.trim().length).toBeGreaterThan(0);
      expect(getEl('loading-hint-text')?.textContent).toBe(first);
    });

    it('fills an empty hint once the UI is up', () => {
      KeyboardShortcutRegistry.clear();
      KeyboardShortcutRegistry.register('OrbitManager', [{ key: 'L', description: 'Toggle orbit lines', callback: () => undefined }]);
      vi.spyOn(Math, 'random').mockReturnValue(0.999999);
      getEl('loading-hint-text')!.textContent = '';
      EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);

      // An uppercase key is pressed with Shift, so the tip names the real chord.
      expect(getEl('loading-hint-text')?.textContent).toBe('Press Shift+L: Toggle orbit lines');
    });

    describe('tips from the last visit', () => {
      const orbitLines = { key: 'l', description: 'Toggle orbit lines', callback: () => undefined };
      const tip = 'Press L: Toggle orbit lines';
      const visit = () => {
        document.body.innerHTML = '';
        // The last hint in the pool, so a stored tip wins when there is one.
        vi.spyOn(Math, 'random').mockReturnValue(0.999999);
        SplashScreen.initLoadingScreen(document.body);

        return getEl('loading-hint-text')?.textContent;
      };

      beforeEach(() => {
        PersistenceManager.getInstance().removeItem(StorageKey.LOADING_TIPS);
        KeyboardShortcutRegistry.clear();
        KeyboardShortcutRegistry.register('OrbitManager', [orbitLines]);
        EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
        // A new visit starts before any plugin has registered a shortcut.
        KeyboardShortcutRegistry.clear();
      });

      afterEach(() => {
        PersistenceManager.getInstance().removeItem(StorageKey.LOADING_TIPS);
      });

      it('can start with a shortcut tip', () => {
        expect(visit()).toBe(tip);
      });

      it('only uses the static tips on a first visit', () => {
        PersistenceManager.getInstance().removeItem(StorageKey.LOADING_TIPS);
        expect(visit()).not.toBe(tip);
      });

      it('ignores the stored tips after a plugin was turned off', () => {
        const plugins = settingsManager.plugins;
        const id = Object.keys(plugins).find((key) => (plugins as Record<string, { enabled?: boolean }>)[key]?.enabled)!;

        expect(id).toBeDefined();
        settingsManager.plugins = { ...plugins, [id]: { enabled: false } };
        const hint = visit();

        settingsManager.plugins = plugins;
        expect(hint).not.toBe(tip);
      });

      it('shows no shortcut tip on a touch screen', () => {
        const matchMedia = globalThis.matchMedia;

        globalThis.matchMedia = ((query: string) => ({ matches: query === '(hover: none)' })) as typeof globalThis.matchMedia;
        const hint = visit();

        globalThis.matchMedia = matchMedia;
        expect(hint).not.toBe(tip);
      });

      it('ignores a corrupt stored value', () => {
        PersistenceManager.getInstance().saveItem(StorageKey.LOADING_TIPS, '{not json');
        expect(visit()?.length).toBeGreaterThan(0);
      });
    });

    it('starts with a nonempty hint and a hidden disabled start button', () => {
      const start = getEl('start-app-btn') as HTMLButtonElement;

      expect(getEl('loading-hint-text')?.textContent?.trim().length).toBeGreaterThan(0);
      expect(start.disabled).toBe(true);
      expect(start.style.display).toBe('none');
      const previousAutoStart = settingsManager.isAutoStart;

      settingsManager.isAutoStart = false;
      SplashScreen.hideSplashScreen();
      expect(start.disabled).toBe(false);
      expect(start.style.display).not.toBe('none');
      settingsManager.isAutoStart = previousAutoStart;
    });
  });

  describe('resetDisplaySettings_ (boot recovery)', () => {
    const resetDisplaySettings = () => (SplashScreen as unknown as { resetDisplaySettings_(): void }).resetDisplaySettings_();

    afterEach(() => {
      localStorage.clear();
    });

    it('asks with the sign-out text only when there is something to sign out: an applied account or a stored session', () => {
      const map = (entries: Record<string, string>) => ({
        getItem: (k: string) => entries[k] ?? null,
        setItem: () => undefined,
        removeItem: () => undefined,
        key: () => null,
        length: 0,
      });
      const none = { storage: map({}), session: map({}), cookies: { cookie: '' } };

      expect(hasSignedInState(none)).toBe(false);
      expect(hasSignedInState({ ...none, storage: map({ 'v2-keepTrack-activeProfile': '' }) })).toBe(false);
      expect(hasSignedInState({ ...none, storage: map({ 'v2-keepTrack-activeProfile': 'u1' }) })).toBe(true);
      expect(hasSignedInState({ ...none, storage: map({ [AUTH_SESSION_STORAGE_KEY]: '{}' }) })).toBe(true);
      expect(hasSignedInState({ ...none, session: map({ [AUTH_SESSION_STORAGE_KEY]: '{}' }) })).toBe(true);
      expect(hasSignedInState({ ...none, cookies: { cookie: 'a=1; kt_auth_session=x' } })).toBe(true);
    });

    it('clears the settings of the guest and of each account copy and the stored session; keeps what the user made, the device keys and unsent account edits', () => {
      for (const { key } of ACCOUNT_KEY_TABLE) {
        localStorage.setItem(key, 'x');
      }
      localStorage.setItem('v2-filter-settings-debris', 'true');
      localStorage.setItem('v2-keepTrack-graphicsSettings-qualityLevel', '3');
      localStorage.setItem(StorageKey.ONBOARDING_STATE, '{"done":true}');
      localStorage.setItem(StorageKey.START_POINT, '{"t":1}');
      localStorage.setItem('v2-keepTrack-activeProfile', 'u1');
      localStorage.setItem('v2-keepTrack-acct:u1:v2-keepTrack-settings-drawOrbits', '{"v":"false","t":5}');
      localStorage.setItem('v2-keepTrack-acct:u1:#ack:v2-keepTrack-settings-drawOrbits', '5');
      localStorage.setItem('v2-keepTrack-acct:u1:v2-keepTrack-watchlistList', '{"v":"[1]","t":5}');
      localStorage.setItem('v2-keepTrack-acct:u1:#ack:v2-keepTrack-watchlistList', '5');
      localStorage.setItem('v2-keepTrack-acct:u1:v2-keepTrack-settings-drawSun', '{"v":"false","t":9}');
      localStorage.setItem('v2-keepTrack-acct:u1:#ack:v2-keepTrack-settings-drawSun', '5');
      localStorage.setItem('v2-keepTrack-acct:u1:#profile', '{"v":1,"complete":true,"createdAt":1,"lastPullAt":1}');
      localStorage.setItem(AUTH_SESSION_STORAGE_KEY, '{"user":{"id":"u1"}}');
      sessionStorage.setItem(AUTH_SESSION_STORAGE_KEY, '{"user":{"id":"u1"}}');
      localStorage.setItem('i18nextLng', 'en');

      resetDisplaySettings();

      for (const { key, kind } of ACCOUNT_KEY_TABLE) {
        // The key table, the reset and the confirm text agree: settings go (colour scheme overrides too), content stays
        const kept = kind === 'content';

        expect([key, localStorage.getItem(key)]).toEqual([key, kept ? 'x' : null]);
      }
      expect(localStorage.getItem('v2-filter-settings-debris')).toBeNull();
      expect(localStorage.getItem('v2-keepTrack-graphicsSettings-qualityLevel')).toBeNull();
      expect(localStorage.getItem(StorageKey.ONBOARDING_STATE)).toBe('{"done":true}');
      expect(localStorage.getItem(StorageKey.START_POINT)).toBe('{"t":1}');
      expect(localStorage.getItem('v2-keepTrack-activeProfile')).toBe('');
      expect(localStorage.getItem('v2-keepTrack-acct:u1:v2-keepTrack-settings-drawOrbits')).toBeNull();
      expect(localStorage.getItem('v2-keepTrack-acct:u1:v2-keepTrack-watchlistList')).toBeNull();
      // The unsent edit stays as the account's leftover profile, sent at its next sign-in
      expect(localStorage.getItem('v2-keepTrack-acct:u1:v2-keepTrack-settings-drawSun')).toBe('{"v":"false","t":9}');
      expect(JSON.parse(localStorage.getItem('v2-keepTrack-acct:u1:#profile') ?? 'null')).toMatchObject({ complete: false });
      expect(localStorage.getItem(AUTH_SESSION_STORAGE_KEY)).toBeNull();
      expect(sessionStorage.getItem(AUTH_SESSION_STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem('i18nextLng')).toBe('en');
    });

    it('never throws when storage is blocked', () => {
      const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });

      localStorage.setItem('v2-keepTrack-watchlistList', '[1]');
      expect(() => resetDisplaySettings()).not.toThrow();
      spy.mockRestore();
    });
  });
});
