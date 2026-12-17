import { PLUGIN_API_VERSION } from '@app/plugin-api/version';
import { externalPluginManifest, externalPluginMeta } from '@app/plugins/plugin-manifest.external.generated';
import { PluginManager } from '@app/plugins/plugins';
import { checkDeclaredPluginApi } from '../plugin-api-range';

describe('checkDeclaredPluginApi', () => {
  it('accepts a range that includes the host version', () => {
    expect(checkDeclaredPluginApi('^2.0.0', '2.0.0')).toBe('match');
    expect(checkDeclaredPluginApi('>=2.0.0 <3.0.0', '2.4.1')).toBe('match');
    expect(checkDeclaredPluginApi(undefined, '2.0.0')).toBe('match');
  });

  it('accepts a plugin that was written against a newer minor and reports it', () => {
    expect(checkDeclaredPluginApi('^2.5.0', '2.0.0')).toBe('minor-ahead');
  });

  it('refuses a different major', () => {
    expect(checkDeclaredPluginApi('^1.4.0', '2.0.0')).toBe('major-mismatch');
    expect(checkDeclaredPluginApi('^3.0.0', '2.9.0')).toBe('major-mismatch');
    expect(checkDeclaredPluginApi('<2.0.0', '2.0.0')).toBe('major-mismatch');
  });

  it('flags a range it cannot read', () => {
    expect(checkDeclaredPluginApi('not a range', '2.0.0')).toBe('invalid');
  });
});

describe('PluginManager registration of a community plugin', () => {
  const ctorSpy = vi.fn();

  class Probe {
    constructor() {
      ctorSpy();
    }
    init(): void {}
  }

  const register = (pluginApi: string | undefined): void => {
    const descriptor = { configKey: 'RangeProbePlugin', ossImport: async () => ({}), ossClassName: 'Probe', defaultConfig: { enabled: true } };

    externalPluginManifest.push(descriptor as never);
    externalPluginMeta.RangeProbePlugin = { packageName: 'range-probe', version: '1.0.0', repoUrl: '', description: '', engine: '*', commit: '', compatible: true, pluginApi };
    (PluginManager as unknown as { initPlugin_: (d: unknown, r: unknown) => void }).initPlugin_(descriptor, { mod: { Probe }, usedPro: false });
  };

  afterEach(() => {
    externalPluginManifest.length = 0;
    delete externalPluginMeta.RangeProbePlugin;
    ctorSpy.mockClear();
    vi.restoreAllMocks();
  });

  it('constructs a plugin whose declared range matches the host', () => {
    register(`^${PLUGIN_API_VERSION}`);
    expect(ctorSpy).toHaveBeenCalledTimes(1);
  });

  it('constructs a plugin that is built for a newer minor', () => {
    register('^2.9.0');
    expect(ctorSpy).toHaveBeenCalledTimes(1);
  });

  it('refuses a plugin built for another major, names it on the console and keeps the app running', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => register('^1.0.0')).not.toThrow();
    expect(ctorSpy).not.toHaveBeenCalled();
    expect(error.mock.calls.flat().join(' ')).toContain('RangeProbePlugin');
  });
});
