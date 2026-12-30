/* eslint-disable dot-notation */

import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { Inc2AltPlots } from '@app/plugins/plot-analysis/inc2alt';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { mockSelection } from '@test/environment/selection-requests';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { standardPluginMenuButtonTests, standardPluginSuite, websiteInit } from '@test/generic-tests';
import * as echarts from 'echarts';
import { vi } from 'vitest';
import { loadCharts } from '../../shared/chart-loader';

beforeAll(() => loadCharts());

describe('Inc2AltPlots_class', () => {
  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  standardPluginSuite(Inc2AltPlots, 'Inc2AltPlots');
  standardPluginMenuButtonTests(Inc2AltPlots, 'Inc2AltPlots');

  describe('Configuration methods', () => {
    it('should return correct bottom icon config', () => {
      const plugin = new Inc2AltPlots();
      const config = plugin.getBottomIconConfig();

      expect(config.elementName).toBe('inc2alt-plots-icon');
      expect(config.image).toBeDefined();
      expect(config.menuMode).toBeDefined();
    });

    it('should return correct side menu config', () => {
      const plugin = new Inc2AltPlots();
      const config = plugin.getSideMenuConfig();

      expect(config.elementName).toBe('inc2alt-plots-menu');
    });

    it('should return correct help config', () => {
      const plugin = new Inc2AltPlots();
      const helpConfig = plugin.getHelpConfig();

      expect(helpConfig.title).toBeDefined();
      expect(helpConfig.sections!.length).toBeGreaterThan(0);
    });

    it('should return keyboard shortcuts with I key', () => {
      const plugin = new Inc2AltPlots();
      const shortcuts = plugin.getKeyboardShortcuts();

      expect(shortcuts).toHaveLength(1);
      expect(shortcuts[0].key).toBe('I');
      expect(shortcuts[0].callback).toBeInstanceOf(Function);
    });

    it('should build side menu HTML', () => {
      const plugin = new Inc2AltPlots();
      const html = plugin['buildSideMenuHtml_']();

      expect(html).toContain('inc2alt-plots-menu');
      expect(html).toContain('plot-analysis-chart-inc2alt');
      expect(html).toContain('inc2alt-stats');
    });
  });

  describe('onBottomIconClick', () => {
    it('should not create plot when menu is inactive', () => {
      const plugin = new Inc2AltPlots();

      websiteInit(plugin);
      plugin['isMenuButtonActive'] = false;

      expect(() => plugin.onBottomIconClick()).not.toThrow();
    });

    it('should call bottomIconCallback bridge', () => {
      const plugin = new Inc2AltPlots();

      websiteInit(plugin);

      const spy = vi.spyOn(plugin, 'onBottomIconClick');

      plugin.bottomIconCallback();

      expect(spy).toHaveBeenCalled();
    });
  });

  describe('getPlotData', () => {
    it('should return constellation-grouped data', () => {
      const plugin = new Inc2AltPlots();
      const data = plugin.getPlotData();

      expect(data).toBeDefined();
      expect(Array.isArray(data)).toBe(true);
      expect(data.length).toBe(8);
      expect(data[0].name).toBe('Starlink');
      expect(data[data.length - 1].name).toBe('Other');
    });

    it('should have all expected constellation names', () => {
      const plugin = new Inc2AltPlots();
      const data = plugin.getPlotData();
      const names = data.map((d) => d.name);

      expect(names).toEqual(['Starlink', 'OneWeb', 'Iridium', 'Orbcomm', 'Globalstar', 'Planet', 'Spire', 'Other']);
    });
  });

  describe('onBottomIconDeselect', () => {
    it('should handle deselect when chart is null', () => {
      const plugin = new Inc2AltPlots();

      websiteInit(plugin);

      expect(plugin.chart).toBeNull();
      expect(() => plugin.onBottomIconDeselect()).not.toThrow();
      expect(plugin.chart).toBeNull();
    });
  });

  describe('Chart disposal on close', () => {
    it('disposes the chart once when hideSideMenus closes the open menu', () => {
      const plugin = new Inc2AltPlots();

      websiteInit(plugin);
      const disposeSpy = vi.spyOn(plugin as unknown as { disposeChart_: () => void }, 'disposeChart_');

      plugin['isMenuButtonActive'] = true;
      EventBus.getInstance().emit(EventBusEvent.hideSideMenus);
      EventBus.getInstance().emit(EventBusEvent.hideSideMenus);

      expect(plugin['isMenuButtonActive']).toBe(false);
      expect(disposeSpy).toHaveBeenCalledTimes(1);
    });

    it('leaves the chart alone when hideSideMenus fires while the menu is closed', () => {
      const plugin = new Inc2AltPlots();

      websiteInit(plugin);
      const disposeSpy = vi.spyOn(plugin as unknown as { disposeChart_: () => void }, 'disposeChart_');

      plugin['isMenuButtonActive'] = false;
      EventBus.getInstance().emit(EventBusEvent.hideSideMenus);

      expect(disposeSpy).not.toHaveBeenCalled();
    });

    it('drops the chart reference and the resize listener', () => {
      const plugin = new Inc2AltPlots();
      const removeSpy = vi.spyOn(window, 'removeEventListener');
      const handler = () => undefined;

      plugin['resizeHandler_'] = handler;
      plugin.onBottomIconDeselect();

      expect(removeSpy).toHaveBeenCalledWith('resize', handler);
      expect(plugin['resizeHandler_']).toBeNull();
      expect(plugin.chart).toBeNull();
    });
  });

  describe('Total label', () => {
    const base = {
      activePayloads: false,
      inactivePayloads: false,
      rocketBodies: false,
      debris: false,
      celestrak: true,
      vimpel: false,
      minAltitude: 70,
      maxAltitude: 3000,
      minInclination: 0,
      maxInclination: 180,
      maxPeriod: 250,
    };
    const key = (k: string) => t7e(`plugins.Inc2AltPlots.labels.${k}` as Parameters<typeof t7e>[0]);

    it('names payloads when only payloads (or nothing) are included', () => {
      expect(Inc2AltPlots.totalLabel_({ ...base, activePayloads: true })).toBe(key('totalLeoPayloads'));
      expect(Inc2AltPlots.totalLabel_({ ...base, activePayloads: true, inactivePayloads: true })).toBe(key('totalLeoPayloads'));
      expect(Inc2AltPlots.totalLabel_(base)).toBe(key('totalLeoPayloads'));
    });

    it('names the single non-payload type', () => {
      expect(Inc2AltPlots.totalLabel_({ ...base, rocketBodies: true })).toBe(key('totalLeoRocketBodies'));
      expect(Inc2AltPlots.totalLabel_({ ...base, debris: true })).toBe(key('totalLeoDebris'));
    });

    it('says objects when the set mixes types', () => {
      expect(Inc2AltPlots.totalLabel_({ ...base, activePayloads: true, rocketBodies: true })).toBe(key('totalLeoObjects'));
      expect(Inc2AltPlots.totalLabel_({ ...base, rocketBodies: true, debris: true })).toBe(key('totalLeoObjects'));
    });

    it('writes the label into the footer', () => {
      const plugin = new Inc2AltPlots();

      document.body.insertAdjacentHTML('beforeend', plugin['buildSideMenuHtml_']());
      plugin['currentFilters_'] = { ...base, activePayloads: true, rocketBodies: true };
      plugin['updateStatistics_']([{ name: 'Other', value: [[98, 500, 95, 'A', 1, 0, 0, 'US']] }]);

      expect(document.getElementById('inc2alt-total-count')?.textContent).toBe(`${key('totalLeoObjects')}: 1`);
    });
  });

  describe('Empty result', () => {
    it('shows the no-match message only when nothing is plotted', () => {
      const plugin = new Inc2AltPlots();

      document.body.insertAdjacentHTML('beforeend', plugin['buildSideMenuHtml_']());
      const message = document.getElementById('inc2alt-empty-message')!;

      expect(message.hidden).toBe(true);

      plugin['updateStatistics_']([{ name: 'Other', value: [] }]);
      expect(message.hidden).toBe(false);
      expect(message.textContent).toBe(t7e('plugins.Inc2AltPlots.labels.noMatches' as Parameters<typeof t7e>[0]));

      plugin['updateStatistics_']([{ name: 'Other', value: [[98, 500, 95, 'A', 1, 0, 0, 'US']] }]);
      expect(message.hidden).toBe(true);
    });

    it('pins empty-plot axes to the filter ranges (altitude on x, inclination on y)', () => {
      const bounds = Inc2AltPlots.emptyAxisBounds_({
        activePayloads: true,
        inactivePayloads: false,
        rocketBodies: false,
        debris: false,
        celestrak: true,
        vimpel: false,
        minAltitude: 500,
        maxAltitude: 900,
        minInclination: 40,
        maxInclination: 60,
        maxPeriod: 250,
      });

      expect(bounds.xAxis).toEqual({ min: 500, max: 900 });
      expect(bounds.yAxis).toEqual({ min: 40, max: 60 });
    });

    it('widens a range that collapsed to one value', () => {
      const bounds = Inc2AltPlots.emptyAxisBounds_({
        activePayloads: true,
        inactivePayloads: false,
        rocketBodies: false,
        debris: false,
        celestrak: true,
        vimpel: false,
        minAltitude: 0,
        maxAltitude: 0,
        minInclination: 99,
        maxInclination: 99,
        maxPeriod: 250,
      });

      expect(bounds.xAxis).toEqual({ min: 0, max: 10 });
      expect(bounds.yAxis).toEqual({ min: 98, max: 100 });
    });
  });

  describe('createPlot', () => {
    type Row = [number, number, number, string, number, number, number, string];
    const row: Row = [53.05, 550.4, 95.6, 'STARLINK-1', 44713, 120.55, 0.00012, 'US'];
    const groups = [
      { name: 'Starlink', value: [row] },
      { name: 'Other', value: [] },
    ];

    const makePlugin = (active = true) => {
      const plugin = new Inc2AltPlots();
      const selectSat = vi.fn();

      mockSelection({ selectSat });
      plugin['isMenuButtonActive'] = active;

      return { plugin, selectSat };
    };

    const lastOption = (plugin: Inc2AltPlots) => (plugin.chart!.setOption as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0];

    it('does nothing when the menu is closed', () => {
      const { plugin } = makePlugin(false);
      const initSpy = vi.mocked(echarts.init);

      initSpy.mockClear();
      plugin.createPlot(groups as never, document.createElement('div'));

      expect(initSpy).not.toHaveBeenCalled();
      expect(plugin.chart).toBeNull();
    });

    it('creates a chart, replaces the option and wires resize', () => {
      const { plugin } = makePlugin();
      const dom = document.createElement('div');

      plugin.createPlot(groups as never, dom);

      expect(echarts.init).toHaveBeenCalledWith(dom);
      const chart = plugin.chart as unknown as { setOption: ReturnType<typeof vi.fn>; resize: ReturnType<typeof vi.fn> };

      expect(chart.setOption.mock.calls.at(-1)![1]).toBe(true);

      window.dispatchEvent(new Event('resize'));
      expect(chart.resize).toHaveBeenCalled();
    });

    it('disposes the old chart and replaces the resize handler', () => {
      const { plugin } = makePlugin();
      const removeSpy = vi.spyOn(window, 'removeEventListener');

      plugin.createPlot(groups as never, document.createElement('div'));
      const firstChart = plugin.chart;
      const firstHandler = plugin['resizeHandler_'];

      plugin.createPlot(groups as never, document.createElement('div'));

      expect(echarts.dispose).toHaveBeenCalledWith(firstChart);
      expect(removeSpy).toHaveBeenCalledWith('resize', firstHandler);
      expect(plugin['resizeHandler_']).not.toBe(firstHandler);
    });

    it('selects the clicked satellite only when the datum has an id', () => {
      const { plugin, selectSat } = makePlugin();

      plugin.createPlot(groups as never, document.createElement('div'));
      const onMock = (plugin.chart!.on as ReturnType<typeof vi.fn>).mock;
      const [eventName, handler] = onMock.calls.at(-1)!;

      expect(eventName).toBe('click');
      handler({ data: { id: 44713 } });
      expect(selectSat).toHaveBeenCalledWith(44713);

      selectSat.mockClear();
      handler({ data: {} });
      handler({ data: undefined });
      expect(selectSat).not.toHaveBeenCalled();
    });

    it('maps each group to a scatter series with reordered values', () => {
      const { plugin } = makePlugin();

      plugin.createPlot(groups as never, document.createElement('div'));
      const { series } = lastOption(plugin);

      expect(series).toHaveLength(2);
      expect(series[0].type).toBe('scatter');
      expect(series[0].progressive).toBe(0);
      expect(series[0].name).toBe('Starlink');
      expect(series[0].data).toEqual([{ name: 'STARLINK-1', id: 44713, value: [550.4, 53.05, 95.6], raan: 120.55, ecc: 0.00012, country: 'US', constellation: 'Starlink' }]);
      expect(series[1].data).toEqual([]);
    });

    it('does not pin axis bounds when there are points', () => {
      const { plugin } = makePlugin();

      plugin.createPlot(groups as never, document.createElement('div'));
      const option = lastOption(plugin);

      expect(option.xAxis.min).toBeUndefined();
      expect(option.yAxis.max).toBeUndefined();
    });

    it('pins axis bounds to the filter ranges when every group is empty', () => {
      const { plugin } = makePlugin();

      plugin.createPlot([{ name: 'Starlink', value: [] }, { name: 'Other' }] as never, document.createElement('div'));
      const option = lastOption(plugin);
      const expected = Inc2AltPlots.emptyAxisBounds_(plugin['currentFilters_']);

      expect(option.xAxis.min).toBe(expected.xAxis.min);
      expect(option.xAxis.max).toBe(expected.xAxis.max);
      expect(option.yAxis.min).toBe(expected.yAxis.min);
      expect(option.yAxis.max).toBe(expected.yAxis.max);
    });

    describe('tooltip formatter', () => {
      const getFormatter = () => {
        const { plugin } = makePlugin();

        plugin.createPlot(groups as never, document.createElement('div'));

        return lastOption(plugin).tooltip.formatter as (p: unknown) => string;
      };
      const datum = {
        name: 'STARLINK-1',
        value: [550.4, 53.05, 95.6],
        constellation: 'Starlink',
        country: 'US',
        raan: 120.55,
        ecc: 0.00012,
      };

      it('returns an empty string without a value', () => {
        const formatter = getFormatter();

        expect(formatter({ data: undefined, color: '#fff' })).toBe('');
        expect(formatter({ data: { name: 'x' }, color: '#fff' })).toBe('');
      });

      it('renders all fields with their precision', () => {
        const out = getFormatter()({ data: datum, color: '#123456' });

        expect(out).toContain('#123456');
        expect(out).toContain('STARLINK-1');
        expect(out).toContain('Starlink');
        expect(out).toContain('US');
        expect(out).toContain('550 km');
        expect(out).toContain('53.05');
        expect(out).toContain('95.6 min');
        expect(out).toContain('120.5');
        expect(out).toContain('0.00012');
      });

      it('falls back for Other, missing country, RAAN and eccentricity, and escapes names', () => {
        const out = getFormatter()({
          data: { ...datum, name: '<i>x</i>', constellation: 'Other', country: '', raan: undefined, ecc: undefined },
          color: '#000',
        });

        expect(out).not.toContain('<i>x</i>');
        expect(out).not.toContain('>Other<');
        expect(out).toContain('N/A');
        expect(out.match(/N\/A/gu)).toHaveLength(2);
        expect(out).not.toContain('>US<');
      });
    });
  });
});
