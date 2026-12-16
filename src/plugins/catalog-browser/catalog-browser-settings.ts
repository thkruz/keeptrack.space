// Ensure imports are type only to avoid circular dependencies
import type { PluginConfiguration } from '@keeptrack/plugin-api';

export interface CatalogBrowserConfiguration extends PluginConfiguration {
  hideKeepTrackCatalogs: boolean;
}

export const catalogBrowserConfigurationDefaults: CatalogBrowserConfiguration = {
  enabled: true,
  hideKeepTrackCatalogs: false,
};
