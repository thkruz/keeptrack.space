/**
 * Hostile-plugin tests, topic: events. A plugin cannot raise host-effect events, cannot report usage for another plugin,
 * and listeners never receive an email or user id.
 */
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { EventBus, PLUGIN_EMITTABLE_EVENTS, PluginApiHostEventError } from '@keeptrack/plugin-api';
import { HostEventBus, toAccountUserInfo } from '@keeptrack/plugin-api/internal';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const HOST_EFFECT_EVENTS = [
  EventBusEvent.loadSettings,
  EventBusEvent.remoteSettingsApplied,
  EventBusEvent.userPreferencesApplied,
  EventBusEvent.satInfoBoxInit,
  EventBusEvent.satInfoBoxAddListeners,
  EventBusEvent.satInfoBoxFinal,
  EventBusEvent.satInfoBoxShown,
  EventBusEvent.updateDateTime,
  EventBusEvent.onWatchlistUpdated,
  EventBusEvent.settingsMenuRefresh,
  EventBusEvent.pluginActionUsed,
  EventBusEvent.pluginFormSubmitted,
  EventBusEvent.userLogin,
  EventBusEvent.userAccountChange,
];

class Reporter extends KeepTrackPlugin {
  readonly id = 'HonestReporter';
  dependencies_: string[] = [];
  action(subject?: { satId: number }): void {
    this.scope_.reportAction(subject);
  }
  submitted(): void {
    this.scope_.reportFormSubmitted();
  }
}

describe('hostile plugin: events', () => {
  beforeEach(() => {
    setupStandardEnvironment();
    HostEventBus.getInstance().unregisterAllEvents();
  });

  it('none of the host-effect events can be emitted through the public bus, and no listener runs', () => {
    for (const event of HOST_EFFECT_EVENTS) {
      const listener = vi.fn();

      HostEventBus.getInstance().on(event, listener as never);
      expect(PLUGIN_EMITTABLE_EVENTS).not.toContain(event);
      expect(() => (EventBus.getInstance().emit as (e: unknown, ...a: unknown[]) => void)(event, 'x')).toThrow(PluginApiHostEventError);
      expect(listener).not.toHaveBeenCalled();
    }
  });

  it('emitAsync rejects them too', async () => {
    for (const event of HOST_EFFECT_EVENTS) {
      await expect((EventBus.getInstance().emitAsync as (e: unknown) => Promise<void>)(event)).rejects.toBeInstanceOf(PluginApiHostEventError);
    }
  });

  it('a usage report carries the reporting plugin id from its scope, whatever the payload says', () => {
    const seen = vi.fn();
    const plugin = new Reporter();

    HostEventBus.getInstance().on(EventBusEvent.pluginActionUsed, seen as never);
    HostEventBus.getInstance().on(EventBusEvent.pluginFormSubmitted, seen as never);
    plugin.action({ satId: 5, pluginId: 'SomeoneElse' } as never);
    plugin.submitted();
    expect(seen.mock.calls.map((c) => c[0])).toEqual(['HonestReporter', 'HonestReporter']);
  });

  it('a destroyed plugin reports nothing', () => {
    const seen = vi.fn();
    const plugin = new Reporter();

    HostEventBus.getInstance().on(EventBusEvent.pluginActionUsed, seen as never);
    plugin.destroy();
    plugin.action();
    expect(seen).not.toHaveBeenCalled();
  });

  it('sign-in events carry a frozen marker with no email or user id', () => {
    const info = toAccountUserInfo({ id: 'u1', email: 'a@b.c', access_token: 'tok' });

    expect(info).toEqual({ isSignedIn: true });
    expect(JSON.stringify(info)).not.toMatch(/a@b|u1|tok/u);
    expect(Object.isFrozen(info)).toBe(true);
    expect(() => {
      (info as { email?: string }).email = 'x';
    }).toThrow(TypeError);
  });
});
