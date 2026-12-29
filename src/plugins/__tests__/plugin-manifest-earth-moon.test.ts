import { afterEach, describe, expect, it, vi } from 'vitest';

const load = async (scope: string) => {
  vi.resetModules();
  vi.stubGlobal('__PRODUCT_SCOPE__', scope);

  return import('@app/plugins/plugin-manifest');
};
const LEFT_OUT = ['Astronomy', 'CuriosityScene', 'StarManagementPlugin'];

describe('plugin manifest of a build about Earth and the Moon', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('leaves out only the plugins about other worlds and the night sky', async () => {
    const all = (await load('solar-system')).pluginManifest.map(({ configKey }) => configKey);
    const some = (await load('earth-moon')).pluginManifest.map(({ configKey }) => configKey);

    expect(all.filter((key) => !some.includes(key)).sort()).toEqual(LEFT_OUT);
    expect(some.filter((key) => !all.includes(key))).toEqual([]);
  });

  it('names the shortened menus in the Plugin Manager', async () => {
    const names = async (scope: string) => (await load(scope)).pluginManifest.filter(({ labelKey }) => labelKey).map(({ configKey }) => configKey);

    expect(await names('solar-system')).toEqual([]);
    expect((await names('earth-moon')).sort()).toEqual(['DeepSpaceMissionsPlugin', 'PlanetsMenuPlugin']);
  });
});
