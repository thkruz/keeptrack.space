import { ServiceLocator } from '@app/engine/core/service-locator';
import { applyAccountKeys } from '@app/engine/persistence/account-key-appliers';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { PersistenceManager, StorageKey } from '@app/engine/utils/persistence-manager';
import { settingsManager } from '@app/settings/settings';
import { mergeAccountValues } from '@test/environment/account-sync-merge';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const initManager = (): ColorSchemeManager => {
  const colorSchemeManager = ServiceLocator.getColorSchemeManager();
  const renderer = new WebGLRenderer();

  renderer.init(settingsManager);
  renderer.glInit();
  colorSchemeManager.init(renderer);

  return colorSchemeManager;
};

describe('ColorSchemeManager applies account-synced values live', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    PersistenceManager.getInstance().removeItem(StorageKey.LEGEND_HIDDEN_FLAGS);
  });

  afterEach(() => {
    PersistenceManager.getInstance().removeItem(StorageKey.LEGEND_HIDDEN_FLAGS);
    vi.restoreAllMocks();
  });

  it('switches to the account colour scheme through setColorScheme once the catalog is ready', async () => {
    const csm = initManager();

    csm.isReady = true;
    const setScheme = vi.spyOn(csm, 'setColorScheme').mockImplementation(() => undefined);

    await mergeAccountValues({ [StorageKey.COLOR_SCHEME]: 'CountryColorScheme' });

    expect(setScheme).toHaveBeenCalledWith(csm.colorSchemeInstances.CountryColorScheme, true);
  });

  it('leaves the scheme to the start-up read before the catalog is ready', async () => {
    const csm = initManager();

    csm.isReady = false;
    const setScheme = vi.spyOn(csm, 'setColorScheme').mockImplementation(() => undefined);

    await mergeAccountValues({ [StorageKey.COLOR_SCHEME]: 'CountryColorScheme' });

    expect(setScheme).not.toHaveBeenCalled();
    expect(PersistenceManager.getInstance().getItem(StorageKey.COLOR_SCHEME)).toBe('CountryColorScheme');
  });

  it('applies account legend hides and recolours the current scheme', async () => {
    const csm = initManager();

    csm.isReady = true;
    const setScheme = vi.spyOn(csm, 'setColorScheme').mockImplementation(() => undefined);

    await mergeAccountValues({ [StorageKey.LEGEND_HIDDEN_FLAGS]: JSON.stringify(['celestrakDefaultDebris']) });

    expect(csm.isLegendFlagHidden('celestrakDefaultDebris')).toBe(true);
    expect(csm.colorSchemeInstances.ObjectTypeColorScheme.objectTypeFlags.celestrakDefaultDebris).toBe(false);
    expect(setScheme).toHaveBeenCalledWith(csm.currentColorScheme, true);
  });

  it('adopts account dot colours of the same version and reloads them', async () => {
    const csm = initManager();

    csm.isReady = true;
    vi.spyOn(csm, 'setColorScheme').mockImplementation(() => undefined);
    const reload = vi.spyOn(csm, 'reloadColors');
    const accountColors = { ...settingsManager.colors, payload: [0.1, 0.2, 0.3, 1] };

    await mergeAccountValues({ [StorageKey.SETTINGS_DOT_COLORS]: JSON.stringify(accountColors) });

    expect(settingsManager.colors.payload).toEqual([0.1, 0.2, 0.3, 1]);
    expect(reload).toHaveBeenCalled();
  });
  it('shows the default for an account scheme this build lacks but keeps the account value stored', async () => {
    const csm = initManager();

    csm.isReady = true;
    csm.currentColorScheme = csm.colorSchemeInstances.CountryColorScheme;
    csm.lastColorScheme = csm.currentColorScheme;
    vi.spyOn(ServiceLocator.getUiManager(), 'colorSchemeChangeAlert').mockImplementation(() => undefined);
    vi.spyOn(csm, 'calculateColorBuffers').mockImplementation(() => undefined);
    csm.colorBuffer = csm.colorBuffer ?? ({} as WebGLBuffer);
    csm.pickableBuffer = csm.pickableBuffer ?? ({} as WebGLBuffer);
    const logged = vi.spyOn(errorManagerInstance, 'log');
    // The test clock is frozen: move it on so this account value is newer than the ones earlier tests merged
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    const save = vi.spyOn(PersistenceManager.getInstance(), 'saveItem');

    await mergeAccountValues({ [StorageKey.COLOR_SCHEME]: 'SchemeFromAnotherBuild' });

    expect(logged).not.toHaveBeenCalled();
    expect(csm.currentColorScheme.id).toBe(settingsManager.defaultColorScheme);
    expect(save).not.toHaveBeenCalledWith(StorageKey.COLOR_SCHEME, expect.anything());
    expect(PersistenceManager.getInstance().getItem(StorageKey.COLOR_SCHEME)).toBe('SchemeFromAnotherBuild');
  });

  it('no stored scheme shows the default scheme without writing it into the profile', async () => {
    const csm = initManager();

    csm.isReady = true;
    csm.currentColorScheme = csm.colorSchemeInstances.CountryColorScheme;
    csm.lastColorScheme = csm.currentColorScheme;
    vi.spyOn(ServiceLocator.getUiManager(), 'colorSchemeChangeAlert').mockImplementation(() => undefined);
    vi.spyOn(csm, 'calculateColorBuffers').mockImplementation(() => undefined);
    csm.colorBuffer = csm.colorBuffer ?? ({} as WebGLBuffer);
    csm.pickableBuffer = csm.pickableBuffer ?? ({} as WebGLBuffer);
    PersistenceManager.getInstance().removeItem(StorageKey.COLOR_SCHEME);
    const save = vi.spyOn(PersistenceManager.getInstance(), 'saveItem');

    applyAccountKeys([StorageKey.COLOR_SCHEME]);

    expect(csm.currentColorScheme.id).toBe(settingsManager.defaultColorScheme);
    expect(save).not.toHaveBeenCalledWith(StorageKey.COLOR_SCHEME, expect.anything());
    expect(PersistenceManager.getInstance().getItem(StorageKey.COLOR_SCHEME)).toBeNull();
  });

  it('a later explicit pick of the default scheme replaces an account scheme this build lacks', async () => {
    const csm = initManager();

    csm.isReady = true;
    csm.currentColorScheme = csm.colorSchemeInstances.CountryColorScheme;
    csm.lastColorScheme = csm.currentColorScheme;
    vi.spyOn(ServiceLocator.getUiManager(), 'colorSchemeChangeAlert').mockImplementation(() => undefined);
    vi.spyOn(csm, 'calculateColorBuffers').mockImplementation(() => undefined);
    csm.colorBuffer = csm.colorBuffer ?? ({} as WebGLBuffer);
    csm.pickableBuffer = csm.pickableBuffer ?? ({} as WebGLBuffer);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 240_000);

    await mergeAccountValues({ [StorageKey.COLOR_SCHEME]: 'SchemeFromANewerBuild' });
    expect(csm.currentColorScheme.id).toBe(settingsManager.defaultColorScheme);

    csm.setColorScheme(csm.colorSchemeInstances[settingsManager.defaultColorScheme], true);

    expect(PersistenceManager.getInstance().getItem(StorageKey.COLOR_SCHEME)).toBe(settingsManager.defaultColorScheme);
  });

  it('after a start-up fallback from an unknown stored scheme, picking the default saves it', () => {
    PersistenceManager.getInstance().saveItem(StorageKey.COLOR_SCHEME, 'SchemeFromAnotherBuild');
    const csm = initManager();

    csm.isReady = true;
    csm.currentColorScheme = csm.colorSchemeInstances[settingsManager.defaultColorScheme];
    csm.lastColorScheme = csm.currentColorScheme;
    vi.spyOn(ServiceLocator.getUiManager(), 'colorSchemeChangeAlert').mockImplementation(() => undefined);
    vi.spyOn(csm, 'calculateColorBuffers').mockImplementation(() => undefined);
    csm.colorBuffer = csm.colorBuffer ?? ({} as WebGLBuffer);
    csm.pickableBuffer = csm.pickableBuffer ?? ({} as WebGLBuffer);

    csm.setColorScheme(csm.colorSchemeInstances[settingsManager.defaultColorScheme], true);

    expect(PersistenceManager.getInstance().getItem(StorageKey.COLOR_SCHEME)).toBe(settingsManager.defaultColorScheme);
  });
});
