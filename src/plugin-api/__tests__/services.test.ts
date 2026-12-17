import { Container } from '@app/engine/core/container';
import { Singletons, ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { keepTrackApi } from '@keeptrack/plugin-api';
import { getHostRenderer } from '@keeptrack/plugin-api/internal';
import { registerDotsShaderProvider } from '@keeptrack/plugin-api/rendering';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/** Every property name reachable on `obj`: own and inherited. */
const reachable = (obj: object): string[] => {
  const names = new Set<string>();

  for (let o: object | null = obj; o; o = Object.getPrototypeOf(o)) {
    Object.getOwnPropertyNames(o).forEach((n) => names.add(n));
  }

  return [...names].sort();
};

describe('plugin API services (P9b)', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  afterEach(() => vi.restoreAllMocks());

  describe('UI service (wrapped)', () => {
    it('is one frozen null-prototype object with exactly the interface members', () => {
      const ui = keepTrackApi.getUiManager();

      expect(keepTrackApi.getUiManager()).toBe(ui);
      expect(Object.getPrototypeOf(ui)).toBeNull();
      expect(Object.isFrozen(ui)).toBe(true);
      expect(reachable(ui)).toEqual(['bottomIconPress', 'dismissAllToasts', 'doSearch', 'hideSideMenus', 'searchManager', 'toast', 'updateNextPassOverlay']);
      expect(reachable(ui.searchManager)).toEqual(['closeSearch', 'doSearch', 'getCurrentSearch', 'hideResults', 'isResultsOpen']);
      expect(Object.isFrozen(ui.searchManager)).toBe(true);
    });

    it('delegates toast, doSearch and hideSideMenus to the live UI manager at call time', () => {
      const live = ServiceLocator.getUiManager();
      const toast = vi.spyOn(live, 'toast').mockImplementation(() => undefined);
      const doSearch = vi.spyOn(live, 'doSearch').mockImplementation(() => undefined);
      const hide = vi.spyOn(live, 'hideSideMenus').mockImplementation(() => undefined);
      const ui = keepTrackApi.getUiManager();

      ui.toast('hello', ToastMsgType.caution, true);
      ui.doSearch('25544');
      ui.hideSideMenus();

      expect(toast).toHaveBeenCalledWith('hello', ToastMsgType.caution, true);
      expect(doSearch).toHaveBeenCalledWith('25544');
      expect(hide).toHaveBeenCalled();
    });

    it('reads isResultsOpen live and leaves the manager internals undefined', () => {
      const live = ServiceLocator.getUiManager();
      const ui = keepTrackApi.getUiManager() as unknown as Record<string, unknown>;
      const search = keepTrackApi.getUiManager().searchManager as unknown as Record<string, unknown>;

      live.searchManager.isResultsOpen = true;
      expect(keepTrackApi.getUiManager().searchManager.isResultsOpen).toBe(true);
      live.searchManager.isResultsOpen = false;
      expect(keepTrackApi.getUiManager().searchManager.isResultsOpen).toBe(false);

      for (const name of ['pluginDrawer', 'layersManager', 'lastToast', 'isCurrentlyTyping', 'init']) {
        expect(ui[name]).toBeUndefined();
      }
      expect(search.getLastResultGroup).toBeUndefined();
      expect(() => {
        ui.toast = () => 1;
      }).toThrow(TypeError);
    });

    it('logs the toast text and does nothing else before the UI is built', () => {
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(null as never);
      const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
      const ui = keepTrackApi.getUiManager();

      ui.toast('no ui', ToastMsgType.normal);

      expect(warn).toHaveBeenCalledWith('no ui');
      expect(() => ui.hideSideMenus()).not.toThrow();
      expect(ui.searchManager.isResultsOpen).toBe(false);
      expect(ui.searchManager.getCurrentSearch()).toBe('');
    });
  });

  describe('sound service (wrapped)', () => {
    it('returns null when sound is not built', () => {
      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue(null);

      expect(keepTrackApi.getSoundManager()).toBeNull();
    });

    it('wraps play and toggleMute only, one object per manager', () => {
      const play = vi.fn();
      const toggleMute = vi.fn(() => true);
      const live = { play, toggleMute, sounds: {}, isMute: false };

      vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue(live as never);
      const sound = keepTrackApi.getSoundManager();

      expect(sound).not.toBeNull();
      expect(keepTrackApi.getSoundManager()).toBe(sound);
      sound?.play('click' as never);
      expect(play).toHaveBeenCalledWith('click');
      expect(sound?.toggleMute()).toBe(true);
      expect(reachable(sound as object)).toEqual(['play', 'toggleMute']);
      expect((sound as unknown as Record<string, unknown>).sounds).toBeUndefined();
      expect((sound as unknown as Record<string, unknown>).isMute).toBeUndefined();
    });
  });

  describe('hover service (wrapped)', () => {
    it('reads the hovered id live and hides the rest', () => {
      const live = { hoveringSat: 7, getHoverId: () => 9, setHoverId: vi.fn() };

      vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue(live as never);
      const hover = keepTrackApi.getHoverManager();

      expect(hover.hoveringSat).toBe(7);
      live.hoveringSat = 8;
      expect(hover.hoveringSat).toBe(8);
      expect(hover.getHoverId()).toBe(9);
      expect((hover as unknown as Record<string, unknown>).setHoverId).toBeUndefined();
      expect(Object.isFrozen(hover)).toBe(true);
    });

    it('reads -1 before the hover manager exists', () => {
      vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue(null as never);

      expect(keepTrackApi.getHoverManager().hoveringSat).toBe(-1);
      expect(keepTrackApi.getHoverManager().getHoverId()).toBe(-1);
    });
  });

  describe('live services', () => {
    it('return views over the managers, never the managers (see render-services.test.ts)', () => {
      expect(keepTrackApi.getDotsManager()).not.toBe(ServiceLocator.getDotsManager());
      expect(keepTrackApi.getOrbitManager()).not.toBe(ServiceLocator.getOrbitManager());
      expect(keepTrackApi.getLineManager()).not.toBe(ServiceLocator.getLineManager());
      expect(keepTrackApi.getColorSchemeManager()).not.toBe(ServiceLocator.getColorSchemeManager());
      expect(keepTrackApi.getRenderer()).not.toBe(ServiceLocator.getRenderer());
      expect(keepTrackApi.getDotsManager().positionData).toBe(ServiceLocator.getDotsManager().positionData);
    });

    it('getHostRenderer (/internal) returns the host renderer for first-party render passes', () => {
      expect(getHostRenderer()).toBe(ServiceLocator.getRenderer());
    });

    it('setEcfOrbitCount validates the count and forwards it to the orbit worker', () => {
      const orbits = keepTrackApi.getOrbitManager();
      const live = ServiceLocator.getOrbitManager();
      const send = vi.spyOn(live.orbitThreadMgr, 'sendSettingsUpdate').mockImplementation(() => undefined);

      orbits.setEcfOrbitCount(3);
      expect(send).toHaveBeenCalledWith(3);
      expect(() => orbits.setEcfOrbitCount(-1)).toThrow(RangeError);
      expect(() => orbits.setEcfOrbitCount(1.5)).toThrow(RangeError);
      expect(() => orbits.setEcfOrbitCount(Number.NaN)).toThrow(RangeError);
    });

    it('registerDotsShaderProvider rejects an incomplete provider and registers a complete one', () => {
      const dispose = vi.fn();
      const register = vi.fn(() => ({ dispose }));

      vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ registerShaderProvider: register } as never);
      const provider = {
        getShaderConfig: vi.fn(),
        initExtraBuffers: vi.fn(),
        setupExtraVao: vi.fn(),
        setExtraUniforms: vi.fn(),
        updateExtraBuffers: vi.fn(),
        resetBufferState: vi.fn(),
      };

      expect(() => registerDotsShaderProvider({ getShaderConfig: vi.fn() } as never)).toThrow(TypeError);
      const handle = registerDotsShaderProvider(provider as never);

      expect(register).toHaveBeenCalledWith(provider);
      handle.dispose();
      expect(dispose).toHaveBeenCalled();
    });

    it('registerDotsShaderProvider throws before the dots manager exists', () => {
      Container.getInstance().registerSingleton(Singletons.DotsManager, null as never);

      expect(() =>
        registerDotsShaderProvider({
          getShaderConfig: vi.fn(),
          initExtraBuffers: vi.fn(),
          setupExtraVao: vi.fn(),
          setExtraUniforms: vi.fn(),
          updateExtraBuffers: vi.fn(),
          resetBufferState: vi.fn(),
        } as never)
      ).toThrow(/not built/u);
    });
  });
});
