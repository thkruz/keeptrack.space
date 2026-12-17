import { computeSideTooltipPlacement, KeepTrackPlugin, MenuMode, type SideTooltipRects } from '@keeptrack/plugin-api';
import { Tooltips } from '@keeptrack/plugin-api/internal';

export { computeSideTooltipPlacement, type SideTooltipRects };

/**
 * Starts the shared Tooltips service. Code that wires or refreshes a tooltip calls Tooltips.getInstance() directly;
 * the forwarding methods remain for plugins that still look this one up.
 */
export class TooltipsPlugin extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = ['tooltip'];

  readonly id = 'TooltipsPlugin';
  dependencies_ = [];

  menuMode: MenuMode[] = [];

  protected override onDestroy(): void {
    Tooltips.reset();
  }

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

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api/internal' {
  interface PluginApiMap {
    TooltipsPlugin: TooltipsPlugin;
  }
}
