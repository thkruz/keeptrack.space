import { getCountryMapList } from '@app/app/data/catalogs/countries';
import { MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { IBottomIconConfig, IDragOptions, IHelpConfig, IKeyboardShortcut, ISideMenuConfig } from '@app/engine/plugins/core/plugin-capabilities';
import { html } from '@app/engine/utils/development/formatter';
import { getEl } from '@app/engine/utils/get-el';
import { t7e } from '@app/locales/keys';
import { BaseObject, CatalogSource, PayloadStatus, Satellite, SpaceObjectType } from '@ootk/src/main';
import barChart4BarsPng from '@public/img/icons/bar-chart-4-bars.png';
import * as echarts from 'echarts';
import 'echarts-gl';
import { SelectSatManager } from '../select-sat-manager/select-sat-manager';
import { PlotWatermark } from './plot-download';
import './inc2lon.css';
import { escapeHtml } from '@app/engine/utils/escape-html';

type T7eKey = Parameters<typeof t7e>[0];

/** Data tuple: [inclination, longitude, period, name, id] */
type Inc2LonDataItem = [number, number, number, string, number];

interface Inc2LonCountryData {
  name: string;
  value: Inc2LonDataItem[];
}

/** Filter settings for the inclination vs longitude scatter plot */
export interface Inc2LonFilters {
  activePayloads: boolean;
  inactivePayloads: boolean;
  rocketBodies: boolean;
  debris: boolean;
  celestrak: boolean;
  vimpel: boolean;
  minInclination: number;
  maxInclination: number;
  maxEccentricity: number;
  minPeriod: number;
  maxPeriod: number;
}

export class Inc2LonPlots extends KeepTrackPlugin {
  readonly id = 'Inc2LonPlots';
  dependencies_: string[] = [SelectSatManager.name];
  isRenderPausedOnOpen = true;

  private readonly selectSatManager_: SelectSatManager;
  private readonly plotCanvasId_ = 'plot-analysis-chart-inc2lon';
  chart: echarts.ECharts | null = null;
  private resizeHandler_: (() => void) | null = null;

  protected currentFilters_: Inc2LonFilters = {
    activePayloads: true,
    inactivePayloads: false,
    rocketBodies: false,
    debris: false,
    celestrak: true,
    vimpel: false,
    minInclination: 0,
    maxInclination: 17,
    maxEccentricity: 0.1,
    minPeriod: 1240,
    maxPeriod: 1640,
  };

  private readonly watermark_ = new PlotWatermark();

  private static readonly chunkSize_ = 50;
  private static readonly topCountryCount_ = 15;

  constructor() {
    super();
    this.selectSatManager_ = PluginRegistry.getPlugin(SelectSatManager) as unknown as SelectSatManager;
    this.downloadIconCb = () => this.onDownload_();
  }

  // =========================================================================
  // Composition-based configuration methods
  // =========================================================================

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'inc2lon-plots-icon',
      label: t7e('plugins.Inc2LonPlots.bottomIconLabel' as T7eKey),
      image: barChart4BarsPng,
      menuMode: [MenuMode.ANALYSIS, MenuMode.ALL],
    };
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'inc2lon-plots-menu',
      title: t7e('plugins.Inc2LonPlots.title' as T7eKey),
      html: this.buildSideMenuHtml_(),
      dragOptions: this.getDragOptions_(),
    };
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.Inc2LonPlots.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.Inc2LonPlots.help.overview'),
          image: {
            src: 'img/help/plot-analysis/inc2lon-menu.png',
            alt: t7e('plugins.Inc2LonPlots.help.imgAlt'),
            caption: t7e('plugins.Inc2LonPlots.help.imgCaption'),
          },
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.Inc2LonPlots.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.Inc2LonPlots.help.tip1'), t7e('plugins.Inc2LonPlots.help.tip2')],
    };
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'g',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  private getDragOptions_(): IDragOptions {
    return {
      isDraggable: false,
    };
  }

  private buildSideMenuHtml_(): string {
    const innerHtml = html`
      <div id="${this.plotCanvasId_}" class="inc2lon-chart-container"></div>
    `;

    // When a secondary menu exists (pro), generateSideMenuHtml_() in the base plugin
    // wraps sideMenuElementHtml in the standard side-menu template. Without a secondary
    // menu (OSS), the raw HTML is inserted directly, so we must include the wrapper.
    if ('getSecondaryMenuConfig' in this) {
      return innerHtml;
    }

    return html`
      <div id="inc2lon-plots-menu" class="side-menu-parent start-hidden">
        <div id="inc2lon-plots-menu-content" class="side-menu">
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

    const chartDom = getEl(this.plotCanvasId_);

    if (!chartDom) {
      return;
    }

    this.initChart_(chartDom);
    this.refreshPlot_();
  }

  onBottomIconDeselect(): void {
    if (this.resizeHandler_) {
      window.removeEventListener('resize', this.resizeHandler_);
      this.resizeHandler_ = null;
    }
    if (this.chart) {
      echarts.dispose(this.chart);
      this.chart = null;
    }
  }

  // Bridge for legacy event system
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  // =========================================================================
  // Chart setup
  // =========================================================================

  private initChart_(chartDom: HTMLElement): void {
    if (this.chart) {
      echarts.dispose(this.chart);
    }
    this.chart = echarts.init(chartDom);
    this.chart.on('click', (event) => {
      const eventData = event.data as { id?: number };

      if (typeof eventData?.id === 'number') {
        this.selectSatManager_.selectSat(eventData.id);
        // Drilling into a plotted satellite is the analyst action that counts as using the plugin
        EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id);
      }
    });

    if (this.resizeHandler_) {
      window.removeEventListener('resize', this.resizeHandler_);
    }
    this.resizeHandler_ = () => this.chart?.resize();
    window.addEventListener('resize', this.resizeHandler_);
  }

  refreshPlot_(): void {
    if (!this.chart || !this.isMenuButtonActive) {
      return;
    }

    this.chart.showLoading({
      text: t7e('plugins.Inc2LonPlots.chart.loading'),
      color: '#4fc3f7',
      textColor: '#fff',
      maskColor: 'rgba(0, 0, 0, 0.7)',
    });

    this.getPlotDataAsync_(this.currentFilters_).then((data) => {
      if (!this.isMenuButtonActive || !this.chart) {
        return;
      }
      this.chart.hideLoading();
      this.renderChart_(data);
    });
  }

  private renderChart_(data: Inc2LonCountryData[]): void {
    if (!this.chart || !this.isMenuButtonActive) {
      return;
    }

    this.chart.setOption(
      {
        animation: false,
        title: {
          text: t7e('plugins.Inc2LonPlots.chart.title'),
          textStyle: {
            fontSize: 16,
            color: '#fff',
          },
        },
        legend: {
          show: true,
          top: 30,
          textStyle: {
            color: '#fff',
          },
        },
        tooltip: {
          formatter: (params) => {
            const d = params.data as {
              name: string;
              value: number[];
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
              <div><b>${t7e('plugins.Inc2LonPlots.chart.inclination')}:</b> ${d.value[1].toFixed(3)}\u00B0</div>
              <div><b>${t7e('plugins.Inc2LonPlots.chart.longitude')}:</b> ${d.value[0].toFixed(3)}\u00B0</div>
              <div><b>${t7e('plugins.Inc2LonPlots.chart.period')}:</b> ${d.value[2].toFixed(2)} min</div>
            </div>
          `;
          },
        },
        xAxis: {
          name: t7e('plugins.Inc2LonPlots.chart.xAxis'),
          type: 'value' as const,
          position: 'bottom',
          nameLocation: 'middle',
          nameGap: 35,
          axisLabel: { color: '#999' },
          nameTextStyle: { color: '#fff', fontSize: 14 },
        },
        yAxis: {
          name: t7e('plugins.Inc2LonPlots.chart.yAxis'),
          type: 'value' as const,
          position: 'left',
          nameLocation: 'middle',
          nameGap: 50,
          axisLabel: { color: '#999' },
          nameTextStyle: { color: '#fff', fontSize: 14 },
        },
        dataZoom: [
          {
            type: 'slider' as const,
            show: true,
            xAxisIndex: [0],
            start: -180,
            end: 180,
          },
          {
            type: 'slider' as const,
            show: true,
            yAxisIndex: [0],
            left: '93%',
            start: 0,
            end: 65,
          },
          {
            type: 'inside' as const,
            xAxisIndex: [0],
            start: -180,
            end: 180,
          },
          {
            type: 'inside' as const,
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
            min: this.currentFilters_.minPeriod,
            max: this.currentFilters_.maxPeriod,
            itemWidth: 30,
            itemHeight: 500,
            calculable: true,
            precision: 0.05,
            text: [t7e('plugins.Inc2LonPlots.chart.periodMinutes')],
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
        series: data.map((country) => ({
          type: 'scatter',
          name: country.name,
          data: country.value?.map((item) => ({
            name: item[3],
            id: item[4],
            value: [item[1], item[0], item[2]],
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
        })),
      },
      true
    );
  }

  private onDownload_(): void {
    if (this.chart) {
      this.watermark_.download(this.chart, 'inc2lon-scatter.png');
    }
  }

  // =========================================================================
  // Async data gathering (chunked to prevent UI jank)
  // =========================================================================

  private getPlotDataAsync_(filters: Inc2LonFilters): Promise<Inc2LonCountryData[]> {
    return new Promise((resolve) => {
      const catalogManager = ServiceLocator.getCatalogManager();
      const now = ServiceLocator.getTimeManager().simulationTimeObj;
      const objData = catalogManager.objectCache;
      const allowedTypes = Inc2LonPlots.buildAllowedTypes_(filters);

      // Pre-filter to find matching object indices
      const matchingIndices = Inc2LonPlots.findMatchingIndices_(objData, filters, allowedTypes);

      // Build dynamic top-N country lookup
      const countryCounts = Inc2LonPlots.countCountries_(objData, matchingIndices);
      const topCountries = Inc2LonPlots.buildTopCountries_(countryCounts);

      // Group data by country display name
      const countryBuckets = new Map<string, Inc2LonDataItem[]>();
      let offset = 0;

      const processChunk = () => {
        const end = Math.min(offset + Inc2LonPlots.chunkSize_, matchingIndices.length);

        Inc2LonPlots.bucketChunk_(objData, matchingIndices, offset, end, now, topCountries, countryBuckets);

        offset = end;

        if (offset < matchingIndices.length && this.isMenuButtonActive) {
          setTimeout(processChunk, 0);
        } else {
          resolve(Inc2LonPlots.bucketsToResult_(countryBuckets));
        }
      };

      processChunk();
    });
  }

  static findMatchingIndices_(objData: BaseObject[], filters: Inc2LonFilters, allowedTypes: Set<SpaceObjectType>): number[] {
    const matchingIndices: number[] = [];

    for (let i = 0; i < objData.length; i++) {
      const obj = objData[i];

      if (!obj.isSatellite()) {
        continue;
      }
      if (!allowedTypes.has(obj.type)) {
        continue;
      }

      if (Inc2LonPlots.isExcludedByFilters_(obj as Satellite, filters)) {
        continue;
      }

      matchingIndices.push(i);
    }

    return matchingIndices;
  }

  static isExcludedByFilters_(sat: Satellite, filters: Inc2LonFilters): boolean {
    return Inc2LonPlots.isPayloadStatusExcluded_(sat, filters) || Inc2LonPlots.isOrbitRangeExcluded_(sat, filters) || Inc2LonPlots.isSourceExcluded_(sat, filters);
  }

  /** For payloads, check active/inactive status. */
  static isPayloadStatusExcluded_(sat: Satellite, filters: Inc2LonFilters): boolean {
    if (sat.type !== SpaceObjectType.PAYLOAD) {
      return false;
    }

    const isActive = sat.status === PayloadStatus.OPERATIONAL;

    if (isActive && !filters.activePayloads) {
      return true;
    }

    return !isActive && !filters.inactivePayloads;
  }

  static isOrbitRangeExcluded_(sat: Satellite, filters: Inc2LonFilters): boolean {
    if (sat.eccentricity > filters.maxEccentricity) {
      return true;
    }
    if (sat.period < filters.minPeriod) {
      return true;
    }
    if (sat.period > filters.maxPeriod) {
      return true;
    }

    return sat.inclination < filters.minInclination || sat.inclination > filters.maxInclination;
  }

  /** Source filter. */
  static isSourceExcluded_(sat: Satellite, filters: Inc2LonFilters): boolean {
    if (sat.source === CatalogSource.VIMPEL && !filters.vimpel) {
      return true;
    }

    return sat.source !== CatalogSource.VIMPEL && !filters.celestrak;
  }

  static countCountries_(objData: BaseObject[], matchingIndices: number[]): Record<string, number> {
    const countryCounts: Record<string, number> = {};

    for (const idx of matchingIndices) {
      const sat = objData[idx] as Satellite;

      countryCounts[sat.country] = (countryCounts[sat.country] || 0) + 1;
    }

    return countryCounts;
  }

  static bucketChunk_(
    objData: BaseObject[],
    matchingIndices: number[],
    start: number,
    end: number,
    now: Date,
    topCountries: Map<string, string>,
    countryBuckets: Map<string, Inc2LonDataItem[]>
  ): void {
    for (let i = start; i < end; i++) {
      const sat = objData[matchingIndices[i]] as Satellite;
      const lla = sat.lla(now);

      if (!lla) {
        continue;
      }

      const displayName = topCountries.get(sat.country) ?? t7e('plugins.Inc2LonPlots.chart.other');

      if (!countryBuckets.has(displayName)) {
        countryBuckets.set(displayName, []);
      }
      countryBuckets.get(displayName)!.push([sat.inclination, lla.lon, sat.period, sat.name, sat.id]);
    }
  }

  static bucketsToResult_(countryBuckets: Map<string, Inc2LonDataItem[]>): Inc2LonCountryData[] {
    const result: Inc2LonCountryData[] = [];

    for (const [name, value] of countryBuckets) {
      result.push({ name, value });
    }

    return result;
  }

  static buildAllowedTypes_(filters: Inc2LonFilters): Set<SpaceObjectType> {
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

  /**
   * Count objects per country code, pick the top N, and return
   * a Map from raw country code to human-readable display name.
   * Codes outside the top N map to 'Other'.
   */
  static buildTopCountries_(countryCounts: Record<string, number>): Map<string, string> {
    const sorted = Object.entries(countryCounts).sort(([, a], [, b]) => b - a);

    const countryMap = getCountryMapList() as Record<string, string>;
    const topCodes = sorted.slice(0, Inc2LonPlots.topCountryCount_).map(([code]) => code);
    const lookup = new Map<string, string>();
    const otherLabel = t7e('plugins.Inc2LonPlots.chart.other');

    for (const code of topCodes) {
      lookup.set(code, countryMap[code] ?? code);
    }

    // Everything else maps to 'Other'
    for (const [code] of sorted) {
      if (!lookup.has(code)) {
        lookup.set(code, otherLabel);
      }
    }

    return lookup;
  }
}
