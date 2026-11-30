import { GetSatType, MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { IBottomIconConfig, IHelpConfig, IKeyboardShortcut, ISideMenuConfig } from '@app/engine/plugins/core/plugin-capabilities';
import { html } from '@app/engine/utils/development/formatter';
import { getEl } from '@app/engine/utils/get-el';
import { t7e } from '@app/locales/keys';
import { CatalogSource, PayloadStatus, Satellite, SpaceObjectType } from '@ootk/src/main';
import waterfall2Png from '@public/img/icons/waterfall2.png';
import * as echarts from 'echarts';
import 'echarts-gl';
import { SelectSatManager } from '../select-sat-manager/select-sat-manager';
import './inc2alt.css';
import { escapeHtml } from '@app/engine/utils/escape-html';

// Constellation detection patterns
const CONSTELLATION_PATTERNS: { name: string; regex: RegExp }[] = [
  { name: 'Starlink', regex: /STARLINK/iu },
  { name: 'OneWeb', regex: /ONEWEB/iu },
  { name: 'Iridium', regex: /IRIDIUM/iu },
  { name: 'Orbcomm', regex: /ORBCOMM/iu },
  { name: 'Globalstar', regex: /GLOBALSTAR/iu },
  { name: 'Planet', regex: /FLOCK|DOVE|SKYSAT|PELICAN/iu },
  { name: 'Spire', regex: /LEMUR|SPIRE/iu },
];

/**
 * Detect constellation from satellite name
 */
const detectConstellation = (name: string): string => {
  for (const pattern of CONSTELLATION_PATTERNS) {
    if (pattern.regex.test(name)) {
      return pattern.name;
    }
  }

  return 'Other';
};

/** Extended data tuple: [inclination, altitude, period, name, id, raan, eccentricity, country] */
type Inc2AltDataItem = [number, number, number, string, number, number, number, string];

interface Inc2AltConstellationData {
  name: string;
  value: Inc2AltDataItem[];
}

/** Filter settings for the Inc2Alt scatter plot */
export interface Inc2AltFilters {
  activePayloads: boolean;
  inactivePayloads: boolean;
  rocketBodies: boolean;
  debris: boolean;
  celestrak: boolean;
  vimpel: boolean;
  minAltitude: number;
  maxAltitude: number;
  minInclination: number;
  maxInclination: number;
  maxPeriod: number;
}

export class Inc2AltPlots extends KeepTrackPlugin {
  readonly id = 'Inc2AltPlots';
  dependencies_: string[] = [SelectSatManager.name];
  private readonly selectSatManager_: SelectSatManager;

  constructor() {
    super();
    this.selectSatManager_ = PluginRegistry.getPlugin(SelectSatManager) as unknown as SelectSatManager;
  }

  // =========================================================================
  // Plugin-specific properties
  // =========================================================================

  protected readonly plotCanvasId_ = 'plot-analysis-chart-inc2alt';
  chart: echarts.ECharts | null = null;
  private resizeHandler_: (() => void) | null = null;

  protected currentFilters_: Inc2AltFilters = {
    activePayloads: true,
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

  // =========================================================================
  // Composition-based configuration methods
  // =========================================================================

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'inc2alt-plots-icon',
      label: t7e('plugins.Inc2AltPlots.bottomIconLabel'),
      image: waterfall2Png,
      menuMode: [MenuMode.ANALYSIS, MenuMode.ALL],
    };
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'inc2alt-plots-menu',
      title: t7e('plugins.Inc2AltPlots.title'),
      html: this.buildSideMenuHtml_(),
    };
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.Inc2AltPlots.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.Inc2AltPlots.help.overview'),
          image: {
            src: 'img/help/plot-analysis/inc2alt-menu.png',
            alt: t7e('plugins.Inc2AltPlots.help.imgAlt'),
            caption: t7e('plugins.Inc2AltPlots.help.imgCaption'),
          },
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.Inc2AltPlots.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.Inc2AltPlots.help.tip1'), t7e('plugins.Inc2AltPlots.help.tip2')],
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'I',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  private buildSideMenuHtml_(): string {
    const innerHtml = html`
      <div id="${this.plotCanvasId_}" class="plot-analysis-chart plot-analysis-menu-maximized"></div>
      <div id="inc2alt-empty-message" class="inc2alt-empty-message" hidden></div>
      <div id="inc2alt-stats">
        <div id="inc2alt-total-count">--</div>
        <div id="inc2alt-constellation-counts"></div>
      </div>
    `;

    // When a secondary menu exists (pro), generateSideMenuHtml_() in the base plugin
    // wraps sideMenuElementHtml in the standard side-menu template. Without a secondary
    // menu (OSS), the raw HTML is inserted directly, so we must include the wrapper.
    if ('getSecondaryMenuConfig' in this) {
      return innerHtml;
    }

    return html`
      <div id="inc2alt-plots-menu" class="side-menu-parent start-hidden plot-analysis-menu-normal">
        <div id="plot-analysis-content" class="side-menu">
          ${innerHtml}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // Event handlers
  // =========================================================================

  onBottomIconClick(): void {
    if (!this.isMenuButtonActive) {
      return;
    }

    this.refreshPlot_();
  }

  refreshPlot_(): void {
    if (!this.isMenuButtonActive) {
      return;
    }

    const chartDom = getEl(this.plotCanvasId_);

    if (!chartDom) {
      return;
    }

    const plotData = this.getPlotData();

    this.createPlot(plotData, chartDom);
    this.updateStatistics_(plotData);
  }

  /**
   * The base class calls this once whenever the open menu closes (icon, close button, or another
   * plugin opening). Reopening runs onBottomIconClick, which builds a fresh chart.
   */
  onBottomIconDeselect(): void {
    this.disposeChart_();
  }

  /** Disposes the chart instance and its window resize listener. */
  protected disposeChart_(): void {
    if (this.resizeHandler_) {
      window.removeEventListener('resize', this.resizeHandler_);
      this.resizeHandler_ = null;
    }
    if (this.chart) {
      echarts.dispose(this.chart);
      this.chart = null;
    }
  }

  protected updateStatistics_(data: Inc2AltConstellationData[]): void {
    const totalEl = getEl('inc2alt-total-count');
    const countsEl = getEl('inc2alt-constellation-counts');

    if (!totalEl || !countsEl) {
      return;
    }

    // Calculate total
    let total = 0;
    const counts: { name: string; count: number }[] = [];

    data.forEach((group) => {
      const count = group.value?.length || 0;

      total += count;
      if (count > 0) {
        counts.push({ name: group.name, count });
      }
    });

    // Sort by count descending
    counts.sort((a, b) => b.count - a.count);

    // Update total
    totalEl.textContent = `${Inc2AltPlots.totalLabel_(this.currentFilters_)}: ${total}`;
    this.updateEmptyMessage_(total === 0);

    // Update constellation breakdown using DOM API
    countsEl.textContent = '';
    counts.forEach((c) => {
      const span = document.createElement('span');
      const bold = document.createElement('b');

      bold.textContent = `${c.name}:`;
      span.appendChild(bold);
      span.appendChild(document.createTextNode(` ${c.count}`));
      countsEl.appendChild(span);
    });
  }

  /**
   * Footer label naming what the total counts: payloads, rocket bodies or debris when only one
   * type is ticked, "objects" when the set mixes types. No type ticked keeps the payload label
   * (the plot defaults to payloads).
   */
  static totalLabel_(filters: Inc2AltFilters): string {
    const hasPayloads = filters.activePayloads || filters.inactivePayloads;
    const typeCount = [hasPayloads, filters.rocketBodies, filters.debris].filter(Boolean).length;
    let key = 'totalLeoPayloads';

    if (typeCount > 1) {
      key = 'totalLeoObjects';
    } else if (filters.rocketBodies) {
      key = 'totalLeoRocketBodies';
    } else if (filters.debris) {
      key = 'totalLeoDebris';
    }

    return t7e(`plugins.Inc2AltPlots.labels.${key}` as Parameters<typeof t7e>[0]);
  }

  /** Shows the "nothing matched" message over the blank chart when the filtered set is empty. */
  protected updateEmptyMessage_(isEmpty: boolean): void {
    const messageEl = getEl('inc2alt-empty-message', true);

    if (!messageEl) {
      return;
    }
    messageEl.textContent = isEmpty ? t7e('plugins.Inc2AltPlots.labels.noMatches' as Parameters<typeof t7e>[0]) : '';
    messageEl.hidden = !isEmpty;
  }

  // Bridge for legacy event system
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  // =========================================================================
  // Lifecycle methods
  // =========================================================================

  createPlot(data: Inc2AltConstellationData[], chartDom: HTMLElement) {
    // Dont Load Anything if the Chart is Closed
    if (!this.isMenuButtonActive) {
      return;
    }

    this.initChart_(chartDom);

    /*
     * With no points echarts has no extent to scale from and stops drawing the axes. Pin them to
     * the filter ranges so the empty plot keeps its frame under the "nothing matched" message.
     */
    const isEmpty = data.every((group) => (group.value?.length ?? 0) === 0);
    const emptyBounds = isEmpty ? Inc2AltPlots.emptyAxisBounds_(this.currentFilters_) : null;

    // Setup Chart - use notMerge to ensure colors reset properly on reopen
    this.chart.setOption(
      {
        title: {
          text: t7e('plugins.Inc2AltPlots.chart.title'),
          textStyle: {
            fontSize: 16,
            color: '#fff',
          },
        },
        legend: {
          show: true,
          textStyle: {
            color: '#fff',
          },
        },
        tooltip: {
          formatter: (params) => Inc2AltPlots.formatTooltip_(params),
        },
        xAxis: {
          name: t7e('plugins.Inc2AltPlots.chart.xAxis'),
          type: 'value',
          position: 'bottom',
          ...emptyBounds?.xAxis,
        },
        yAxis: {
          name: t7e('plugins.Inc2AltPlots.chart.yAxis'),
          type: 'value',
          position: 'left',
          ...emptyBounds?.yAxis,
        },
        zAxis: {
          name: t7e('plugins.Inc2AltPlots.chart.zAxis'),
          type: 'value',
        },
        dataZoom: [
          {
            type: 'slider',
            show: true,
            xAxisIndex: [0],
            start: -180,
            end: 180,
          },
          {
            type: 'slider',
            show: true,
            yAxisIndex: [0],
            left: '93%',
            start: 0,
            end: 65,
          },
          {
            type: 'inside',
            xAxisIndex: [0],
            start: -180,
            end: 180,
          },
          {
            type: 'inside',
            yAxisIndex: [0],
            start: 0,
            end: 65,
          },
        ],
        visualMap: [
          {
            left: 'left',
            top: '10%',
            dimension: 2,
            min: 60,
            max: 250,
            itemWidth: 30,
            itemHeight: 500,
            calculable: true,
            precision: 0.05,
            text: ['Period (min)'],
            textGap: 30,
            textStyle: {
              color: '#fff',
            },
            inRange: {
              // symbolSize: [10, 70],
            },
            outOfRange: {
              // symbolSize: [10, 70],
              opacity: 0,
              symbol: 'none',
            },
            controller: {
              inRange: {
                color: ['#41577c'],
              },
              outOfRange: {
                color: ['#999'],
              },
            },
          },
        ],
        series: Inc2AltPlots.buildSeries_(data),
      },
      true
    );
  }

  private initChart_(chartDom: HTMLElement): void {
    // Delete any old charts and start fresh
    if (this.chart) {
      echarts.dispose(this.chart);
    }
    this.chart = echarts.init(chartDom);
    this.chart.on('click', (event) => {
      const eventData = event.data as { id?: number };

      if (eventData?.id) {
        this.selectSatManager_.selectSat(eventData.id);
      }
    });

    // Setup resize handler
    if (this.resizeHandler_) {
      window.removeEventListener('resize', this.resizeHandler_);
    }
    this.resizeHandler_ = () => this.chart?.resize();
    window.addEventListener('resize', this.resizeHandler_);
  }

  private static formatTooltip_(params: { data?: unknown; color?: unknown }): string {
    const d = params.data as {
      name: string;
      value: number[];
      constellation: string;
      country: string;
      raan: number;
      ecc: number;
    };

    if (!d?.value) {
      return '';
    }

    const color = params.color;

    return `
            <div style="text-align: left;">
              <div style="display: flex; align-items: center; margin-bottom: 5px;">
                <div style="width: 10px; height: 10px; background-color: ${color}; border-radius: 50%; margin-right: 5px;"></div>
                <span style="font-weight: bold;">${escapeHtml(d.name)}</span>
              </div>
              <div><b>${t7e('plugins.Inc2AltPlots.chart.constellation')}:</b> ${d.constellation === 'Other' ? t7e('plugins.Inc2AltPlots.chart.other') : d.constellation}</div>
              <div><b>${t7e('plugins.Inc2AltPlots.chart.country')}:</b> ${d.country ? escapeHtml(d.country) : t7e('plugins.Inc2AltPlots.chart.unknown')}</div>
              <div><b>${t7e('plugins.Inc2AltPlots.chart.altitude')}:</b> ${d.value[0].toFixed(0)} km</div>
              <div><b>${t7e('plugins.Inc2AltPlots.chart.inclination')}:</b> ${d.value[1].toFixed(2)}°</div>
              <div><b>${t7e('plugins.Inc2AltPlots.chart.period')}:</b> ${d.value[2].toFixed(1)} min</div>
              <div><b>RAAN:</b> ${d.raan?.toFixed(1) ?? 'N/A'}°</div>
              <div><b>${t7e('plugins.Inc2AltPlots.chart.eccentricity')}:</b> ${d.ecc?.toFixed(5) ?? 'N/A'}</div>
            </div>
          `;
  }

  private static buildSeries_(data: Inc2AltConstellationData[]) {
    return data.map((group) => ({
      type: 'scatter',
      name: group.name,
      data: group.value?.map((item) => ({
        name: item[3],
        id: item[4],
        value: [item[1], item[0], item[2]],
        raan: item[5],
        ecc: item[6],
        country: item[7],
        constellation: group.name,
      })),
      symbolSize: 12,
      itemStyle: {
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.8)',
      },
      emphasis: {
        itemStyle: {
          color: '#fff',
        },
      },
    }));
  }

  getPlotData(): Inc2AltConstellationData[] {
    // Group by constellation instead of country
    const constellations: Record<string, Inc2AltDataItem[]> = {
      Starlink: [],
      OneWeb: [],
      Iridium: [],
      Orbcomm: [],
      Globalstar: [],
      Planet: [],
      Spire: [],
      Other: [],
    };

    const catalogManager = ServiceLocator.getCatalogManager();
    const now = ServiceLocator.getTimeManager().simulationTimeObj;
    const filters = this.currentFilters_;
    const allowedTypes = Inc2AltPlots.buildAllowedTypes_(filters);

    catalogManager.objectCache.forEach((obj) => {
      if (!allowedTypes.has(obj.type)) {
        return;
      }

      if (Inc2AltPlots.isExcludedBeforePosition_(obj as Satellite, filters)) {
        return;
      }

      let sat = obj as Satellite;

      const satWithPos = catalogManager.getSat(sat.id, GetSatType.POSITION_ONLY);

      if (!satWithPos) {
        return;
      }

      sat = satWithPos;

      const alt = sat.lla(now)?.alt ?? 0;

      if (Inc2AltPlots.isAltitudeExcluded_(alt, filters)) {
        return;
      }

      const constellation = detectConstellation(sat.name);

      // [inclination, altitude, period, name, id, raan, eccentricity, country]
      constellations[constellation].push([sat.inclination, alt, sat.period, sat.name, sat.id, sat.rightAscension, sat.eccentricity, sat.country]);
    });

    // Return constellations with satellites, putting "Other" last
    return [
      { name: 'Starlink', value: constellations.Starlink },
      { name: 'OneWeb', value: constellations.OneWeb },
      { name: 'Iridium', value: constellations.Iridium },
      { name: 'Orbcomm', value: constellations.Orbcomm },
      { name: 'Globalstar', value: constellations.Globalstar },
      { name: 'Planet', value: constellations.Planet },
      { name: 'Spire', value: constellations.Spire },
      { name: t7e('plugins.Inc2AltPlots.chart.other'), value: constellations.Other },
    ];
  }

  /** Payload status, orbit range and catalog source filters that need no propagated position. */
  static isExcludedBeforePosition_(sat: Satellite, filters: Inc2AltFilters): boolean {
    return Inc2AltPlots.isPayloadStatusExcluded_(sat, filters) || Inc2AltPlots.isOrbitRangeExcluded_(sat, filters) || Inc2AltPlots.isSourceExcluded_(sat, filters);
  }

  /** For payloads, check active/inactive status. */
  static isPayloadStatusExcluded_(sat: Satellite, filters: Inc2AltFilters): boolean {
    if (sat.type !== SpaceObjectType.PAYLOAD) {
      return false;
    }

    const isActive = sat.status === PayloadStatus.OPERATIONAL;

    if (isActive && !filters.activePayloads) {
      return true;
    }

    return !isActive && !filters.inactivePayloads;
  }

  static isOrbitRangeExcluded_(sat: Satellite, filters: Inc2AltFilters): boolean {
    if (sat.period > filters.maxPeriod) {
      return true;
    }

    return sat.inclination < filters.minInclination || sat.inclination > filters.maxInclination;
  }

  /** Source filter. */
  static isSourceExcluded_(sat: Satellite, filters: Inc2AltFilters): boolean {
    if (sat.source === CatalogSource.VIMPEL && !filters.vimpel) {
      return true;
    }

    return sat.source !== CatalogSource.VIMPEL && !filters.celestrak;
  }

  static isAltitudeExcluded_(alt: number, filters: Inc2AltFilters): boolean {
    return alt < filters.minAltitude || alt > filters.maxAltitude;
  }

  /** Axis bounds for an empty plot: the filter ranges, widened when a range collapses to one value. */
  static emptyAxisBounds_(filters: Inc2AltFilters): { xAxis: { min: number; max: number }; yAxis: { min: number; max: number } } {
    const widen = (min: number, max: number, pad: number) => (max > min ? { min, max } : { min: Math.max(0, min - pad), max: max + pad });

    return {
      // Series values are [altitude, inclination, period]: x is altitude, y is inclination.
      xAxis: widen(filters.minAltitude, filters.maxAltitude, 10),
      yAxis: widen(filters.minInclination, Math.min(180, filters.maxInclination), 1),
    };
  }

  static buildAllowedTypes_(filters: Inc2AltFilters): Set<SpaceObjectType> {
    const types = new Set<SpaceObjectType>();

    if (filters.activePayloads || filters.inactivePayloads) {
      types.add(SpaceObjectType.PAYLOAD);
    }
    if (filters.rocketBodies) {
      types.add(SpaceObjectType.ROCKET_BODY);
    }
    if (filters.debris) {
      types.add(SpaceObjectType.DEBRIS);
    }

    return types;
  }
}
