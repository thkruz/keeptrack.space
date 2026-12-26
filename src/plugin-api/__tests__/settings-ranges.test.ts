import { SolarBody } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import {
  BEHAVIOR_SETTING_KEYS,
  CAMERA_SETTING_KEYS,
  DISPLAY_SETTING_KEYS,
  GRAPHICS_SETTING_KEYS,
  OBSERVER_SETTING_KEYS,
  SEARCH_SETTING_KEYS,
} from '@app/plugin-api/settings-groups';
import { darkClouds } from '@app/settings/presets/darkClouds';
import { SettingsManager, settingsManager } from '@app/settings/settings';
import {
  applySettingsEach,
  NULLABLE_SETTING_KEYS,
  updateBehaviorSettings,
  updateCameraSettings,
  updateDisplaySettings,
  updateFilterSettings,
  updateGraphicsSettings,
  updateSearchSettings,
} from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { vi } from 'vitest';

/*
 * F-017: the command rules must admit every value first-party code writes today, nullable settings stay nullable,
 * and restore paths skip a bad entry instead of aborting.
 */
describe('settings command ranges (F-017)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('every key whose default is null is listed as nullable, and each listed key defaults to null', () => {
    const defaults = new SettingsManager() as unknown as Record<string, unknown>;
    const writable = [...DISPLAY_SETTING_KEYS, ...GRAPHICS_SETTING_KEYS, ...SEARCH_SETTING_KEYS, ...CAMERA_SETTING_KEYS, ...OBSERVER_SETTING_KEYS, ...BEHAVIOR_SETTING_KEYS];
    const nullByDefault = writable.filter((k) => defaults[k] === null);

    expect(nullByDefault.filter((k) => !NULLABLE_SETTING_KEYS.includes(k))).toEqual([]);
    for (const key of NULLABLE_SETTING_KEYS) {
      expect(defaults[key], key).toBeNull();
    }
  });

  it('a nullable setting can be set back to its null default (imaging-opportunities map pick restore)', () => {
    settingsManager.isDisableSelectSat = null;
    updateBehaviorSettings({ isDisableSelectSat: true });
    expect(() => updateBehaviorSettings({ isDisableSelectSat: null })).not.toThrow();
    expect(settingsManager.isDisableSelectSat).toBeNull();
    updateGraphicsSettings({ hiResWidth: 3840 });
    updateGraphicsSettings({ hiResWidth: null });
    expect(settingsManager.hiResWidth).toBeNull();
    // A non-nullable key still refuses null
    expect(() => updateDisplaySettings({ isDrawMilkyWay: null as never })).toThrow(/must not be null/u);
  });

  it('searchLimit admits the preset value 100000 and the limits breakups and missile raids widen to', () => {
    settingsManager.searchLimit = 600;
    darkClouds(settingsManager);
    const presetLimit = settingsManager.searchLimit;

    expect(presetLimit).toBe(100000);
    settingsManager.searchLimit = 600;
    expect(() => updateSearchSettings({ searchLimit: presetLimit })).not.toThrow();
    expect(() => updateSearchSettings({ searchLimit: 25_000 })).not.toThrow();
    expect(() => updateSearchSettings({ searchLimit: 0 })).toThrow(RangeError);
    expect(() => updateSearchSettings({ searchLimit: 2.5 })).toThrow(RangeError);
  });

  it('numberOfEcfOrbitsToDraw admits 0, which the ecf=0 URL parameter writes', () => {
    expect(() => updateDisplaySettings({ numberOfEcfOrbitsToDraw: 0 })).not.toThrow();
    expect(() => updateDisplaySettings({ numberOfEcfOrbitsToDraw: 11 })).toThrow(RangeError);
  });

  it('centerBody admits a spacecraft in the scene, which the planets menu writes back after drawing the orbits', () => {
    ServiceLocator.getScene().deepSpaceSatellites = { 'Pioneer 11': {} } as never;
    expect(() => updateCameraSettings({ centerBody: 'Pioneer 11' as SolarBody })).not.toThrow();
    expect(settingsManager.centerBody).toBe('Pioneer 11');
    expect(() => updateCameraSettings({ centerBody: 'Pioneer 99' as SolarBody })).toThrow(/centerBody must be one of/u);
    updateCameraSettings({ centerBody: SolarBody.Earth });
  });

  it('applySettingsEach skips a rejected entry with one warning and applies the rest', () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    settingsManager.filter = { debris: false, rocketBodies: false };
    const skipped = applySettingsEach(updateFilterSettings, { debris: true, notAFilter: true, rocketBodies: true, payloads: undefined } as never, 'test restore');

    expect(skipped).toEqual(['notAFilter']);
    expect(settingsManager.filter.debris).toBe(true);
    expect(settingsManager.filter.rocketBodies).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/test restore: skipped notAFilter/u);
  });
});
