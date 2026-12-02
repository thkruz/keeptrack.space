/* eslint-disable dot-notation */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getMaterialSelectItems } from '@app/engine/ui/material-select';
import { getEl } from '@app/engine/utils/get-el';
import { KeepTrack } from '@app/keeptrack';
import { FindSatPlugin, SearchSatParams } from '@app/plugins/find-sat/find-sat';
import { Degrees, Kilometers, Satellite } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const makeSat = (id: number, over: Partial<Satellite>): Satellite => {
  const sat = defaultSat.clone();

  sat.id = id;
  sat.sccNum = `${id}`.padStart(5, '0');
  Object.assign(sat, over);

  return sat;
};

const optionValues = (id: string) => getMaterialSelectItems(getEl(id) as HTMLSelectElement).map((o) => o.value);

describe('FindSatPlugin uiManagerFinal_ wiring', () => {
  let plugin: FindSatPlugin;

  beforeEach(() => {
    KeepTrack.getInstance().containerRoot.innerHTML = '';
    setupStandardEnvironment();
    const sats = [
      makeSat(5, { bus: 'Zeta Bus', shape: 'Sphere', source: 'Src B', payload: 'STARLINK-1234' }),
      makeSat(6, { bus: 'alpha Bus', shape: 'Cylinder', source: 'src a', payload: 'STARLINK-5678' }),
      makeSat(7, { bus: 'Zeta Bus', shape: 'Sphere', source: 'Src B', payload: 'AB-1' }),
      makeSat(8, { bus: '', shape: '', source: '', payload: '' }),
    ];
    const catalogManager = ServiceLocator.getCatalogManager();

    catalogManager.objectCache = sats;
    catalogManager.numSatellites = sats.length;
    plugin = new FindSatPlugin();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fills the bus, shape and source selects with unique, case-insensitively sorted options', () => {
    expect(optionValues('fbl-bus').slice(1)).toEqual(['alpha Bus', 'Zeta Bus']);
    expect(optionValues('fbl-shape').slice(1)).toEqual(['Cylinder', 'Sphere']);
    expect(optionValues('fbl-source').slice(1)).toEqual(['src a', 'Src B']);
  });

  it('lists payload name stems of more than three letters once each', () => {
    expect(optionValues('fbl-payload').slice(1)).toEqual(['STARLINK']);
  });

  it('adds country options with the catalog codes as values', () => {
    expect(optionValues('fbl-country').length).toBeGreaterThan(5);
  });

  it('hides the error banner when it is clicked', () => {
    const error = getEl('fbl-error')!;

    error.style.display = 'block';
    error.dispatchEvent(new Event('click'));

    expect(error.style.display).toBe('none');
  });

  it('marks the menu as v13', () => {
    expect(getEl('findByLooks-menu')!.classList.contains('kt-ui-v13')).toBe(true);
  });

  it('prevents the default submit and runs the search behind the loading overlay', async () => {
    const search = vi.spyOn(plugin as never, 'findByLooksSubmit_').mockResolvedValue(undefined as never);
    const event = new Event('submit', { cancelable: true });

    getEl('findByLooks-menu-form')!.dispatchEvent(event);
    await vi.runAllTimersAsync();

    expect(event.defaultPrevented).toBe(true);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('exports on the export button click', () => {
    const download = vi.spyOn(plugin, 'onDownload').mockImplementation(() => undefined);

    getEl('findByLooks-export')!.dispatchEvent(new Event('click'));

    expect(download).toHaveBeenCalledTimes(1);
  });
});

describe('FindSatPlugin wireAllOptionExclusivity_', () => {
  const build = (selected: string[]) => {
    document.body.innerHTML = '<select id="ex" multiple><option value="All">All</option><option value="a">a</option><option value="b">b</option></select>';
    const select = document.getElementById('ex') as HTMLSelectElement;

    for (const o of Array.from(select.options)) {
      o.selected = selected.includes(o.value);
    }
    FindSatPlugin['wireAllOptionExclusivity_']('ex', 'All');

    return select;
  };
  const pick = (select: HTMLSelectElement, values: string[]) => {
    for (const o of Array.from(select.options)) {
      o.selected = values.includes(o.value);
    }
    select.dispatchEvent(new Event('change'));
  };
  const chosen = (select: HTMLSelectElement) => Array.from(select.selectedOptions).map((o) => o.value);

  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('does nothing when the select does not exist', () => {
    document.body.innerHTML = '';

    const spy = vi.spyOn(document, 'getElementById');

    FindSatPlugin['wireAllOptionExclusivity_']('missing', 'All');

    expect(spy).toHaveBeenCalledWith('missing');
    expect(document.body.children).toHaveLength(0);
  });

  it('drops All when a specific value is picked while All was selected', () => {
    const select = build(['All']);

    pick(select, ['All', 'a']);

    expect(chosen(select)).toEqual(['a']);
  });

  it('clears the specific values when All is picked after specifics', () => {
    const select = build(['a']);

    pick(select, ['All', 'a']);

    expect(chosen(select)).toEqual(['All']);
  });

  it('leaves a plain multi-selection alone', () => {
    const select = build(['a']);

    pick(select, ['a', 'b']);

    expect(chosen(select)).toEqual(['a', 'b']);
  });

  it('tracks state across consecutive changes', () => {
    const select = build(['All']);

    pick(select, ['All', 'a']);
    pick(select, ['a', 'b']);
    pick(select, ['a', 'b', 'All']);

    expect(chosen(select)).toEqual(['All']);
  });
});

describe('FindSatPlugin applyLookAngleFilters_', () => {
  const sats = [1, 2, 3].map((id) => ({ id, isSatellite: () => true, isMissile: () => false })) as unknown as Satellite[];
  const rae: Record<number, { az: number; el: number; rng: number }> = {
    1: { az: 100, el: 10, rng: 1000 },
    2: { az: 110, el: 50, rng: 1500 },
    3: { az: 200, el: 12, rng: 3000 },
  };
  const flags = (over: Record<string, boolean>) => ({ isValidAz: false, isValidEl: false, isValidRange: false, ...over }) as never;
  const margins = { azMarg: 15 as Degrees, elMarg: 5 as Degrees, rngMarg: 600 as Kilometers } as never;
  const params = { az: 105 as Degrees, el: 11 as Degrees, rng: 1200 as Kilometers } as SearchSatParams;
  const apply = (f: Record<string, boolean>) => FindSatPlugin['applyLookAngleFilters_'](sats, params, margins, flags(f)).map((s) => s.id);

  beforeEach(() => {
    setupStandardEnvironment();
    vi.spyOn(FindSatPlugin as never, 'buildLookAngleResolver_').mockReturnValue(((s: Satellite) => ({ ...rae[s.id] })) as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the input untouched when no look-angle filter is active', () => {
    expect(apply({})).toEqual([1, 2, 3]);
  });

  it('filters by azimuth within the margin', () => {
    expect(apply({ isValidAz: true })).toEqual([1, 2]);
  });

  it('filters by elevation within the margin', () => {
    expect(apply({ isValidEl: true })).toEqual([1, 3]);
  });

  it('filters by range within the margin', () => {
    expect(apply({ isValidRange: true })).toEqual([1, 2]);
  });

  it('chains all three filters', () => {
    expect(apply({ isValidAz: true, isValidEl: true, isValidRange: true })).toEqual([1]);
  });
});

describe('FindSatPlugin uiManagerFinal_ with sparse catalog and menu', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores null catalog entries, short payload stems, a missing export button and a missing menu root', () => {
    KeepTrack.getInstance().containerRoot.innerHTML = '';
    setupStandardEnvironment();
    const catalogManager = ServiceLocator.getCatalogManager();
    const sats = [null, makeSat(5, { bus: 'Bus A', shape: 'Sphere', source: 'S', payload: 'ABC-1' }), makeSat(6, { payload: 'LONGNAME-2' })];

    catalogManager.objectCache = sats as never;
    catalogManager.numSatellites = sats.length;
    const plugin = new FindSatPlugin();

    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    const busBefore = optionValues('fbl-bus').length;

    getEl('findByLooks-export')!.id = 'renamed-export';
    getEl('findByLooks-menu')!.id = 'renamed-menu';
    vi.spyOn(plugin, 'onDownload').mockImplementation(() => undefined);
    plugin['uiManagerFinal_']();

    expect(optionValues('fbl-payload')).toContain('LONGNAME');
    expect(optionValues('fbl-payload')).not.toContain('ABC');
    expect(optionValues('fbl-bus').length).toBeGreaterThan(busBefore);
    expect(getEl('renamed-menu')!.classList.contains('kt-ui-v13')).toBe(false);
    getEl('renamed-export')!.dispatchEvent(new Event('click'));
    expect(plugin.onDownload).not.toHaveBeenCalled();
  });
});
