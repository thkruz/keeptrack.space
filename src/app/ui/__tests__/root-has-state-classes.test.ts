/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private helpers directly. */
import { PluginDrawer } from '@app/app/ui/plugin-drawer';
import { SearchManager } from '@app/app/ui/search-manager';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ScenarioManagementPlugin } from '@app/plugins/scenario-management/scenario-management';
import { TimeSlider } from '@app/plugins/time-slider/time-slider';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

/** These classes replace root-level :has() rules, which re-ran style matching on every DOM insertion. */
describe('state classes that replaced root-level :has() rules', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.className = '';
    document.documentElement.className = '';
  });

  describe('search focus on the body', () => {
    beforeEach(() => {
      document.body.innerHTML = `
        <div id="ui-wrapper">
          <div id="search-holder"><input id="search" /></div>
          <div id="search-results"></div>
          <div id="search-icon"></div>
          <input id="elsewhere" />
        </div>`;
      new SearchManager()['addSearchInputListeners_']();
    });

    it('is set when the search input gains focus and cleared when focus moves elsewhere', () => {
      document.getElementById('search')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(document.body.classList.contains(SearchManager.FOCUS_CLASS)).toBe(true);

      document.getElementById('search')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.getElementById('elsewhere') }));
      expect(document.body.classList.contains(SearchManager.FOCUS_CLASS)).toBe(false);
    });

    it('is cleared when focus leaves the page and kept while focus moves inside the holder', () => {
      const search = document.getElementById('search')!;

      search.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      search.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: search }));
      expect(document.body.classList.contains(SearchManager.FOCUS_CLASS)).toBe(true);

      search.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
      expect(document.body.classList.contains(SearchManager.FOCUS_CLASS)).toBe(false);
    });

    it('ignores focus outside the search holder', () => {
      document.getElementById('elsewhere')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(document.body.classList.contains(SearchManager.FOCUS_CLASS)).toBe(false);
    });
  });

  describe('drawer rail mode on the body', () => {
    it('sets the class when the rail is entered and clears it when it is left', () => {
      const drawer = new PluginDrawer();

      drawer['drawerEl_'] = document.createElement('div');
      drawer['enterRailMode_']();
      expect(document.body.classList.contains(PluginDrawer.RAIL_BODY_CLASS)).toBe(true);
      expect(drawer['drawerEl_'].classList.contains('rail-mode')).toBe(true);

      drawer['exitRailMode_']();
      expect(document.body.classList.contains(PluginDrawer.RAIL_BODY_CLASS)).toBe(false);
      expect(drawer['drawerEl_'].classList.contains('rail-mode')).toBe(false);
    });

    it('marks only rows with a shortcut badge', () => {
      const item = { id: 'A', label: 'A', imgSrc: 'a.png', isTopMenu: false, isDisabled: false, isLoginRequired: false };

      expect(PluginDrawer['renderItemHtml_']('g', { ...item, shortcutHint: 'B' } as never)).toContain('drawer-item--has-shortcut');
      expect(PluginDrawer['renderItemHtml_']('g', item as never)).not.toContain('drawer-item--has-shortcut');
    });
  });

  describe('time slider on the root element', () => {
    it('sets the class when the slider bar is inserted', () => {
      // TimeSlider requires ScenarioManagementPlugin.
      setupStandardEnvironment([TopMenu, ScenarioManagementPlugin]);
      const plugin = new TimeSlider();

      plugin.addHtml();
      EventBus.getInstance().emit(EventBusEvent.uiManagerInit);

      expect(document.getElementById('time-slider-container')).not.toBeNull();
      expect(document.documentElement.classList.contains(TimeSlider.ROOT_CLASS)).toBe(true);
    });
  });
});
