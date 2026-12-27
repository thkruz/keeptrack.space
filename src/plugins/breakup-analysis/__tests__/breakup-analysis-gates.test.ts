/* eslint-disable dot-notation, @typescript-eslint/no-explicit-any */
import { SatSelection } from '@app/app/ui/sat-selection';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { BreakupAnalysis, localizeBreakupEvent } from '@app/plugins/breakup-analysis/breakup-analysis';
import { sortFragments } from '@app/plugins/breakup-analysis/breakup-analysis-core';
import { BREAKUP_EVENTS } from '@app/plugins/breakup-analysis/breakup-events';
import { buildGabbardOption } from '@app/plugins/breakup-analysis/breakup-gabbard-chart';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { loadCharts } from '@app/plugins/shared/chart-loader';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import i18next from 'i18next';
import { vi } from 'vitest';

beforeAll(() => loadCharts());

const sat = (over: Record<string, unknown> = {}) => ({
  name: 'DEB A',
  sccNum: '10',
  perigee: 800,
  apogee: 900,
  inclination: 98,
  eccentricity: 0.01,
  period: 100,
  getTypeString: () => 'Debris',
  ...over,
});

describe('sortFragments by every key', () => {
  const a = sat({ name: 'Alpha', sccNum: '5', perigee: 700, apogee: 950, inclination: 99, eccentricity: 0.02, period: 110, getTypeString: () => 'Payload' });
  const b = sat({ name: 'Beta', sccNum: '10', perigee: 600, apogee: 850, inclination: 97, eccentricity: 0.03, period: 90, getTypeString: () => 'Debris' });
  const order = (key: string, dir: 'asc' | 'desc' = 'asc') => sortFragments([a, b] as never, key as never, dir).map((s) => s.name);

  it.each([
    ['name', ['Alpha', 'Beta']],
    ['type', ['Beta', 'Alpha']],
    ['perigee', ['Beta', 'Alpha']],
    ['apogee', ['Beta', 'Alpha']],
    ['inclination', ['Beta', 'Alpha']],
    ['eccentricity', ['Alpha', 'Beta']],
    ['period', ['Beta', 'Alpha']],
    ['sccNum', ['Alpha', 'Beta']],
  ])('sorts ascending by %s', (key, expected) => {
    expect(order(key)).toEqual(expected);
  });

  it('reverses the order when descending', () => {
    expect(order('perigee', 'desc')).toEqual(['Alpha', 'Beta']);
  });

  it('puts unparsable SCC numbers last', () => {
    const bad = sat({ name: 'Bad', sccNum: 'ABC' });

    expect(sortFragments([bad, a] as never, 'sccNum', 'asc').map((s) => s.name)).toEqual(['Alpha', 'Bad']);
  });
});

describe('buildGabbardOption tooltip', () => {
  const labels = { apogee: 'Apogee', perigee: 'Perigee', periodAxis: 'Period', altitudeAxis: 'Altitude' };
  const fmt = () => (buildGabbardOption({ apogee: [], perigee: [] }, labels) as any).tooltip.formatter as (p: unknown) => string;

  it('formats the series name, period and altitude', () => {
    expect(fmt()({ seriesName: 'Apogee', value: [101.26, 905.4] })).toBe('Apogee<br/>Period: 101.3<br/>Altitude: 905');
  });

  it('falls back to zeros when the point has no value or series name', () => {
    expect(fmt()({})).toBe('<br/>Period: 0.0<br/>Altitude: 0');
  });
});

describe('localizeBreakupEvent', () => {
  const event = BREAKUP_EVENTS[0];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the English text and country for an English UI', () => {
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('en');

    const out = localizeBreakupEvent(event);

    expect(out.id).toBe(event.id);
    expect(out.country).toBe(event.country);
    expect(out.name).toBeTruthy();
  });

  it('translates the country name for a non-English UI', () => {
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('de');

    const out = localizeBreakupEvent(event);

    expect(out.country).toBe(new Intl.DisplayNames(['de'], { type: 'region' }).of(event.countryCode));
  });

  it('keeps the English country when Intl.DisplayNames throws', () => {
    vi.spyOn(i18next, 'language', 'get').mockReturnValue('de');
    vi.spyOn(Intl, 'DisplayNames').mockImplementation(function () {
      throw new Error('unsupported');
    });

    expect(localizeBreakupEvent(event).country).toBe(event.country);
  });

  it('defaults to English when no language is set', () => {
    vi.spyOn(i18next, 'language', 'get').mockReturnValue(undefined as never);

    expect(localizeBreakupEvent(event).country).toBe(event.country);
  });
});

describe('BreakupAnalysis action gates', () => {
  let plugin: BreakupAnalysis;
  const p = () => plugin as any;
  const event = BREAKUP_EVENTS[0];

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new BreakupAnalysis();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.getElementById('gate-gabbard-fixture')?.remove();
  });

  describe('jumpToBreakupDate_', () => {
    it('jumps the clock to midnight UTC of the breakup date', () => {
      const change = vi.spyOn(ServiceLocator.getTimeManager(), 'changeSimulationTime').mockImplementation(() => undefined);

      p().selectedEventId_ = event.id;
      p().jumpToBreakupDate_();

      expect(change).toHaveBeenCalledWith(new Date(`${event.breakupDate}T00:00:00Z`).getTime());
    });

    it('does nothing for an unknown event', () => {
      const change = vi.spyOn(ServiceLocator.getTimeManager(), 'changeSimulationTime').mockImplementation(() => undefined);

      p().selectedEventId_ = 'nope';
      p().jumpToBreakupDate_();

      expect(change).not.toHaveBeenCalled();
    });

    it('does nothing when the date does not parse', () => {
      const change = vi.spyOn(ServiceLocator.getTimeManager(), 'changeSimulationTime').mockImplementation(() => undefined);
      const original = event.breakupDate;

      (event as any).breakupDate = 'garbage';
      try {
        p().selectedEventId_ = event.id;
        p().jumpToBreakupDate_();
      } finally {
        (event as any).breakupDate = original;
      }

      expect(change).not.toHaveBeenCalled();
    });
  });

  describe('selectParent_', () => {
    it('selects the parent when it is in the catalog', () => {
      const select = vi.spyOn(SatSelection.prototype, 'select').mockImplementation(() => undefined as never);
      const lookup = vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Id').mockReturnValue(42);

      p().selectedEventId_ = event.id;
      p().selectParent_();

      expect(lookup).toHaveBeenCalledWith(event.parentNoradId.toString());
      expect(select).toHaveBeenCalledWith(42);
    });

    it('toasts a caution when the parent is missing', () => {
      const select = vi.spyOn(SatSelection.prototype, 'select').mockImplementation(() => undefined as never);
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined as never);

      vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Id').mockReturnValue(null);
      p().selectedEventId_ = event.id;
      p().selectParent_();

      expect(select).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith(expect.any(String), ToastMsgType.caution);
    });

    it('does nothing for an unknown event', () => {
      const lookup = vi.spyOn(ServiceLocator.getCatalogManager(), 'sccNum2Id');

      p().selectedEventId_ = null;
      p().selectParent_();

      expect(lookup).not.toHaveBeenCalled();
    });
  });

  describe('updateShowAllButton_', () => {
    const btn = () => getEl('breakup-analysis-showall-btn', true) as HTMLElement | null;
    const label = () => btn()!.querySelector('.kt-action-label')!;

    const ensureButton = () => {
      if (!btn()) {
        document.body.insertAdjacentHTML('beforeend', '<div id="breakup-analysis-showall-btn"><span class="kt-action-label"></span></div>');
      }
    };

    it('hides the button while the list fits the default cap', () => {
      ensureButton();
      btn()!.style.display = 'flex';
      p().debrisResults_ = [sat()];

      p().updateShowAllButton_();

      expect(btn()!.style.display).toBe('none');
    });

    it('shows a Show All label when the list overflows', () => {
      ensureButton();
      p().debrisResults_ = Array.from({ length: 500 }, (_, i) => sat({ sccNum: String(i) }));
      p().showAllFragments_ = false;
      p().updateShowAllButton_();
      const collapsedText = label().textContent;

      expect(btn()!.style.display).toBe('flex');

      p().showAllFragments_ = true;
      p().updateShowAllButton_();

      expect(label().textContent).not.toBe(collapsedText);
    });

    it('leaves the DOM alone when the button label is missing', () => {
      btn()?.remove();
      p().debrisResults_ = Array.from({ length: 500 }, (_, i) => sat({ sccNum: String(i) }));

      p().updateShowAllButton_();

      expect(btn()).toBeNull();
    });
  });

  describe('renderGabbard_', () => {
    const ensure = () => {
      if (!getEl('breakup-analysis-gabbard-section', true)) {
        document.body.insertAdjacentHTML(
          'beforeend',
          '<div id="gate-gabbard-fixture"><div id="breakup-analysis-gabbard-section"><div id="breakup-analysis-gabbard"></div></div></div>'
        );
      }

      return getEl('breakup-analysis-gabbard-section', true) as HTMLElement;
    };

    it('hides the section when there is nothing to plot', () => {
      const section = ensure();

      section.style.display = 'block';
      p().debrisResults_ = [];
      p().renderGabbard_();

      expect(section.style.display).toBe('none');
    });

    it('shows the section and draws the chart on the next frame', () => {
      const section = ensure();
      const setOption = vi.fn();
      const resize = vi.fn();
      const build = vi.spyOn(p(), 'buildGabbardOption_').mockReturnValue({ series: [] } as never);

      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);

        return 0;
      });
      p().gabbardChart_ = { setOption, resize };
      p().selectedEventId_ = event.id;
      p().debrisResults_ = [sat({ apogee: 900, perigee: 800, period: 100 })];

      p().renderGabbard_();

      expect(section.style.display).toBe('block');
      expect(build).toHaveBeenCalledTimes(1);
      expect(setOption).toHaveBeenCalledWith({ series: [] }, true);
      expect(resize).toHaveBeenCalled();
    });

    it('skips the draw when the selection was cleared before the frame fired', () => {
      ensure();
      const setOption = vi.fn();

      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        cb(0);

        return 0;
      });
      p().gabbardChart_ = { setOption, resize: vi.fn() };
      p().selectedEventId_ = null;
      p().debrisResults_ = [sat()];

      p().renderGabbard_();

      expect(setOption).not.toHaveBeenCalled();
    });

    it('a destroy before the frame fires cancels the deferred draw', () => {
      ensure();
      let pending: FrameRequestCallback | null = null;
      const cancel = vi.fn(() => {
        pending = null;
      });

      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        pending = cb;

        return 7;
      });
      vi.stubGlobal('cancelAnimationFrame', cancel);
      vi.spyOn(p(), 'buildGabbardOption_').mockReturnValue({ series: [] } as never);
      p().selectedEventId_ = event.id;
      p().debrisResults_ = [sat({ apogee: 900, perigee: 800, period: 100 })];

      p().renderGabbard_();
      expect(pending).not.toBeNull();
      p().scope_.dispose();

      expect(cancel).toHaveBeenCalledWith(7);
      expect(pending).toBeNull();
      expect(p().gabbardChart_).toBeNull();
    });

    it('builds a localized option from the data', () => {
      const option = p().buildGabbardOption_({ apogee: [[100, 900]], perigee: [[100, 800]] });

      expect(option.series).toHaveLength(2);
      expect(option.series[0].data).toEqual([[100, 900]]);
    });
  });
});
