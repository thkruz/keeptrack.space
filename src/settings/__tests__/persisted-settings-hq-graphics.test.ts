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
        oceanGlint: true,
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
      })
    );

    expect(s.hqOceanGlint).toBe(true);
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
  });

  it('turns the flags off, nulls the choices and applies the defaults for an empty blob', () => {
    const s = restore('{}');

    expect(s.hqOceanGlint).toBe(false);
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
  });

  it('accepts painted clouds and shell atmosphere and rejects other strings', () => {
    expect(restore(JSON.stringify({ clouds: 'painted', atmosphere: 'shell' })).hqClouds).toBe('painted');
    expect(restore(JSON.stringify({ clouds: 'painted', atmosphere: 'shell' })).hqAtmosphere).toBe('shell');
    expect(restore(JSON.stringify({ clouds: 'bogus', atmosphere: 'bogus' })).hqClouds).toBeNull();
    expect(restore(JSON.stringify({ clouds: 'bogus', atmosphere: 'bogus' })).hqAtmosphere).toBeNull();
  });

  it('only treats a literal true as an enabled flag', () => {
    const s = restore(JSON.stringify({ oceanGlint: 'true', softTerminator: 1, filmicTonemap: 'yes' }));

    expect(s.hqOceanGlint).toBe(false);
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

    settings.hqOceanGlint = true;
    settings.cloudMaxOpacity = 0.7;
    applyPersistedSetting(settings, StorageKey.SETTINGS_HQ_GRAPHICS, '{not json');

    expect(settings.hqOceanGlint).toBe(true);
    expect(settings.cloudMaxOpacity).toBe(0.7);
  });
});
