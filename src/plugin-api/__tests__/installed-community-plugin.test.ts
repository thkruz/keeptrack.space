/** A community plugin that is in the manifest when the app starts, as after `npm run plugin -- add`. */
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import type { PluginDescriptor } from '@app/plugins/plugin-descriptor';

const INSTALLED = ['InstalledPlugin', 'ImpostorPlugin'];

/** The list of first-party ids is made when these modules load, so each test loads them again with the plugins in place. */
const startApp = async () => {
  vi.resetModules();
  const { PLUGIN_API_VERSION } = await import('@app/plugin-api/version');
  const meta = { packageName: 'x', version: '1.0.0', repoUrl: '', description: '', engine: '*', commit: '', compatible: true, pluginApi: `^${PLUGIN_API_VERSION}` };
  const installed = INSTALLED.map((name) => ({ configKey: name, ossClassName: name, ossImport: () => Promise.resolve({}) }) as unknown as PluginDescriptor);

  vi.doMock('@app/plugins/plugin-manifest.external.generated', () => ({
    externalPluginManifest: installed,
    externalPluginMeta: Object.fromEntries(INSTALLED.map((name) => [name, meta])),
  }));
  const { PluginManager } = await import('@app/plugins/plugins');
  const { pluginManifest } = await import('@app/plugins/plugin-manifest');
  const { PluginRegistry } = await import('@app/engine/core/plugin-registry');
  const base = await import('@app/engine/plugins/base-plugin');
  const access = await import('@app/engine/plugins/plugin-access');

  access.setUnregisteredPluginsFirstPartyForTests(false);
  const load = (name: string, id: string): KeepTrackPlugin | null => {
    const Plugin = class extends base.KeepTrackPlugin {
      readonly id = id;
      dependencies_: string[] = [];
    };
    const descriptor = installed.find((d) => d.configKey === name)!;

    (PluginManager as unknown as { initPlugin_(d: PluginDescriptor, r: object): void }).initPlugin_(descriptor, { mod: { [name]: Plugin }, usedPro: false });

    return (PluginRegistry.getPluginById(id) as KeepTrackPlugin | undefined) ?? null;
  };

  return { load, pluginManifest, ...access };
};

describe('installed community plugin', () => {
  afterEach(() => {
    vi.doUnmock('@app/plugins/plugin-manifest.external.generated');
    vi.resetModules();
  });

  it('loads under its own id, as a community plugin', async () => {
    const { load, pluginManifest, isFirstPartyPluginId, isCommunityPlugin } = await startApp();

    expect(pluginManifest.map((d) => d.configKey)).toContain('InstalledPlugin');
    expect(isFirstPartyPluginId('InstalledPlugin')).toBe(false);
    const plugin = load('InstalledPlugin', 'InstalledPlugin');

    expect(plugin).not.toBeNull();
    expect(isCommunityPlugin(plugin!)).toBe(true);
  });

  it('is still refused under the id of a built-in plugin', async () => {
    const { load, isFirstPartyPluginId } = await startApp();

    expect(isFirstPartyPluginId('SatInfoBoxCore')).toBe(true);
    expect(load('ImpostorPlugin', 'SatInfoBoxCore')).toBeNull();
  });
});
