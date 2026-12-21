import { computeSideTooltipPlacement, isPluginLoaded, KeepTrackPlugin, MenuMode, type SideTooltipRects, startTooltips, Tooltips } from '@keeptrack/plugin-api';

export { computeSideTooltipPlacement, type SideTooltipRects };

/**
 * Starts the shared Tooltips service. Code that wires or refreshes a tooltip uses the public Tooltips view directly;
 * the forwarding methods remain for plugins that still look this one up.
 */
export class TooltipsPlugin extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = ['tooltip'];

  readonly id = 'TooltipsPlugin';
  dependencies_ = [];

  menuMode: MenuMode[] = [];

  /**
   * Starts the shared tooltip layer once this plugin is registered; the layer is removed when the plugin is destroyed
   * (startTooltips ties the teardown to this plugin's scope). A disabled plugin never registers, so nothing starts.
   */
  override init(): void {
    super.init();
    if (isPluginLoaded(this.id)) {
      startTooltips(this.scope_);
    }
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
