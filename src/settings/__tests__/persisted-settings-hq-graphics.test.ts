import { StorageKey } from '@app/engine/persistence/storage-key';
import { applyPersistedSetting } from '@app/settings/persisted-settings-table';
import { SettingsManager } from '@app/settings/settings';

/** Restores a saved HQ-graphics JSON blob into a fresh settings object and returns it. */
const restore = (raw: string): SettingsManager => {
  const settings = new SettingsManager();

  applyPersistedSetting(settings, StorageKey.SETTINGS_HQ_GRAPHICS, raw);

  return settings;
};

describe('HQ graphics persisted setting', () => {
  it('restores every field from a complete saved blob', () => {
    const s = restore(
      JSON.stringify({
        ocean: 'high',
        softTerminator: true,
        filmicTonemap: true,
        clouds: 'volumetric',
        cloudAmount: 0.4,
        cloudEvolution: 0.25,
        cloudMaxOpacity: 0.6,
        cloudSim: 'high',
        cloudLayer2d: false,
        cloudLayer2dShadow: 0.2,
        cloudLayer2dShading: 0.7,
        atmosphere: 'scattering',
        auroraVolume: 'high',
        satelliteShadows: 'off',
      })
    );

    expect(s.oceanQuality).toBe('high');
    expect(s.hqSoftTerminator).toBe(true);
    expect(s.hqFilmicTonemap).toBe(true);
    expect(s.hqClouds).toBe('volumetric');
    expect(s.hqCloudAmount).toBe(0.4);
    expect(s.cloudEvolutionStrength).toBe(0.25);
    expect(s.cloudMaxOpacity).toBe(0.6);
    expect(s.cloudSimQuality).toBe('high');
    expect(s.cloudLayer2d).toBe(false);
    expect(s.cloudLayer2dShadowStrength).toBe(0.2);
    expect(s.cloudLayer2dShadingStrength).toBe(0.7);
    expect(s.hqAtmosphere).toBe('scattering');
    expect(s.auroraVolumeQuality).toBe('high');
    expect(s.satelliteShadowQuality).toBe('off');
  });

  it('turns the flags off, nulls the choices and applies the defaults for an empty blob', () => {
    const s = restore('{}');

    expect(s.oceanQuality).toBe('low');
    expect(s.hqSoftTerminator).toBe(false);
    expect(s.hqFilmicTonemap).toBe(false);
    expect(s.hqClouds).toBeNull();
    expect(s.hqCloudAmount).toBeNull();
    expect(s.cloudEvolutionStrength).toBe(0.5);
    expect(s.cloudMaxOpacity).toBe(0.95);
    expect(s.cloudSimQuality).toBe('medium');
    // Layer 2D is on unless explicitly false.
    expect(s.cloudLayer2d).toBe(true);
    expect(s.cloudLayer2dShadowStrength).toBe(0.5);
    expect(s.cloudLayer2dShadingStrength).toBe(1);
    expect(s.hqAtmosphere).toBeNull();
    expect(s.auroraVolumeQuality).toBe('low');
    expect(s.satelliteShadowQuality).toBe('high');
  });

  it('accepts painted clouds and shell atmosphere and rejects other strings', () => {
    expect(restore(JSON.stringify({ clouds: 'painted', atmosphere: 'shell' })).hqClouds).toBe('painted');
    expect(restore(JSON.stringify({ clouds: 'painted', atmosphere: 'shell' })).hqAtmosphere).toBe('shell');
    expect(restore(JSON.stringify({ clouds: 'bogus', atmosphere: 'bogus' })).hqClouds).toBeNull();
    expect(restore(JSON.stringify({ clouds: 'bogus', atmosphere: 'bogus' })).hqAtmosphere).toBeNull();
  });

  it('keeps the ground detail level through a save, and falls back to low', () => {
    for (const level of ['off', 'low', 'high'] as const) {
      expect(restore(JSON.stringify({ groundDetail: level })).groundDetail).toBe(level);
    }
    expect(restore(JSON.stringify({ groundDetail: 'ultra' })).groundDetail).toBe('low');
    expect(restore(JSON.stringify({})).groundDetail).toBe('low');
  });

  it('keeps the aurora, ocean and shadow levels through a save, and rejects unknown ones', () => {
    for (const level of ['off', 'low', 'high'] as const) {
      const s = restore(JSON.stringify({ auroraVolume: level, ocean: level, satelliteShadows: level }));

      expect([s.auroraVolumeQuality, s.oceanQuality, s.satelliteShadowQuality]).toEqual([level, level, level]);
    }
    const s = restore(JSON.stringify({ auroraVolume: 'ultra', satelliteShadows: true }));

    expect([s.auroraVolumeQuality, s.satelliteShadowQuality]).toEqual(['low', 'high']);
  });

  it('keeps edge smoothing and automatic exposure through a save, with both on by default', () => {
    const chosen = restore(JSON.stringify({ temporalAntialiasing: 'performance', autoExposure: false }));

    expect([chosen.temporalAntialiasing, chosen.autoExposure]).toEqual(['performance', false]);
    const fresh = restore(JSON.stringify({ temporalAntialiasing: 'ultra' }));

    expect([fresh.temporalAntialiasing, fresh.autoExposure]).toEqual(['quality', true]);
  });

  it('only treats a literal true as an enabled flag', () => {
    const s = restore(JSON.stringify({ ocean: true, softTerminator: 1, filmicTonemap: 'yes' }));

    expect(s.oceanQuality).toBe('low');
    expect(s.hqSoftTerminator).toBe(false);
    expect(s.hqFilmicTonemap).toBe(false);
  });

  it('clamps numeric fields to their ranges', () => {
    const high = restore(JSON.stringify({ cloudAmount: 5, cloudEvolution: 9, cloudMaxOpacity: 3, cloudLayer2dShadow: 2, cloudLayer2dShading: 4 }));

    expect(high.hqCloudAmount).toBe(1);
    expect(high.cloudEvolutionStrength).toBe(1);
    expect(high.cloudMaxOpacity).toBe(1);
    expect(high.cloudLayer2dShadowStrength).toBe(1);
    expect(high.cloudLayer2dShadingStrength).toBe(1);

    const low = restore(JSON.stringify({ cloudAmount: -5, cloudEvolution: -1, cloudMaxOpacity: 0.1, cloudLayer2dShadow: -2, cloudLayer2dShading: -3 }));

    expect(low.hqCloudAmount).toBe(0);
    expect(low.cloudEvolutionStrength).toBe(0);
    // The opacity floor is 0.3, not 0.
    expect(low.cloudMaxOpacity).toBe(0.3);
    expect(low.cloudLayer2dShadowStrength).toBe(0);
    expect(low.cloudLayer2dShadingStrength).toBe(0);
  });

  it('falls back for non-numeric, null and non-finite numeric fields', () => {
    const s = restore('{"cloudAmount":"0.5","cloudEvolution":null,"cloudMaxOpacity":"x","cloudLayer2dShadow":true,"cloudLayer2dShading":[1]}');

    expect(s.hqCloudAmount).toBeNull();
    expect(s.cloudEvolutionStrength).toBe(0.5);
    expect(s.cloudMaxOpacity).toBe(0.95);
    expect(s.cloudLayer2dShadowStrength).toBe(0.5);
    expect(s.cloudLayer2dShadingStrength).toBe(1);
  });

  it('keeps the existing values when the blob is not valid JSON', () => {
    const settings = new SettingsManager();

    settings.oceanQuality = 'high';
    settings.cloudMaxOpacity = 0.7;
    applyPersistedSetting(settings, StorageKey.SETTINGS_HQ_GRAPHICS, '{not json');

    expect(settings.oceanQuality).toBe('high');
    expect(settings.cloudMaxOpacity).toBe(0.7);
  });
});
