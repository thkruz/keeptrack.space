/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * screenshots.ts is a plugin that allows users to take high-resolution screenshots
 * of the canvas with optional logos and classification text overlaid.
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General License for more details.
 *
 * You should have received a copy of the GNU Affero General License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { Classification } from '@app/app/ui/classification';
import { MenuMode } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ICommandPaletteCommand, IContextMenuConfig } from '@app/engine/plugins/core/plugin-capabilities';
import { drawBrandUrl } from '@app/engine/utils/branding';
import { html } from '@app/engine/utils/development/formatter';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { KeepTrack } from '@app/keeptrack';
import { t7e } from '@app/locales/keys';
import cameraPng from '@public/img/icons/camera.png';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';
import { SatInfoBox } from '../sat-info-box/sat-info-box';
import { SelectSatManager } from '../select-sat-manager/select-sat-manager';

type CaptionSat_ = { name?: string; sccNum?: string; source?: string };

export class Screenshot extends KeepTrackPlugin {
  readonly id = 'Screenshot';
  dependencies_ = [];

  private t_(key: string): string {
    return t7e(`plugins.Screenshot.${key}` as Parameters<typeof t7e>[0]);
  }

  bottomIconCallback = () => {
    this.saveHiResPhoto('4k');
  };

  logo: HTMLImageElement;
  secondaryLogo: HTMLImageElement;

  constructor() {
    super();
    try {
      this.logo = new Image();
      this.logo.onerror = () => {
        errorManagerInstance.warn(this.t_('errorMsgs.primaryLogoFailed'));
      };
      this.logo.src = `${settingsManager.installDirectory}img/logo-primary.png`;

      if (settingsManager.isShowSecondaryLogo) {
        this.secondaryLogo = new Image();
        this.secondaryLogo.onerror = () => {
          errorManagerInstance.warn(this.t_('errorMsgs.secondaryLogoFailed'));
        };
        this.secondaryLogo.src = `${settingsManager.installDirectory}img/logo-secondary.png`;
      }
    } catch {
      // If the logo fails to load, we will still continue without it.
    }
  }

  // This is 'disabled' since it does not turn green after being clicked like other buttons.
  isIconDisabled = true;

  menuMode: MenuMode[] = [MenuMode.TOOLS, MenuMode.ALL];

  bottomIconImg = cameraPng;

  /**
   * Single-action entry: the resolution submenu is redundant with the command
   * palette (HD/4K/8K commands), so right-click just takes the standard shot.
   */
  getContextMenuConfig(): IContextMenuConfig {
    return {
      level1ElementName: 'save-rmb',
      group: 'more',
      level1Html: html`<li class="rmb-menu-item" id="save-rmb"><a href="#">${this.t_('rmbMenu.title')}</a></li>`,
      order: 20,
      isVisible: () => true,
    };
  }

  onContextMenuAction(targetId: string): void {
    if (targetId === 'save-rmb') {
      this.saveHiResPhoto('4k');
    }
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    return [
      {
        id: 'Screenshot.take4k',
        label: this.t_('commands.take4k'),
        category: 'Export',
        callback: () => this.saveHiResPhoto('4k'),
      },
      {
        id: 'Screenshot.takeHd',
        label: this.t_('commands.takeHd'),
        category: 'Export',
        callback: () => this.saveHiResPhoto('hd'),
      },
      {
        id: 'Screenshot.take8k',
        label: this.t_('commands.take8k'),
        category: 'Export',
        callback: () => this.saveHiResPhoto('8k'),
      },
    ];
  }

  saveHiResPhoto = (resolution: string) => {
    switch (resolution) {
      case 'hd':
        settingsManager.hiResWidth = 1920;
        settingsManager.hiResHeight = 1080;
        break;
      case '4k':
        settingsManager.hiResWidth = 3840;
        settingsManager.hiResHeight = 2160;
        break;
      case '8k':
        settingsManager.hiResWidth = 7680;
        settingsManager.hiResHeight = 4320;
        break;
      default:
        break;
    }

    this.queuedScreenshot_ = true;
  };

  addJs(): void {
    super.addJs();
    // Re-assert after addHtml() resets it from isIconDisabledOnLoad
    this.isIconDisabled = true;
    EventBus.getInstance().on(EventBusEvent.altCanvasResize, () => this.queuedScreenshot_);

    EventBus.getInstance().on(EventBusEvent.endOfDraw, () => {
      if (this.queuedScreenshot_) {
        this.takeScreenShot();
      }
    });
  }

  private queuedScreenshot_ = false;

  /**
   * Take a screenshot of the current canvas
   *
   * Canvas is autoresized if queuedScreenshot_ is true at the start of the draw loop.
   * Screenshot is then taken at the end of the draw loop
   */
  takeScreenShot() {
    const link = document.createElement('a');

    link.download = 'keeptrack.png';

    link.href = this.watermarkedDataUrl_();
    link.click();
    this.queuedScreenshot_ = false;
    // Briefing step: a view was captured (no catalog subject, matched by order and time)
    EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.id);
  }

  private watermarkedDataUrl_() {
    const canvas = ServiceLocator.getRenderer().domElement;

    // Stage 1: Composite WebGL + plugin overlays onto a source canvas
    const srcCanvas = document.createElement('canvas');

    srcCanvas.width = canvas.width;
    srcCanvas.height = canvas.height;
    const srcCtx = srcCanvas.getContext('2d');

    if (!srcCtx) {
      errorManagerInstance.warn(this.t_('errorMsgs.noCanvasContext'));

      return '';
    }

    srcCtx.drawImage(canvas, 0, 0);

    // Allow plugins to draw overlays (e.g. polar view labels) onto the screenshot
    EventBus.getInstance().emit(EventBusEvent.screenshotComposite, srcCtx, srcCanvas.width, srcCanvas.height);

    // Stage 2: Optionally crop to 1:1 square
    const shouldCrop = EventBus.getInstance().methods.screenshotShouldCropSquare();
    let outCanvas: HTMLCanvasElement;
    let outCtx: CanvasRenderingContext2D;

    if (shouldCrop && srcCanvas.width !== srcCanvas.height) {
      const size = Math.min(srcCanvas.width, srcCanvas.height);
      const sx = Math.round((srcCanvas.width - size) / 2);
      const sy = Math.round((srcCanvas.height - size) / 2);

      outCanvas = document.createElement('canvas');
      outCanvas.width = size;
      outCanvas.height = size;
      outCtx = outCanvas.getContext('2d')!;
      outCtx.drawImage(srcCanvas, sx, sy, size, size, 0, 0, size, size);
    } else {
      outCanvas = srcCanvas;
      outCtx = srcCtx;
    }

    const ow = outCanvas.width;
    const oh = outCanvas.height;

    const padding = shouldCrop ? 100 : 50;

    // Stage 2b: Provenance caption (object, simulation time, site, catalog source)
    this.drawCaption_(outCtx, ow, padding, this.gatherCaptionLines_());

    this.drawLogos_(outCtx, ow, oh, padding);

    // Stage 3b: KeepTrack URL (top-right; logos sit bottom, classification top/bottom centre)
    if (!settingsManager.copyrightOveride) {
      drawBrandUrl(outCtx, ow, oh, Math.max(1, ow / 1600), 'top-right');
    }

    Screenshot.drawClassification_(outCtx, ow, oh);

    KeepTrack.getInstance().containerRoot.appendChild(outCanvas);
    const image = outCanvas.toDataURL();

    outCanvas.parentNode!.removeChild(outCanvas);

    return image;
  }

  private drawLogos_(outCtx: CanvasRenderingContext2D, ow: number, oh: number, padding: number): void {
    // Stage 3: Draw logos onto the final output canvas
    const logoHeight = (200 * (settingsManager.hiResWidth ?? 3840)) / 3840;
    let logoWidth: number;

    if (settingsManager.isShowSecondaryLogo && this.secondaryLogo) {
      // Draw secondary logo on the left
      logoWidth = this.secondaryLogo.width * (logoHeight / this.secondaryLogo.height);
      outCtx.drawImage(this.secondaryLogo, padding, oh - logoHeight - padding, logoWidth, logoHeight);
      // Draw primary logo to the right of secondary logo
      logoWidth = this.logo.width * (logoHeight / this.logo.height);
      outCtx.drawImage(this.logo, padding + logoWidth + padding, oh - logoHeight - padding, logoWidth, logoHeight);
    } else {
      // Draw only primary logo on the right
      logoWidth = this.logo.width * (logoHeight / this.logo.height);
      outCtx.drawImage(this.logo, ow - logoWidth - padding, oh - logoHeight - padding, logoWidth, logoHeight);
    }
  }

  private static drawClassification_(outCtx: CanvasRenderingContext2D, ow: number, oh: number): void {
    // Stage 4: Draw classification text
    const { classificationstr, classificationColor } = Screenshot.calculateClassificationText_();

    if (classificationstr !== '') {
      outCtx.font = '24px nasalization';
      outCtx.globalAlpha = 1.0;
      outCtx.fillStyle = classificationColor;

      const textWidth = outCtx.measureText(classificationstr).width;

      outCtx.fillText(classificationstr, ow / 2 - textWidth, oh - 20);
      outCtx.fillText(classificationstr, ow / 2 - textWidth, 34);
    }
  }

  /**
   * Builds the caption lines: selected object, simulation time (UTC), active site and catalog source.
   * Each line is omitted when its data is missing; a failure to read any of it yields fewer lines, never an error.
   */
  gatherCaptionLines_(): string[] {
    const lines: string[] = [];

    try {
      const sat = PluginRegistry.getPlugin(SelectSatManager)?.primarySatObj as CaptionSat_ | undefined;

      this.pushNoradLine_(lines, sat);

      const simTime = ServiceLocator.getTimeManager().simulationTimeObj;

      this.pushUtcLine_(lines, simTime);
      this.pushSiteLine_(lines);
      this.pushElsetAgeLine_(lines, sat, simTime);
      this.pushSourceLine_(lines, sat);
    } catch {
      // Caption data is best effort; the image still exports.
    }

    return lines;
  }

  private pushNoradLine_(lines: string[], sat: CaptionSat_ | undefined): void {
    if (sat?.name && sat.sccNum) {
      lines.push(this.t_('caption.norad').replace('{name}', sat.name).replace('{id}', sat.sccNum));
    }
  }

  private pushUtcLine_(lines: string[], simTime: Date): void {
    if (simTime instanceof Date && !Number.isNaN(simTime.getTime())) {
      lines.push(this.t_('caption.utc').replace('{time}', simTime.toISOString().slice(0, 19)));
    }
  }

  private pushSiteLine_(lines: string[]): void {
    const sensor = ServiceLocator.getSensorManager().getSensor() as { uiName?: string; name?: string } | null;
    const site = sensor?.uiName || sensor?.name;

    if (site) {
      lines.push(this.t_('caption.site').replace('{site}', site));
    }
  }

  private pushElsetAgeLine_(lines: string[], sat: CaptionSat_ | undefined, simTime: Date): void {
    const ageOfElset = (sat as { ageOfElset?: (date: Date) => number } | undefined)?.ageOfElset;

    if (sat?.name && typeof ageOfElset === 'function' && simTime instanceof Date) {
      const ageDays = ageOfElset.call(sat, simTime);

      if (Number.isFinite(ageDays)) {
        const ageText = Math.abs(ageDays) >= 1 ? `${Math.abs(ageDays).toFixed(1)} d` : `${Math.abs(ageDays * 24).toFixed(1)} h`;
        // Negative age: sim time precedes the element epoch, so say so instead of printing "-145.4 d old".
        const key = ageDays < 0 ? 'caption.computedBeforeEpoch' : 'caption.computed';

        lines.push(this.t_(key).replace('{age}', ageText));
      }
    }
  }

  private pushSourceLine_(lines: string[], sat: CaptionSat_ | undefined): void {
    if (sat?.name && sat.source) {
      lines.push(this.t_('caption.source').replace('{source}', SatInfoBox.formatSourceName(sat.source)));
    }
  }

  /** Draws the caption top-left on a translucent black box, below the classification banner when one is set. */
  drawCaption_(ctx: CanvasRenderingContext2D, outputWidth: number, padding: number, lines: string[]): void {
    if (lines.length === 0) {
      return;
    }

    const scale = (settingsManager.hiResWidth ?? 3840) / 3840;
    const fontPx = Math.max(12, Math.round(36 * scale));
    const gap = Math.round(fontPx * 0.4);
    const boxPad = Math.round(fontPx * 0.5);
    const lineHeight = fontPx + gap;

    ctx.save();
    ctx.font = `${fontPx}px nasalization`;

    let top = padding;
    let maxWidth = outputWidth - 2 * padding;
    const { classificationstr } = Screenshot.calculateClassificationText_();

    if (classificationstr !== '') {
      ctx.font = '24px nasalization';
      const classificationWidth = ctx.measureText(classificationstr).width;

      ctx.font = `${fontPx}px nasalization`;
      top = Math.max(padding, 34 + gap);
      maxWidth = outputWidth / 2 - classificationWidth - padding;
    }

    const textWidthLimit = Math.max(0, maxWidth - 2 * boxPad);
    const fitted = lines.map((line) => Screenshot.fitText_(ctx, line, textWidthLimit));
    const boxWidth = Math.max(...fitted.map((line) => ctx.measureText(line).width)) + 2 * boxPad;
    const boxHeight = fitted.length * lineHeight + 2 * boxPad - gap;

    // #325: reset every canvas state that can hide or tint the box, so each capture gets the identical backdrop
    ctx.globalAlpha = 1.0;
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(padding, top, boxWidth, boxHeight);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = Math.max(1, Math.round(fontPx / 18));
    ctx.strokeRect(padding, top, boxWidth, boxHeight);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    fitted.forEach((line, i) => {
      ctx.fillText(line, padding + boxPad, top + boxPad + i * lineHeight);
    });
    ctx.restore();
  }

  private static fitText_(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
    if (ctx.measureText(text).width <= maxWidth) {
      return text;
    }

    let end = text.length;

    while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) {
      end--;
    }

    return `${text.slice(0, end)}…`;
  }

  private static calculateClassificationText_(): { classificationstr: string; classificationColor: string } {
    if (settingsManager.classificationStr === '') {
      return { classificationstr: '', classificationColor: '' };
    }

    return {
      classificationstr: settingsManager.classificationStr ?? '',
      classificationColor: Classification.getColors(settingsManager.classificationStr).backgroundColor,
    };
  }
}
