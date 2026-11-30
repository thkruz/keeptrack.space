import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { buildBasicsSteps, isSatSelected, isSensorSelected, selectIssForUser, sideMenuTarget } from '@app/plugins/onboarding/tour-steps';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const addEl = (id: string, display = 'block'): HTMLElement => {
  const el = document.createElement('div');

  el.id = id;
  el.style.display = display;
  document.body.appendChild(el);

  return el;
};

describe('tour-steps target and state helpers', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    PluginRegistry.unregisterAllPlugins();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    PluginRegistry.unregisterAllPlugins();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  describe('sideMenuTarget', () => {
    it('returns the visible side menu root of the plugin', () => {
      PluginRegistry.addPlugin({ id: 'MenuPlugin', sideMenuElementName: 'menu-plugin-menu' } as unknown as KeepTrackPlugin);
      const el = addEl('menu-plugin-menu');

      expect(sideMenuTarget('MenuPlugin')).toBe(el);
    });

    it('returns null for a hidden menu, a missing element name or a missing plugin', () => {
      PluginRegistry.addPlugin({ id: 'MenuPlugin', sideMenuElementName: 'menu-plugin-menu' } as unknown as KeepTrackPlugin);
      PluginRegistry.addPlugin({ id: 'NoMenu' } as unknown as KeepTrackPlugin);
      addEl('menu-plugin-menu', 'none');

      expect(sideMenuTarget('MenuPlugin')).toBeNull();
      expect(sideMenuTarget('NoMenu')).toBeNull();
      expect(sideMenuTarget('Nothing')).toBeNull();
    });
  });

  describe('isSatSelected', () => {
    it('is true only for a non-negative selection', () => {
      const plugin = { selectedSat: 5 };
      const spy = vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(plugin as never);

      expect(isSatSelected()).toBe(true);
      plugin.selectedSat = -1;
      expect(isSatSelected()).toBe(false);
      spy.mockReturnValue(null as never);
      expect(isSatSelected()).toBe(false);
    });
  });

  describe('isSensorSelected', () => {
    it('reflects the sensor manager and survives errors', () => {
      const spy = vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue({ isSensorSelected: () => true } as never);

      expect(isSensorSelected()).toBe(true);
      spy.mockReturnValue(undefined as never);
      expect(isSensorSelected()).toBe(false);
      spy.mockImplementation(() => {
        throw new Error('no sensors');
      });
      expect(isSensorSelected()).toBe(false);
    });
  });

  describe('selectIssForUser', () => {
    const select = vi.fn();

    beforeEach(() => {
      select.mockReset();
      vi.spyOn(PluginRegistry, 'getPlugin').mockImplementation(((cls: unknown) => (cls === SelectSatManager ? { selectSat: select } : null)) as never);
    });

    it('does nothing without a catalog', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue(undefined as never);
      selectIssForUser();
      expect(select).not.toHaveBeenCalled();
    });

    it('selects the ISS when the catalog has it', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ sccNum2Id: () => 12 } as never);
      selectIssForUser();
      expect(select).toHaveBeenCalledWith(12);
    });

    it('falls back to the first searchable satellite when the ISS is missing', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({
        sccNum2Id: () => null,
        getSats: () => [{ id: 1 }, { id: 8, sccNum: '8' }],
      } as never);
      selectIssForUser();
      expect(select).toHaveBeenCalledWith(8);
    });

    it('selects nothing when no usable satellite exists', () => {
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ sccNum2Id: () => -1, getSats: () => [{ id: 1 }] } as never);
      selectIssForUser();
      expect(select).not.toHaveBeenCalled();
    });
  });

  describe('buildBasicsSteps targets', () => {
    const step = (id: string) => buildBasicsSteps().find((s) => s.id === id)!;

    it('resolves the canvas, search and result targets with fallbacks', () => {
      expect(step('b1-globe').target?.()).toBeNull();
      expect(step('b3-search').target?.()).toBeNull();
      const canvas = addEl('keeptrack-canvas');

      expect(step('b1-globe').target?.()).toBe(canvas);
      expect(step('b2-zoom').target?.()).toBe(canvas);
      const icon = addEl('search-icon');

      expect(step('b3-search').target?.()).toBe(icon);
      const holder = addEl('search-holder');

      expect(step('b3-search').target?.()).toBe(holder);
      expect(step('b4-select').target?.()).toBe(holder);
      const results = addEl('search-results');

      expect(step('b4-select').target?.()).toBe(results);
    });

    it('b3 advances only when the search found results', () => {
      const advance = step('b3-search').advanceOn!;

      expect(advance.event).toBe(EventBusEvent.searchUpdated);
      expect(advance.predicate?.('q', 3)).toBe(true);
      expect(advance.predicate?.('q', 0)).toBe(false);
    });

    it('b5 targets the infobox only while visible and needs a selection', () => {
      const b5 = step('b5-infobox');

      expect(b5.target?.()).toBeNull();
      const box = addEl('sat-infobox');

      expect(b5.target?.()).toBe(box);
      box.style.display = 'none';
      expect(b5.target?.()).toBeNull();
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getSats: () => [{ id: 1 }] } as never);
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectedSat: -1 } as never);
      expect(b5.isAvailable?.()).toBe(false);
      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectedSat: 2 } as never);
      expect(b5.isAvailable?.()).toBe(true);
    });

    it('b6 and b7 resolve the clock, hamburger and drawer targets', () => {
      expect(step('b6-time').target?.()).toBeNull();
      const dt = addEl('datetime');

      expect(step('b6-time').target?.()).toBe(dt);
      const drawer = addEl('plugin-drawer');

      expect(step('b7-drawer').target?.()).toBe(drawer);
      const burger = addEl('drawer-hamburger');

      expect(step('b7-drawer').target?.()).toBe(burger);
      burger.style.display = 'none';
      expect(step('b7-drawer').target?.()).toBe(drawer);
    });

    it('the Do it for me action selects a satellite', () => {
      const select = vi.fn();

      vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue({ selectSat: select } as never);
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ sccNum2Id: () => 3 } as never);
      step('b4-select').actionButton?.action();
      expect(select).toHaveBeenCalledWith(3);
    });
  });
});
