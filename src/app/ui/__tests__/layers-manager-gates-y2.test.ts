import { LayersManager } from '@app/app/ui/layers-manager';
import { attachTopMenuNavHost, getTopMenuNavItems } from '@app/app/ui/top-menu-nav';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

type Handler = () => void;

describe('LayersManager gates y2', () => {
  let manager: LayersManager;
  let handlers: Record<string, Handler[]>;

  beforeEach(() => {
    setupStandardEnvironment();
    handlers = {};
    vi.spyOn(EventBus.getInstance(), 'on').mockImplementation(((event: string, cb: Handler) => {
      (handlers[event] ??= []).push(cb);
    }) as never);
    manager = new LayersManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const addDom = () => {
    KeepTrack.getInstance().containerRoot.insertAdjacentHTML(
      'beforeend',
      `<button id="layers-menu-btn"></button>
       <a class="top-menu-icons__blue-img"><img id="layers-menu-icon" /></a>
       <div id="layers-hover-menu" style="display:none"></div>
       <div id="layers-hover-menu-popup" style="display:none">x</div>`
    );
  };
  const fire = (event: string) => (handlers[event] ?? []).forEach((cb) => cb());

  describe('init and setupTopMenu_', () => {
    it('registers the layers nav item with the top menu', () => {
      const handle = attachTopMenuNavHost(() => []);

      manager.init();
      const navItems = getTopMenuNavItems().filter((i) => i.id === 'layers-menu-btn');

      handle.dispose();
      expect(navItems).toHaveLength(1);
      expect(navItems[0].order).toBe(2);
    });

    it('survives a missing top menu plugin', () => {
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(null as never);

      manager.init();

      expect(handlers[EventBusEvent.uiManagerFinal]).toHaveLength(2);
    });

    it('refreshes the legend colors when the UI is ready', () => {
      const colors = vi.spyOn(LayersManager, 'layersColorsChange').mockImplementation(() => undefined);

      manager.init();
      fire(EventBusEvent.uiManagerOnReady);

      expect(colors).toHaveBeenCalledTimes(1);
    });

    it('forwards clicks on a legend item to layersHoverMenuClick', () => {
      addDom();
      const click = vi.spyOn(manager, 'layersHoverMenuClick').mockImplementation(() => undefined);

      manager.init();
      fire(EventBusEvent.uiManagerFinal);
      getEl('layers-hover-menu')!.insertAdjacentHTML('beforeend', '<span class="layers-box layers-satLEO-box"></span><span class="plain"></span>');
      const item = getEl('layers-hover-menu')!.querySelector('.layers-satLEO-box')!;

      item.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      getEl('layers-hover-menu')!
        .querySelector('.plain')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(click).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledWith('layers-satLEO-box');
    });

    it('opens the popup box on desktop and closes it on the next click', () => {
      addDom();
      const open = vi.spyOn(manager.layersPopupBox, 'open').mockImplementation(() => undefined);
      const close = vi.spyOn(manager.layersPopupBox, 'close').mockImplementation(() => undefined);
      const hideResults = vi.fn();

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { hideResults } } as never);
      settingsManager.isMobileModeEnabled = false;

      manager.init();
      fire(EventBusEvent.uiManagerFinal);
      getEl('layers-menu-btn')!.click();

      expect(open).toHaveBeenCalledTimes(1);
      expect(manager.isLayersMenuOpen).toBe(true);
      expect(getEl('layers-hover-menu-popup')!.style.display).not.toBe('none');
      expect(getEl('layers-menu-icon')!.parentElement!.classList.contains('bmenu-item-selected')).toBe(true);
      expect(hideResults).toHaveBeenCalledTimes(1);

      getEl('layers-menu-btn')!.click();

      expect(close).toHaveBeenCalledTimes(1);
      expect(manager.isLayersMenuOpen).toBe(false);
      expect(getEl('layers-hover-menu')!.style.display).toBe('none');
      expect(getEl('layers-menu-icon')!.parentElement!.classList.contains('top-menu-icons__blue-img')).toBe(true);
    });

    it('shows the inline hover menu in mobile mode and reports an empty legend', () => {
      addDom();
      getEl('layers-hover-menu')!.innerHTML = '';
      const open = vi.spyOn(manager.layersPopupBox, 'open').mockImplementation(() => undefined);

      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchManager: { hideResults: vi.fn() } } as never);
      settingsManager.isMobileModeEnabled = true;

      manager.init();
      fire(EventBusEvent.uiManagerFinal);
      getEl('layers-menu-btn')!.click();

      expect(open).not.toHaveBeenCalled();
      expect(getEl('layers-hover-menu')!.style.display).not.toBe('none');
      expect(manager.isLayersMenuOpen).toBe(true);
      settingsManager.isMobileModeEnabled = false;
    });
  });

  describe('layersHoverMenuClick', () => {
    const makeManagers = (flags: Record<string, boolean>, colorTheme: Record<string, number[]>) => {
      const scheme = { colorTheme, objectTypeFlags: {} as Record<string, boolean> };
      const csm = {
        currentColorScheme: scheme,
        objectTypeFlags: flags,
        setLegendFlagHidden: vi.fn(),
        calculateColorBuffers: vi.fn(),
      };

      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);

      return { csm, scheme };
    };

    it('turns a flag off, blackens the swatch and remembers the hidden state', () => {
      const { csm, scheme } = makeManagers({ satLEO: true }, { satLEO: [1, 0, 0, 1] });

      KeepTrack.getInstance().containerRoot.insertAdjacentHTML('beforeend', '<div class="layers-satLEO-box" style="background:red"></div>');

      manager.layersHoverMenuClick('layers-satLEO-box');

      expect((document.querySelector('.layers-satLEO-box') as HTMLElement).style.background).toBe('black');
      expect(csm.objectTypeFlags.satLEO).toBe(false);
      expect(csm.setLegendFlagHidden).toHaveBeenCalledWith('satLEO', true);
      expect(scheme.objectTypeFlags.satLEO).toBe(false);
      expect(csm.calculateColorBuffers).toHaveBeenCalledWith(true);
    });

    it('turns a flag on and paints the swatch with the theme color', () => {
      const { csm } = makeManagers({ satLEO: false }, { satLEO: [1, 0, 0, 1] });

      KeepTrack.getInstance().containerRoot.insertAdjacentHTML('beforeend', '<div class="layers-satLEO-box"></div>');

      manager.layersHoverMenuClick('layers-satLEO-box');

      expect((document.querySelector('.layers-satLEO-box') as HTMLElement).style.background).toBe('rgb(255, 0, 0)');
      expect(csm.objectTypeFlags.satLEO).toBe(true);
      expect(csm.setLegendFlagHidden).toHaveBeenCalledWith('satLEO', false);
    });

    it('logs when the theme has no color for the layer and still flips the flag', () => {
      const { csm } = makeManagers({}, {});

      KeepTrack.getInstance().containerRoot.insertAdjacentHTML('beforeend', '<div class="layers-ghost-box"></div>');

      manager.layersHoverMenuClick('layers-ghost-box');

      expect((document.querySelector('.layers-ghost-box') as HTMLElement).style.background).toBe('');
      expect(csm.objectTypeFlags.ghost).toBe(true);
    });

    it('works without a current color scheme', () => {
      const csm = { currentColorScheme: null, objectTypeFlags: { x: true } as Record<string, boolean>, setLegendFlagHidden: vi.fn(), calculateColorBuffers: vi.fn() };

      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);

      manager.layersHoverMenuClick('layers-x-box');

      expect(csm.objectTypeFlags.x).toBe(false);
      expect(csm.calculateColorBuffers).toHaveBeenCalledWith(true);
    });
  });
});
