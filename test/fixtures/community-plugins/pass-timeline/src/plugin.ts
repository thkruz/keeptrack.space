/**
 * Pass Timeline: when each watched or selected satellite is in view of the current sensor over the next hours.
 *
 * Community port of the v13 built-in "Satellite Timeline" plugin, written against `@keeptrack/plugin-api` only.
 * Requires SelectSatManager; uses WatchlistPlugin when it is loaded (without it, only the selected satellite is
 * plotted).
 */
import {
  brandedCanvasDataUrl,
  type DetailedSensor,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  getEl,
  getSensor,
  getSimTime,
  html,
  type IBottomIconConfig,
  type ICommandPaletteCommand,
  type IHelpConfig,
  type ISecondaryMenuConfig,
  type ISideMenuConfig,
  jumpToTime,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  pluginT7e,
  readPositiveNumberInput,
  settingsManager,
  shake,
  t7e,
  ToastMsgType,
  toast,
} from '@keeptrack/plugin-api';
import { SatMath } from '@keeptrack/plugin-api/analysis';
import type { BaseObject, Hours, Satellite, SatelliteRecord, Seconds } from 'ootk';
import pluginIcon from './pass-timeline-icon.png';
import { classifyPass, collectRowIds, findPasses, type Pass } from './plugin-data';
import './plugin.css';

/** Shorthand for this plugin's locale keys (plugins.PassTimelinePlugin.*). */
const l = pluginT7e('PassTimelinePlugin');

interface SatellitePasses {
  satellite: Satellite;
  passes: Pass[];
}

const PASS_COLORS = { bad: 'rgb(255, 42, 4)', average: 'rgb(252, 232, 58)', good: 'rgb(86, 240, 0)' } as const;

export class PassTimelinePlugin extends KeepTrackPlugin {
  readonly id = 'PassTimelinePlugin';
  dependencies_ = ['SelectSatManager'] as const;
  optionalDependencies_ = ['WatchlistPlugin'] as const;

  static readonly MENU_ID = 'pass-timeline-menu';
  static readonly CANVAS_ID = 'pass-timeline-canvas';
  static readonly CANVAS_STATIC_ID = 'pass-timeline-canvas-static';
  /** Delay that coalesces repeated clock changes into one redraw. */
  private static readonly CLOCK_JUMP_REDRAW_DELAY_MS_ = 150;

  private canvas_!: HTMLCanvasElement;
  private ctx_!: CanvasRenderingContext2D;
  private canvasStatic_!: HTMLCanvasElement;
  private ctxStatic_!: CanvasRenderingContext2D;
  private drawEvents_: Record<string, (mouseX: number, mouseY: number) => boolean> = {};
  private lengthOfLookAngles_ = 6 as Hours;
  private lengthOfBadPass_ = 120 as Seconds;
  private lengthOfAvgPass_ = 240 as Seconds;
  private angleCalculationInterval_ = 30 as Seconds;
  private redrawTimer_: ReturnType<typeof setTimeout> | null = null;

  /** Rows computed by the last redraw (exposed for tests and for e2e checks). */
  lastPasses: SatellitePasses[] = [];

  isRequireSensorSelected = true;

  menuMode: MenuMode[] = [MenuMode.DISPLAY, MenuMode.ALL];

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'pass-timeline-bottom-icon',
      label: l('bottomIconLabel'),
      image: pluginIcon,
      menuMode: [MenuMode.DISPLAY, MenuMode.ALL],
      isDisabledOnLoad: true,
    };
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: PassTimelinePlugin.MENU_ID,
      title: l('title'),
      html: html`
        <div id="${PassTimelinePlugin.MENU_ID}" class="side-menu-parent start-hidden kt-ui-v13">
          <div class="side-menu">
            <div class="row" style="margin: 0;">
              <canvas id="${PassTimelinePlugin.CANVAS_ID}"></canvas>
              <canvas id="${PassTimelinePlugin.CANVAS_STATIC_ID}" style="display: none;"></canvas>
            </div>
          </div>
        </div>`,
    };
  }

  getSecondaryMenuConfig(): ISecondaryMenuConfig {
    return {
      html: html`
        <section class="kt-section">
          <div class="kt-section-label">${l('sections.settings')}</div>
          ${this.settingRow_('pass-timeline-setting-total-length', this.lengthOfLookAngles_, 'calculationLength')}
          ${this.settingRow_('pass-timeline-setting-interval', this.angleCalculationInterval_, 'calculationInterval')}
          ${this.settingRow_('pass-timeline-setting-bad-length', this.lengthOfBadPass_, 'badPassLength')}
          ${this.settingRow_('pass-timeline-setting-avg-length', this.lengthOfAvgPass_, 'avgPassLength')}
        </section>`,
      width: 350,
      leftOffset: 0,
      zIndex: 10,
    };
  }

  private settingRow_(id: string, value: number, labelKey: string): string {
    return html`
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input id="${id}" value="${value.toString()}" type="text" style="text-align: center;" />
          <label for="${id}" class="active">${l(`labels.${labelKey}`)}</label>
        </div>
      </div>`;
  }

  getHelpConfig(): IHelpConfig {
    return {
      title: l('title'),
      sections: [
        { heading: t7e('help.overview'), content: l('help.overview') },
        { heading: l('help.readingHeading'), content: l('help.reading') },
        { heading: l('help.settingsHeading'), content: l('help.settings') },
        { heading: t7e('help.howToUse'), content: l('help.howToUse') },
      ],
      tips: [l('help.tip1'), l('help.tip2')],
    };
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'PassTimelinePlugin.open',
        label: l('commandPalette.open'),
        category: 'Tools',
        callback: () => this.bottomMenuClicked(),
      },
    ];
  }

  // Bridge to onBottomIconClick until the base class wires up component callbacks.
  bottomIconCallback = (): void => {
    this.onBottomIconClick();
  };

  onBottomIconClick(): void {
    if (!this.verifySensorSelected()) {
      return;
    }

    if (!this.hasSomethingToPlot_()) {
      toast(l('errorMsgs.addSatellitesOrSelect'), ToastMsgType.caution);
      shake(getEl(this.bottomIconElementName));
      this.setBottomIconToUnselected();

      return;
    }

    if (!this.isMenuButtonActive) {
      return;
    }
    this.resizeCanvas_();
  }

  onDownload(): void {
    const canvas = getEl(PassTimelinePlugin.CANVAS_ID) as HTMLCanvasElement;
    const image = brandedCanvasDataUrl(canvas).replace('image/png', 'image/octet-stream');
    const link = document.createElement('a');

    link.href = image;
    link.download = `sensor-${getSensor()?.uiName ?? 'unknown'}-timeline.png`;
    link.click();
  }

  /** Watchlist ids, or null when the watchlist plugin is not loaded. Looked up at use time. */
  private watchlistIds_(): number[] | null {
    return this.optionalPlugin_('WatchlistPlugin')?.getSatellites() ?? null;
  }

  private selectedId_(): number {
    return this.requirePlugin_('SelectSatManager').selectedSat ?? -1;
  }

  /** Catalog ids of the rows to plot: watchlist entries (when that plugin is loaded) plus the selection. */
  rowIds(): number[] {
    return collectRowIds(this.watchlistIds_(), this.selectedId_());
  }

  /** True when there is at least one row to draw: a watchlist entry or a selected satellite. */
  private hasSomethingToPlot_(): boolean {
    return this.rowIds().length > 0;
  }

  /** Keep the icon disabled until there is something to plot (getDisabledReason explains the click). */
  setBottomIconToEnabled(): void {
    if (!this.hasSomethingToPlot_()) {
      return;
    }
    super.setBottomIconToEnabled();
  }

  getDisabledReason(): string | null {
    if (!keepTrackApi.getSensorManager().isSensorSelected() || this.hasSomethingToPlot_()) {
      return null;
    }

    return l('errorMsgs.addSatellitesOrSelect');
  }

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, this.uiManagerFinal_.bind(this));
    EventBus.getInstance().on(EventBusEvent.selectSatData, this.onSelectSatData_.bind(this));
    EventBus.getInstance().on(EventBusEvent.onWatchlistUpdated, this.refreshIconState_.bind(this));
    EventBus.getInstance().on(EventBusEvent.resize, () => this.resizeCanvas_());
    // The window is anchored at the clock: a jump must redraw it
    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, this.scheduleRedrawForClockJump_.bind(this));
  }

  private uiManagerFinal_(): void {
    getEl(`${PassTimelinePlugin.MENU_ID}-secondary`)?.classList.add('kt-ui-v13');

    this.canvas_ = getEl(PassTimelinePlugin.CANVAS_ID) as HTMLCanvasElement;
    this.canvasStatic_ = getEl(PassTimelinePlugin.CANVAS_STATIC_ID) as HTMLCanvasElement;
    this.ctx_ = this.canvas_.getContext('2d') as CanvasRenderingContext2D;
    this.ctxStatic_ = this.canvasStatic_.getContext('2d') as CanvasRenderingContext2D;

    this.bindNumberSetting_('pass-timeline-setting-total-length', 'calculationLength', () => this.lengthOfLookAngles_, (v) => {
      this.lengthOfLookAngles_ = v as Hours;
    });
    this.bindNumberSetting_('pass-timeline-setting-interval', 'calculationInterval', () => this.angleCalculationInterval_, (v) => {
      this.angleCalculationInterval_ = v as Seconds;
    });
    this.bindNumberSetting_('pass-timeline-setting-bad-length', 'badPassLength', () => this.lengthOfBadPass_, (v) => {
      this.lengthOfBadPass_ = v as Seconds;
    });
    this.bindNumberSetting_('pass-timeline-setting-avg-length', 'avgPassLength', () => this.lengthOfAvgPass_, (v) => {
      this.lengthOfAvgPass_ = v as Seconds;
    });
  }

  /** A number greater than zero recalculates the plot; anything else toasts and restores the previous value. */
  private bindNumberSetting_(inputId: string, labelKey: string, get: () => number, set: (value: number) => void): void {
    const input = getEl(inputId) as HTMLInputElement | null;

    input?.addEventListener('change', () => {
      const message = l('errorMsgs.invalidSetting').replace('{setting}', l(`labels.${labelKey}`));
      const value = readPositiveNumberInput(input, get(), message);

      if (value === null) {
        return;
      }

      set(value);
      this.ctxStatic_.reset();
      this.updateTimeline();
    });
  }

  private onSelectSatData_(sat: BaseObject | null): void {
    this.refreshIconState_();

    if (this.isMenuButtonActive && sat) {
      this.ctxStatic_.reset();
      this.updateTimeline();
      this.canvas_.style.display = 'block';
    }
  }

  private refreshIconState_(): void {
    if (!this.hasSomethingToPlot_()) {
      this.setBottomIconToDisabled();
    } else if (this.verifySensorSelected(false)) {
      this.setBottomIconToEnabled();
    }
  }

  private scheduleRedrawForClockJump_(): void {
    if (!this.isMenuButtonActive) {
      return;
    }
    if (this.redrawTimer_ !== null) {
      clearTimeout(this.redrawTimer_);
    }
    this.redrawTimer_ = setTimeout(() => {
      this.redrawTimer_ = null;
      if (this.isMenuButtonActive) {
        this.updateTimeline();
      }
    }, PassTimelinePlugin.CLOCK_JUMP_REDRAW_DELAY_MS_);
  }

  updateTimeline(): void {
    try {
      if (!keepTrackApi.getSensorManager().isSensorSelected() || !this.isMenuButtonActive) {
        return;
      }
      this.lastPasses = this.calculatePasses();
      this.drawTimeline_(this.lastPasses);
    } catch (e) {
      errorManagerInstance.info(String(e));
    }
  }

  /** Passes over the current sensor for every row, from the sim clock forward. */
  calculatePasses(): SatellitePasses[] {
    const result: SatellitePasses[] = [];
    const sensor = getSensor();

    if (!sensor) {
      return result;
    }

    const catalog = keepTrackApi.getCatalogManager();
    const timeManager = keepTrackApi.getTimeManager();

    for (const id of this.rowIds()) {
      const satellite = catalog.getSat(id);

      if (!satellite) {
        continue;
      }

      const row: SatellitePasses = { satellite, passes: [] };

      // Out of range: keep the row as the gray "No Passes" bar
      if (sensor.maxRng < satellite.perigee && (!sensor.maxRng2 || sensor.maxRng2 < satellite.perigee)) {
        result.push(row);
        continue;
      }

      row.passes = findPasses(
        this.lengthOfLookAngles_ * 60 * 60,
        this.angleCalculationInterval_,
        satellite.period,
        (offsetMs) => timeManager.getOffsetTimeObj(offsetMs),
        (time) => PassTimelinePlugin.isInView(time, satellite.satrec, sensor),
      );
      result.push(row);
    }

    return result;
  }

  static isInView(now: Date, satrec: SatelliteRecord, sensor: DetailedSensor): boolean {
    return SatMath.checkIsInView(sensor, SatMath.getRae(now, satrec, sensor));
  }

  private drawTooltip_(text: string, mouseX: number, mouseY: number): void {
    this.ctx_.font = '14px Consolas';
    const boxWidth = this.ctx_.measureText(text).width;

    this.ctx_.fillStyle = 'rgb(255, 255, 255)';
    this.ctx_.fillRect(mouseX - boxWidth / 2 - 6, mouseY - 30, boxWidth + 12, 24);
    this.ctx_.fillStyle = 'rgb(31, 51, 71)';
    this.ctx_.fillRect(mouseX - boxWidth / 2 - 3, mouseY - 27, boxWidth + 6, 18);
    this.ctx_.fillStyle = 'rgb(255, 255, 255)';
    this.ctx_.fillText(text, mouseX - boxWidth / 2, mouseY - 15);
    this.canvas_.style.cursor = 'pointer';
  }

  private drawTimeline_(rows: SatellitePasses[]): void {
    // Clone the canvas element to remove all event listeners
    const newCanvas = this.canvas_.cloneNode(true) as HTMLCanvasElement;

    this.canvas_.parentNode?.replaceChild(newCanvas, this.canvas_);
    this.canvas_ = newCanvas;
    this.ctx_ = this.canvas_.getContext('2d') as CanvasRenderingContext2D;
    this.drawEvents_ = {};

    const leftOffset = this.canvas_.width * 0.15;
    const width = this.canvas_.width * 0.75;
    const height = this.canvas_.height * 0.85;
    const simTime = getSimTime();
    const startTime = simTime.getTime();
    const endTime = startTime + this.lengthOfLookAngles_ * 60 * 60 * 1000;

    this.ctx_.reset();
    this.ctx_.fillStyle = 'rgb(58, 58, 58)';
    this.ctx_.fillRect(leftOffset, 0, width, height - 15);

    const yStep = height / (rows.length + 1);
    const xScale = width / (endTime - startTime);

    // Time axis
    this.ctx_.strokeStyle = 'rgb(255, 255, 255)';
    this.ctx_.lineWidth = 5;
    this.ctx_.beginPath();
    this.ctx_.moveTo(leftOffset, height - 20);
    this.ctx_.lineTo(leftOffset + width, height - 20);
    this.ctx_.stroke();

    for (let i = 0; i <= this.lengthOfLookAngles_; i++) {
      const x = leftOffset + i * 60 * 60 * 1000 * xScale;

      this.ctx_.lineWidth = 5;
      this.ctx_.beginPath();
      this.ctx_.moveTo(x, height - 25);
      this.ctx_.lineTo(x, height - 15);
      this.ctx_.strokeStyle = 'rgb(255, 255, 255)';
      this.ctx_.stroke();

      this.ctx_.lineWidth = 1;
      this.ctx_.beginPath();
      this.ctx_.moveTo(x, height - 15);
      this.ctx_.lineTo(x, 0);
      this.ctx_.stroke();

      this.ctx_.font = '14px Consolas';
      this.ctx_.fillStyle = 'rgb(255, 255, 255)';
      this.ctx_.fillText(`${(simTime.getUTCHours() + i) % 24}h`, x - 10, height);
    }

    rows.forEach((row, index) => {
      const y = (index + 1) * yStep;

      this.ctx_.fillStyle = 'rgb(255, 255, 255)';
      this.ctx_.font = '14px Consolas';
      this.ctx_.fillText(row.satellite.sccNum, leftOffset - 150, y + 5);

      row.passes.forEach((pass) => {
        const passStart = pass.start.getTime();
        const passEnd = pass.end.getTime();
        const x1 = leftOffset + (passStart - startTime) * xScale;
        const x2 = leftOffset + (passEnd - startTime) * xScale;

        this.ctx_.fillStyle = PASS_COLORS[classifyPass((passEnd - passStart) / 1000, this.lengthOfBadPass_, this.lengthOfAvgPass_)];
        this.ctx_.fillRect(x1, y - 10, x2 - x1, 20);

        const hitTest = (mouseX: number, mouseY: number): boolean => {
          if (mouseX >= x1 - 10 && mouseX <= x2 + 10 && mouseY >= y - 10 && mouseY <= y + 10) {
            const from = new Date(passStart).toISOString().slice(11, 19);
            const to = new Date(passEnd).toISOString().slice(11, 19);

            this.drawTooltip_(`${row.satellite.sccNum}: ${from} - ${to}`, mouseX, mouseY);

            return true;
          }

          return false;
        };

        this.drawEvents_[`${index}-${passStart}-${passEnd}`] = hitTest;

        // Clicking a pass jumps the clock to its start and selects the satellite
        this.canvas_.addEventListener('click', (event) => {
          const rect = this.canvas_.getBoundingClientRect();

          if (hitTest(event.clientX - rect.left, event.clientY - rect.top)) {
            jumpToTime(passStart);
            this.requirePlugin_('SelectSatManager').selectSat(row.satellite.id);
          }
        });
      });

      if (row.passes.length === 0) {
        this.ctx_.fillStyle = 'rgba(200, 200, 200, 0.2)';
        this.ctx_.fillRect(leftOffset, y - 10, width, 20);

        this.drawEvents_[`${index}-${row.satellite.id}-no-passes`] = (mouseX: number, mouseY: number): boolean => {
          if (mouseX >= leftOffset && mouseX <= leftOffset + width && mouseY >= y - 10 && mouseY <= y + 10) {
            this.drawTooltip_(`${row.satellite.sccNum}: ${l('msgs.noPasses')}`, mouseX, mouseY);

            return true;
          }

          return false;
        };
      }
    });

    this.canvas_.addEventListener('mousemove', (event) => this.handleOnMouseMove_(event));

    // Keep the static frame so hover tooltips can be redrawn without recomputing
    this.ctxStatic_ = this.canvasStatic_.getContext('2d') as CanvasRenderingContext2D;
    this.ctxStatic_.drawImage(this.canvas_, 0, 0);
  }

  private handleOnMouseMove_(event: MouseEvent): void {
    this.ctx_.reset();
    this.ctx_.drawImage(this.canvasStatic_, 0, 0);

    const rect = this.canvas_.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const mouseY = event.clientY - rect.top;
    let isHovering = false;

    for (const hitTest of Object.values(this.drawEvents_)) {
      isHovering = hitTest(mouseX, mouseY) || isHovering;
    }

    if (!isHovering) {
      this.canvas_.style.cursor = 'default';
    }
  }

  private resizeCanvas_(isForceWidescreen = false): void {
    const menu = getEl(PassTimelinePlugin.MENU_ID);

    if (!menu || menu.style.display === 'none' || !this.canvas_) {
      return;
    }

    if (isForceWidescreen || window.innerWidth > window.innerHeight) {
      menu.style.width = `${window.innerWidth}px`;
      this.canvas_.width = window.innerWidth;
      this.canvas_.height = window.innerHeight;
    } else {
      settingsManager.mapWidth = settingsManager.mapHeight * 2;
      menu.style.width = `${settingsManager.mapWidth}px`;
      this.canvas_.width = window.innerWidth;
      this.canvas_.style.width = `${window.innerWidth}px`;
      this.canvas_.height = window.innerHeight - 100;
      this.canvas_.style.height = `${window.innerHeight - 100}px`;
    }

    this.canvasStatic_.width = this.canvas_.width;
    this.canvasStatic_.height = this.canvas_.height;

    this.updateTimeline();
  }
}

declare module '@keeptrack/plugin-api' {
  interface PluginApiMap {
    PassTimelinePlugin: PassTimelinePlugin;
  }
}
