/**
 *!
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * stereo-map.ts was created using the work of Julius Tens' "projections" library
 * (https://github.com/juliuste/projections) which was released under the MIT License.
 *
 * The MIT License
 * Copyright (c) 2017, Julius Tens
 *
 * Permission is hereby granted, free of charge, to any person obtaining a
 * copy of this software and associated documentation files (the "Software"),
 * to deal in the Software without restriction, including without limitation
 * the rights to use, copy, modify, merge, publish, distribute, sublicense,
 * and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included
 * in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { Classification } from '@app/app/ui/classification';
import { SatSelection } from '@app/app/ui/sat-selection';
import { FocusTarget } from '@app/engine/core/focus-target';
import { MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { IBottomIconConfig, ICommandPaletteCommand, IHelpConfig, IKeyboardShortcut, ISideMenuConfig } from '@app/engine/plugins/core/plugin-capabilities';
import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { brandedCanvasDataUrl } from '@app/engine/utils/branding';
import { dateFormat } from '@app/engine/utils/dateFormat';
import { html } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl, hideEl, showEl } from '@app/engine/utils/get-el';
import { BaseObject, calcGmst, Degrees, eci2lla, Kilometers, LlaVec3, Satellite, TemeVec3 } from '@ootk/src/main';
import mapPng from '@public/img/icons/map.png';
import radar1 from '@public/img/radar-1.png';
import redSquare from '@public/img/red-square.png';
import satellite2 from '@public/img/satellite-2.png';
import yellowSquare from '@public/img/yellow-square.png';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';
import './stereo-map.css';

interface GroundTracePoint {
  x: number;
  y: number;
  inView: boolean;
}

/** Grid label for a latitude/longitude line: `0°` on the equator/prime meridian, otherwise `20°N`, `120°W`, ... */
export const gridDegreeLabel = (value: number, positive: string, negative: string): string => {
  if (value === 0) {
    return '0°';
  }
  const hemisphere = value > 0 ? positive : negative;

  return `${Math.abs(value)}°${hemisphere}`;
};

export class StereoMap extends KeepTrackPlugin {
  readonly id = 'StereoMap';
  dependencies_ = [];

  constructor() {
    super();

    this.logo_.src = `${settingsManager.installDirectory}img/logo-primary.png`;
    this.logo_.onerror = () => errorManagerInstance.warn(t7e('plugins.StereoMap.errorMsgs.primaryLogoFailed' as Parameters<typeof t7e>[0]));
    if (settingsManager.isShowSecondaryLogo) {
      this.secondaryLogo_.src = `${settingsManager.installDirectory}img/logo-secondary.png`;
      this.secondaryLogo_.onerror = () => errorManagerInstance.warn(t7e('plugins.StereoMap.errorMsgs.secondaryLogoFailed' as Parameters<typeof t7e>[0]));
    }
  }

  /** The size of half of the dot used in the stereo map. (See CSS) */
  private readonly halfDotSize_ = 6;
  /** Trace colors: primary follows the classic red/yellow scheme, secondary the blue scheme of orbitSelectColor2. */
  private static readonly PRIMARY_IN_VIEW_COLOR_ = '#ffff00';
  private static readonly PRIMARY_OUT_OF_VIEW_COLOR_ = '#ff0000';
  private static readonly SECONDARY_IN_VIEW_COLOR_ = '#00ffff';
  private static readonly SECONDARY_OUT_OF_VIEW_COLOR_ = '#0066ff';
  /** Label steps (deg) that all land on the 20 deg graticule lines, finest first. */
  private static readonly LON_LABEL_STEPS_ = [20, 40, 60, 120] as const;
  private static readonly LAT_LABEL_STEPS_ = [20, 40, 60] as const;
  private static readonly GRATICULE_FONT_PX_ = 12;
  /** Minimum clear space between neighbouring graticule labels, px. */
  private static readonly LABEL_GAP_PX_ = 10;
  /** Half the drawn ground-station icon (40px) plus a little air. */
  private static readonly SENSOR_ICON_RADIUS_ = 24;

  /** Canvas edge bands taken by graticule labels, so the legend can sit inside them. */
  private graticuleInset_ = { x: 0, y: 0 };
  protected canvas_: HTMLCanvasElement;
  private satCrunchNow_ = 0;
  private drawerLayoutObserver_?: MutationObserver;
  private mapLayoutLeft_ = '';
  protected isMapUpdateOverride_ = false;
  protected readonly earthImg_ = new Image();
  private readonly logo_ = new Image();
  private readonly secondaryLogo_ = new Image();

  // Settings (configurable via secondary menu)
  protected orbitMultiplier_ = 1.15;
  protected isGraticuleEnabled_ = false;
  protected mapStyle_: 'day' | 'alt' | 'night' | 'daynight' = 'day';
  protected isSyncingInputs_ = false;
  protected debounceTimer_: ReturnType<typeof setTimeout> | null = null;

  isRequireSatelliteSelected = true;
  isIconDisabled = true;

  // =========================================================================
  // Composition-based configuration methods
  // =========================================================================

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'stereo-map-bottom-icon',
      label: t7e('plugins.StereoMap.bottomIconLabel' as Parameters<typeof t7e>[0]) ?? 'Stereo Map',
      image: mapPng,
      menuMode: [MenuMode.DISPLAY, MenuMode.ALL],
      isDisabledOnLoad: true,
    };
  }

  onBottomIconClick(): void {
    if (this.isMenuButtonActive) {
      this.resize2DMap_();
      this.syncMinutesFromOrbits_();
      this.updateMap();
    }
  }

  // Bridge for legacy event system (per CLAUDE.md)
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'map-menu',
      title: t7e('plugins.StereoMap.title' as Parameters<typeof t7e>[0]),
      html: this.buildSideMenuHtml_(),
    };
  }

  private buildSideMenuHtml_(): string {
    const innerHtml = html`
      <div id="map-menu-canvas-wrap" style="position: relative;">
       <canvas id="map-2d" style="display: block;"></canvas>
       <img id="map-sat" class="map-item map-look" src="${satellite2}" width="40" height="40" />
       <img id="map-sensor" class="map-item map-look start-hidden" src="${radar1}" width="40" height="40" />
       ${StereoMap.generateMapLooks_(50)}
      </div>
    `;

    // When a secondary menu or download exists, generateSideMenuHtml_() in the base plugin
    // wraps sideMenuElementHtml in the standard side-menu template. Without either,
    // the raw HTML is inserted directly, so we must include the wrapper.
    if ('getSecondaryMenuConfig' in this || 'onDownload' in this) {
      return innerHtml;
    }

    return html`
      <div id="map-menu" class="side-menu-parent start-hidden">
        <div id="map-menu-content" class="side-menu">
          ${innerHtml}
        </div>
      </div>
    `;
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.StereoMap.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.StereoMap.help.overview'),
          image: {
            src: 'img/help/stereo-map/stereo-map-menu.png',
            alt: t7e('plugins.StereoMap.help.imgAlt'),
            caption: t7e('plugins.StereoMap.help.imgCaption'),
          },
        },
        {
          heading: t7e('plugins.StereoMap.help.readingTheMapHeading'),
          content: t7e('plugins.StereoMap.help.readingTheMap'),
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.StereoMap.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.StereoMap.help.tip1'), t7e('plugins.StereoMap.help.tip2'), t7e('plugins.StereoMap.help.tip3')],
    };
  }

  /**
   * The Pro flat-earth map, when this build has it. The free 2D map is redundant next to it (#220), so every
   * way of opening this map (M key, command palette) is handed to the flat map instead. Looked up by id
   * because the Pro plugin is not importable from the OSS tree.
   */
  protected getFlatMapView_(): { bottomIconCallback: () => void } | null {
    return PluginRegistry.getPluginByName<KeepTrackPlugin & { bottomIconCallback: () => void }>('FlatMapView');
  }

  /** Redirects to the Pro flat map when present (toggling it again returns to 3D); otherwise opens this map. */
  override bottomMenuClicked(): void {
    const flatMap = this.getFlatMapView_();

    if (flatMap) {
      flatMap.bottomIconCallback();

      return;
    }
    super.bottomMenuClicked();
  }

  getKeyboardShortcuts(): IKeyboardShortcut[] {
    return [
      {
        key: 'm',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'StereoMap.toggle',
        label: t7e('plugins.StereoMap.commands.toggle' as Parameters<typeof t7e>[0]),
        category: 'Display',
        shortcutHint: 'm',
        callback: () => this.bottomMenuClicked(),
      },
      {
        id: 'StereoMap.export',
        label: t7e('plugins.StereoMap.commands.export' as Parameters<typeof t7e>[0]),
        category: 'Export',
        callback: () => this.onDownload(),
        isAvailable: () => this.isMenuButtonActive,
      },
    ];
  }

  onDownload(): void {
    if (!this.canvas_) {
      return;
    }

    const dataUrl = brandedCanvasDataUrl(this.canvas_);
    const link = document.createElement('a');

    link.download = 'stereo-map.png';
    link.href = dataUrl;
    link.click();
  }

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      // The Pro flat map replaces this map's bottom icon (#220); M and the palette redirect in bottomMenuClicked
      if (this.getFlatMapView_()) {
        hideEl(this.bottomIconElementName);
      }

      // v13 marker: the wrapper (and the Pro secondary menu) are generated, not authored
      getEl('map-menu')?.classList.add('kt-ui-v13');
      getEl('map-menu-secondary', true)?.classList.add('kt-ui-v13');

      // Remove side-menu padding/border that conflicts with full-width canvas
      const contentDiv = getEl('map-menu-content');

      if (contentDiv) {
        contentDiv.style.padding = '0';
        contentDiv.style.borderWidth = '0';
      }

      this.canvas_ = <HTMLCanvasElement>getEl('map-2d');

      this.resize2DMap_();
      this.observeDrawerLayout_();

      this.bindResizeListeners_();
      this.bindMapMenuListeners_();
      this.bindSettingsListeners_();
    });
  }

  private bindResizeListeners_(): void {
    window.addEventListener('resize', () => {
      if (!settingsManager.disableUI) {
        this.resize2DMap_();
      }
    });

    getEl('fullscreen-btn', true)?.addEventListener('click', () => {
      this.resize2DMap_();
    });
  }

  private bindMapMenuListeners_(): void {
    getEl('map-menu')?.addEventListener('click', (evt: Event) => {
      if (!(<HTMLElement>evt.target).classList.contains('map-look')) {
        return;
      }
      this.mapMenuClick_(evt);
    });

    getEl('map-menu')?.addEventListener('keydown', (evt: KeyboardEvent) => {
      const target = evt.target as HTMLElement;

      if (target.dataset.time && (evt.key === 'Enter' || evt.key === ' ')) {
        evt.preventDefault();
        this.mapMenuClick_(evt);
      }
    });
  }

  private bindSettingsListeners_(): void {
    const settingsForm = getEl('stereo-map-settings-form', true);

    settingsForm?.addEventListener('submit', (e: Event) => {
      e.preventDefault();
    });
    settingsForm?.addEventListener('change', () => {
      this.applySettings_();
    });

    getEl('stereo-map-orbit-mult', true)?.addEventListener('input', () => {
      this.onOrbitInputChanged_();
    });
    getEl('stereo-map-minutes', true)?.addEventListener('input', () => {
      this.onMinutesInputChanged_();
    });
  }

  addJs(): void {
    super.addJs();
    EventBus.getInstance().on(EventBusEvent.onCruncherMessage, this.onCruncherMessage_.bind(this));

    EventBus.getInstance().on(EventBusEvent.selectSatData, (sat: BaseObject) => {
      if (!this.isMenuButtonActive) {
        return;
      }
      if (sat) {
        this.syncMinutesFromOrbits_();
        this.updateMap();
      }
    });

    EventBus.getInstance().on(EventBusEvent.setSecondarySat, () => {
      if (this.isMenuButtonActive) {
        this.updateMap();
      }
    });

    EventBus.getInstance().on(EventBusEvent.updateLoop, () => this.updateMapIfDue_());
  }

  /** Redraw at most every 30 seconds while the map is open, even when the cruncher is quiet. */
  private updateMapIfDue_(): void {
    const realTime = ServiceLocator.getTimeManager().realTime;

    if (this.isMenuButtonActive && realTime > settingsManager.lastMapUpdateTime + 30000) {
      this.updateMap();
      settingsManager.lastMapUpdateTime = realTime;
    }
  }

  updateMap(): void {
    try {
      if (FocusTarget.getInstance().primaryId <= -1) {
        return;
      }
      if (!this.isMenuButtonActive) {
        return;
      }

      // Clear canvas before redrawing to prevent stale content
      const ctx = this.canvas_?.getContext('2d');

      if (ctx) {
        ctx.clearRect(0, 0, this.canvas_.width, this.canvas_.height);
      }

      this.updateSatPosition_();
      StereoMap.updateSensorPosition_();
      this.drawEarthLayer_();
      if (this.isGraticuleEnabled_) {
        this.drawGraticuleLines_();
      }
      this.drawGroundTrace_();
      this.graticuleInset_ = { x: 0, y: 0 };
      if (this.isGraticuleEnabled_) {
        this.drawGraticuleLabels_();
      }
      this.addTextToMap_();
      this.drawTargetLegend_();
    } catch (e) {
      errorManagerInstance.info(e);
    }
  }

  private static generateMapLooks_(count: number): string {
    let html = '';

    for (let i = 1; i <= count; i++) {
      html += `<img id="map-look${i}" class="map-item map-look start-hidden"/>`;
    }

    return html;
  }

  private static getMapPoints_(now: Date, sat: Satellite, sensorList: DetailedSensor[]): { lla: LlaVec3<Degrees, Kilometers>; overallView: boolean; time: string } {
    const time = dateFormat(now, 'isoDateTime', true);
    let overallView = false;
    const { gmst } = calcGmst(now);
    const eci = sat.eci(now);

    if (!eci) {
      return { lla: { lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers }, overallView, time };
    }

    const lla = eci2lla(eci.position, gmst);

    // In view when at least one selected sensor can currently see the satellite
    overallView = sensorList.some((sensor) => sensor.isSatInFov(sat, now));

    return { lla, overallView, time };
  }

  private drawGroundTrace_() {
    const groundTracePoints: GroundTracePoint[] = [];
    const totalPoints = Math.min(4096, Math.max(512, Math.ceil(this.orbitMultiplier_ * 256)));
    // We only have 50 clickable markers
    const selectableInterval = Math.ceil(totalPoints / 50);
    let selectableIdx = 1;

    const sat = ServiceLocator.getCatalogManager().getSat(FocusTarget.getInstance().primaryId);
    const sensorList = ServiceLocator.getSensorManager().currentSensors;

    if (!sat || !sensorList) {
      return;
    }

    const ctx = this.canvas_.getContext('2d');

    if (!ctx) {
      return;
    }

    const timeManagerInstance = ServiceLocator.getTimeManager();
    const periodMs = sat.period * 60 * 1000;
    const traceDurationMs = periodMs * this.orbitMultiplier_;

    // Secondary satellite first so the primary trace draws on top of it
    this.drawSecondaryGroundTrace_(ctx, traceDurationMs, totalPoints, sensorList);

    // Start at 1 so that the first point is NOT the satellite
    for (let i = 1; i < totalPoints; i++) {
      const offset = (i * traceDurationMs) / totalPoints;
      const now = new Date(timeManagerInstance.simulationTimeObj.getTime() + offset);
      const mapPoints = StereoMap.getMapPoints_(now, sat, sensorList);

      groundTracePoints.push({
        x: ((mapPoints.lla.lon + 180) / 360) * settingsManager.mapWidth,
        y: settingsManager.mapHeight - ((mapPoints.lla.lat + 90) / 180) * settingsManager.mapHeight,
        inView: mapPoints.overallView,
      });

      if (i % selectableInterval === 0) {
        const dotDom = getEl(`map-look${selectableIdx}`) as HTMLImageElement | null;

        if (dotDom) {
          dotDom.style.left = `${groundTracePoints[i - 1].x - this.halfDotSize_}px`;
          dotDom.style.top = `${groundTracePoints[i - 1].y - this.halfDotSize_}px`;
          dotDom.src = mapPoints.overallView ? yellowSquare : redSquare;
          dotDom.dataset.time = mapPoints.time;
          dotDom.alt = `${sat.name} (${sat.sccNum}) — ${mapPoints.time} UTC — ${t7e(`plugins.StereoMap.labels.${mapPoints.overallView ? 'inView' : 'outOfView'}` as Parameters<typeof t7e>[0])}`;
          dotDom.setAttribute('role', 'button');
          dotDom.tabIndex = 0;
          dotDom.dataset.inview = mapPoints.overallView ? 'true' : 'false';
          showEl(`map-look${selectableIdx}`);
        }

        selectableIdx++;
      }
    }

    // Hide unused dot markers
    for (let i = selectableIdx; i <= 50; i++) {
      hideEl(`map-look${i}`);
    }

    this.strokeGroundTrace_(ctx, groundTracePoints, StereoMap.PRIMARY_IN_VIEW_COLOR_, StereoMap.PRIMARY_OUT_OF_VIEW_COLOR_, 4);
  }

  /**
   * Draws the secondary satellite's ground trace (if one is selected) over the
   * same time window as the primary trace, in the blue color family so the two
   * traces are distinguishable at a glance.
   */
  private drawSecondaryGroundTrace_(ctx: CanvasRenderingContext2D, traceDurationMs: number, totalPoints: number, sensorList: DetailedSensor[]): void {
    const secondarySat = SatSelection.getInstance().secondarySatObj;

    if (!secondarySat || secondarySat.id === FocusTarget.getInstance().primaryId) {
      return;
    }

    const timeManagerInstance = ServiceLocator.getTimeManager();
    const points: GroundTracePoint[] = [];

    for (let i = 1; i < totalPoints; i++) {
      const offset = (i * traceDurationMs) / totalPoints;
      const now = new Date(timeManagerInstance.simulationTimeObj.getTime() + offset);
      const mapPoints = StereoMap.getMapPoints_(now, secondarySat, sensorList);

      points.push({
        x: ((mapPoints.lla.lon + 180) / 360) * settingsManager.mapWidth,
        y: settingsManager.mapHeight - ((mapPoints.lla.lat + 90) / 180) * settingsManager.mapHeight,
        inView: mapPoints.overallView,
      });
    }

    this.strokeGroundTrace_(ctx, points, StereoMap.SECONDARY_IN_VIEW_COLOR_, StereoMap.SECONDARY_OUT_OF_VIEW_COLOR_, 3);
  }

  /** Strokes a ground trace polyline, handling antimeridian wraps and in-view color changes. */
  private strokeGroundTrace_(ctx: CanvasRenderingContext2D, groundTracePoints: GroundTracePoint[], inViewColor: string, outOfViewColor: string, lineWidth: number): void {
    if (groundTracePoints.length === 0) {
      return;
    }

    const bigJumpSize = 0.2 * settingsManager.mapWidth;

    ctx.strokeStyle = groundTracePoints[0].inView ? inViewColor : outOfViewColor;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(groundTracePoints[0].x, groundTracePoints[0].y);
    for (let i = 1; i < groundTracePoints.length; i++) {
      const isBigJump = Math.abs(groundTracePoints[i].x - groundTracePoints[i - 1].x) > bigJumpSize;
      const viewChanged = groundTracePoints[i].inView !== groundTracePoints[i - 1].inView;

      if (isBigJump) {
        // Interpolate to the map edge and continue from the opposite side
        const prev = groundTracePoints[i - 1];
        const curr = groundTracePoints[i];
        const mapW = settingsManager.mapWidth;
        let edgeX: number;
        let edgeY: number;
        let oppositeX: number;

        if (curr.x < prev.x) {
          // Right-to-left wrap
          const virtualX = curr.x + mapW;
          const t = (mapW - prev.x) / (virtualX - prev.x);

          edgeY = prev.y + t * (curr.y - prev.y);
          edgeX = mapW;
          oppositeX = 0;
        } else {
          // Left-to-right wrap
          const virtualX = curr.x - mapW;
          const t = -prev.x / (virtualX - prev.x);

          edgeY = prev.y + t * (curr.y - prev.y);
          edgeX = 0;
          oppositeX = mapW;
        }

        ctx.lineTo(edgeX, edgeY);
        ctx.stroke();
        ctx.beginPath();
        if (viewChanged) {
          ctx.strokeStyle = curr.inView ? inViewColor : outOfViewColor;
        }
        ctx.moveTo(oppositeX, edgeY);
        ctx.lineTo(curr.x, curr.y);
      } else if (viewChanged) {
        ctx.stroke();
        ctx.beginPath();
        ctx.strokeStyle = groundTracePoints[i].inView ? inViewColor : outOfViewColor;
        ctx.moveTo(groundTracePoints[i - 1].x, groundTracePoints[i - 1].y);
        ctx.lineTo(groundTracePoints[i].x, groundTracePoints[i].y);
      } else {
        ctx.lineTo(groundTracePoints[i].x, groundTracePoints[i].y);
      }
    }
    ctx.stroke();
  }

  private drawTargetLegend_(): void {
    const ctx = this.canvas_.getContext('2d');
    const primary = SatSelection.getInstance().primarySatObj;

    if (!ctx || !primary || primary.id < 0) {
      return;
    }
    const secondary = SatSelection.getInstance().secondarySatObj;
    const targets = [
      { sat: primary, visible: StereoMap.PRIMARY_IN_VIEW_COLOR_, hidden: StereoMap.PRIMARY_OUT_OF_VIEW_COLOR_ },
      ...(secondary && secondary.id >= 0 && secondary.id !== primary.id
        ? [{ sat: secondary, visible: StereoMap.SECONDARY_IN_VIEW_COLOR_, hidden: StereoMap.SECONDARY_OUT_OF_VIEW_COLOR_ }]
        : []),
    ];
    const visible = t7e('plugins.StereoMap.labels.inView' as Parameters<typeof t7e>[0]);
    const hidden = t7e('plugins.StereoMap.labels.outOfView' as Parameters<typeof t7e>[0]);
    const names = targets.map((target) => `${target.sat.name} (${(target.sat as Satellite).sccNum ?? target.sat.id})`);
    const utc = `${ServiceLocator.getTimeManager().simulationTimeObj.toISOString()} UTC`;

    ctx.save();
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'left';

    // Content block measured from its text origin: names on rows 40px apart, the
    // in/out-of-view key 14-18px under each name and the UTC line last.
    const hiddenKeyX = 187;
    const contentW = Math.max(...names.map((name) => ctx.measureText(name).width), hiddenKeyX + 30 + ctx.measureText(hidden).width, ctx.measureText(utc).width);
    const contentH = 12 + targets.length * 40;
    const { x: originX, y: originY } = this.placeLegend_(contentW, contentH);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(originX - 8, originY - 18, Math.min(contentW, this.canvas_.width - 36) + 16, contentH + 24);

    targets.forEach((target, index) => {
      const y = originY + index * 40;

      ctx.fillStyle = '#fff';
      ctx.fillText(names[index], originX, y, this.canvas_.width - 36);
      for (const [color, label, x] of [
        [target.visible, visible, originX],
        [target.hidden, hidden, originX + hiddenKeyX],
      ] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x, y + 14);
        ctx.lineTo(x + 22, y + 14);
        ctx.stroke();
        ctx.fillText(label, x + 30, y + 18);
      }
    });
    ctx.fillText(utc, originX, originY + contentH);
    ctx.restore();
    this.clearMarkersUnderLegend_({
      left: originX - 8,
      top: originY - 18,
      right: originX - 8 + Math.min(contentW, this.canvas_.width - 36) + 16,
      bottom: originY - 18 + contentH + 24,
    });
  }

  /**
   * The ground-track markers are DOM images stacked above the canvas, so they
   * drew over the legend text. Hide the ones whose box overlaps the legend box.
   */
  private clearMarkersUnderLegend_(box: { left: number; top: number; right: number; bottom: number }): void {
    const half = this.halfDotSize_;

    for (let i = 1; i <= 50; i++) {
      const dot = getEl(`map-look${i}`, true) as HTMLImageElement | null;

      if (!dot) {
        continue;
      }
      const x = Number.parseFloat(dot.style.left);
      const y = Number.parseFloat(dot.style.top);
      const covered = Number.isFinite(x) && Number.isFinite(y) && x + 2 * half > box.left && x < box.right && y + 2 * half > box.top && y < box.bottom;

      dot.style.visibility = covered ? 'hidden' : '';
    }
  }

  /** Pixel centres of the icons drawn over the map: ground stations, plus the satellite marker itself. */
  private collectMapIcons_(w: number, h: number): { x: number; y: number }[] {
    const sensorManager = ServiceLocator.getSensorManager();
    const sensors = sensorManager?.isSensorSelected() ? sensorManager.currentSensors : [];
    const icons = sensors.map((sensor) => ({ x: ((sensor.lon + 180) / 360) * w, y: h - ((sensor.lat + 90) / 180) * h }));
    const satDom = getEl('map-sat', true) as HTMLImageElement | null;

    if (satDom && satDom.style.left !== '' && satDom.style.top !== '') {
      icons.push({ x: Number.parseFloat(satDom.style.left) + satDom.width / 2, y: Number.parseFloat(satDom.style.top) + satDom.height / 2 });
    }

    return icons;
  }

  /**
   * Text origin for the legend block. Tries the top-left, top-right and
   * bottom-left corners (bottom-right holds the logo) inside the graticule
   * label bands and takes the first one no ground-station or satellite icon
   * sits under; on narrow maps the top-left legend otherwise covered the
   * selected sensor.
   */
  private placeLegend_(contentW: number, contentH: number): { x: number; y: number } {
    const w = settingsManager.mapWidth;
    const h = settingsManager.mapHeight;
    const inset = this.graticuleInset_;
    const left = 18 + inset.x;
    const right = Math.max(left, w - 18 - inset.x - contentW);
    const top = 58 + inset.y;
    const bottom = Math.max(top, h - 18 - inset.y - contentH);
    const candidates = [
      { x: left, y: top },
      { x: right, y: top },
      { x: left, y: bottom },
    ];
    const r = StereoMap.SENSOR_ICON_RADIUS_;
    const icons = this.collectMapIcons_(w, h);
    const hits = (c: { x: number; y: number }): number =>
      icons.filter((icon) => icon.x + r > c.x - 8 && icon.x - r < c.x + contentW + 8 && icon.y + r > c.y - 18 && icon.y - r < c.y + contentH + 6).length;

    let best = candidates[0];
    let bestHits = hits(best);

    for (const candidate of candidates.slice(1)) {
      if (bestHits === 0) {
        break;
      }
      const candidateHits = hits(candidate);

      if (candidateHits < bestHits) {
        best = candidate;
        bestHits = candidateHits;
      }
    }

    return best;
  }

  /**
   * Smallest step whose on-screen spacing clears the widest label plus a gap.
   * A fixed 20 deg step ran the longitude labels together at 125-150% zoom.
   */
  static pickLabelStep(pxPerDeg: number, labelSizePx: number, steps: readonly number[], gapPx = StereoMap.LABEL_GAP_PX_): number {
    return steps.find((step) => step * pxPerDeg >= labelSizePx + gapPx) ?? steps[steps.length - 1];
  }

  /** Multiples of `step` strictly inside (-limit, limit), 0 included. */
  private static labelValues_(step: number, limit: number): number[] {
    const values: number[] = [];

    for (let v = -Math.floor((limit - 1) / step) * step; v < limit; v += step) {
      values.push(v);
    }

    return values;
  }

  private addTextToMap_() {
    const ctx = this.canvas_.getContext('2d');
    const cw = this.canvas_.width;
    const ch = this.canvas_.height;

    if (!ctx) {
      return;
    }

    // Draw logo watermark in bottom-right corner
    if (!settingsManager.copyrightOveride && this.logo_.complete && this.logo_.naturalWidth > 0) {
      const paddingX = 40;
      const paddingY = 25;
      const logoHeight = Math.max(40, ch * 0.06);
      const logoWidth = this.logo_.width * (logoHeight / this.logo_.height);

      if (settingsManager.isShowSecondaryLogo && this.secondaryLogo_.complete && this.secondaryLogo_.naturalWidth > 0) {
        const secLogoWidth = this.secondaryLogo_.width * (logoHeight / this.secondaryLogo_.height);

        ctx.drawImage(this.secondaryLogo_, paddingX, ch - logoHeight - paddingY, secLogoWidth, logoHeight);
        ctx.drawImage(this.logo_, paddingX + secLogoWidth + paddingX, ch - logoHeight - paddingY, logoWidth, logoHeight);
      } else {
        ctx.drawImage(this.logo_, cw - logoWidth - paddingX, ch - logoHeight - paddingY, logoWidth, logoHeight);
      }
    }

    // Draw classification text. Use the canonical Classification helper, which
    // matches with startsWith() so classifications carrying caveats (e.g.
    // "Unclassified//FOUO") resolve to a color instead of throwing.
    if (Classification.isValidClassification(settingsManager.classificationStr)) {
      ctx.font = '24px nasalization';
      const textWidth = ctx.measureText(settingsManager.classificationStr).width;

      ctx.globalAlpha = 1.0;
      ctx.fillStyle = Classification.getColors(settingsManager.classificationStr).backgroundColor;
      ctx.fillText(settingsManager.classificationStr, cw / 2 - textWidth, ch - 20);
      ctx.fillText(settingsManager.classificationStr, cw / 2 - textWidth, 34);
    }
  }

  private static updateSensorPosition_() {
    const sensorManagerInstance = ServiceLocator.getSensorManager();
    const templateDom = getEl('map-sensor') as HTMLImageElement | null;
    let markerNumber = 1;

    // Markers are rebuilt from scratch on every call
    document.querySelectorAll('[id^="map-sensor-"]').forEach((marker) => {
      marker.remove();
    });

    if (!templateDom || !sensorManagerInstance.isSensorSelected()) {
      return;
    }

    for (const sensor of sensorManagerInstance.currentSensors) {
      const px = {
        x: ((sensor.lon + 180) / 360) * settingsManager.mapWidth,
        y: settingsManager.mapHeight - ((sensor.lat + 90) / 180) * settingsManager.mapHeight,
      };
      const marker = document.createElement('img');

      marker.id = `map-sensor-${markerNumber}`;
      marker.className = 'map-item map-look start-hidden';
      marker.src = radar1;
      marker.alt = sensor.name;
      marker.style.left = `${px.x - templateDom.width / 2}px`;
      marker.style.top = `${px.y - templateDom.height / 2}px`;
      marker.style.width = `${templateDom.width}px`;
      marker.style.height = `${templateDom.height}px`;
      getEl('map-menu-canvas-wrap')?.appendChild(marker);
      showEl(marker.id);
      markerNumber++;
    }
  }

  private updateSatPosition_() {
    const catalogManagerInstance = ServiceLocator.getCatalogManager();

    const sat = catalogManagerInstance.getObject(FocusTarget.getInstance().primaryId);

    if (!sat) {
      return;
    }

    const satDom = getEl('map-sat') as HTMLImageElement | null;

    if (!satDom) {
      return;
    }

    const satWithPos = sat as unknown as { position: TemeVec3 };
    const gmst = ServiceLocator.getTimeManager().gmst;
    const lla = eci2lla(satWithPos.position, gmst);
    const map = {
      x: ((lla.lon + 180) / 360) * settingsManager.mapWidth,
      y: settingsManager.mapHeight - ((lla.lat + 90) / 180) * settingsManager.mapHeight,
    };

    satDom.alt = `${sat.name} (${(sat as Satellite).sccNum ?? sat.id})`;
    satDom.style.left = `${map.x - satDom.width / 2}px`;
    satDom.style.top = `${map.y - satDom.height / 2}px`;
  }

  private static readonly SAT_INFOBOX_WIDTH_ = 360;
  private static readonly MIN_MAP_DIMENSION_ = 2;

  private observeDrawerLayout_(): void {
    this.drawerLayoutObserver_?.disconnect();
    const drawer = getEl('plugin-drawer', true);
    const menu = getEl('map-menu', true);

    if (!drawer || !menu) {
      return;
    }
    this.drawerLayoutObserver_ = new MutationObserver(() => {
      if (!drawer.isConnected || !menu.isConnected || !this.isMenuButtonActive) {
        return;
      }
      if (globalThis.getComputedStyle(menu).left === this.mapLayoutLeft_) {
        return;
      }
      this.resize2DMap_();
      this.updateMap();
    });
    this.drawerLayoutObserver_.observe(drawer, { attributes: true, attributeFilter: ['class'] });
  }

  private resize2DMap_(isForceWidescreen?: boolean): void {
    isForceWidescreen ??= false;
    const mapMenuDOM = getEl('map-menu');

    if (mapMenuDOM) {
      this.mapLayoutLeft_ = globalThis.getComputedStyle(mapMenuDOM).left;
      if (isForceWidescreen || window.innerWidth > window.innerHeight) {
        // Leave room for both the drawer rail and the sat-info-box.
        const menuLeft = Number.parseFloat(this.mapLayoutLeft_);
        const leftInset = Number.isFinite(menuLeft) ? Math.max(0, menuLeft) : 0;
        const availableWidth = Math.max(StereoMap.MIN_MAP_DIMENSION_, window.innerWidth - leftInset - StereoMap.SAT_INFOBOX_WIDTH_);

        settingsManager.mapWidth = availableWidth;
        settingsManager.mapHeight = settingsManager.mapWidth / 2;
        mapMenuDOM.style.width = `${availableWidth}px`;
      } else {
        settingsManager.mapHeight = Math.max(
          StereoMap.MIN_MAP_DIMENSION_,
          window.innerHeight - 100 // Subtract 100 portrait (mobile)
        );
        settingsManager.mapWidth = settingsManager.mapHeight * 2;
        mapMenuDOM.style.width = `${settingsManager.mapWidth}px`;
      }

      this.canvas_.width = settingsManager.mapWidth;
      this.canvas_.style.width = `${settingsManager.mapWidth}px`;
      this.canvas_.height = settingsManager.mapHeight;
      this.canvas_.style.height = `${settingsManager.mapHeight}px`;
    }

    this.drawEarthLayer_();
  }

  protected getMapTextureUrl_(): string {
    const textures: Record<string, string> = {
      day: 'earthmap4k.jpg',
      night: 'earthmap-night4k.jpg',
      alt: 'earthmapalt4k.jpg',
    };

    return `${settingsManager.installDirectory}textures/${textures[this.mapStyle_] ?? textures.day}`;
  }

  protected drawEarthLayer_(): void {
    const ctx = this.canvas_.getContext('2d');
    const expectedFilename = this.getMapTextureUrl_().split('/').pop()!;
    const needsReload = !this.earthImg_.src || !this.earthImg_.src.endsWith(expectedFilename);

    if (needsReload) {
      this.earthImg_.src = this.getMapTextureUrl_();
      this.earthImg_.onload = () => {
        try {
          ctx?.drawImage(this.earthImg_, 0, 0, settingsManager.mapWidth, settingsManager.mapHeight);
        } catch (e) {
          errorManagerInstance.warn(t7e('plugins.StereoMap.errorMsgs.earthDrawAfterLoadFailed' as Parameters<typeof t7e>[0]).replace('{error}', (e as Error).message));
        }
      };
      this.earthImg_.onerror = () => {
        errorManagerInstance.warn(t7e('plugins.StereoMap.errorMsgs.earthLoadFailed' as Parameters<typeof t7e>[0]));
      };
    } else if (this.earthImg_.complete && this.earthImg_.naturalWidth !== 0) {
      try {
        ctx?.drawImage(this.earthImg_, 0, 0, settingsManager.mapWidth, settingsManager.mapHeight);
      } catch (e) {
        errorManagerInstance.warn(t7e('plugins.StereoMap.errorMsgs.earthDrawFailed' as Parameters<typeof t7e>[0]).replace('{error}', (e as Error).message));
      }
    }
  }

  private drawGraticuleLines_(): void {
    const ctx = this.canvas_.getContext('2d');

    if (!ctx) {
      return;
    }

    const w = settingsManager.mapWidth;
    const h = settingsManager.mapHeight;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 1;

    // Latitude lines every 20°
    for (let lat = -80; lat <= 80; lat += 20) {
      const y = h - ((lat + 90) / 180) * h;

      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Longitude lines every 20°
    for (let lon = -160; lon <= 160; lon += 20) {
      const x = ((lon + 180) / 360) * w;

      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  }

  private drawGraticuleLabels_(): void {
    const ctx = this.canvas_.getContext('2d');

    if (!ctx) {
      return;
    }

    const w = settingsManager.mapWidth;
    const h = settingsManager.mapHeight;
    const pad = 4;
    const fontPx = StereoMap.GRATICULE_FONT_PX_;

    ctx.font = `bold ${fontPx}px sans-serif`;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.lineWidth = 3;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';

    const latLabel = (lat: number): string => gridDegreeLabel(lat, 'N', 'S');
    const lonLabel = (lon: number): string => gridDegreeLabel(lon, 'E', 'W');
    // Label steps follow the drawn map size, not a fixed 20 deg: the widest
    // label ("160\u00B0W") must fit between neighbours with a gap.
    const lonStep = StereoMap.pickLabelStep(w / 360, ctx.measureText(lonLabel(-160)).width, StereoMap.LON_LABEL_STEPS_);
    const latStep = StereoMap.pickLabelStep(h / 180, fontPx, StereoMap.LAT_LABEL_STEPS_);
    const latWidth = Math.max(...StereoMap.labelValues_(latStep, 90).map((lat) => ctx.measureText(latLabel(lat)).width));
    const latBoxes: { x0: number; x1: number; y0: number; y1: number }[] = [];

    this.graticuleInset_ = { x: pad + latWidth, y: pad + fontPx };

    // Latitude labels on left and right edges
    ctx.textBaseline = 'middle';
    for (const lat of StereoMap.labelValues_(latStep, 90)) {
      const y = h - ((lat + 90) / 180) * h;
      const label = latLabel(lat);

      latBoxes.push({ x0: 0, x1: pad + latWidth, y0: y - fontPx / 2, y1: y + fontPx / 2 }, { x0: w - pad - latWidth, x1: w, y0: y - fontPx / 2, y1: y + fontPx / 2 });

      // Left edge
      ctx.textAlign = 'left';
      ctx.strokeText(label, pad, y);
      ctx.fillText(label, pad, y);

      // Right edge
      ctx.textAlign = 'right';
      ctx.strokeText(label, w - pad, y);
      ctx.fillText(label, w - pad, y);
    }

    // Longitude labels on top and bottom edges, skipping any that would land on
    // a latitude label in the corners (short maps put 80\u00B0N inside the top row)
    const overlapsLat = (x0: number, x1: number, y0: number, y1: number): boolean => latBoxes.some((b) => x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0);

    ctx.textAlign = 'center';
    for (const lon of StereoMap.labelValues_(lonStep, 180)) {
      const x = ((lon + 180) / 360) * w;
      const label = lonLabel(lon);
      const halfW = ctx.measureText(label).width / 2;
      const isBottomClear = !overlapsLat(x - halfW, x + halfW, h - pad - fontPx, h - pad);
      const isTopClear = !overlapsLat(x - halfW, x + halfW, pad, pad + fontPx);

      if (!isBottomClear && !isTopClear) {
        continue;
      }

      // Bottom edge
      if (isBottomClear) {
        ctx.textBaseline = 'bottom';
        ctx.strokeText(label, x, h - pad);
        ctx.fillText(label, x, h - pad);
      }

      // Top edge
      if (isTopClear) {
        ctx.textBaseline = 'top';
        ctx.strokeText(label, x, pad);
        ctx.fillText(label, x, pad);
      }
    }

    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  protected applySettings_(): void {
    const orbitInput = getEl('stereo-map-orbit-mult') as HTMLInputElement | null;
    const graticuleInput = getEl('stereo-map-graticule') as HTMLInputElement | null;
    const styleRadios = document.querySelectorAll<HTMLInputElement>('input[name="stereo-map-style"]');

    if (orbitInput) {
      const val = parseFloat(orbitInput.value);

      if (!isNaN(val) && val >= 0.5 && val <= 20) {
        this.orbitMultiplier_ = val;
      }
    }

    if (graticuleInput) {
      this.isGraticuleEnabled_ = graticuleInput.checked;
    }

    styleRadios.forEach((radio) => {
      if (radio.checked) {
        this.mapStyle_ = radio.value as typeof this.mapStyle_;
      }
    });

    this.isMapUpdateOverride_ = true;
    this.updateMap();
  }

  private onCruncherMessage_(): void {
    if (this.isMenuButtonActive || this.isMapUpdateOverride_) {
      this.satCrunchNow_ = Date.now();
      if (this.satCrunchNow_ > settingsManager.lastMapUpdateTime + 30000 || this.isMapUpdateOverride_) {
        this.updateMap();
        settingsManager.lastMapUpdateTime = this.satCrunchNow_;
        this.isMapUpdateOverride_ = false;
      } else {
        // Update these two items even if we don't update the whole map
        this.updateSatPosition_();
        StereoMap.updateSensorPosition_();
      }
    }
  }

  private mapMenuClick_(evt: Event) {
    const timeManagerInstance = ServiceLocator.getTimeManager();

    this.isMapUpdateOverride_ = true;
    if (!(<HTMLElement>evt.target)?.dataset.time) {
      return;
    }
    const time = (<HTMLElement>evt.target).dataset.time ?? null;

    if (time !== null) {
      const timeArr = time.split(' ');
      const timeObj = new Date(`${timeArr[0]}T${timeArr[1]}Z`);

      timeManagerInstance.changeSimulationTime(timeObj.getTime());
      // Jumping to a ground-track pass time is the analyst action that counts as using the plugin
      const mapSatId = FocusTarget.getInstance().primaryId;

      EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id, mapSatId > -1 ? { satId: mapSatId } : undefined);
    }
  }

  protected getSelectedSatPeriod_(): number {
    const sat = ServiceLocator.getCatalogManager().getSat(FocusTarget.getInstance().primaryId);

    return sat?.period ?? 0;
  }

  protected syncMinutesFromOrbits_(): void {
    const minutesInput = getEl('stereo-map-minutes') as HTMLInputElement | null;
    const period = this.getSelectedSatPeriod_();

    if (!minutesInput || period <= 0) {
      return;
    }

    minutesInput.value = Math.round(this.orbitMultiplier_ * period).toString();
  }

  protected syncOrbitsFromMinutes_(): void {
    const orbitInput = getEl('stereo-map-orbit-mult') as HTMLInputElement | null;
    const period = this.getSelectedSatPeriod_();

    if (!orbitInput || period <= 0) {
      return;
    }

    orbitInput.value = this.orbitMultiplier_.toFixed(2);
  }

  protected onOrbitInputChanged_(): void {
    if (this.isSyncingInputs_) {
      return;
    }

    const orbitInput = getEl('stereo-map-orbit-mult') as HTMLInputElement | null;

    if (!orbitInput) {
      return;
    }

    const val = parseFloat(orbitInput.value);

    if (isNaN(val) || val < 0.5 || val > 20) {
      return;
    }

    this.orbitMultiplier_ = val;

    this.isSyncingInputs_ = true;
    this.syncMinutesFromOrbits_();
    this.isSyncingInputs_ = false;

    this.debouncedMapUpdate_();
  }

  protected onMinutesInputChanged_(): void {
    if (this.isSyncingInputs_) {
      return;
    }

    const minutesInput = getEl('stereo-map-minutes') as HTMLInputElement | null;
    const period = this.getSelectedSatPeriod_();

    if (!minutesInput || period <= 0) {
      return;
    }

    const minutes = parseFloat(minutesInput.value);

    if (isNaN(minutes) || minutes < 1) {
      return;
    }

    // Round to the 2 decimals the Orbits field shows, so the field, the trace and the stored value agree.
    const orbits = Math.round(Math.min(20, Math.max(0.5, minutes / period)) * 100) / 100;

    this.orbitMultiplier_ = orbits;

    this.isSyncingInputs_ = true;
    this.syncOrbitsFromMinutes_();
    this.isSyncingInputs_ = false;

    this.debouncedMapUpdate_();
  }

  protected debouncedMapUpdate_(): void {
    if (this.debounceTimer_) {
      clearTimeout(this.debounceTimer_);
    }
    this.debounceTimer_ = setTimeout(() => {
      this.isMapUpdateOverride_ = true;
      this.updateMap();
      this.debounceTimer_ = null;
    }, 200);
  }
}
