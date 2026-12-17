/**
 * The plugin side of the event bus (Plugin API 2.0). Plugins subscribe, unsubscribe and emit; the host operations
 * (`unregisterAllEvents`, `disposeOwner`, `runAs`, `init`, the raw `events` table and the hook-query `methods`) are
 * first-party only, on `HostEventBus` from `@keeptrack/plugin-api/internal`.
 *
 * `EventBus.getInstance()` returns one frozen object whose members call the app's bus at call time, so the listener
 * owner the plugin manager stamps during `init()` and test spies on the app's bus both still apply.
 */
import type { Disposable } from '@app/engine/core/disposable';
import { type EngineEventMap, EventBus as HostEventBus } from '@app/engine/events/event-bus';
import type { EventBusEvent } from '@app/engine/events/event-bus-events';

/** The event bus as plugins see it. */
export interface EventBus {
  /** Subscribe to an event. Dispose the returned handle (or let the plugin scope do it) to unsubscribe. */
  on<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): Disposable;
  /** Subscribe for the next emission only. */
  once<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): Disposable;
  /** Remove a listener this plugin added with `on`. */
  unregister<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): void;
  /** Call every listener of the event, in subscription order. */
  emit<T extends EventBusEvent>(event: T, ...args: EngineEventMap[T]): void;
  /** Call every listener and wait for the promises they return. */
  emitAsync<T extends EventBusEvent>(event: T, ...args: EngineEventMap[T]): Promise<void>;
  /**
   * True when `cb` (the same function reference passed to `on`) is currently subscribed to `event`. Membership is read
   * from the live listener table, so it turns false after the host clears listeners (a disposed owner or a bus reset)
   * and a plugin can subscribe again. Never throws; any other value for `cb` returns false.
   */
  isSubscribed<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): boolean;
}

const host_ = (): HostEventBus => HostEventBus.getInstance();

const pluginEventBus_: EventBus = Object.freeze(
  Object.assign(Object.create(null) as object, {
    on: <T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): Disposable => host_().on(event, cb),
    once: <T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): Disposable => host_().once(event, cb),
    unregister: <T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): void => {
      host_().unregister(event, cb);
    },
    emit: <T extends EventBusEvent>(event: T, ...args: EngineEventMap[T]): void => {
      host_().emit(event, ...args);
    },
    emitAsync: <T extends EventBusEvent>(event: T, ...args: EngineEventMap[T]): Promise<void> => host_().emitAsync(event, ...args),
    isSubscribed: <T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): boolean =>
      typeof cb === 'function' && ((host_().events as Partial<Record<EventBusEvent, { cb: unknown }[]>>)[event] ?? []).some((l) => l.cb === cb),
  })
);

/** Entry point of the plugin event bus: `EventBus.getInstance().on(EventBusEvent.x, handler)`. */
export const EventBus: { readonly getInstance: () => EventBus } = Object.freeze(
  Object.assign(Object.create(null) as object, {
    getInstance: (): EventBus => pluginEventBus_,
  })
);
