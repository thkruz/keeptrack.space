import * as isThisNodeModule from '@app/engine/utils/isThisNode';
import { SettingsPresets } from '@app/settings/presets/presets';
import { SettingsManager } from '@app/settings/settings';
import { vi } from 'vitest';

describe('SettingsManager.setInstallDirectory_', () => {
  const realWindow = globalThis.window;

  const installDirectoryFor = (host: string, node = false) => {
    (globalThis as { window: unknown }).window = { location: { host } };
    vi.spyOn(isThisNodeModule, 'isThisNode').mockReturnValue(node);
    const settings = new SettingsManager();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (settings as any).installDirectory = undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (settings as any).setInstallDirectory_();

    return settings;
  };

  afterEach(() => {
    (globalThis as { window: unknown }).window = realWindow;
    vi.restoreAllMocks();
  });

  it('serves the production hosts from /app/', () => {
    expect(installDirectoryFor('keeptrack.space').installDirectory).toBe('/app/');
    expect(installDirectoryFor('www.keeptrack.space').installDirectory).toBe('/app/');
  });

  it('uses the test server on localhost under node and the root in a browser', () => {
    expect(installDirectoryFor('localhost', true).installDirectory).toBe('http://127.0.0.1:5544/');
    expect(installDirectoryFor('127.0.0.1', false).installDirectory).toBe('/');
  });

  it('runs offline from the current directory when there is no host', () => {
    const settings = installDirectoryFor('');

    expect(settings.offlineMode).toBe(true);
    expect(settings.isDisableAsciiCatalog).toBe(false);
    expect(settings.installDirectory).toBe('./');
  });

  it('loads the FAC preset for its host and defaults to the root for others', () => {
    const preset = vi.spyOn(SettingsPresets, 'loadPresetFacSat2').mockImplementation(() => undefined);

    expect(installDirectoryFor('poderespacial.fac.mil.co').installDirectory).toBe('/');
    expect(preset).toHaveBeenCalledTimes(1);
    expect(installDirectoryFor('example.org').installDirectory).toBe('/');
    expect(preset).toHaveBeenCalledTimes(1);
  });
});
