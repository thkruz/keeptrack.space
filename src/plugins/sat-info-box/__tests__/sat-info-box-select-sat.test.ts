/* eslint-disable @typescript-eslint/no-explicit-any */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SatInfoBox selectSat_ and search box offset', () => {
  let plugin: SatInfoBox;
  const p = () => plugin as any;
  const obj = (over: Record<string, unknown> = {}) => ({ isSensor: () => false, isSatellite: () => true, ...over });

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    document.body.innerHTML = '<div id="search-results"></div><div id="sat-infobox"></div>';
    plugin = new SatInfoBox();
    p().isHtmlReady_ = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('style');
  });

  it('does nothing without an object', () => {
    const show = vi.spyOn(plugin, 'show').mockImplementation(() => undefined);

    p().selectSat_(plugin, undefined);

    expect(show).not.toHaveBeenCalled();
  });

  it('does nothing for a sensor', () => {
    const show = vi.spyOn(plugin, 'show').mockImplementation(() => undefined);

    p().selectSat_(plugin, obj({ isSensor: () => true }));

    expect(show).not.toHaveBeenCalled();
  });

  it('shows the box and fills the satellite section for a satellite', () => {
    const show = vi.spyOn(plugin, 'show').mockImplementation(() => undefined);
    const sat = vi.spyOn(p(), 'setSatInfoBoxSatellite_').mockImplementation(() => undefined);
    const missile = vi.spyOn(p(), 'setSatInfoBoxMissile_').mockImplementation(() => undefined);

    p().selectSat_(plugin, obj());

    expect(show).toHaveBeenCalledTimes(1);
    expect(sat).toHaveBeenCalledTimes(1);
    expect(missile).not.toHaveBeenCalled();
  });

  it('fills the missile section for a non-satellite', () => {
    vi.spyOn(plugin, 'show').mockImplementation(() => undefined);
    const sat = vi.spyOn(p(), 'setSatInfoBoxSatellite_').mockImplementation(() => undefined);
    const missile = vi.spyOn(p(), 'setSatInfoBoxMissile_').mockImplementation(() => undefined);

    p().selectSat_(plugin, obj({ isSatellite: () => false }));

    expect(missile).toHaveBeenCalledTimes(1);
    expect(sat).not.toHaveBeenCalled();
  });

  it('retries after 500 ms while the HTML is not ready', () => {
    vi.useFakeTimers();
    p().isHtmlReady_ = false;
    const show = vi.spyOn(plugin, 'show').mockImplementation(() => undefined);
    vi.spyOn(p(), 'setSatInfoBoxSatellite_').mockImplementation(() => undefined);

    p().selectSat_(plugin, obj());
    expect(show).not.toHaveBeenCalled();

    p().isHtmlReady_ = true;
    vi.advanceTimersByTime(500);

    expect(show).toHaveBeenCalledTimes(1);
  });

  it('warns and gives up once the retry limit is reached', () => {
    vi.useFakeTimers();
    p().isHtmlReady_ = false;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const show = vi.spyOn(plugin, 'show').mockImplementation(() => undefined);

    p().selectSat_(plugin, obj(), (SatInfoBox as any).MAX_HTML_READY_RETRIES_);
    vi.advanceTimersByTime(1000);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
  });

  describe('syncSearchBoxBottom_', () => {
    const bottom = () => (document.getElementById('search-results') as HTMLElement).style.getPropertyValue('--search-box-bottom');

    it('uses the info box height plus the bottom menu top while results are open', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = true;
      vi.spyOn(document.getElementById('sat-infobox')!, 'getBoundingClientRect').mockReturnValue({ height: 120 } as DOMRect);
      document.documentElement.style.setProperty('--bottom-menu-top', '30');

      (SatInfoBox as any).syncSearchBoxBottom_();

      expect(bottom()).toBe('150px');
    });

    it('uses the observed height without reading layout once the observer has reported', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = true;
      const rect = vi.spyOn(document.getElementById('sat-infobox')!, 'getBoundingClientRect');

      (SatInfoBox as any).observedBoxHeight_ = 200;
      try {
        (SatInfoBox as any).syncSearchBoxBottom_();
        expect(rect).not.toHaveBeenCalled();
        expect(bottom()).toBe('200px');
      } finally {
        (SatInfoBox as any).observedBoxHeight_ = null;
      }
    });

    it('uses only the bottom menu top while results are closed', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = false;
      document.documentElement.style.setProperty('--bottom-menu-top', '30');

      (SatInfoBox as any).syncSearchBoxBottom_();

      expect(bottom()).toBe('30px');
    });

    it('treats a missing bottom menu value as zero', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = false;

      (SatInfoBox as any).syncSearchBoxBottom_();

      expect(bottom()).toBe('0px');
    });
  });

  describe('observeBoxHeight_', () => {
    type Cb = (entries: unknown[]) => void;
    let cb: Cb | null;
    let disconnect: ReturnType<typeof vi.fn>;
    const bottom = () => (document.getElementById('search-results') as HTMLElement).style.getPropertyValue('--search-box-bottom');

    beforeEach(() => {
      cb = null;
      disconnect = vi.fn();
      (SatInfoBox as any).observedBoxHeight_ = null;
      (SatInfoBox as any).boxResizeObserver_ = null;
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(c: Cb) {
            cb = c;
          }
          observe = vi.fn();
          disconnect = disconnect;
        }
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      (SatInfoBox as any).observedBoxHeight_ = null;
      (SatInfoBox as any).boxResizeObserver_ = null;
    });

    it('falls back to a layout read before the observer reports', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = true;
      vi.spyOn(document.getElementById('sat-infobox')!, 'getBoundingClientRect').mockReturnValue({ height: 90 } as DOMRect);

      (SatInfoBox as any).observeBoxHeight_();
      (SatInfoBox as any).syncSearchBoxBottom_();

      expect(bottom()).toBe('90px');
    });

    it('stores the reported border box height and re-syncs', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = true;
      (SatInfoBox as any).observeBoxHeight_();

      cb!([{ borderBoxSize: [{ blockSize: 240 }], contentRect: { height: 1 } }]);

      expect((SatInfoBox as any).observedBoxHeight_).toBe(240);
      expect(bottom()).toBe('240px');
    });

    it('uses the full border box height (not the content rect) when no border box size is given, and the last entry', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = true;
      (SatInfoBox as any).observeBoxHeight_();

      const target = (h: number) => ({ getBoundingClientRect: () => ({ height: h }) });

      cb!([
        { contentRect: { height: 10 }, target: target(20) },
        { contentRect: { height: 75 }, target: target(123) },
      ]);

      expect(bottom()).toBe('123px');
    });

    it('keeps the search box offset at zero when a 0-height report follows deselection', () => {
      ServiceLocator.getUiManager().searchManager.isResultsOpen = true;
      document.documentElement.style.setProperty('--bottom-menu-top', '30');
      (SatInfoBox as any).observeBoxHeight_();
      // What the selectionCleared handler does to the offset.
      SatInfoBox.setSearchBoxBottom('0px');
      expect(bottom()).toBe('0px');

      cb!([{ borderBoxSize: [{ blockSize: 0 }], contentRect: { height: 0 }, target: {} }]);

      expect(bottom()).toBe('0px');
    });

    it('disconnects the previous observer when called again', () => {
      (SatInfoBox as any).observeBoxHeight_();
      (SatInfoBox as any).observeBoxHeight_();

      expect(disconnect).toHaveBeenCalledTimes(1);
    });

    it('does nothing without ResizeObserver', () => {
      vi.stubGlobal('ResizeObserver', undefined);

      (SatInfoBox as any).observeBoxHeight_();

      expect((SatInfoBox as any).boxResizeObserver_).toBeNull();
    });

    it('does nothing when the box is missing', () => {
      document.getElementById('sat-infobox')!.remove();

      (SatInfoBox as any).observeBoxHeight_();

      expect(cb).toBeNull();
    });
  });
});
