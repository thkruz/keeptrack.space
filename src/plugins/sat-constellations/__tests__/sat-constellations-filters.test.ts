import { GroupType } from '@app/app/data/object-group';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { SatConstellations } from '@app/plugins/sat-constellations/sat-constellations';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const makeSat = (id: number, over: Partial<{ inclination: number; apogee: number; perigee: number; rightAscension: number; name: string }> = {}) => ({
  id,
  sccNum: String(id),
  inclination: 50,
  apogee: 600,
  perigee: 400,
  rightAscension: 100,
  name: `SAT-${id}`,
  ...over,
});

const setInput = (id: string, value: string) => {
  (document.getElementById(id) as HTMLInputElement).value = value;
};

describe('SatConstellations filtering and wiring', () => {
  let plugin: SatConstellations;
  const p = () => plugin as Any;
  const sc = SatConstellations as Any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    PersistenceManager.getInstance().clear();
    plugin = new SatConstellations();
    websiteInit(plugin);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('readFilterNumber_', () => {
    it('parses the input and falls back when it is empty, zero or not a number', () => {
      setInput('sc-filter-inc-min', '12.5');
      expect(sc.readFilterNumber_('sc-filter-inc-min', 7)).toBe(12.5);
      setInput('sc-filter-inc-min', '');
      expect(sc.readFilterNumber_('sc-filter-inc-min', 7)).toBe(7);
      setInput('sc-filter-inc-min', '0');
      expect(sc.readFilterNumber_('sc-filter-inc-min', 7)).toBe(7);
      setInput('sc-filter-inc-min', 'abc');
      expect(sc.readFilterNumber_('sc-filter-inc-min', 7)).toBe(7);
    });
  });

  describe('readFilterCriteria_', () => {
    it('uses the documented defaults for an empty form', () => {
      for (const id of ['inc-min', 'inc-max', 'alt-min', 'alt-max', 'raan-min', 'raan-max', 'name']) {
        setInput(`sc-filter-${id}`, '');
      }

      expect(sc.readFilterCriteria_()).toEqual({ incMin: 0, incMax: 180, altMin: 0, altMax: 100000, raanMin: 0, raanMax: 360, nameRegex: null });
    });

    it('reads every field and builds a case-insensitive name regex', () => {
      setInput('sc-filter-inc-min', '10');
      setInput('sc-filter-inc-max', '20');
      setInput('sc-filter-alt-min', '300');
      setInput('sc-filter-alt-max', '800');
      setInput('sc-filter-raan-min', '5');
      setInput('sc-filter-raan-max', '95');
      setInput('sc-filter-name', 'star');

      const criteria = sc.readFilterCriteria_();

      expect(criteria).toMatchObject({ incMin: 10, incMax: 20, altMin: 300, altMax: 800, raanMin: 5, raanMax: 95 });
      expect(criteria.nameRegex.test('STARLINK-1')).toBe(true);
      expect(criteria.nameRegex.test('GPS')).toBe(false);
    });

    it('ignores an invalid name regex', () => {
      setInput('sc-filter-name', '(');

      expect(sc.readFilterCriteria_().nameRegex).toBeNull();
    });
  });

  describe('matchesFilters_', () => {
    const criteria = { incMin: 40, incMax: 60, altMin: 400, altMax: 600, raanMin: 50, raanMax: 150, nameRegex: null as RegExp | null };

    it('rejects a missing satellite and accepts one inside every range', () => {
      expect(sc.matchesFilters_(null, criteria)).toBe(false);
      expect(sc.matchesFilters_(undefined, criteria)).toBe(false);
      expect(sc.matchesFilters_(makeSat(1), criteria)).toBe(true);
    });

    it('rejects each out-of-range value on its own, including both bounds', () => {
      expect(sc.matchesFilters_(makeSat(1, { inclination: 39 }), criteria)).toBe(false);
      expect(sc.matchesFilters_(makeSat(1, { inclination: 61 }), criteria)).toBe(false);
      expect(sc.matchesFilters_(makeSat(1, { apogee: 300, perigee: 300 }), criteria)).toBe(false);
      expect(sc.matchesFilters_(makeSat(1, { apogee: 900, perigee: 900 }), criteria)).toBe(false);
      expect(sc.matchesFilters_(makeSat(1, { rightAscension: 49 }), criteria)).toBe(false);
      expect(sc.matchesFilters_(makeSat(1, { rightAscension: 151 }), criteria)).toBe(false);
      // every minimum and every maximum is inclusive
      expect(sc.matchesFilters_(makeSat(1, { inclination: 40, apogee: 400, perigee: 400, rightAscension: 50 }), criteria)).toBe(true);
      expect(sc.matchesFilters_(makeSat(1, { inclination: 60, apogee: 600, perigee: 600, rightAscension: 150 }), criteria)).toBe(true);
    });

    it('applies the name regex only when one is set', () => {
      const named = { ...criteria, nameRegex: /^KEEP/iu };

      expect(sc.matchesFilters_(makeSat(1, { name: 'keep-1' }), named)).toBe(true);
      expect(sc.matchesFilters_(makeSat(1, { name: 'other' }), named)).toBe(false);
    });
  });

  describe('applyFilters_', () => {
    let gm: Any;
    let catalog: Any;
    let createGroup: Any;
    let selectGroup: Any;

    beforeEach(() => {
      gm = ServiceLocator.getGroupsManager();
      catalog = ServiceLocator.getCatalogManager();
      gm.groupList = { Demo: { ids: [1, 2, 3, 4] } };
      const sats: Record<number, ReturnType<typeof makeSat> | null> = {
        1: makeSat(1),
        2: makeSat(2, { inclination: 99 }),
        3: null,
        4: makeSat(4, { name: 'OTHER' }),
      };

      vi.spyOn(catalog, 'getSat').mockImplementation(((id: number) => sats[id]) as Any);
      createGroup = vi.spyOn(gm, 'createGroup').mockReturnValue({ id: 'tmp', ids: [] } as Any);
      selectGroup = vi.spyOn(gm, 'selectGroup').mockImplementation(() => undefined);
      vi.spyOn(p(), 'updateSearchBar_').mockImplementation(() => undefined);
      vi.spyOn(p(), 'updateStats_').mockImplementation(() => undefined);
      vi.spyOn(p(), 'buildTable_').mockImplementation(() => undefined);
      for (const id of ['inc-min', 'inc-max', 'alt-min', 'alt-max', 'raan-min', 'raan-max', 'name']) {
        setInput(`sc-filter-${id}`, '');
      }
      p().selectedGroupName_ = 'Demo';
    });

    it('does nothing without a selected constellation or when its group is missing', () => {
      p().selectedGroupName_ = null;
      p().applyFilters_();
      p().selectedGroupName_ = 'Missing';
      p().applyFilters_();

      expect(createGroup).not.toHaveBeenCalled();
      expect(p().updateStats_).not.toHaveBeenCalled();
    });

    it('selects a temporary group of the matching ids and reports the results', () => {
      setInput('sc-filter-inc-max', '60');

      p().applyFilters_();

      expect(createGroup).toHaveBeenCalledWith(GroupType.ID_LIST, [1, 4]);
      expect(selectGroup).toHaveBeenCalledTimes(1);
      const shown = p().buildTable_.mock.calls[0][0].map((s: { id: number }) => s.id);

      expect(shown).toEqual([1, 4]);
      expect(p().updateSearchBar_.mock.calls[0][0].map((s: { id: number }) => s.id)).toEqual([1, 4]);
      expect(p().updateStats_.mock.calls[0][0].map((s: { id: number }) => s.id)).toEqual([1, 4]);
      expect(document.getElementById('sc-results-count')!.textContent).toMatch(/^2 \/ 4 /u);
    });

    it('applies the name filter and does not create a group when nothing matches', () => {
      setInput('sc-filter-name', 'zzz-no-match');

      p().applyFilters_();

      expect(createGroup).not.toHaveBeenCalled();
      expect(selectGroup).not.toHaveBeenCalled();
      expect(p().buildTable_.mock.calls[0][0]).toEqual([]);
      expect(document.getElementById('sc-results-count')!.textContent).toMatch(/^0 \/ 4 /u);
    });

    it('narrows to a single name match', () => {
      setInput('sc-filter-name', '^other$');

      p().applyFilters_();

      expect(createGroup).toHaveBeenCalledWith(GroupType.ID_LIST, [4]);
    });
  });

  describe('wireConstellationList_', () => {
    const buildMenu = () => {
      const menu = document.createElement('div');

      menu.innerHTML = '<ul><li data-group="alpha">A</li><li>no group</li></ul>';

      return menu;
    };

    it('appends registered constellations and routes clicks to the clicked group only', () => {
      const click = vi.spyOn(p(), 'constellationMenuClick_').mockImplementation(() => undefined);
      const menu = buildMenu();

      plugin.addConstellation('My Group', GroupType.NAME_REGEX, /X/u);
      p().wireConstellationList_(menu);

      const items = Array.from(menu.querySelectorAll('li'));

      expect(items.map((li) => li.dataset.group)).toEqual(['alpha', undefined, 'my-group']);
      expect(items[2].textContent).toBe('My Group');
      items[0].click();
      items[1].click();
      items[2].click();
      expect(click.mock.calls).toEqual([['alpha'], ['my-group']]);
    });

    it('tolerates a missing menu and still wires nothing', () => {
      const click = vi.spyOn(p(), 'constellationMenuClick_').mockImplementation(() => undefined);

      p().wireConstellationList_(null);

      expect(click).not.toHaveBeenCalled();
    });

    it('adds nothing when the menu has no list', () => {
      const menu = document.createElement('div');

      plugin.addConstellation('Ignored', GroupType.NAME_REGEX, /X/u);
      p().wireConstellationList_(menu);

      expect(menu.innerHTML).toBe('');
    });
  });

  describe('restoreLastConstellation_', () => {
    it('does nothing without a persisted constellation', () => {
      const click = vi.spyOn(p(), 'constellationMenuClick_').mockImplementation(() => undefined);

      PersistenceManager.getInstance().removeItem(StorageKey.LAST_CONSTELLATION);
      p().restoreLastConstellation_();

      expect(click).not.toHaveBeenCalled();
    });

    it('re-selects the persisted constellation in restore mode', () => {
      const click = vi.spyOn(p(), 'constellationMenuClick_').mockImplementation(() => undefined);

      PersistenceManager.getInstance().saveItem(StorageKey.LAST_CONSTELLATION, 'starlink');
      p().restoreLastConstellation_();

      expect(click).toHaveBeenCalledWith('starlink', true);
    });

    it('clears the persisted value when the group no longer exists', () => {
      vi.spyOn(p(), 'constellationMenuClick_').mockImplementation(() => {
        throw new Error('gone');
      });

      PersistenceManager.getInstance().saveItem(StorageKey.LAST_CONSTELLATION, 'stale');
      p().restoreLastConstellation_();

      expect(PersistenceManager.getInstance().getItem(StorageKey.LAST_CONSTELLATION)).toBe('');
    });
  });

  describe('addHtml wiring', () => {
    it('opts both menus into the v13 UI and wires the filter buttons', () => {
      expect(document.getElementById('constellations-menu')!.classList.contains('kt-ui-v13')).toBe(true);
      expect(document.getElementById('constellations-menu-secondary')!.classList.contains('kt-ui-v13')).toBe(true);

      const apply = vi.spyOn(p(), 'applyFilters_').mockImplementation(() => undefined);
      const reset = vi.spyOn(p(), 'resetFilters_').mockImplementation(() => undefined);

      document.getElementById('sc-filter-apply')!.click();
      document.getElementById('sc-filter-reset')!.click();

      expect(apply).toHaveBeenCalledTimes(1);
      expect(reset).toHaveBeenCalledTimes(1);
    });
  });

  describe('searchUpdated handling', () => {
    const search = (text: string) => EventBus.getInstance().emit(EventBusEvent.searchUpdated, text, 0, 0);

    it('forgets the constellation when the search text changes', () => {
      p().selectedGroupName_ = 'starlink';
      p().lastSearchString_ = '1,2';
      PersistenceManager.getInstance().saveItem(StorageKey.LAST_CONSTELLATION, 'starlink');

      search('something else');

      expect(p().selectedGroupName_).toBeNull();
      expect(p().lastSearchString_).toBeNull();
      expect(PersistenceManager.getInstance().getItem(StorageKey.LAST_CONSTELLATION)).toBeFalsy();
    });

    it('keeps the constellation when the search text is the one it produced', () => {
      p().selectedGroupName_ = 'starlink';
      p().lastSearchString_ = '1,2';

      search('1,2');

      expect(p().selectedGroupName_).toBe('starlink');
    });

    it('does nothing without a selected constellation', () => {
      p().selectedGroupName_ = null;
      p().lastSearchString_ = 'keep';

      search('different');

      expect(p().lastSearchString_).toBe('keep');
    });
  });
});
