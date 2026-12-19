import { getDisplayTimeZone, setDisplayTimeZone, UTC_ZONE } from '@app/app/sensors/display-time-zone';
import { PluginDrawer } from '@app/app/ui/plugin-drawer';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getPluginShortcutText } from '@app/engine/core/shortcut-hints';
import { shortcutId } from '@app/engine/core/shortcut-overrides';
import { applyAccountKeys, getAccountKeyDefault, recordAccountKeyDefault } from '@app/engine/persistence/account-key-appliers';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { EarthTextureStyle } from '@app/engine/rendering/draw-manager/earth-quality-enums';
import { AdviceManager } from '@app/engine/utils/adviceManager';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { EarthPresetsPlugin } from '@app/plugins/earth-presets/earth-presets';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Save or remove the stored value, then run the key's applier, as a profile switch does. */
const applyStored = (key: StorageKey, raw: string | null): void => {
  const pm = PersistenceManager.getInstance();

  if (raw === null) {
    pm.removeItem(key);
  } else {
    pm.saveItem(key, raw);
  }
  applyAccountKeys([key]);
};

describe('account keys: a stored value, then none, shows the default', () => {
  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('menu drawer group states and recents', () => {
    const drawer = new PluginDrawer();

    drawer.init();
    const internals = drawer as unknown as { groupStates_: Record<string, boolean>; refreshRecentGroup_: (recents?: unknown) => void };
    const refresh = vi.spyOn(internals, 'refreshRecentGroup_').mockImplementation(() => undefined);

    applyStored(StorageKey.DRAWER_GROUP_STATES, JSON.stringify({ analysis: false }));
    expect(internals.groupStates_).toEqual({ analysis: false });
    applyStored(StorageKey.DRAWER_GROUP_STATES, null);
    expect(internals.groupStates_).toEqual({});

    applyStored(StorageKey.DRAWER_RECENT_PLUGINS, JSON.stringify([{ id: 'stars', t: 1 }]));
    expect(refresh).toHaveBeenLastCalledWith([{ id: 'stars', t: 1 }]);
    applyStored(StorageKey.DRAWER_RECENT_PLUGINS, null);
    expect(refresh).toHaveBeenLastCalledWith([]);
  });

  it('shortcut overrides', () => {
    const shortcut = { key: 'N', callback: vi.fn() };

    KeyboardShortcutRegistry.clear();
    KeyboardShortcutRegistry.register('NightToggle', [shortcut]);
    const overrides = { [shortcutId('NightToggle', shortcut)]: { key: 'q', code: 'KeyQ', ctrl: true, shift: false, alt: false } };

    applyStored(StorageKey.SHORTCUT_OVERRIDES, JSON.stringify(overrides));
    expect(getPluginShortcutText('NightToggle')).toBe('Ctrl+Q');
    applyStored(StorageKey.SHORTCUT_OVERRIDES, null);
    expect(getPluginShortcutText('NightToggle')).toBe('Shift+N');
  });

  it('display time zone', () => {
    new DateTimeManager().init();
    setDisplayTimeZone('Europe/Warsaw');
    applyAccountKeys([StorageKey.DISPLAY_TIME_ZONE]);
    expect(getDisplayTimeZone()).toBe('Europe/Warsaw');

    applyStored(StorageKey.DISPLAY_TIME_ZONE, null);
    expect(getDisplayTimeZone()).toBe(UTC_ZONE);
  });

  it('advice setting', () => {
    const advice = new AdviceManager();

    advice.init();
    applyStored(StorageKey.IS_ADVICE_ENABLED, 'false');
    expect(advice.isAdviceEnabled).toBe(false);
    applyStored(StorageKey.IS_ADVICE_ENABLED, null);
    expect(advice.isAdviceEnabled).toBe(true);
  });

  it('earth preset', () => {
    (EarthPresetsPlugin as unknown as { isAppReady_: boolean }).isAppReady_ = true;
    const restoreSaved = vi.spyOn(EarthPresetsPlugin, 'restoreSavedPreset').mockImplementation(() => undefined);
    const restoreDefault = vi.spyOn(EarthPresetsPlugin as unknown as { restoreDefaultLook_: () => void }, 'restoreDefaultLook_').mockImplementation(() => undefined);

    new EarthPresetsPlugin().init();
    applyStored(StorageKey.EARTH_PRESET, 'nadir');
    expect(restoreSaved).toHaveBeenCalledTimes(1);
    expect(restoreDefault).not.toHaveBeenCalled();

    applyStored(StorageKey.EARTH_PRESET, null);
    expect(restoreDefault).toHaveBeenCalledTimes(1);
  });

  it('last map falls back to the style the session booted with', () => {
    const earth = ServiceLocator.getScene().earth as unknown as {
      listenForRemoteMap_: () => void;
      isListeningForRemoteMap_: boolean;
      changeEarthTextureStyle: (s: string) => void;
    };

    settingsManager.isLoadLastMap = true;
    settingsManager.isDrawLess = false;
    settingsManager.disableUI = false;
    // Settings init records the booted style; the test environment skips it
    recordAccountKeyDefault(StorageKey.LAST_MAP, EarthTextureStyle.BLUE_MARBLE);
    const bootStyle = getAccountKeyDefault(StorageKey.LAST_MAP) as EarthTextureStyle;

    expect(bootStyle).toBeTruthy();
    const nadirStyle = bootStyle === EarthTextureStyle.NADIR ? EarthTextureStyle.BLUE_MARBLE : EarthTextureStyle.NADIR;
    settingsManager.earthTextureStyle = bootStyle;
    earth.isListeningForRemoteMap_ = false;
    earth.listenForRemoteMap_();
    const change = vi.spyOn(earth, 'changeEarthTextureStyle').mockImplementation((style: string) => {
      settingsManager.earthTextureStyle = style as EarthTextureStyle;
    });

    applyStored(StorageKey.LAST_MAP, nadirStyle);
    expect(settingsManager.earthTextureStyle).toBe(nadirStyle);
    applyStored(StorageKey.LAST_MAP, null);
    expect(change).toHaveBeenLastCalledWith(bootStyle);
    expect(settingsManager.earthTextureStyle).toBe(bootStyle);
  });
});
