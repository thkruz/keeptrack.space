import { PLUGIN_API_VERSION } from '@app/plugin-api/version';
import { externalPluginManifest, externalPluginMeta } from '@app/plugins/plugin-manifest.external.generated';
import { PluginManager } from '@app/plugins/plugins';
import { checkDeclaredPluginApi } from '../plugin-api-range';

describe('checkDeclaredPluginApi', () => {
  it('accepts a range that includes the host version', () => {
    expect(checkDeclaredPluginApi('^2.0.0', '2.0.0')).toBe('match');
    expect(checkDeclaredPluginApi('>=2.0.0 <3.0.0', '2.4.1')).toBe('match');
  });

  it('accepts a plugin that was written against a newer minor and reports it', () => {
    expect(checkDeclaredPluginApi('^2.5.0', '2.0.0')).toBe('minor-ahead');
  });

  it('refuses a different major', () => {
    expect(checkDeclaredPluginApi('^1.4.0', '2.0.0')).toBe('major-mismatch');
    expect(checkDeclaredPluginApi('^3.0.0', '2.9.0')).toBe('major-mismatch');
    expect(checkDeclaredPluginApi('<2.0.0', '2.0.0')).toBe('major-mismatch');
  });

  it('reports a missing range and pins the minor for tilde and exact ranges', () => {
    expect(checkDeclaredPluginApi(undefined, '2.0.0')).toBe('missing');
    expect(checkDeclaredPluginApi('~2.3.0', '2.0.0')).toBe('minor-ahead');
    expect(checkDeclaredPluginApi('~2.3.0', '2.3.4')).toBe('match');
    expect(checkDeclaredPluginApi('~2.3', '2.5.0')).toBe('major-mismatch');
    expect(checkDeclaredPluginApi('2.3', '2.5.0')).toBe('major-mismatch');
    expect(checkDeclaredPluginApi('~2', '2.5.0')).toBe('match');
    expect(checkDeclaredPluginApi('^2.3.0', '2.5.0')).toBe('match');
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
    register(`^${PLUGIN_API_VERSION.split('.')[0]}.99.0`);
    expect(ctorSpy).toHaveBeenCalledTimes(1);
  });

  it('refuses a plugin that declares no range and never constructs it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    register(undefined);
    expect(ctorSpy).not.toHaveBeenCalled();
    expect(error.mock.calls.flat().join(' ')).toContain('declares no Plugin API range');
  });

  it('judges the range before the module is downloaded or evaluated', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ossImport = vi.fn(async () => ({}));
    const descriptor = { configKey: 'RangeEarlyPlugin', ossImport, ossClassName: 'Probe', defaultConfig: { enabled: true } };

    externalPluginManifest.push(descriptor as never);
    externalPluginMeta.RangeEarlyPlugin = {
      packageName: 'range-early',
      version: '1.0.0',
      repoUrl: '',
      description: '',
      engine: '*',
      commit: '',
      compatible: true,
      pluginApi: '^1.0.0',
    };
    const resolved = await (PluginManager as unknown as { resolveModule_: (d: unknown) => Promise<unknown> }).resolveModule_(descriptor);

    expect(resolved).toBeNull();
    expect(ossImport).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    delete externalPluginMeta.RangeEarlyPlugin;
  });

  it('refuses a plugin built for another major, names it on the console and keeps the app running', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect(() => register('^1.0.0')).not.toThrow();
    expect(ctorSpy).not.toHaveBeenCalled();
    expect(error.mock.calls.flat().join(' ')).toContain('RangeProbePlugin');
  });
});
