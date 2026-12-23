import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { hasCommandPaletteCommands } from '@app/engine/plugins/core/plugin-capabilities';
import { settingsManager } from '@app/settings/settings';

export type ToolGroup = 'layers' | 'filters' | 'views';

export const toolTitles = { layers: 'Map layers', filters: 'Catalog filters', views: 'Camera & views' };

interface ControllerTool {
  command: string;
  label: string;
  filter?: string;
  enabled?: () => boolean;
}

// Only offer individual commands that can be completed and reversed from the pad.
// Never open a plugin's desktop form or change which plugins the user has enabled.
const tools: Record<ToolGroup, ControllerTool[]> = {
  layers: [
    { command: 'GraticuleToggle.toggle', label: 'Grid lines' },
    { command: 'NightToggle.toggle', label: 'Light the night side' },
    { command: 'CloudsToggle.toggle', label: 'Clouds', enabled: () => settingsManager.isDrawCloudsMap },
    { command: 'PoliticalMapToggle.toggle', label: 'Country borders', enabled: () => settingsManager.isDrawPoliticalMap },
    { command: 'PoliticalMapToggle.toggleLabels', label: 'Country names', enabled: () => settingsManager.isDrawPoliticalLabels },
    {
      command: 'StarsPlugin.toggleConstellations',
      label: 'Star constellations',
      enabled: () => Boolean((PluginRegistry.getPluginById('StarsPlugin') as unknown as { isConstellationsShown: boolean }).isConstellationsShown),
    },
  ],
  filters: [
    { command: 'FilterMenuPlugin.toggleDebris', label: 'Debris', filter: 'debris' },
    { command: 'FilterMenuPlugin.toggleRocketBodies', label: 'Rocket bodies', filter: 'rocketBodies' },
    { command: 'FilterMenuPlugin.toggleStarlink', label: 'Starlink', filter: 'starlinkSatellites' },
    { command: 'FilterMenuPlugin.toggleLEO', label: 'Low Earth orbit', filter: 'lEOSatellites' },
    { command: 'FilterMenuPlugin.toggleMEO', label: 'Medium Earth orbit', filter: 'mEOSatellites' },
    { command: 'FilterMenuPlugin.toggleGEO', label: 'Geosynchronous orbit', filter: 'gEOSatellites' },
    { command: 'FilterMenuPlugin.toggleHEO', label: 'Highly elliptical orbit', filter: 'hEOSatellites' },
  ],
  views: [
    { command: 'SatelliteFixedView.activate', label: 'Follow orbital frame' },
    { command: 'SatelliteEciView.activate', label: 'Follow inertial frame' },
    { command: 'SatelliteViewPlugin.activate', label: 'First person' },
  ],
};

export function controllerTools(group: ToolGroup, selected: number) {
  if (group === 'views' && selected < 0) {
    return [];
  }

  return tools[group].flatMap(({ command, label, filter, enabled }) => {
    const plugin = PluginRegistry.getPluginById(command.split('.')[0]);

    if (!plugin || plugin.isIconDisabled || !plugin.isGateOpen() || !hasCommandPaletteCommands(plugin)) {
      return [];
    }
    const action = plugin.getCommandPaletteCommands().find((entry) => entry.id === command);

    if (!action || (action.isAvailable && !action.isAvailable())) {
      return [];
    }
    const active = filter ? settingsManager.filter[filter] : (enabled?.() ?? plugin.isMenuButtonActive);

    return [{ command, label, active, run: action.callback }];
  });
}

/** Only expose the requested command family, never the plugin's desktop menu command. */
export function controllerCommands(pluginId: string, prefix: string) {
  const plugin = PluginRegistry.getPluginById(pluginId);

  if (!plugin || plugin.isIconDisabled || !plugin.isGateOpen() || !hasCommandPaletteCommands(plugin)) {
    return [];
  }

  return plugin.getCommandPaletteCommands().filter((entry) => entry.id.startsWith(`${pluginId}.${prefix}`));
}
