import { SatMath } from '@app/app/analysis/sat-math';
import { DetailedSensor } from '@app/app/sensors/DetailedSensor';
import { MenuMode, ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { TimeManager } from '@app/engine/core/time-manager';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { IHelpConfig } from '@app/engine/plugins/core/plugin-capabilities';
import { brandedCanvasDataUrl } from '@app/engine/utils/branding';
import { html } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { getEl } from '@app/engine/utils/get-el';
import { readPositiveNumberInput } from '@app/engine/utils/positive-number-input';
import { shake } from '@app/engine/utils/shake';
import { t7e } from '@app/locales/keys';
import { BaseObject, Degrees, Hours, Kilometers, MILLISECONDS_PER_SECOND, Satellite, SatelliteRecord, Seconds } from '@ootk/src/main';
import viewTimelinePng from '@public/img/icons/view_timeline2.png';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';
import { SelectSatManager } from '../select-sat-manager/select-sat-manager';
import { WatchlistPlugin } from '../watchlist/watchlist';
import './satellite-timeline.css';

interface Pass {
  start: Date;
  end: Date;
}

interface SatellitePasses {
  satellite: Satellite;
  passes: Pass[];
}

export class SatelliteTimeline extends KeepTrackPlugin {
  readonly id = 'SatelliteTimeline';
  /** Delay that coalesces repeated clock changes into one redraw. */
  private static readonly CLOCK_JUMP_REDRAW_DELAY_MS_ = 150;
  dependencies_ = ['SelectSatManager'];
  optionalDependencies_ = ['WatchlistPlugin'];
  private canvas_!: HTMLCanvasElement;
  private ctx_!: CanvasRenderingContext2D;
  private canvasStatic_!: HTMLCanvasElement;
  private ctxStatic_!: CanvasRenderingContext2D;
  private drawEvents_: { [key: string]: (mouseX: number, mouseY: number) => boolean } = {};
  private lengthOfLookAngles_ = 6 as Hours;
  private lengthOfBadPass_ = 120 as Seconds;
  private lengthOfAvgPass_ = 240 as Seconds;
  private angleCalculationInterval_ = <Seconds>30;

  isRequireSensorSelected = true;
  isIconDisabled = true;
  isIconDisabledOnLoad = true;

  menuMode: MenuMode[] = [MenuMode.DISPLAY, MenuMode.ALL];

  getHelpConfig(): IHelpConfig {
    return {
      title: t7e('plugins.SatelliteTimeline.title'),
      sections: [
        {
          heading: t7e('help.overview'),
          content: t7e('plugins.SatelliteTimeline.help.overview'),
          image: {
            src: 'img/help/timeline-satellite/timeline-satellite-menu.png',
            alt: t7e('plugins.SatelliteTimeline.help.imgAlt'),
            caption: t7e('plugins.SatelliteTimeline.help.imgCaption'),
          },
        },
        {
          heading: t7e('plugins.SatelliteTimeline.help.readingHeading'),
          content: t7e('plugins.SatelliteTimeline.help.reading'),
        },
        {
          heading: t7e('plugins.SatelliteTimeline.help.settingsHeading'),
          content: t7e('plugins.SatelliteTimeline.help.settings'),
        },
        {
          heading: t7e('help.howToUse'),
          content: t7e('plugins.SatelliteTimeline.help.howToUse'),
        },
      ],
      tips: [t7e('plugins.SatelliteTimeline.help.tip1'), t7e('plugins.SatelliteTimeline.help.tip2')],
    };
  }

  bottomIconImg = viewTimelinePng;
  bottomIconCallback: () => void = () => {
    if (!this.verifySensorSelected()) {
      return;
    }

    if (!this.hasSomethingToPlot_()) {
      ServiceLocator.getUiManager().toast(t7e('plugins.SatelliteTimeline.errorMsgs.addSatellitesOrSelect'), ToastMsgType.caution);
      shake(getEl(this.bottomIconElementName));
      // Nothing to plot: refuse the open, as the no-sensor case does. The icon normally stays disabled (see
      // setBottomIconToEnabled) so the menu never opens; this covers an icon enabled before the list emptied.
      this.setBottomIconToUnselected();

      return;
    }

    if (!this.isMenuButtonActive) {
      return;
    }
    this.resizeCanvas_();
  };

  /** True when there is at least one row to draw: a watchlist entry or a selected satellite. */
  private hasSomethingToPlot_(): boolean {
    const watchlistLength = this.optionalPlugin_('WatchlistPlugin')?.watchlistList.length ?? 0;
    const selectedSat = this.requirePlugin_('SelectSatManager')?.selectedSat ?? -1;

    return watchlistLength > 0 || selectedSat !== -1;
  }

  /**
   * Choosing a sensor enables the icon in the base plugin, but with nothing to plot the menu would open on an empty
   * canvas. Keep it disabled until there is a watchlist entry or a selection (getDisabledReason explains the click).
   */
  setBottomIconToEnabled(): void {
    if (!this.hasSomethingToPlot_()) {
      return;
    }
    super.setBottomIconToEnabled();
  }

  getDisabledReason(): string | null {
    // The missing sensor is explained by the base plugin first
    if (!ServiceLocator.getSensorManager().isSensorSelected() || this.hasSomethingToPlot_()) {
      return null;
    }

    return t7e('plugins.SatelliteTimeline.errorMsgs.addSatellitesOrSelect');
  }

  sideMenuElementName = 'satellite-timeline-menu';
  sideMenuElementHtml = html`
    <div class="row"></div>
    <div class="row" style="margin: 0;">
      <canvas id="satellite-timeline-canvas"></canvas>
      <canvas id="satellite-timeline-canvas-static" style="display: none;"></canvas>
    </div>`;
  sideMenuSecondaryHtml: string = html`
    <section class="kt-section">
      <div class="kt-section-label">${t7e('plugins.SatelliteTimeline.sections.settings')}</div>
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input id="satellite-timeline-setting-total-length" value="${this.lengthOfLookAngles_.toString()}" type="text"
            style="text-align: center;"
          />
          <label for="satellite-timeline-setting-total-length" class="active">${t7e('plugins.SatelliteTimeline.labels.calculationLength')}</label>
        </div>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input id="satellite-timeline-setting-interval" value="${this.angleCalculationInterval_.toString()}" type="text"
            style="text-align: center;"
          />
          <label for="satellite-timeline-setting-interval" class="active">${t7e('plugins.SatelliteTimeline.labels.calculationInterval')}</label>
        </div>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input id="satellite-timeline-setting-bad-length" value="${this.lengthOfBadPass_.toString()}" type="text"
            style="text-align: center;"
          />
          <label for="satellite-timeline-setting-bad-length" class="active">${t7e('plugins.SatelliteTimeline.labels.badPassLength')}</label>
        </div>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input id="satellite-timeline-setting-avg-length" value="${this.lengthOfAvgPass_.toString()}" type="text"
            style="text-align: center;"
          />
          <label for="satellite-timeline-setting-avg-length" class="active">${t7e('plugins.SatelliteTimeline.labels.avgPassLength')}</label>
        </div>
      </div>
    </section>`;
  sideMenuSecondaryOptions = {
    width: 350,
    leftOffset: 0,
    zIndex: 10,
  };
  downloadIconCb = () => {
    const canvas = document.getElementById('satellite-timeline-canvas') as HTMLCanvasElement;
    const image = brandedCanvasDataUrl(canvas).replace('image/png', 'image/octet-stream');
    const link = document.createElement('a');

    link.href = image;
    link.download = `sensor-${ServiceLocator.getSensorManager().getSensor()?.uiName ?? 'unknown'}-timeline.png`;
    link.click();
  };

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => {
      // v13 marker: the wrappers are generated, not authored
      getEl('satellite-timeline-menu')?.classList.add('kt-ui-v13');
      getEl('satellite-timeline-menu-secondary')?.classList.add('kt-ui-v13');

      this.canvas_ = <HTMLCanvasElement>getEl('satellite-timeline-canvas');
      this.canvasStatic_ = <HTMLCanvasElement>getEl('satellite-timeline-canvas-static');
      this.ctx_ = this.canvas_.getContext('2d')!;
      this.ctxStatic_ = this.canvasStatic_.getContext('2d')!;

      this.bindNumberSetting_(
        'satellite-timeline-setting-total-length',
        'calculationLength',
        () => this.lengthOfLookAngles_,
        (v) => {
          this.lengthOfLookAngles_ = v as Hours;
        }
      );
      this.bindNumberSetting_(
        'satellite-timeline-setting-interval',
        'calculationInterval',
        () => this.angleCalculationInterval_,
        (v) => {
          this.angleCalculationInterval_ = v as Seconds;
        }
      );
      this.bindNumberSetting_(
        'satellite-timeline-setting-bad-length',
        'badPassLength',
        () => this.lengthOfBadPass_,
        (v) => {
          this.lengthOfBadPass_ = v as Seconds;
        }
      );
      this.bindNumberSetting_(
        'satellite-timeline-setting-avg-length',
        'avgPassLength',
        () => this.lengthOfAvgPass_,
        (v) => {
          this.lengthOfAvgPass_ = v as Seconds;
        }
      );
    });
  }

  /**
   * Wire a numeric settings field: a number greater than zero recalculates the plot; anything else toasts, restores
   * the previous value and leaves the plot alone.
   */
  private bindNumberSetting_(inputId: string, labelKey: string, get: () => number, set: (value: number) => void): void {
    const input = getEl(inputId) as HTMLInputElement;

    input.addEventListener('change', () => {
      const label = t7e(`plugins.SatelliteTimeline.labels.${labelKey}` as Parameters<typeof t7e>[0]);
      const value = readPositiveNumberInput(input, get(), t7e('plugins.SatelliteTimeline.errorMsgs.invalidSetting').replace('{setting}', label));

      if (value === null) {
        return;
      }

      set(value);
      this.ctxStatic_.reset();
      this.updateTimeline();
    });
  }

  addJs(): void {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.selectSatData, (sat: BaseObject) => {
      if (!sat && this.optionalPlugin_('WatchlistPlugin')?.watchlistList.length === 0) {
        this.setBottomIconToDisabled();
      } else if (this.verifySensorSelected(false)) {
        this.setBottomIconToEnabled();
      }

      if (this.isMenuButtonActive) {
        if (sat) {
          this.ctxStatic_.reset();
          this.updateTimeline();
          this.canvas_.style.display = 'block';
        }
      }
    });
    EventBus.getInstance().on(EventBusEvent.onWatchlistUpdated, this.onWatchlistUpdated_.bind(this));
    EventBus.getInstance().on(EventBusEvent.resize, this.resizeCanvas_.bind(this));
    // The window is anchored at the clock: a jump must redraw it, or the old axis and bars stay up
    EventBus.getInstance().on(EventBusEvent.staticOffsetChange, this.scheduleRedrawForClockJump_.bind(this));
  }

  private redrawTimer_: ReturnType<typeof setTimeout> | null = null;

  /** Coalesce a burst of clock changes (time slider drag) into one redraw while the menu is open. */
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
    }, SatelliteTimeline.CLOCK_JUMP_REDRAW_DELAY_MS_);
  }

  private onWatchlistUpdated_(watchlistList: number[]) {
    if (watchlistList.length === 0 && this.requirePlugin_('SelectSatManager')?.selectedSat === -1) {
      this.setBottomIconToDisabled();
    } else if (this.verifySensorSelected(false)) {
      this.setBottomIconToEnabled();
    }
  }

  updateTimeline(): void {
    try {
      if (ServiceLocator.getSensorManager().isSensorSelected() === false) {
        return;
      }
      if (!this.isMenuButtonActive) {
        return;
      }

      const passes = this.calculatePasses_();

      this.drawTimeline_(passes);
    } catch (e) {
      errorManagerInstance.info(e);
    }
  }

  private static getTimelineSatelliteIds_(): number[] {
    const satellites =
      PluginRegistry.getPlugin(WatchlistPlugin)
        ?.getSatellites()
        .concat(PluginRegistry.getPlugin(SelectSatManager)?.selectedSat ?? -1)
        .filter((sat, index, list) => sat !== -1 && list.indexOf(sat) === index) ?? []; // A selected satellite on the watchlist is one row

    return satellites;
  }

  private findPasses_(satellite: Satellite, sensor: DetailedSensor, sensorPass: SatellitePasses): void {
    // SensorManager.updateSensorUiStyling([sensor]);
    let offset = 0;

    const durationInSeconds = this.lengthOfLookAngles_ * 60 * 60;
    let isInView = false;
    let isEnterView = false;
    let isExitView = false;
    let startTime: Date | null = null;

    for (let i = 0; i < durationInSeconds; i += this.angleCalculationInterval_) {
      // 5second Looks
      offset = i * 1000; // Offset in seconds (msec * 1000)
      const now = ServiceLocator.getTimeManager().getOffsetTimeObj(offset);
      const multiSitePass = SatelliteTimeline.propagateMultiSite(now, satellite.satrec, sensor);

      // Check if in FOV
      if (multiSitePass.time && !isInView) {
        startTime = new Date(multiSitePass.time);
        isInView = true;
        isEnterView = true;
      }

      if (!multiSitePass.time && isInView) {
        isExitView = true;
        isInView = false;
        // Jump 3/4th to the next orbit
        i += satellite.period * 60 * 0.75;
      }

      if (SatelliteTimeline.isPassComplete_(isEnterView, isExitView, i, durationInSeconds - this.angleCalculationInterval_)) {
        sensorPass.passes.push({
          start: startTime!,
          end: now,
        });
        isEnterView = false;
        isExitView = false;
      }
    }
  }

  private static isPassComplete_(isEnterView: boolean, isExitView: boolean, i: number, lastStart: number): boolean {
    return (isEnterView && isExitView) || (isEnterView && i === lastStart);
  }

  private calculatePasses_(): SatellitePasses[] {
    const satellitePasses: SatellitePasses[] = [];
    const sensor = ServiceLocator.getSensorManager().getSensor();

    if (!sensor) {
      return satellitePasses;
    }

    const satellites = SatelliteTimeline.getTimelineSatelliteIds_();

    for (const sat of satellites) {
      const satellite = ServiceLocator.getCatalogManager().getSat(sat);

      if (!satellite) {
        continue;
      }

      const sensorPass: SatellitePasses = {
        satellite,
        passes: [],
      };

      // Skip if satellite is above the max range of the sensor
      // Out of range: keep the satellite's row as the gray "No Passes" bar the help text promises
      if (sensor.maxRng < satellite.perigee && (!sensor.maxRng2 || sensor.maxRng2 < satellite.perigee)) {
        satellitePasses.push(sensorPass);
        continue;
      }

      this.findPasses_(satellite, sensor, sensorPass);

      satellitePasses.push(sensorPass);
    }

    return satellitePasses;
  }

  static propagateMultiSite(now: Date, satrec: SatelliteRecord, sensor: DetailedSensor) {
    // Setup Realtime and Offset Time
    const aer = SatMath.getRae(now, satrec, sensor);

    if (SatMath.checkIsInView(sensor, aer)) {
      return {
        time: now,
        el: aer.el,
        az: aer.az,
        rng: aer.rng,
        objName: null,
      };
    }

    return {
      time: null,
      el: <Degrees>0,
      az: <Degrees>0,
      rng: <Kilometers>0,
      objName: null,
    };
  }

  private resetCanvas_(): void {
    // Clone the canvas element to remove all event listeners
    const oldCanvas = this.canvas_;
    const newCanvas = oldCanvas.cloneNode(true) as HTMLCanvasElement;

    oldCanvas.parentNode?.replaceChild(newCanvas, oldCanvas);
    this.canvas_ = newCanvas;
    this.ctx_ = this.canvas_.getContext('2d')!;

    // Clear the events list
    this.drawEvents_ = {};
  }

  private drawTimeAxis_(timeManager: TimeManager, leftOffset: number, topOffset: number, width: number, height: number, xScale: number): void {
    // Draw time axis
    this.ctx_.strokeStyle = 'rgb(255, 255, 255)';
    this.ctx_.lineWidth = 5; // Increase line width to make it thicker
    this.ctx_.beginPath();
    this.ctx_.moveTo(leftOffset, topOffset + height - 20);
    this.ctx_.lineTo(leftOffset + width, topOffset + height - 20);
    this.ctx_.stroke();

    // Draw hour markers
    for (let i = 0; i <= this.lengthOfLookAngles_; i++) {
      const x = leftOffset + i * 60 * 60 * 1000 * xScale;

      this.ctx_.lineWidth = 5; // Increase line width to make it thicker
      this.ctx_.beginPath();
      this.ctx_.moveTo(x, topOffset + height - 25);
      this.ctx_.lineTo(x, topOffset + height - 15);
      this.ctx_.strokeStyle = 'rgb(255, 255, 255)';
      this.ctx_.stroke();

      // Extend a thin line to the top of the canvas
      this.ctx_.lineWidth = 1;
      this.ctx_.beginPath();
      this.ctx_.moveTo(x, topOffset + height - 15);
      this.ctx_.lineTo(x, topOffset);
      this.ctx_.stroke();

      let hour = timeManager.simulationTimeObj.getUTCHours();

      hour = (hour + i) % 24;

      this.ctx_.font = '14px Consolas';
      this.ctx_.fillStyle = 'rgb(255, 255, 255)';
      this.ctx_.fillText(`${hour}h`, x - 10, topOffset + height);
    }
  }

  private passColor_(passLength: number): string {
    if (passLength < this.lengthOfBadPass_) {
      return 'rgb(255, 42, 4)';
    }
    if (passLength < this.lengthOfAvgPass_) {
      return 'rgb(252, 232, 58)';
    }

    return 'rgb(86, 240, 0)';
  }

  private drawPass_(satellitePass: SatellitePasses, index: number, pass: Pass, y: number, leftOffset: number, startTime: number, xScale: number): void {
    const passStart = pass.start.getTime();
    const passEnd = pass.end.getTime();
    const x1 = leftOffset + (passStart - startTime) * xScale;
    const x2 = leftOffset + (passEnd - startTime) * xScale;

    const passLength = (passEnd - passStart) / MILLISECONDS_PER_SECOND;

    this.ctx_.fillStyle = this.passColor_(passLength);

    this.ctx_.fillRect(x1, y - 10, x2 - x1, 20);

    const drawEvent = (mouseX: number, mouseY: number): boolean => {
      if (mouseX >= x1 - 10 && mouseX <= x2 + 10 && mouseY >= y - 10 && mouseY <= y + 10) {
        const startTime = new Date(passStart).toISOString().slice(11, 19);
        const endTime = new Date(passEnd).toISOString().slice(11, 19);

        // Calculate width of box based on text
        const text = `${satellitePass.satellite.sccNum}: ${startTime} - ${endTime}`;

        this.ctx_.font = '14px Consolas';

        const boxWidth = this.ctx_.measureText(text).width;

        // Draw tooltip box (first box is bigger to make a white border)
        this.ctx_.fillStyle = 'rgb(255, 255, 255)';
        this.ctx_.fillRect(mouseX - boxWidth / 2 - 6, mouseY - 30, boxWidth + 12, 24);
        // Draw tooltip box (second box is smaller to create a border effect)
        this.ctx_.fillStyle = 'rgb(31, 51, 71)';
        this.ctx_.fillRect(mouseX - boxWidth / 2 - 3, mouseY - 27, boxWidth + 6, 18);

        // Draw tooltip text
        this.ctx_.fillStyle = 'rgb(255, 255, 255)';
        this.ctx_.fillText(text, mouseX - boxWidth / 2, mouseY - 15);

        // Make mouse cursor a pointer
        this.canvas_.style.cursor = 'pointer';

        return true;
      }

      return false;
    };

    this.drawEvents_[`${index}-${passStart}-${passEnd}`] = drawEvent;

    // Create an onclick event for each pass
    this.canvas_.addEventListener('click', (event) => {
      const rect = this.canvas_.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;

      // If the mouse is over a pass change the sensor
      if (drawEvent(mouseX, mouseY)) {
        const timeManagerInstance = ServiceLocator.getTimeManager();

        timeManagerInstance.changeSimulationTime(new Date(passStart).getTime());
        timeManagerInstance.calculateSimulationTime();
        this.requirePlugin_('SelectSatManager')?.selectSat(satellitePass.satellite.id);
      }
    });
  }

  private drawNoPassesBar_(satellitePass: SatellitePasses, index: number, y: number, leftOffset: number, width: number): void {
    this.ctx_.fillStyle = 'rgba(200, 200, 200, 0.2)';
    this.ctx_.fillRect(leftOffset, y - 10, width, 20);

    const drawEvent = (mouseX: number, mouseY: number): boolean => {
      if (mouseX >= leftOffset && mouseX <= leftOffset + width && mouseY >= y - 10 && mouseY <= y + 10) {
        const text = `${satellitePass.satellite.sccNum}: ${t7e('plugins.SatelliteTimeline.msgs.noPasses')}`;

        this.ctx_.font = '14px Consolas';

        const boxWidth = this.ctx_.measureText(text).width;

        // Draw tooltip box (first box is bigger to make a white border)
        this.ctx_.fillStyle = 'rgb(255, 255, 255)';
        this.ctx_.fillRect(mouseX - boxWidth / 2 - 6, mouseY - 30, boxWidth + 12, 24);
        // Draw tooltip box (second box is smaller to create a border effect)
        this.ctx_.fillStyle = 'rgb(31, 51, 71)';
        this.ctx_.fillRect(mouseX - boxWidth / 2 - 3, mouseY - 27, boxWidth + 6, 18);

        // Draw tooltip text
        this.ctx_.fillStyle = 'rgb(255, 255, 255)';
        this.ctx_.fillText(text, mouseX - boxWidth / 2, mouseY - 15);

        // Make mouse cursor a pointer
        this.canvas_.style.cursor = 'pointer';

        return true;
      }

      return false;
    };

    this.drawEvents_[`${index}-${satellitePass.satellite.id}-no-passes`] = drawEvent;
  }

  private drawTimeline_(satellitePasses: SatellitePasses[]): void {
    this.resetCanvas_();

    const leftOffset = this.canvas_.width * 0.15;
    const topOffset = 0; // Canvas is already offset from the top
    const width = this.canvas_.width * 0.75;
    const height = this.canvas_.height * 0.85;
    const timeManager = ServiceLocator.getTimeManager();
    const startTime = timeManager.simulationTimeObj.getTime();
    const endTime = startTime + this.lengthOfLookAngles_ * 60 * 60 * 1000; // 24 hours from now

    // clear canvas
    this.ctx_.reset();

    this.ctx_.fillStyle = 'rgb(58, 58, 58)'; // #3a3a3a
    this.ctx_.fillRect(leftOffset, topOffset, width, height - 15);

    const yStep = height / (satellitePasses.length + 1);
    const xScale = width / (endTime - startTime);

    this.drawTimeAxis_(timeManager, leftOffset, topOffset, width, height, xScale);

    // Draw passes for each sensor
    satellitePasses.forEach((satellitePass, index) => {
      const y = topOffset + (index + 1) * yStep;

      // Draw sensor name
      this.ctx_.fillStyle = 'rgb(255, 255, 255)';
      this.ctx_.font = '14px Consolas';
      this.ctx_.fillText(satellitePass.satellite.sccNum, leftOffset - 150, y + 5);

      // Draw passes
      satellitePass.passes.forEach((pass) => {
        this.drawPass_(satellitePass, index, pass, y, leftOffset, startTime, xScale);
      });

      // If no passes draw a light gray bar to indicate no passes
      if (satellitePass.passes.length === 0) {
        this.drawNoPassesBar_(satellitePass, index, y, leftOffset, width);
      }
    });

    // Add one mousemove event
    this.canvas_.addEventListener('mousemove', (event) => {
      this.handleOnMouseMove_(event);
    });

    // Save initial state as staticCtx_ so we can redraw the static elements without clearing the canvas
    this.ctxStatic_ = this.canvasStatic_.getContext('2d')!;
    this.ctxStatic_.drawImage(this.canvas_, 0, 0);
  }

  private handleOnMouseMove_(event: MouseEvent): void {
    // clear canvas
    this.ctx_.reset();

    // Draw static elements
    this.ctx_.drawImage(this.canvasStatic_, 0, 0);

    const rect = this.canvas_.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const mouseY = event.clientY - rect.top;

    let isHoveringOverPass = false;

    for (const key in this.drawEvents_) {
      if (!this.drawEvents_[key]) {
        continue;
      }
      const success = this.drawEvents_[key](mouseX, mouseY);

      isHoveringOverPass = isHoveringOverPass || success;
    }

    if (!isHoveringOverPass) {
      this.canvas_.style.cursor = 'default';
    }
  }

  private resizeCanvas_(isForceWidescreen?: boolean): void {
    isForceWidescreen ??= false;
    const timelineMenuDOM = getEl('satellite-timeline-menu');

    if (!timelineMenuDOM) {
      return;
    }

    // if the canvas is not visible, don't resize it
    if (timelineMenuDOM.style.display === 'none') {
      return;
    }

    if (isForceWidescreen || window.innerWidth > window.innerHeight) {
      timelineMenuDOM.style.width = `${window.innerWidth}px`;

      this.canvas_.width = window.innerWidth;
      this.canvas_.height = window.innerHeight;
    } else {
      settingsManager.mapWidth = settingsManager.mapHeight * 2;
      timelineMenuDOM.style.width = `${settingsManager.mapWidth}px`;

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
