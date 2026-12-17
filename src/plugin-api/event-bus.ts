/**
 * The plugin side of the event bus (Plugin API 2.0). Plugins subscribe, unsubscribe and emit; the host operations
 * (`unregisterAllEvents`, `disposeOwner`, `runAs`, `init`, the raw `events` table and the hook-query `methods`) are
 * first-party only, on `HostEventBus` from `@keeptrack/plugin-api/internal`.
 *
 * `EventBus.getInstance()` returns one frozen object whose members call the app's bus at call time, so the listener
 * owner the plugin manager stamps during `init()` and test spies on the app's bus both still apply.
 */
import type { Disposable } from '@app/engine/core/disposable';
import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { PluginEventMap } from './event-map';

/** The event bus as plugins see it. */
/**
 * The events a plugin may emit: the notifications plugins raise for each other and for the host's shared services.
 * Every other event is raised by the host (account sign-in, selection, lifecycle, rendering) and is rejected here.
 */
export const PLUGIN_EMITTABLE_EVENTS = Object.freeze([
  EventBusEvent.bottomMenuClick,
  EventBusEvent.cameraTypeChanged,
  EventBusEvent.celestialBodySelected,
  EventBusEvent.changeSensorMarkers,
  EventBusEvent.commandPaletteAction,
  EventBusEvent.earthLookApplied,
  EventBusEvent.filterChanged,
  EventBusEvent.loadSettings,
  EventBusEvent.onFovPredictionReady,
  EventBusEvent.onWatchlistUpdated,
  EventBusEvent.pluginActionUsed,
  EventBusEvent.pluginFormSubmitted,
  EventBusEvent.remoteSettingsApplied,
  EventBusEvent.satInfoBoxAddListeners,
  EventBusEvent.satInfoBoxFinal,
  EventBusEvent.satInfoBoxInit,
  EventBusEvent.satInfoBoxShown,
  EventBusEvent.screenshotComposite,
  EventBusEvent.settingsChanged,
  EventBusEvent.settingsMenuRefresh,
  EventBusEvent.shareAction,
  EventBusEvent.updateDateTime,
  EventBusEvent.userPreferencesApplied,
] as const);

/** The events {@link EventBus.emit} accepts. */
export type PluginEmittableEvent = (typeof PLUGIN_EMITTABLE_EVENTS)[number];

/** Thrown (or returned as a rejection) when a plugin emits an event only the host may raise. */
export class PluginApiHostEventError extends Error {
  readonly event: string;

  constructor(event: string) {
    super(`Plugin API: "${event}" is raised by the host and cannot be emitted by a plugin.`);
    this.name = 'PluginApiHostEventError';
    this.event = event;
  }
}

const emittable_: ReadonlySet<string> = new Set(PLUGIN_EMITTABLE_EVENTS);
const assertEmittable_ = (event: string): void => {
  if (!emittable_.has(event)) {
    throw new PluginApiHostEventError(event);
  }
};

export type { PluginEventMap } from './event-map';

export interface EventBus {
  /** Subscribe to an event. Dispose the returned handle (or let the plugin scope do it) to unsubscribe. */
  on<T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): Disposable;
  /** Subscribe for the next emission only. */
  once<T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): Disposable;
  /** Remove a listener this plugin added with `on`. */
  unregister<T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): void;
  /** Call every listener of the event, in subscription order. */
  emit<T extends PluginEmittableEvent>(event: T, ...args: PluginEventMap[T]): void;
  /** Call every listener and wait for the promises they return. */
  emitAsync<T extends PluginEmittableEvent>(event: T, ...args: PluginEventMap[T]): Promise<void>;
  /**
   * True when `cb` (the same function reference passed to `on`) is currently subscribed to `event`. Membership is read
   * from the live listener table, so it turns false after the host clears listeners (a disposed owner or a bus reset)
   * and a plugin can subscribe again. Never throws; any other value for `cb` returns false.
   */
  isSubscribed<T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): boolean;
}

const host_ = (): HostEventBus => HostEventBus.getInstance();

const pluginEventBus_: EventBus = Object.freeze(
  Object.assign(Object.create(null) as object, {
    on: <T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): Disposable => host_().on(event, cb as never),
    once: <T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): Disposable => host_().once(event, cb as never),
    unregister: <T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): void => {
      host_().unregister(event, cb as never);
    },
    emit: <T extends PluginEmittableEvent>(event: T, ...args: PluginEventMap[T]): void => {
      assertEmittable_(event);
      host_().emit(event, ...(args as never));
    },
    emitAsync: <T extends PluginEmittableEvent>(event: T, ...args: PluginEventMap[T]): Promise<void> => {
      try {
        assertEmittable_(event);
      } catch (e) {
        return Promise.reject(e);
      }

      return host_().emitAsync(event, ...(args as never));
    },
    isSubscribed: <T extends EventBusEvent>(event: T, cb: (...args: PluginEventMap[T]) => void): boolean =>
      typeof cb === 'function' && ((host_().events as Partial<Record<EventBusEvent, { cb: unknown }[]>>)[event] ?? []).some((l) => l.cb === cb),
  })
);

/** Entry point of the plugin event bus: `EventBus.getInstance().on(EventBusEvent.x, handler)`. */
export const EventBus: { readonly getInstance: () => EventBus } = Object.freeze(
  Object.assign(Object.create(null) as object, {
    getInstance: (): EventBus => pluginEventBus_,
  })
);
