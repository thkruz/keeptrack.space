import { addSearchEntrySource, findSearchEntries, MAX_SEARCH_ENTRIES } from '@app/app/ui/search-entries';
import { SearchManager } from '@app/app/ui/search-manager';
import { type SearchEntry, SearchEntryMatch } from '@app/app/ui/search-query';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { addSearchEntrySource as addPublic, getSearchResultIds, refreshSearchResults } from '@app/plugin-api/search';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { settingsManager } from '@app/settings/settings';
import { Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const entry = (label: string, extra: Partial<SearchEntry> = {}): SearchEntry => ({ id: label, label, badge: 'World', onSelect: () => undefined, ...extra });

describe('search box entries', () => {
  const handles: { dispose(): void }[] = [];
  const add = (...entries: SearchEntry[]) => {
    const handle = addSearchEntrySource(() => entries);

    handles.push(handle);

    return handle;
  };

  afterEach(() => {
    handles.splice(0).forEach((handle) => handle.dispose());
    vi.restoreAllMocks();
  });

  describe('matching', () => {
    const labels = (typed: string) => findSearchEntries(typed, vi.fn()).map(({ entry: { label } }) => label);

    it('orders exact, start of the name, start of a word, inside a word', () => {
      add(entry('Triton'), entry('New Io'), entry('Iocaste'), entry('Io'), entry('Dione'));
      expect(labels('io')).toEqual(['Io', 'Iocaste', 'New Io', 'Dione']);
    });

    it('ignores case and accents and finds aliases', () => {
      add(entry('Čapek'), entry('Mars', { aliases: ['Red Planet'] }));
      expect(labels('capek')).toEqual(['Čapek']);
      const [found] = findSearchEntries('red planet', vi.fn());

      expect(found).toMatchObject({ match: SearchEntryMatch.EXACT, labelIndex: -1 });
    });

    it('stops at the limit and drops a disposed source', () => {
      const handle = add(...Array.from({ length: 20 }, (_, i) => entry(`World ${i}`)));

      expect(labels('world')).toHaveLength(MAX_SEARCH_ENTRIES);
      handle.dispose();
      expect(labels('world')).toEqual([]);
    });

    it('keeps the other sources when one throws', () => {
      const onError = vi.fn();

      handles.push(
        addSearchEntrySource(() => {
          throw new Error('broken');
        })
      );
      add(entry('Mars'));
      expect(findSearchEntries('mars', onError)).toHaveLength(1);
      expect(onError).toHaveBeenCalledTimes(1);
    });
  });

  describe('in the search box', () => {
    let mgr: SearchManager;
    const input = () => document.getElementById('search') as HTMLInputElement;
    const rows = () => [...document.querySelectorAll<HTMLElement>('.search-result')];
    const press = (key: string) => input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const toast = vi.fn();

    beforeEach(() => {
      setupStandardEnvironment([SelectSatManager, TopMenu]);
      for (const id of ['ui-wrapper', 'search-holder', 'search', 'search-results', 'search-icon', 'sat-infobox']) {
        document.getElementById(id)?.remove();
      }
      document.body.insertAdjacentHTML('beforeend', '<div id="ui-wrapper"></div><input id="search" /><div id="search-results"></div><div id="search-icon"></div>');
      Element.prototype.scrollIntoView = vi.fn();
      settingsManager.isEmbedMode = false;
      settingsManager.isMobileModeEnabled = false;
      ServiceLocator.getDotsManager().positionData = null as never;
      ServiceLocator.getCatalogManager().objectCache = [new Satellite({ ...defaultSat, id: 0, name: 'MARS EXPLORER', sccNum: '11111' })] as never;
      mgr = new SearchManager();
      (mgr as unknown as { addListeners_(): void }).addListeners_();
      vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId: vi.fn() } as never);
      const ui = ServiceLocator.getUiManager();

      ui.searchManager = mgr;
      ui.toast = toast;
      toast.mockClear();
    });

    it('shows entries above the satellites and never counts them', () => {
      add(entry('Mars', { detail: '<b>4th</b>' }));
      mgr.doSearch('mars');
      expect(rows().map((row) => row.dataset.entryKey !== undefined)).toEqual([true, false]);
      expect(rows()[0].textContent).toContain('<b>4th</b>');
      expect(document.querySelector('.search-result-count')?.textContent).toContain('1');
      expect(getSearchResultIds()).toEqual([0]);
    });

    it('Enter picks the first entry and shows what it returns', async () => {
      const onSelect = vi.fn(async () => 'Juno is not flying');

      add(entry('Mars', { onSelect }));
      mgr.doSearch('mars');
      press('Enter');
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Juno is not flying', ToastMsgType.normal));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('reports an entry that fails', async () => {
      const report = vi.spyOn(errorManagerInstance, 'error').mockImplementation(() => undefined);

      add(entry('Mars', { onSelect: () => Promise.reject(new Error('no')) }));
      mgr.doSearch('mars');
      rows()[0].click();
      await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    });

    it('lists entries when no satellite matches, without a highlighted group', () => {
      add(entry('Pluto'));
      mgr.doSearch('pluto');
      expect(rows()).toHaveLength(1);
      expect(mgr.isResultsOpen).toBe(true);
      expect(getSearchResultIds()).toEqual([]);
      expect(ServiceLocator.getColorSchemeManager().isUseGroupColorScheme).toBe(false);
    });

    it('finds a short name typed in full, and no other short text', () => {
      const minimum = settingsManager.minimumSearchCharacters;

      settingsManager.minimumSearchCharacters = 3;
      add(entry('Io'), entry('Iocaste'));
      const updated = vi.fn();

      EventBus.getInstance().on(EventBusEvent.searchUpdated, updated);
      mgr.doSearch('io');
      expect(rows()).toHaveLength(1);
      expect(updated.mock.calls).toEqual([['io', 0, settingsManager.searchLimit]]);
      mgr.doSearch('i');
      expect(rows()).toHaveLength(0);
      settingsManager.minimumSearchCharacters = minimum;
    });

    it('tells a screen reader which row the arrow keys are on', () => {
      add(entry('Mars'));
      mgr.doSearch('mars');
      expect(input().getAttribute('role')).toBe('combobox');
      expect(input().getAttribute('aria-expanded')).toBe('true');
      press('ArrowDown');
      press('ArrowDown');
      expect(document.querySelectorAll('#search-result-selected')).toHaveLength(1);
      const active = document.getElementById(input().getAttribute('aria-activedescendant')!);

      expect(active).toBe(rows()[1]);
      expect(rows().map((row) => row.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    });

    it('forgets the highlighted row when another search replaces the list', () => {
      add(entry('Mars'), entry('Pluto'));
      for (const next of ['explorer', 'pluto']) {
        mgr.doSearch('mars');
        press('ArrowDown');
        expect(input().hasAttribute('aria-activedescendant')).toBe(true);
        mgr.doSearch(next);
        expect(rows()).toHaveLength(1);
        expect(input().hasAttribute('aria-activedescendant')).toBe(false);
      }
    });

    it('refreshes the open list and keeps the highlighted row', () => {
      let names = ['Mars'];

      handles.push(addPublic(() => names.map((name) => entry(name))));
      expect(refreshSearchResults()).toBe(false);
      mgr.doSearch('mars');
      press('ArrowDown');
      names = ['Mars Orbiter', 'Mars'];
      expect(refreshSearchResults()).toBe(true);
      expect(rows()).toHaveLength(3);
      expect([...document.querySelectorAll('.search-result--selected .truncate-search')].map((el) => el.textContent)).toEqual(['Mars']);
      expect(() => addPublic('x' as never)).toThrow(TypeError);
    });
  });
});
