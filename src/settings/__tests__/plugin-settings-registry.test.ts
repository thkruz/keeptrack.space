import { readFileSync } from 'node:fs';
import { alwaysEnabledConfigKeys, pluginManifest } from '@app/plugins/plugin-manifest';
import { defaultPlugins } from '@app/settings/default-plugins';
import { getAlwaysEnabledPluginKeys, getDefaultPluginConfig, registerPluginSettings } from '@app/settings/plugin-settings-registry';
import { SettingsManager } from '@app/settings/settings';

/**
 * Settings take the plugin defaults and the always-enabled plugin list from a registry the composition root fills at
 * startup, so src/settings (and the plugin API facade that reads settings) never imports the plugin manifest and,
 * through its loaders, every plugin.
 */
describe('plugin settings registry', () => {
  afterEach(() => {
    registerPluginSettings({ defaults: defaultPlugins, alwaysEnabled: alwaysEnabledConfigKeys() });
  });

  it('settings.ts and core-settings.ts import neither the manifest nor the manifest-derived defaults', () => {
    for (const file of ['src/settings/settings.ts', 'src/settings/core-settings.ts']) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/plugin-manifest|default-plugins/u);
    }
  });

  it('the manifest helper lists exactly the always-enabled descriptors', () => {
    expect(alwaysEnabledConfigKeys()).toEqual(pluginManifest.filter((d) => d.alwaysEnabled).map((d) => d.configKey));
    expect(alwaysEnabledConfigKeys()).toContain('SelectSatManager');
  });

  it('the KeepTrack composition root registers the manifest data before settings init', () => {
    const root = readFileSync('src/keeptrack.ts', 'utf8');
    const register = root.indexOf('registerPluginSettings({ defaults: defaultPlugins, alwaysEnabled: alwaysEnabledConfigKeys() })');
    const init = root.indexOf('settingsManager.init(');

    expect(register).toBeGreaterThan(-1);
    expect(register).toBeLessThan(init);
  });

  it('serves the registered defaults through one stable object, first default per key wins', () => {
    const config = getDefaultPluginConfig() as unknown as Record<string, unknown>;

    expect(getDefaultPluginConfig()).toBe(config);
    expect(Object.keys(config)).toEqual(Object.keys(defaultPlugins));
    expect(new SettingsManager().plugins).toBe(getDefaultPluginConfig());

    registerPluginSettings({ defaults: { SelectSatManager: { enabled: false }, ProbeOnlyPlugin: { enabled: true } }, alwaysEnabled: [] });
    expect(config.SelectSatManager).toEqual(defaultPlugins.SelectSatManager);
    expect(config.ProbeOnlyPlugin).toEqual({ enabled: true });
    delete config.ProbeOnlyPlugin;
  });

  it('serves a frozen always-enabled set', () => {
    registerPluginSettings({ defaults: {}, alwaysEnabled: ['A', 'B'] });
    const keys = getAlwaysEnabledPluginKeys();

    expect([...keys]).toEqual(['A', 'B']);
    expect(Object.isFrozen(keys)).toBe(true);
  });

  it('the strict plugin list exempts the registered keys', () => {
    registerPluginSettings({ defaults: {}, alwaysEnabled: ['SatelliteFov'] });
    const settings = new SettingsManager() as unknown as {
      plugins: Record<string, { enabled: boolean }>;
      isStrictPluginList: boolean;
      loadOverrides_: (o: object) => void;
    };

    settings.plugins = { SatelliteFov: { enabled: true }, SelectSatManager: { enabled: true } };
    settings.isStrictPluginList = true;
    settings.loadOverrides_({ plugins: { SensorFov: { enabled: true } } });

    expect(settings.plugins.SatelliteFov.enabled).toBe(true);
    expect(settings.plugins.SelectSatManager.enabled).toBe(false);
  });
});
