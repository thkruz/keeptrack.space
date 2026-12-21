import type { KeepTrackPluginsConfiguration } from '@app/plugins/keeptrack-plugins-configuration';

/*
 * What settings needs to know about the plugin set, registered by the composition root (src/keeptrack.ts) from the
 * plugin manifest before `settingsManager.init()`. Settings never imports the manifest, so neither settings nor the
 * plugin API facade that reads settings pulls any plugin into its module graph.
 */

/**
 * The default plugin configuration (config key to default config). One object for the app's lifetime: settings
 * objects constructed before registration hold this reference and see the defaults once the root registers them.
 */
const defaultPluginConfig_ = {} as KeepTrackPluginsConfiguration;
let alwaysEnabledPluginKeys_: ReadonlySet<string> = Object.freeze(new Set<string>());

export interface PluginSettingsRegistration {
  /** Default config per plugin config key. A key already registered keeps its first default. */
  defaults: Readonly<Record<string, unknown>>;
  /** Config keys of infrastructure plugins that the strict plugin list and persisted toggles never switch off. */
  alwaysEnabled: Iterable<string>;
}

/** Register the plugin defaults and the always-enabled list. Called by the composition root at startup (and by tests). */
export const registerPluginSettings = ({ defaults, alwaysEnabled }: PluginSettingsRegistration): void => {
  const target = defaultPluginConfig_ as unknown as Record<string, unknown>;

  for (const [key, config] of Object.entries(defaults)) {
    if (!(key in target)) {
      target[key] = config;
    }
  }
  alwaysEnabledPluginKeys_ = Object.freeze(new Set(alwaysEnabled));
};

/** The registered default plugin configuration; empty until the composition root registers it. */
export const getDefaultPluginConfig = (): KeepTrackPluginsConfiguration => defaultPluginConfig_;

/** The registered always-enabled config keys (frozen); empty until the composition root registers them. */
export const getAlwaysEnabledPluginKeys = (): ReadonlySet<string> => alwaysEnabledPluginKeys_;
