import { ServiceLocator } from '@app/engine/core/service-locator';
import { ColorSchemeManager } from '@app/engine/rendering/color-scheme-manager';
import { WebGLRenderer } from '@app/engine/rendering/webgl-renderer';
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

    await mergeAccountValues({ [StorageKey.LEGEND_HIDDEN_FLAGS]: JSON.stringify(['debris']) });

    expect(csm.isLegendFlagHidden('debris')).toBe(true);
    expect(csm.colorSchemeInstances.ObjectTypeColorScheme.objectTypeFlags.debris).toBe(false);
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
});
