import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import { EventBus, EventBusEvent, notifyObjectFilterChanged, PLUGIN_EMITTABLE_EVENTS, PluginApiHostEventError, switchCameraMode } from '@keeptrack/plugin-api';
import { toAccountUserInfo } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';

describe('plugin emit allow-list', () => {
  beforeEach(() => {
    setupStandardEnvironment([]);
  });

  it('rejects host-only events with a typed error and never reaches the host bus', () => {
    const host = vi.spyOn(HostEventBus.getInstance(), 'emit');
    const hostOnly = [
      EventBusEvent.userLogin,
      EventBusEvent.userLogout,
      EventBusEvent.userAccountChange,
      EventBusEvent.selectSatData,
      EventBusEvent.uiManagerInit,
      EventBusEvent.bottomMenuClick,
      EventBusEvent.cameraTypeChanged,
      EventBusEvent.filterChanged,
    ];

    for (const event of hostOnly) {
      expect(PLUGIN_EMITTABLE_EVENTS).not.toContain(event);
      // @ts-expect-error host-only events are excluded from the public emit type
      expect(() => EventBus.getInstance().emit(event)).toThrow(PluginApiHostEventError);
    }
    expect(host).not.toHaveBeenCalled();
  });

  it('lists exactly the seven notices plugins raise for each other', () => {
    expect([...PLUGIN_EMITTABLE_EVENTS].sort()).toEqual(
      [
        EventBusEvent.celestialBodySelected,
        EventBusEvent.commandPaletteAction,
        EventBusEvent.earthLookApplied,
        EventBusEvent.onFovPredictionReady,
        EventBusEvent.screenshotComposite,
        EventBusEvent.settingsChanged,
        EventBusEvent.shareAction,
      ].sort()
    );
    expect(Object.values(EventBusEvent)).not.toContain('changeSensorMarkers');
  });

  it('notifyObjectFilterChanged raises filterChanged on the host bus', () => {
    const host = vi.spyOn(HostEventBus.getInstance(), 'emit');

    notifyObjectFilterChanged();
    expect(host).toHaveBeenCalledWith(EventBusEvent.filterChanged);
  });

  it('switchCameraMode changes the mode and raises cameraTypeChanged with the mode name', () => {
    const host = vi.spyOn(HostEventBus.getInstance(), 'emit');
    const setCameraType = vi.fn();

    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ setCameraType } as never);
    switchCameraMode(CameraType.FIXED_TO_SAT_ECI);
    expect(setCameraType).toHaveBeenCalledWith(CameraType.FIXED_TO_SAT_ECI);
    expect(host).toHaveBeenCalledWith(EventBusEvent.cameraTypeChanged, 'FIXED_TO_SAT_ECI');
  });

  it('rejects host-only events on emitAsync as a rejected promise', async () => {
    // @ts-expect-error host-only events are excluded from the public emitAsync type
    await expect(EventBus.getInstance().emitAsync(EventBusEvent.userLogin, null)).rejects.toBeInstanceOf(PluginApiHostEventError);
  });

  it('still forwards the events plugins emit', () => {
    const cb = vi.fn();

    EventBus.getInstance().on(EventBusEvent.settingsChanged, cb);
    EventBus.getInstance().emit(EventBusEvent.settingsChanged);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('reduces the sign-in session user to a frozen signed-in marker, with no id or email, before it reaches a listener', () => {
    const session = { id: 'u1', email: 'a@b.c', access_token: 'secret', app_metadata: {} };
    const info = toAccountUserInfo(session);

    expect(info).toEqual({ isSignedIn: true });
    expect(Object.keys(info as object)).toEqual(['isSignedIn']);
    expect(Object.isFrozen(info)).toBe(true);
    expect(toAccountUserInfo(null)).toBeNull();
    expect(toAccountUserInfo({ id: 'u2' })).toEqual({ isSignedIn: true });
  });
});
