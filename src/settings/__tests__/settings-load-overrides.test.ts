import { errorManagerInstance, LogLevel } from '@app/engine/utils/errorManager';
import { SettingsManager } from '@app/settings/settings';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const makeSettings = (): Loose => new SettingsManager();

describe('SettingsManager.loadOverrides_', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deep merges a nested category and keeps its other keys', () => {
    const settings = makeSettings();
    const keysBefore = Object.keys(settings.graphics);

    settings.loadOverrides_({ graphics: { isEarthGrayScale: true } });

    expect(settings.graphics.isEarthGrayScale).toBe(true);
    expect(keysBefore.length).toBeGreaterThan(5);
    expect(Object.keys(settings.graphics)).toEqual(expect.arrayContaining(keysBefore));
  });

  it('applies flat scalar overrides and deep merges flat object overrides', () => {
    const settings = makeSettings();

    settings.loadOverrides_({ searchLimit: 17, plugins: { SensorFov: { enabled: false } } });

    expect(settings.searchLimit).toBe(17);
    expect(settings.plugins.SensorFov.enabled).toBe(false);
    expect(Object.keys(settings.plugins).length).toBeGreaterThan(1);
  });

  it('replaces an object value with null instead of merging', () => {
    const settings = makeSettings();

    settings.loadOverrides_({ plugins: null });

    expect(settings.plugins).toBeNull();
  });

  it('does not treat a category key as a flat override a second time', () => {
    const settings = makeSettings();
    const keysBefore = Object.keys(settings.graphics);

    settings.loadOverrides_({ graphics: { isEarthGrayScale: true } });

    // A flat pass would overwrite the category with the partial override object and drop most keys.
    expect(keysBefore.length).toBeGreaterThan(5);
    expect(Object.keys(settings.graphics)).toEqual(expect.arrayContaining(keysBefore));
  });

  describe('minLogLevel', () => {
    it('sets the error manager level from a known level name', () => {
      const spy = vi.spyOn(errorManagerInstance, 'setLogLevel').mockImplementation(() => undefined);

      makeSettings().loadOverrides_({ minLogLevel: 'WARN' });

      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(LogLevel.WARN);
    });

    it('ignores an unknown name and a non-string value', () => {
      const spy = vi.spyOn(errorManagerInstance, 'setLogLevel').mockImplementation(() => undefined);

      makeSettings().loadOverrides_({ minLogLevel: 'NOPE' });
      makeSettings().loadOverrides_({ minLogLevel: 3 });

      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('strict plugin list', () => {
    it('disables every plugin that is neither listed nor always enabled', () => {
      const settings = makeSettings();

      settings.plugins.SensorFov = { enabled: true };
      settings.plugins.SatelliteFov = { enabled: true };
      settings.plugins.SelectSatManager = { enabled: true };
      settings.isStrictPluginList = true;

      settings.loadOverrides_({ plugins: { SensorFov: { enabled: true } } });

      expect(settings.plugins.SensorFov.enabled).toBe(true);
      expect(settings.plugins.SatelliteFov.enabled).toBe(false);
      expect(settings.plugins.SelectSatManager.enabled).toBe(true);
    });

    it('leaves plugins alone when the strict list is off or no plugins are given', () => {
      const settings = makeSettings();

      settings.plugins.SatelliteFov = { enabled: true };
      settings.loadOverrides_({ plugins: { SensorFov: { enabled: true } } });
      expect(settings.plugins.SatelliteFov.enabled).toBe(true);

      settings.isStrictPluginList = true;
      settings.loadOverrides_({ searchLimit: 5 });
      expect(settings.plugins.SatelliteFov.enabled).toBe(true);
    });
  });
});

describe('SettingsManager.reduceOverhead_', () => {
  it('drops the marker, missile and analyst limits to one when the UI is disabled', () => {
    const settings = makeSettings();

    settings.disableUI = true;
    settings.lowPerf = false;
    settings.maxFieldOfViewMarkers = 50;
    settings.maxMissiles = 50;
    settings.maxAnalystSats = 50;

    settings.reduceOverhead_();

    expect([settings.maxFieldOfViewMarkers, settings.maxMissiles, settings.maxAnalystSats]).toEqual([1, 1, 1]);
  });

  it('keeps the limits when neither the UI is disabled nor low performance is on', () => {
    const settings = makeSettings();

    settings.disableUI = false;
    settings.lowPerf = false;
    settings.maxFieldOfViewMarkers = 50;
    settings.maxMissiles = 60;
    settings.maxAnalystSats = 70;

    settings.reduceOverhead_();

    expect([settings.maxFieldOfViewMarkers, settings.maxMissiles, settings.maxAnalystSats]).toEqual([50, 60, 70]);
  });

  it('turns off only the resource heavy plugins that exist in low performance mode', () => {
    const settings = makeSettings();

    settings.disableUI = false;
    settings.lowPerf = true;
    settings.maxFieldOfViewMarkers = 50;
    settings.plugins.SensorFov = { enabled: true };
    settings.plugins.SensorSurvFence = { enabled: true };
    settings.plugins.SatelliteFov = { enabled: true };
    settings.plugins.Other = { enabled: true };

    settings.reduceOverhead_();

    expect(settings.plugins.SensorFov.enabled).toBe(false);
    expect(settings.plugins.SensorSurvFence.enabled).toBe(false);
    expect(settings.plugins.SatelliteFov.enabled).toBe(false);
    expect(settings.plugins.Other.enabled).toBe(true);
    expect(settings.maxFieldOfViewMarkers).toBe(1);
  });

  it('does not create plugin entries that are absent in low performance mode', () => {
    const settings = makeSettings();

    settings.disableUI = false;
    settings.lowPerf = true;
    delete settings.plugins.SensorFov;
    delete settings.plugins.SensorSurvFence;
    delete settings.plugins.SatelliteFov;

    settings.reduceOverhead_();

    expect(settings.plugins.SensorFov).toBeUndefined();
    expect(settings.plugins.SensorSurvFence).toBeUndefined();
    expect(settings.plugins.SatelliteFov).toBeUndefined();
  });
});
