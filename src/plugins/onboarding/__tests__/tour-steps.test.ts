import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { installLoginGateHost } from '@app/engine/plugins/login-gate-host';
import type { TourStep } from '@app/plugins/onboarding/tour-engine';
import {
  advanceOnIconClick,
  advanceWhenMenuOpens,
  buildBasicsSteps,
  buildTeaserStep,
  DO_IT_FOR_ME_HINT_MS,
  gatedStep,
  isPluginLocked,
  isPluginUsable,
  openDrawerWithoutOverlay,
  utilityIconTarget,
} from '@app/plugins/onboarding/tour-steps';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const stubPlugin = (overrides: Partial<KeepTrackPlugin> = {}): KeepTrackPlugin =>
  ({
    id: 'StubPlugin',
    bottomIconElementName: 'stub-menu-icon',
    isMenuButtonActive: false,
    isLoginRequired: false,
    ...overrides,
  }) as unknown as KeepTrackPlugin;

const TEASER_COPY = { featureId: 'stubFeature', title: 'Teaser title', body: 'Teaser body' };

/** Adds a drawer row for the stub plugin (teasers need a visible anchor). */
const addDrawerItem = (elementName = 'stub-menu-icon'): void => {
  const content = document.createElement('div');

  content.id = 'drawer-content';
  content.innerHTML = `<div class="drawer-item" data-plugin-id="${elementName}"></div>`;
  document.body.appendChild(content);
};

/** Adds a pinned utility-footer icon for the stub plugin. */
const addUtilityIcon = (elementName = 'stub-menu-icon'): void => {
  const footer = document.createElement('div');

  footer.id = 'drawer-utility-footer';
  footer.innerHTML = `<div class="drawer-utility-icon" data-plugin-id="${elementName}"></div>`;
  document.body.appendChild(footer);
};

const realStep: TourStep = {
  id: 'real-step',
  kind: 'coachmark',
  title: 'Real title',
  body: 'Real body',
};

describe('tour-steps helpers', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    document.body.classList.remove('user-logged-in');
    settingsManager.isDisableLoginGate = false;
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    installLoginGateHost({ openModal: null });
    document.body.classList.remove('user-logged-in');
    document.getElementById('drawer-content')?.remove();
    document.getElementById('drawer-utility-footer')?.remove();
    vi.restoreAllMocks();
  });

  describe('advanceWhenMenuOpens', () => {
    it('matches only the plugin icon and verifies the menu really opened', () => {
      const stub = stubPlugin();

      PluginRegistry.addPlugin(stub);

      const config = advanceWhenMenuOpens('StubPlugin');

      expect(config.event).toBe(EventBusEvent.bottomMenuClick);
      expect(config.predicate?.('other-icon')).toBe(false);
      expect(config.predicate?.('stub-menu-icon')).toBe(true);

      expect(config.verify?.()).toBe(false);
      (stub as { isMenuButtonActive: boolean }).isMenuButtonActive = true;
      expect(config.verify?.()).toBe(true);
    });

    it('never matches when the plugin is not loaded', () => {
      const config = advanceWhenMenuOpens('MissingPlugin');

      expect(config.predicate?.('stub-menu-icon')).toBe(false);
      expect(config.verify?.()).toBe(false);
    });
  });

  describe('utility-footer toggles (UTILITY_ONLY plugins, e.g. SensorFov)', () => {
    it('utilityIconTarget finds the pinned footer icon, not a drawer item', () => {
      PluginRegistry.addPlugin(stubPlugin());

      // No footer yet: a step guarded on the icon stays unavailable instead of
      // silently self-skipping through the missing-target path
      expect(utilityIconTarget('StubPlugin')).toBeNull();

      const footer = document.createElement('div');

      footer.id = 'drawer-utility-footer';
      footer.innerHTML = '<div class="drawer-utility-icon" data-plugin-id="stub-menu-icon"></div>';
      document.body.appendChild(footer);

      expect(utilityIconTarget('StubPlugin')).not.toBeNull();
      expect(utilityIconTarget('MissingPlugin')).toBeNull();
      footer.remove();
    });

    it('advanceOnIconClick matches the icon click without a menu-open verify', () => {
      PluginRegistry.addPlugin(stubPlugin());

      const config = advanceOnIconClick('StubPlugin');

      expect(config.event).toBe(EventBusEvent.bottomMenuClick);
      expect(config.predicate?.('stub-menu-icon')).toBe(true);
      expect(config.predicate?.('other-icon')).toBe(false);
      expect(config.verify).toBeUndefined();
    });
  });

  describe('plugin lock helpers', () => {
    it('locked = gated plugin + logged out; unlocked once logged in', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));

      expect(isPluginLocked('StubPlugin')).toBe(true);
      expect(isPluginUsable('StubPlugin')).toBe(false);

      document.body.classList.add('user-logged-in');
      expect(isPluginLocked('StubPlugin')).toBe(false);
      expect(isPluginUsable('StubPlugin')).toBe(true);
    });

    it('a disabled login gate unlocks gated plugins', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));
      settingsManager.isDisableLoginGate = true;

      expect(isPluginLocked('StubPlugin')).toBe(false);
    });
  });

  describe('teaser steps', () => {
    it('is unavailable in OSS builds (loginGateOpenModal is null)', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));
      addDrawerItem();
      installLoginGateHost({ openModal: null });

      const teaser = buildTeaserStep('StubPlugin', TEASER_COPY);

      expect(teaser.isAvailable?.()).toBe(false);
    });

    it('is available for a locked plugin in Pro builds and advances on login', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));
      addDrawerItem();
      const openModalSpy = vi.fn();

      installLoginGateHost({ openModal: openModalSpy });

      const teaser = buildTeaserStep('StubPlugin', TEASER_COPY);

      expect(teaser.isAvailable?.()).toBe(true);
      expect(teaser.placement).toBe('right');
      expect(teaser.advanceOn?.event).toBe(EventBusEvent.userLogin);
      expect(teaser.actionButton).toBeDefined();

      teaser.actionButton?.action();
      expect(openModalSpy).toHaveBeenCalled();
    });

    it('anchors to the utility-footer icon for UTILITY_ONLY features', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));
      addUtilityIcon();
      installLoginGateHost({ openModal: vi.fn() });

      const teaser = buildTeaserStep('StubPlugin', TEASER_COPY);

      expect(teaser.isAvailable?.()).toBe(true);
      expect(teaser.placement).toBe('top');
      expect(teaser.target?.()).not.toBeNull();

      // beforeEnter pins the hover-expanded footer open; afterExit releases it
      teaser.beforeEnter?.();
      expect(document.getElementById('drawer-utility-footer')?.classList.contains('expanded')).toBe(true);
      teaser.afterExit?.('next');
      expect(document.getElementById('drawer-utility-footer')?.classList.contains('expanded')).toBe(false);
    });

    it('is unavailable without any icon anchor (no drawer item, no footer icon)', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));
      installLoginGateHost({ openModal: vi.fn() });

      const teaser = buildTeaserStep('StubPlugin', TEASER_COPY);

      expect(teaser.isAvailable?.()).toBe(false);
    });

    it('is unavailable once the user is logged in (real step shows instead)', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));
      addDrawerItem();
      installLoginGateHost({ openModal: vi.fn() });
      document.body.classList.add('user-logged-in');

      const teaser = buildTeaserStep('StubPlugin', TEASER_COPY);

      expect(teaser.isAvailable?.()).toBe(false);
    });
  });

  describe('gatedStep', () => {
    it('returns the real step when the feature is usable', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: false }));

      expect(gatedStep('StubPlugin', realStep, TEASER_COPY).id).toBe('real-step');
    });

    it('returns the teaser when the feature is login-locked', () => {
      PluginRegistry.addPlugin(stubPlugin({ isLoginRequired: true }));
      installLoginGateHost({ openModal: vi.fn() });

      expect(gatedStep('StubPlugin', realStep, TEASER_COPY).id).toBe('teaser-stubFeature');
    });

    it('returns the real step (filtered by its own guards) when the plugin is missing', () => {
      expect(gatedStep('MissingPlugin', realStep, TEASER_COPY).id).toBe('real-step');
    });
  });

  describe('basics steps', () => {
    it('the select step reveals "Do it for me" after the shared hint delay, not at once', () => {
      const select = buildBasicsSteps().find((step) => step.id === 'b4-select');

      expect(select?.actionButton).toBeDefined();
      expect(select?.advanceOn?.timeoutHintMs).toBe(DO_IT_FOR_ME_HINT_MS);
    });
  });

  describe('openDrawerWithoutOverlay', () => {
    /** Mirrors PluginDrawer.open()/close(): both toggle `open` on the drawer and its overlay. */
    const mountDrawer = () => {
      const drawerEl = document.createElement('div');
      const overlayEl = document.createElement('div');

      drawerEl.className = 'plugin-drawer';
      overlayEl.id = 'drawer-overlay';
      overlayEl.className = 'drawer-overlay';
      document.body.append(drawerEl, overlayEl);

      const pluginDrawer = {
        open: vi.fn(() => {
          drawerEl.classList.add('open');
          overlayEl.classList.add('open');
        }),
        close: vi.fn(() => {
          drawerEl.classList.remove('open');
          overlayEl.classList.remove('open');
        }),
      };

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ pluginDrawer } as unknown as ReturnType<typeof ServiceLocator.getUiManager>);

      return { drawerEl, overlayEl, pluginDrawer };
    };

    afterEach(() => {
      document.querySelector('.plugin-drawer')?.remove();
      document.getElementById('drawer-overlay')?.remove();
    });

    it('opens the drawer but leaves the full-viewport overlay off', () => {
      const { drawerEl, overlayEl } = mountDrawer();

      openDrawerWithoutOverlay();

      expect(drawerEl.classList.contains('open')).toBe(true);
      expect(overlayEl.classList.contains('open')).toBe(false);
    });

    it('closes on the first press on the globe (what an overlay click did), once', () => {
      const { drawerEl, pluginDrawer } = mountDrawer();

      openDrawerWithoutOverlay();
      EventBus.getInstance().emit(EventBusEvent.canvasMouseDown, new MouseEvent('mousedown', { button: 0 }));

      expect(drawerEl.classList.contains('open')).toBe(false);
      expect(pluginDrawer.close).toHaveBeenCalledTimes(1);

      // The listener is gone: a later press with the drawer reopened normally does nothing
      pluginDrawer.open();
      EventBus.getInstance().emit(EventBusEvent.canvasMouseDown, new MouseEvent('mousedown', { button: 0 }));
      expect(pluginDrawer.close).toHaveBeenCalledTimes(1);
    });

    it('does not close a drawer that was reopened with its overlay in the meantime', () => {
      const { pluginDrawer } = mountDrawer();

      openDrawerWithoutOverlay();
      pluginDrawer.close();
      pluginDrawer.open();
      EventBus.getInstance().emit(EventBusEvent.canvasMouseDown, new MouseEvent('mousedown', { button: 0 }));

      expect(pluginDrawer.close).toHaveBeenCalledTimes(1);
    });
  });
});
