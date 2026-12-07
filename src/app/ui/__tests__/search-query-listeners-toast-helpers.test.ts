/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private helpers directly. */
import { CatalogManager } from '@app/app/data/catalog-manager';
import { MissileObject } from '@app/app/data/catalog-manager/MissileObject';
import { SearchManager, SearchResultType } from '@app/app/ui/search-manager';
import { runRegularSearch } from '@app/app/ui/search-query';
import { UiManager } from '@app/app/ui/ui-manager';
import { SoundNames } from '@app/engine/audio/sounds';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { settingsManager } from '@app/settings/settings';
import { Satellite, SpaceObjectType } from '@ootk/src/main';
import cancelPng from '@public/img/icons/cancel.png';
import checkCirclePng from '@public/img/icons/check-circle.png';
import infoPng from '@public/img/icons/info.png';
import warningPng from '@public/img/icons/warning.png';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Snapshots the named settings and returns a function that puts them back. */
const snapshotSettings = (keys: string[]): (() => void) => {
  const saved = keys.map((k) => [k, (settingsManager as Any)[k]] as const);

  return () => {
    for (const [k, v] of saved) {
      (settingsManager as Any)[k] = v;
    }
  };
};

const mockCatalog = (objectCache: Any[]) => {
  vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({
    objectCache,
    numSatellites: objectCache.length,
    oemSatelliteIds: new Set<number>(),
    getObject: (id: number) => objectCache[id],
  } as unknown as CatalogManager);
};

describe('search-query helpers (j2)', () => {
  let restoreSettings: () => void;

  beforeEach(() => {
    restoreSettings = snapshotSettings(['minimumSearchCharacters', 'searchLimit', 'searchableFields', 'isShowDecayedInSearch', 'searchableTypes']);
    setupStandardEnvironment();
    settingsManager.minimumSearchCharacters = 0;
    settingsManager.searchLimit = 100;
    settingsManager.searchableFields = { name: true, altName: true, bus: true, noradId: true, intlDes: true, launchVehicle: true };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    restoreSettings();
  });

  it('matches a missile by its description when the name does not match', () => {
    const missile = Object.create(MissileObject.prototype) as Any;

    Object.assign(missile, { id: 0, name: 'Alpha', desc: 'Long range booster', type: SpaceObjectType.BALLISTIC_MISSILE, active: true, isVisibleNow: () => true });
    mockCatalog([missile]);
    settingsManager.isShowDecayedInSearch = true;
    settingsManager.searchableTypes = { ...settingsManager.searchableTypes, missile: true };
    const { results } = runRegularSearch('BOOSTER');

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ id: 0, searchType: SearchResultType.MISSILE });
  });

  it('drops satellites parked at the origin when decayed objects are hidden', () => {
    const sats = [
      new Satellite({ ...defaultSat, id: 0, name: 'DECAYED ONE', sccNum: '1000' }),
      new Satellite({ ...defaultSat, id: 1, name: 'DECAYED TWO', sccNum: '1001' }),
      new Satellite({ ...defaultSat, id: 2, name: 'DECAYED THREE', sccNum: '1002' }),
      new Satellite({ ...defaultSat, id: 3, name: 'DECAYED FOUR', sccNum: '1003' }),
    ];

    mockCatalog(sats);
    settingsManager.isShowDecayedInSearch = false;
    const positions: Record<number, Any> = { 0: { x: 0, y: 0, z: 0 }, 1: { x: 1, y: 0, z: 0 }, 2: { x: 0, y: 5, z: 0 }, 3: null };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
      positionData: new Float32Array(12),
      getCurrentPosition: (id: number) => positions[id],
    } as Any);
    const ids = runRegularSearch('DECAYED').results.map((r) => r.id);

    expect(ids).not.toContain(0);
    expect(ids).toEqual(expect.arrayContaining([1, 2, 3]));
  });
});

describe('SearchManager listeners (j2)', () => {
  let sm: SearchManager;
  let restoreSettings: () => void;
  const p = () => sm as Any;

  beforeEach(() => {
    restoreSettings = snapshotSettings(['minimumSearchCharacters', 'isMobileModeEnabled']);
    setupStandardEnvironment();
    document.body.innerHTML = '<input id="search" /><div id="search-results"></div><div id="search-icon"></div><div id="search-holder"></div>';
    sm = new SearchManager();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    restoreSettings();
  });

  const row = (id: number, cls = 'search-result') => `<div class="${cls}" data-obj-id="${id}"><span id="child${id}"></span></div>`;

  it('onResultMouseOver_ hovers a live row and ignores decayed rows and non-rows', () => {
    const setHoverId = vi.fn();
    const ui = { searchHoverSatId: -1 };

    vi.spyOn(ServiceLocator, 'getHoverManager').mockReturnValue({ setHoverId } as Any);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue(ui as Any);
    document.getElementById('search-results')!.innerHTML = `${row(7)}${row(8, 'search-result search-result-decayed')}<div id="nonrow"></div>`;

    SearchManager['onResultMouseOver_']({ target: document.getElementById('child7') } as Any);
    expect(setHoverId).toHaveBeenCalledWith(7);
    expect(ui.searchHoverSatId).toBe(7);
    SearchManager['onResultMouseOver_']({ target: document.getElementById('child8') } as Any);
    SearchManager['onResultMouseOver_']({ target: document.getElementById('nonrow') } as Any);
    expect(setHoverId).toHaveBeenCalledTimes(1);
  });

  it('onSearchKeydown_ moves the selection, selects on Enter and closes on Escape', () => {
    document.getElementById('search-results')!.innerHTML = row(1) + row(2);
    const update = vi.spyOn(p(), 'updateSelectedResult_').mockImplementation(() => undefined);
    const enter = vi.spyOn(p(), 'onSearchEnter_').mockImplementation(() => undefined);
    const close = vi.spyOn(sm, 'closeSearch').mockImplementation(() => undefined);
    const ev = (key: string) => new KeyboardEvent('keydown', { key, cancelable: true });

    p().selectedIndex_ = -1;
    p().onSearchKeydown_(ev('ArrowDown'));
    expect(p().selectedIndex_).toBe(0);
    p().onSearchKeydown_(ev('ArrowDown'));
    p().onSearchKeydown_(ev('ArrowDown'));
    expect(p().selectedIndex_).toBe(1);
    p().onSearchKeydown_(ev('ArrowUp'));
    p().onSearchKeydown_(ev('ArrowUp'));
    p().onSearchKeydown_(ev('ArrowUp'));
    expect(p().selectedIndex_).toBe(0);
    expect(update).toHaveBeenCalledTimes(6);
    p().onSearchKeydown_(ev('Enter'));
    expect(enter).toHaveBeenCalledTimes(1);
    p().onSearchKeydown_(ev('Escape'));
    expect(close).toHaveBeenCalledWith(true);
    p().onSearchKeydown_(ev('x'));
    document.getElementById('search-results')!.innerHTML = '';
    p().onSearchKeydown_(ev('ArrowDown'));
    expect(update).toHaveBeenCalledTimes(6);
  });

  it('onSearchFocus_ re-runs the search only on a phone with a closed list and a long enough query', () => {
    const doSearch = vi.spyOn(sm, 'doSearch').mockImplementation(() => undefined);
    const input = document.getElementById('search') as HTMLInputElement;

    settingsManager.minimumSearchCharacters = 2;
    input.value = 'abc';
    settingsManager.isMobileModeEnabled = false;
    p().onSearchFocus_();
    expect(doSearch).not.toHaveBeenCalled();
    settingsManager.isMobileModeEnabled = true;
    input.value = 'a';
    p().onSearchFocus_();
    expect(doSearch).not.toHaveBeenCalled();
    input.value = 'abc';
    p().onSearchFocus_();
    expect(doSearch).toHaveBeenCalledWith('abc');
  });

  it('onSearchBlur_ releases shift and closes an empty open search', () => {
    const set = vi.fn();

    vi.spyOn(ServiceLocator, 'getInputManager').mockReturnValue({ keyboard: { keyStates: { set } } } as Any);
    const toggle = vi.spyOn(sm, 'toggleSearch').mockImplementation(() => undefined);

    vi.spyOn(sm, 'isSearchOpen', 'get').mockReturnValue(true);
    vi.spyOn(sm, 'getCurrentSearch').mockReturnValue('');
    p().onSearchBlur_();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith('Shift', false);
    vi.spyOn(sm, 'getCurrentSearch').mockReturnValue('x');
    p().onSearchBlur_();
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('onDocumentPointerDown_ collapses the phone list on outside taps only', () => {
    const collapse = vi.spyOn(p(), 'collapseResults_').mockImplementation(() => undefined);
    const outside = document.createElement('div');

    document.body.appendChild(outside);
    settingsManager.isMobileModeEnabled = false;
    p().onDocumentPointerDown_({ target: outside });
    expect(collapse).not.toHaveBeenCalled();
    settingsManager.isMobileModeEnabled = true;
    vi.spyOn(sm, 'isResultsOpen', 'get').mockReturnValue(false);
    p().onDocumentPointerDown_({ target: outside });
    expect(collapse).not.toHaveBeenCalled();
    vi.spyOn(sm, 'isResultsOpen', 'get').mockReturnValue(true);
    p().onDocumentPointerDown_({ target: document.getElementById('search-icon') });
    expect(collapse).not.toHaveBeenCalled();
    p().onDocumentPointerDown_({ target: outside });
    expect(collapse).toHaveBeenCalledTimes(1);
  });

  it('addSearchInputListeners_ wires input, focus, blur, pointerdown and icon click', () => {
    const doSearch = vi.spyOn(sm, 'doSearch').mockImplementation(() => undefined);
    const focus = vi.spyOn(p(), 'onSearchFocus_').mockImplementation(() => undefined);
    const blur = vi.spyOn(p(), 'onSearchBlur_').mockImplementation(() => undefined);
    const down = vi.spyOn(p(), 'onDocumentPointerDown_').mockImplementation(() => undefined);
    const toggle = vi.spyOn(sm, 'toggleSearch').mockImplementation(() => undefined);
    const input = document.getElementById('search') as HTMLInputElement;

    p().addSearchInputListeners_();
    input.value = 'zz';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('focus'));
    input.dispatchEvent(new Event('blur'));
    document.dispatchEvent(new Event('pointerdown'));
    document.getElementById('search-icon')!.click();
    expect(doSearch).toHaveBeenCalledWith('zz');
    expect(focus).toHaveBeenCalledTimes(1);
    expect(blur).toHaveBeenCalledTimes(1);
    expect(down).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});

describe('UiManager toast helpers (j2)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('toastIconSrc_ gives the exact icon for every type and the normal icon for an unknown type', () => {
    const f = (t: ToastMsgType) => UiManager['toastIconSrc_'](t);
    const expected: [ToastMsgType, string][] = [
      [ToastMsgType.standby, infoPng],
      [ToastMsgType.caution, warningPng],
      [ToastMsgType.serious, warningPng],
      [ToastMsgType.critical, cancelPng],
      [ToastMsgType.error, cancelPng],
      [ToastMsgType.normal, checkCirclePng],
    ];

    for (const [type, icon] of expected) {
      expect(f(type)).toBe(icon);
    }
    expect(f('unknown' as Any)).toBe(checkCirclePng);
    // The four imports must differ, or the per-type checks above prove nothing.
    expect(new Set([infoPng, warningPng, cancelPng, checkCirclePng]).size).toBe(4);
  });

  it('applyToastAccent_ sets the colour per type and plays ERROR only for an error toast', () => {
    const play = vi.fn();

    vi.spyOn(ServiceLocator, 'getSoundManager').mockReturnValue({ play } as Any);
    const el = document.createElement('div');
    const expected: [ToastMsgType, string, SoundNames][] = [
      [ToastMsgType.standby, '#2dccff', SoundNames.WARNING],
      [ToastMsgType.caution, '#fce83a', SoundNames.WARNING],
      [ToastMsgType.serious, '#ffb302', SoundNames.WARNING],
      [ToastMsgType.critical, '#ff3838', SoundNames.WARNING],
      [ToastMsgType.error, '#ff3838', SoundNames.ERROR],
      [ToastMsgType.normal, '#56f000', SoundNames.WARNING],
      ['unknown' as Any, '#56f000', SoundNames.WARNING],
    ];

    for (const [type, color, sound] of expected) {
      play.mockClear();
      UiManager['applyToastAccent_'](el, type);
      expect(el.style.getPropertyValue('--kt-toast-accent')).toBe(color);
      expect(play).toHaveBeenCalledTimes(1);
      expect(play).toHaveBeenCalledWith(sound);
    }
    expect(SoundNames.ERROR).not.toBe(SoundNames.WARNING);
  });

  it('fillToastContent_ sets icon and message when present and tolerates their absence', () => {
    const el = document.createElement('div');

    el.innerHTML = '<img class="kt-toast-icon"><span class="kt-toast-msg"></span>';
    UiManager['fillToastContent_'](el, 'x.png', 'hello');
    expect(el.querySelector('.kt-toast-msg')!.textContent).toBe('hello');
    expect(el.querySelector<HTMLImageElement>('.kt-toast-icon')!.getAttribute('src')).toBe('x.png');
    expect(() => UiManager['fillToastContent_'](document.createElement('div'), 'x', 'y')).not.toThrow();
  });
});
