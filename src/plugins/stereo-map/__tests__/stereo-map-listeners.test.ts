/* eslint-disable @typescript-eslint/no-explicit-any */
import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { StereoMap } from '@app/plugins/stereo-map/stereo-map';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

/** The map size and last redraw time live on the plugin (moved out of settingsManager), so tests set them there. */
const mapState = StereoMap as unknown as { mapWidth_: number; mapHeight_: number; lastMapUpdateTime_: number };

describe('StereoMap listener wiring and icon collection', () => {
  let plugin: StereoMap;
  const p = () => plugin as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    mapState.mapWidth_ = 1000;
    mapState.mapHeight_ = 500;
    plugin = new StereoMap();
    websiteInit(plugin);
    document.body.insertAdjacentHTML(
      'beforeend',
      '<button id="fullscreen-btn"></button><form id="stereo-map-settings-form"></form><input id="stereo-map-orbit-mult"><input id="stereo-map-minutes">'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById('fullscreen-btn')?.remove();
    document.getElementById('stereo-map-settings-form')?.remove();
    document.getElementById('stereo-map-orbit-mult')?.remove();
    document.getElementById('stereo-map-minutes')?.remove();
  });

  describe('updateMapIfDue_', () => {
    const call = (realTime: number) => {
      vi.spyOn(ServiceLocator.getTimeManager(), 'realTime', 'get').mockReturnValue(realTime);
      p().updateMapIfDue_();
    };

    it('updates the map and the timestamp once 30 seconds have passed while the menu is active', () => {
      const updateMap = vi.spyOn(p(), 'updateMap').mockImplementation(() => undefined);

      p().isMenuButtonActive = true;
      mapState.lastMapUpdateTime_ = 1000;

      call(40000);
      expect(updateMap).toHaveBeenCalledTimes(1);
      expect(mapState.lastMapUpdateTime_).toBe(40000);
    });

    it('does nothing within 30 seconds or with the menu closed', () => {
      const updateMap = vi.spyOn(p(), 'updateMap').mockImplementation(() => undefined);

      p().isMenuButtonActive = true;
      mapState.lastMapUpdateTime_ = 1000;
      call(20000);
      expect(mapState.lastMapUpdateTime_).toBe(1000);

      p().isMenuButtonActive = false;
      call(90000);
      expect(mapState.lastMapUpdateTime_).toBe(1000);
      expect(updateMap).not.toHaveBeenCalled();
    });
  });

  describe('bindResizeListeners_', () => {
    // Start-up already binds a resize listener, so capture only the handler this call registers
    // and invoke it directly. An emptied bindResizeListeners_ captures nothing and fails.
    const captureResizeHandler = (): EventListener => {
      const add = vi.spyOn(window, 'addEventListener');

      p().bindResizeListeners_();

      const call = add.mock.calls.find(([type]) => type === 'resize');

      expect(call).toBeDefined();
      const handler = call![1] as EventListener;

      resizeHandlers.push(handler);

      return handler;
    };
    const resizeHandlers: EventListener[] = [];

    afterEach(() => {
      for (const h of resizeHandlers.splice(0)) {
        window.removeEventListener('resize', h);
      }
      settingsManager.disableUI = false;
    });

    it('resizes the map on a window resize while the UI is enabled', () => {
      settingsManager.disableUI = false;
      const resize = vi.spyOn(p(), 'resize2DMap_').mockImplementation(() => undefined);
      const handler = captureResizeHandler();

      handler(new Event('resize'));

      expect(resize).toHaveBeenCalledTimes(1);
    });

    it('ignores a window resize while the UI is disabled', () => {
      const resize = vi.spyOn(p(), 'resize2DMap_').mockImplementation(() => undefined);
      const handler = captureResizeHandler();

      settingsManager.disableUI = true;
      handler(new Event('resize'));
      expect(resize).not.toHaveBeenCalled();

      // Positive control: the same handler resizes once the UI is enabled again.
      settingsManager.disableUI = false;
      handler(new Event('resize'));
      expect(resize).toHaveBeenCalledTimes(1);
    });

    it('resizes the map when the fullscreen button is clicked', () => {
      const resize = vi.spyOn(p(), 'resize2DMap_').mockImplementation(() => undefined);

      p().bindResizeListeners_();
      (getEl('fullscreen-btn') as HTMLElement).click();

      expect(resize).toHaveBeenCalled();
    });
  });

  describe('bindMapMenuListeners_', () => {
    const menuChild = (html: string): HTMLElement => {
      const menu = getEl('map-menu') as HTMLElement;

      menu.insertAdjacentHTML('beforeend', html);

      return menu.lastElementChild as HTMLElement;
    };

    // Start-up already binds the same listeners on #map-menu. Swap in a clone (which drops listeners)
    // so only the explicit bindMapMenuListeners_() call can make these tests pass.
    beforeEach(() => {
      const menu = getEl('map-menu') as HTMLElement;

      menu.replaceWith(menu.cloneNode(true));
    });

    it('jumps when a map-look element is clicked and ignores other clicks', () => {
      const jump = vi.spyOn(p(), 'mapMenuClick_').mockImplementation(() => undefined);
      const look = menuChild('<span class="map-look" data-time="2026-01-01 00:00:00">x</span>');
      const other = menuChild('<span class="other">y</span>');

      p().bindMapMenuListeners_();
      other.click();
      expect(jump).not.toHaveBeenCalled();

      look.click();
      expect(jump).toHaveBeenCalled();
    });

    it('jumps on Enter or Space for an element with a time and prevents the default', () => {
      const jump = vi.spyOn(p(), 'mapMenuClick_').mockImplementation(() => undefined);
      const timed = menuChild('<span data-time="2026-01-01 00:00:00">x</span>');

      p().bindMapMenuListeners_();

      for (const key of ['Enter', ' ']) {
        jump.mockClear();
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });

        timed.dispatchEvent(event);

        expect(jump).toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(true);
      }
    });

    it('ignores other keys and elements without a time', () => {
      const jump = vi.spyOn(p(), 'mapMenuClick_').mockImplementation(() => undefined);
      const timed = menuChild('<span data-time="2026-01-01 00:00:00">x</span>');
      const untimed = menuChild('<span>y</span>');

      p().bindMapMenuListeners_();
      timed.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }));
      untimed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

      expect(jump).not.toHaveBeenCalled();

      // Positive control: the listener is bound, so a valid key on the timed element does jump.
      timed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      expect(jump).toHaveBeenCalledTimes(1);
    });
  });

  describe('bindSettingsListeners_', () => {
    it('cancels form submission, applies settings on change and forwards both input handlers', () => {
      const apply = vi.spyOn(p(), 'applySettings_').mockImplementation(() => undefined);
      const orbit = vi.spyOn(p(), 'onOrbitInputChanged_').mockImplementation(() => undefined);
      const minutes = vi.spyOn(p(), 'onMinutesInputChanged_').mockImplementation(() => undefined);

      p().bindSettingsListeners_();

      const submit = new Event('submit', { cancelable: true });

      getEl('stereo-map-settings-form')!.dispatchEvent(submit);
      expect(submit.defaultPrevented).toBe(true);

      getEl('stereo-map-settings-form')!.dispatchEvent(new Event('change'));
      expect(apply).toHaveBeenCalled();

      getEl('stereo-map-orbit-mult')!.dispatchEvent(new Event('input'));
      expect(orbit).toHaveBeenCalled();

      getEl('stereo-map-minutes')!.dispatchEvent(new Event('input'));
      expect(minutes).toHaveBeenCalled();
    });
  });

  describe('collectMapIcons_', () => {
    it('is empty without a selected sensor or satellite marker', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);

      expect(p().collectMapIcons_(1000, 500)).toEqual([]);
    });

    it('places a ground station at its projected pixel position', () => {
      const sensorMgr = ServiceLocator.getSensorManager();

      sensorMgr.currentSensors = [{ lon: 0, lat: 0 }] as never;
      vi.spyOn(sensorMgr, 'isSensorSelected').mockReturnValue(true);

      expect(p().collectMapIcons_(1000, 500)).toEqual([{ x: 500, y: 250 }]);
    });

    it('adds the satellite marker centre once its position is set', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
      const sat = getEl('map-sat') as HTMLImageElement;

      Object.defineProperty(sat, 'width', { value: 20, configurable: true });
      Object.defineProperty(sat, 'height', { value: 10, configurable: true });
      sat.style.left = '100px';
      sat.style.top = '40px';

      expect(p().collectMapIcons_(1000, 500)).toEqual([{ x: 110, y: 45 }]);
    });

    it('skips the satellite marker while its position is unset', () => {
      vi.spyOn(ServiceLocator.getSensorManager(), 'isSensorSelected').mockReturnValue(false);
      const sat = getEl('map-sat') as HTMLImageElement;

      sat.style.left = '100px';
      sat.style.top = '';

      expect(p().collectMapIcons_(1000, 500)).toEqual([]);
    });
  });
});
