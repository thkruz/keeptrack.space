import { DISPLAY_TIME_ZONE_EVENT } from '@app/app/sensors/display-time-zone';
import { PluginDrawer } from '@app/app/ui/plugin-drawer';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { STORAGE_KEY_SCOPES, StorageScope } from '@app/engine/persistence/storage-scope';
import { EarthTextureStyle } from '@app/engine/rendering/draw-manager/earth-quality-enums';
import { DateTimeManager } from '@app/plugins/date-time-manager/date-time-manager';
import { EarthPresetsPlugin } from '@app/plugins/earth-presets/earth-presets';
import { StatusBar } from '@app/plugins/status-bar/status-bar';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { PERSISTED_SETTINGS_TABLE, serializeForSave } from '@app/settings/persisted-settings-table';
import { settingsManager } from '@app/settings/settings';
import { mergeAccountValues } from '@test/environment/account-sync-merge';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Account-synced display settings reach the running app through their owner's own apply path, without a reload. */
describe('account sync applies display settings live', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('status bar', () => {
    let plugin: StatusBar;

    beforeEach(() => {
      setupStandardEnvironment();
      StatusBar.resetForTests();
      localStorage.clear();
      PersistenceManager.resetInstance();
      document.getElementById('status-bar')?.remove();
      plugin = new StatusBar();
      plugin.init();
      EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
      EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    });

    afterEach(() => {
      plugin.setVisible(true);
    });

    it('hides the bar and items when the account says so', async () => {
      expect(plugin.isVisible).toBe(true);

      await mergeAccountValues({ [StorageKey.STATUS_BAR_VISIBLE]: 'false', [StorageKey.STATUS_BAR_HIDDEN_ITEMS]: JSON.stringify(['fps']) });

      expect(plugin.isVisible).toBe(false);
      expect(plugin.hiddenItemIds).toEqual(['fps']);
    });
  });

  describe('Earth preset', () => {
    beforeEach(() => {
      setupStandardEnvironment();
      localStorage.clear();
      PersistenceManager.resetInstance();
      (ServiceLocator.getScene() as unknown as { earth: unknown }).earth = { changeEarthTextureStyle: vi.fn() };
      settingsManager.isLoadLastMap = true;
      settingsManager.isDrawLess = false;
      settingsManager.disableUI = false;
    });

    it('applies the account preset once the app is ready', async () => {
      const plugin = new EarthPresetsPlugin();

      plugin.init();
      const apply = vi.spyOn(EarthPresetsPlugin, 'applyPreset').mockImplementation(() => undefined);

      EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);
      apply.mockClear();

      await mergeAccountValues({ [StorageKey.EARTH_PRESET]: 'nadir' });

      expect(apply).toHaveBeenCalledWith('nadir');
    });

    it('writes no device-only key (graphics stay per device) when it applies the account preset', async () => {
      const plugin = new EarthPresetsPlugin();

      plugin.init();
      EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);
      const pm = PersistenceManager.getInstance();
      const save = vi.spyOn(pm, 'saveItem');
      const apply = vi.spyOn(EarthPresetsPlugin, 'applyPreset');
      // What the next settings save would write for each device-only key
      const deviceSnapshot = (): Record<string, string | null> =>
        Object.fromEntries(
          PERSISTED_SETTINGS_TABLE.filter((entry) => STORAGE_KEY_SCOPES[entry.key] !== StorageScope.Account).map((entry) => [entry.key, serializeForSave(entry, settingsManager)])
        );
      const before = deviceSnapshot();

      // Start away from the look so the apply really changes the live settings
      settingsManager.isDrawCloudsMap = !EarthPresetsPlugin.PRESETS.find((p) => p.id === 'nadir')?.look.isDrawCloudsMap;
      await mergeAccountValues({ [StorageKey.EARTH_PRESET]: 'nadir' });

      expect(apply).toHaveBeenCalledWith('nadir');
      expect(save).toHaveBeenCalled();
      const deviceWrites = save.mock.calls.map(([key]) => key).filter((key) => STORAGE_KEY_SCOPES[key] !== StorageScope.Account);

      expect(deviceWrites).toEqual([]);
      expect(deviceSnapshot()).toEqual(before);
    });
  });

  describe('map texture (LAST_MAP)', () => {
    beforeEach(() => {
      setupStandardEnvironment();
      localStorage.clear();
      PersistenceManager.resetInstance();
      settingsManager.isLoadLastMap = true;
      settingsManager.isDrawLess = false;
      settingsManager.disableUI = false;
      settingsManager.earthTextureStyle = EarthTextureStyle.BLUE_MARBLE;
    });

    it('switches the Earth texture through changeEarthTextureStyle', async () => {
      const earth = ServiceLocator.getScene().earth as unknown as {
        listenForRemoteMap_: () => void;
        isListeningForRemoteMap_: boolean;
        changeEarthTextureStyle: (s: string) => void;
      };

      earth.isListeningForRemoteMap_ = false;
      earth.listenForRemoteMap_();
      const change = vi.spyOn(earth, 'changeEarthTextureStyle').mockImplementation(() => undefined);

      await mergeAccountValues({ [StorageKey.LAST_MAP]: EarthTextureStyle.NADIR });

      expect(change).toHaveBeenCalledWith(EarthTextureStyle.NADIR);
    });
  });

  describe('display time zone', () => {
    beforeEach(() => {
      (DateTimeManager.prototype as unknown as { uiManagerFinal_: () => void }).uiManagerFinal_ = vi.fn();
      setupStandardEnvironment([TopMenu]);
      localStorage.clear();
      PersistenceManager.resetInstance();
    });

    it('re-announces the account zone and redraws the clock', async () => {
      const dtm = new DateTimeManager();

      dtm.init();
      const onZone = vi.spyOn(dtm as unknown as { onRemoteDisplayZone_: () => void }, 'onRemoteDisplayZone_');
      const zoneEvents: string[] = [];
      const listener = (e: Event) => zoneEvents.push((e as CustomEvent<string>).detail);

      window.addEventListener(DISPLAY_TIME_ZONE_EVENT, listener);
      await mergeAccountValues({ [StorageKey.DISPLAY_TIME_ZONE]: 'Europe/Warsaw' });
      window.removeEventListener(DISPLAY_TIME_ZONE_EVENT, listener);

      // A sign-in switches profiles: the key is reset to its default, then the account value applies
      expect(onZone).toHaveBeenCalledTimes(2);
      expect(zoneEvents.at(-1)).toBe('Europe/Warsaw');
    });

    it('waits for the app to be ready before it redraws the clock in the account zone', async () => {
      const dtm = new DateTimeManager();

      dtm.init();
      const redraw = vi.spyOn(dtm, 'updateDateTime').mockImplementation(() => undefined);

      await mergeAccountValues({ [StorageKey.DISPLAY_TIME_ZONE]: 'Europe/Warsaw' });
      expect(redraw).not.toHaveBeenCalled();

      EventBus.getInstance().emit(EventBusEvent.onKeepTrackReady);
      redraw.mockClear();
      // The test clock is frozen: move it on so the second account value is newer than the first
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
      await mergeAccountValues({ [StorageKey.DISPLAY_TIME_ZONE]: 'Asia/Tokyo' });
      expect(redraw).toHaveBeenCalledTimes(1);
    });
  });

  describe('menu drawer', () => {
    beforeEach(() => {
      setupStandardEnvironment();
      localStorage.clear();
      PersistenceManager.resetInstance();
    });

    it('reloads group states and refreshes recents from the account', async () => {
      const drawer = new PluginDrawer();

      drawer.init();
      const internals = drawer as unknown as { groupStates_: Record<string, boolean>; applyDefaultsToDom_: () => void; refreshRecentGroup_: () => void };
      const applyDom = vi.spyOn(internals, 'applyDefaultsToDom_');
      const refresh = vi.spyOn(internals, 'refreshRecentGroup_').mockImplementation(() => undefined);

      await mergeAccountValues({
        [StorageKey.DRAWER_GROUP_STATES]: JSON.stringify({ analysis: false }),
        [StorageKey.DRAWER_RECENT_PLUGINS]: JSON.stringify([{ id: 'stars', t: 1 }]),
      });

      expect(internals.groupStates_).toEqual({ analysis: false });
      expect(applyDom).toHaveBeenCalledTimes(2);
      expect(refresh).toHaveBeenCalledTimes(2);
    });
  });

  describe('device-scoped graphics', () => {
    beforeEach(() => {
      localStorage.clear();
      PersistenceManager.resetInstance();
    });

    it('never applies account values for graphics quality or godrays', async () => {
      localStorage.setItem(StorageKey.GRAPHICS_SETTINGS_QUALITY_LEVEL, 'high');
      localStorage.setItem(StorageKey.GRAPHICS_SETTINGS_GODRAYS_SAMPLES, '52');
      PersistenceManager.resetInstance();

      const changed = await mergeAccountValues({ [StorageKey.GRAPHICS_SETTINGS_QUALITY_LEVEL]: 'low', [StorageKey.GRAPHICS_SETTINGS_GODRAYS_SAMPLES]: '-1' });

      expect(changed).toEqual([]);
      expect(PersistenceManager.getInstance().getItem(StorageKey.GRAPHICS_SETTINGS_QUALITY_LEVEL)).toBe('high');
      expect(PersistenceManager.getInstance().getItem(StorageKey.GRAPHICS_SETTINGS_GODRAYS_SAMPLES)).toBe('52');
    });
  });
});
