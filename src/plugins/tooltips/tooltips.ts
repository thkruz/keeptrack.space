import { computeSideTooltipPlacement, type SideTooltipRects, Tooltips } from '@app/app/ui/tooltips';
import { MenuMode } from '@app/engine/core/interfaces';
import { KeepTrackPlugin } from '../../engine/plugins/base-plugin';

export { computeSideTooltipPlacement, type SideTooltipRects };

/**
 * Starts the shared Tooltips service. Code that wires or refreshes a tooltip calls Tooltips.getInstance() directly;
 * the forwarding methods remain for plugins that still look this one up.
 */
export class TooltipsPlugin extends KeepTrackPlugin {
  readonly id = 'TooltipsPlugin';
  dependencies_ = [];

  menuMode: MenuMode[] = [];

  addHtml(): void {
    super.addHtml();
    Tooltips.getInstance().install();
  }

  initTooltips(): void {
    Tooltips.getInstance().initTooltips();
  }

  createTooltip(el: HTMLElement | string): void {
    Tooltips.getInstance().createTooltip(el);
  }

  refreshTooltip(el: HTMLElement): void {
    Tooltips.getInstance().refreshTooltip(el);
  }

  hideTooltip(): void {
    Tooltips.getInstance().hideTooltip();
  }

  showTooltip(targetEl: HTMLElement, text: string): void {
    Tooltips.getInstance().showTooltip(targetEl, text);
  }
}

declare module '@app/engine/plugins/plugin-api-map' {
  interface PluginApiMap {
    TooltipsPlugin: TooltipsPlugin;
  }
}
