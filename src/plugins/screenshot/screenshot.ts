/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * screenshots.ts is a plugin that allows users to take high-resolution screenshots
 * of the canvas with the primary logo in the bottom-right corner.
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

import {
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  getContainerRoot,
  html,
  type ICommandPaletteCommand,
  type IContextMenuConfig,
  isSquareScreenshotRequested,
  KeepTrackPlugin,
  MenuMode,
  settingsManager,
  t7e,
  updateGraphicsSettings,
} from '@keeptrack/plugin-api';
import { presentMainCanvas, requireMainCanvas } from '@keeptrack/plugin-api/internal';
import cameraPng from '@public/img/icons/camera.png';

/** Frames drawn at the photo's size before it is saved: edge smoothing starts over at a new size and needs about this many. */
const SETTLE_FRAMES = 16;

export class Screenshot extends KeepTrackPlugin {
  readonly id = 'Screenshot';
  dependencies_ = [];
  optionalDependencies_ = [];

  private t_(key: string): string {
    return t7e(`plugins.Screenshot.${key}` as Parameters<typeof t7e>[0]);
  }

  bottomIconCallback = () => {
    this.saveHiResPhoto('4k');
  };

  logo: HTMLImageElement;

  constructor() {
    super();
    try {
      this.logo = new Image();
      this.logo.onerror = () => {
        errorManagerInstance.warn(this.t_('errorMsgs.primaryLogoFailed'));
      };
      this.logo.src = `${settingsManager.installDirectory}img/logo-primary.png`;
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
        updateGraphicsSettings({ hiResWidth: 1920 });
        updateGraphicsSettings({ hiResHeight: 1080 });
        break;
      case '4k':
        updateGraphicsSettings({ hiResWidth: 3840 });
        updateGraphicsSettings({ hiResHeight: 2160 });
        break;
      case '8k':
        updateGraphicsSettings({ hiResWidth: 7680 });
        updateGraphicsSettings({ hiResHeight: 4320 });
        break;
      default:
        break;
    }

    this.queuedScreenshot_ = true;
    this.framesToSettle_ = settingsManager.temporalAntialiasing === 'off' ? 0 : SETTLE_FRAMES - 1;
  };

  addJs(): void {
    super.addJs();
    // Re-assert after addHtml() resets it from isIconDisabledOnLoad
    this.isIconDisabled = true;
    EventBus.getInstance().on(EventBusEvent.altCanvasResize, () => this.queuedScreenshot_);

    EventBus.getInstance().on(EventBusEvent.endOfDraw, () => {
      if (!this.queuedScreenshot_) {
        return;
      }
      if (this.framesToSettle_ > 0) {
        this.framesToSettle_--;

        return;
      }
      this.takeScreenShot();
    });
  }

  private queuedScreenshot_ = false;
  private framesToSettle_ = 0;

  /**
   * Take a screenshot of the current canvas
   *
   * Canvas is autoresized if queuedScreenshot_ is true at the start of the draw loop.
   * Screenshot is then taken at the end of the draw loop, once the picture has settled at that size
   */
  takeScreenShot() {
    const link = document.createElement('a');

    link.download = 'keeptrack.png';

    link.href = this.watermarkedDataUrl_();
    link.click();
    this.queuedScreenshot_ = false;
    // Briefing step: a view was captured (no catalog subject, matched by order and time)
    this.scope_.reportAction();
  }

  private watermarkedDataUrl_() {
    const canvas = requireMainCanvas();

    // Stage 1: Composite WebGL + plugin overlays onto a source canvas
    const srcCanvas = document.createElement('canvas');

    srcCanvas.width = canvas.width;
    srcCanvas.height = canvas.height;
    const srcCtx = srcCanvas.getContext('2d');

    if (!srcCtx) {
      errorManagerInstance.warn(this.t_('errorMsgs.noCanvasContext'));

      return '';
    }

    presentMainCanvas();
    srcCtx.drawImage(canvas, 0, 0);

    // Allow plugins to draw overlays (e.g. polar view labels) onto the screenshot
    EventBus.getInstance().emit(EventBusEvent.screenshotComposite, srcCtx, srcCanvas.width, srcCanvas.height);

    // Stage 2: Optionally crop to 1:1 square
    const shouldCrop = isSquareScreenshotRequested();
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

    this.drawLogo_(outCtx, outCanvas.width, outCanvas.height);

    getContainerRoot().appendChild(outCanvas);
    const image = outCanvas.toDataURL();

    outCanvas.parentNode!.removeChild(outCanvas);

    return image;
  }

  private drawLogo_(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    if (!this.logo?.naturalWidth || !this.logo.naturalHeight) {
      return;
    }

    const padding = Math.round((height * 50) / 2160);
    const scale = Math.min((height * 200) / 2160 / this.logo.naturalHeight, (width - 2 * padding) / this.logo.naturalWidth);
    const logoWidth = Math.round(this.logo.naturalWidth * scale);
    const logoHeight = Math.round(this.logo.naturalHeight * scale);

    ctx.drawImage(this.logo, width - logoWidth - padding, height - logoHeight - padding, logoWidth, logoHeight);
  }
}

declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    Screenshot: Screenshot;
  }
}
