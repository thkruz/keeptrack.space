import { type Disposable, DisposableStore, NOOP_DISPOSABLE, toDisposable } from '../core/disposable';
import { type EngineEventMap, EventBus } from '../events/event-bus';
import type { EventBusEvent } from '../events/event-bus-events';

/**
 * A plugin's disposal scope: everything registered through it is released when the plugin is destroyed
 * (`KeepTrackPlugin.destroy()`), or earlier when the returned handle is disposed. Reach it as `this.scope_` inside a
 * plugin. Part of the Plugin API 2.0 public surface.
 *
 * ```ts
 * addJs(): void {
 *   super.addJs();
 *   this.scope_.on(EventBusEvent.selectSatData, (obj) => this.update_(obj));
 *   this.scope_.listen(window, 'resize', () => this.layout_());
 *   this.scope_.setInterval(() => this.poll_(), 5000);
 *   const worker = new Worker(url);
 *   this.scope_.track(() => worker.terminate());
 * }
 * ```
 */
export class PluginScope implements Disposable {
  private readonly store_ = new DisposableStore();

  constructor(readonly ownerId: string) {}

  /** True once the scope (its plugin) was destroyed. Anything added afterwards is released at once. */
  get isDisposed(): boolean {
    return this.store_.isDisposed;
  }

  /** Number of handles still held. */
  get size(): number {
    return this.store_.size;
  }

  /** Holds `item` (or a release function) until the scope is disposed. Returns the handle. */
  track<T extends Disposable>(item: T): T;
  track(release: () => void): Disposable;
  track(item: Disposable | (() => void)): Disposable {
    return this.store_.add(typeof item === 'function' ? toDisposable(item) : item);
  }

  /** `EventBus.on`, released with the scope. */
  on<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): Disposable {
    if (this.store_.isDisposed) {
      return NOOP_DISPOSABLE;
    }
    const bus = EventBus.getInstance();

    return this.trackSelfRemoving_(bus.runAs(this.ownerId, () => bus.on(event, cb)));
  }

  /** `EventBus.once`, released with the scope (a pending once is cancelled). */
  once<T extends EventBusEvent>(event: T, cb: (...args: EngineEventMap[T]) => void): Disposable {
    if (this.store_.isDisposed) {
      return NOOP_DISPOSABLE;
    }
    const bus = EventBus.getInstance();

    return this.trackSelfRemoving_(bus.runAs(this.ownerId, () => bus.once(event, cb)));
  }

  /** `target.addEventListener`, removed with the scope (with the same capture flag). */
  listen<K extends keyof WindowEventMap>(target: Window, type: K, listener: (ev: WindowEventMap[K]) => void, options?: boolean | AddEventListenerOptions): Disposable;
  listen<K extends keyof DocumentEventMap>(target: Document, type: K, listener: (ev: DocumentEventMap[K]) => void, options?: boolean | AddEventListenerOptions): Disposable;
  listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (ev: HTMLElementEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions
  ): Disposable;
  listen(target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): Disposable;
  listen(target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): Disposable {
    if (this.store_.isDisposed) {
      return NOOP_DISPOSABLE;
    }
    target.addEventListener(type, listener, options);

    return this.trackSelfRemoving_(toDisposable(() => target.removeEventListener(type, listener, options)));
  }

  /** `setTimeout`, cleared with the scope. The handle drops out of the scope once the callback ran. */
  setTimeout(cb: () => void, ms?: number): Disposable {
    if (this.store_.isDisposed) {
      return NOOP_DISPOSABLE;
    }
    const handle = this.trackSelfRemoving_(toDisposable(() => clearTimeout(id)));
    const id = setTimeout(() => {
      this.store_.delete(handle);
      cb();
    }, ms);

    return handle;
  }

  /** `setInterval`, cleared with the scope. */
  setInterval(cb: () => void, ms?: number): Disposable {
    if (this.store_.isDisposed) {
      return NOOP_DISPOSABLE;
    }
    const id = setInterval(cb, ms);

    return this.trackSelfRemoving_(toDisposable(() => clearInterval(id)));
  }

  /** One `requestAnimationFrame` callback, cancelled with the scope. Call again from `cb` for a loop. */
  requestAnimationFrame(cb: FrameRequestCallback): Disposable {
    if (this.store_.isDisposed) {
      return NOOP_DISPOSABLE;
    }
    const handle = this.trackSelfRemoving_(toDisposable(() => cancelAnimationFrame(id)));
    const id = requestAnimationFrame((time) => {
      this.store_.delete(handle);
      cb(time);
    });

    return handle;
  }

  dispose(): void {
    this.store_.dispose();
  }

  /** Tracks `inner`; the returned handle also stops tracking when disposed early, so the scope does not grow. */
  private trackSelfRemoving_(inner: Disposable): Disposable {
    const handle: Disposable = toDisposable(() => {
      this.store_.delete(handle);
      inner.dispose();
    });

    return this.store_.add(handle);
  }
}
