import { UrlManager } from '@app/engine/input/url-manager';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { SettingsManager } from '@app/settings/settings';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const priv = (settings: SettingsManager) => settings as any;

describe('SettingsManager.loadOverridesFromUrl_', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const encode = (overrides: object) => `settingsManagerOverride=${encodeURIComponent(JSON.stringify(overrides))}`;

  it('applies plugin overrides for known plugins and skips unknown or undefined ones', () => {
    const settings = new SettingsManager();
    const before = priv(settings).plugins.SelectSatManager;

    priv(settings).plugins.Demo = true;
    vi.spyOn(UrlManager, 'getParams').mockReturnValue(['sat=25544', encode({ plugins: { Demo: false, NotAPlugin: true, SelectSatManager: undefined } })]);

    const params = priv(settings).loadOverridesFromUrl_();

    expect(params).toHaveLength(2);
    expect(priv(settings).plugins.Demo).toBe(false);
    expect(priv(settings).plugins.NotAPlugin).toBeUndefined();
    expect(priv(settings).plugins.SelectSatManager).toBe(before);
  });

  it('maps the renamed MissilePlugin key onto MissileSimulatorPlugin', () => {
    const settings = new SettingsManager();

    priv(settings).plugins.MissileSimulatorPlugin = false;
    vi.spyOn(UrlManager, 'getParams').mockReturnValue([encode({ plugins: { MissilePlugin: true } })]);

    priv(settings).loadOverridesFromUrl_();

    expect(priv(settings).plugins.MissileSimulatorPlugin).toBe(true);
    expect(priv(settings).plugins.MissilePlugin).toBeUndefined();
  });

  it('ignores parameters that are not an override and returns them', () => {
    const settings = new SettingsManager();

    vi.spyOn(UrlManager, 'getParams').mockReturnValue(['sat=1', 'zoom']);

    expect(priv(settings).loadOverridesFromUrl_()).toEqual(['sat=1', 'zoom']);
  });
});

describe('SettingsManager.loadPersistedPluginToggles_', () => {
  const stored = (value: string | null) =>
    vi.spyOn(PersistenceManager.getInstance(), 'getItem').mockImplementation((key) => (key === StorageKey.PLUGIN_ENABLE_OVERRIDES ? value : null));

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing when nothing is stored', () => {
    const settings = new SettingsManager();
    const snapshot = JSON.stringify(priv(settings).plugins);

    stored(null);
    priv(settings).loadPersistedPluginToggles_();
    expect(JSON.stringify(priv(settings).plugins)).toBe(snapshot);
  });

  it('ignores corrupt stored JSON', () => {
    const settings = new SettingsManager();
    const snapshot = JSON.stringify(priv(settings).plugins);

    stored('{not json');
    priv(settings).loadPersistedPluginToggles_();
    expect(JSON.stringify(priv(settings).plugins)).toBe(snapshot);
  });

  it('applies stored toggles but never to always-enabled plugins', () => {
    const settings = new SettingsManager();

    priv(settings).plugins.Demo = { enabled: true, extra: 1 };
    const telemetryBefore = priv(settings).plugins.Telemetry;

    stored(JSON.stringify({ Demo: false, Telemetry: false, Fresh: true }));
    priv(settings).loadPersistedPluginToggles_();

    expect(priv(settings).plugins.Demo).toEqual({ enabled: false, extra: 1 });
    expect(priv(settings).plugins.Fresh).toEqual({ enabled: true });
    expect(priv(settings).plugins.Telemetry).toBe(telemetryBefore);
  });
});
