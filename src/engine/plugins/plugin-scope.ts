import { type Disposable, DisposableStore, NOOP_DISPOSABLE, toDisposable } from '../core/disposable';
import { type EngineEventMap, EventBus } from '../events/event-bus';
import { EventBusEvent, type PluginActionSubject } from '../events/event-bus-events';

type CapabilityRegistrar = (registrant: object, ownerId: string, isCommunity: boolean, key: string, provider: object, plugin?: object) => () => void;
type OwnerVerifier = (plugin: object | undefined, ownerId: string) => boolean;

let capabilityRegistrar_: CapabilityRegistrar | null = null;

/** Called once by the capability registry (app side) so the engine scope can register without importing app code. */
export const installCapabilityRegistrar = (registrar: CapabilityRegistrar): void => {
  capabilityRegistrar_ = registrar;
};

let ownerVerifier_: OwnerVerifier | null = null;

/** Called once by the capability registry: true when the plugin registry holds no other instance under `ownerId`. */
export const installOwnerVerifier = (verifier: OwnerVerifier): void => {
  ownerVerifier_ = verifier;
};

const MINT_ = Symbol('pluginScopeMint');

const firstPartyScopes_ = new WeakMap<object, { readonly ownerId: string; readonly plugin?: object }>();

/** Host only: the scope of one plugin instance. Not exported from the public entry. */
export const mintPluginScope = (ownerId: string, isCommunity: boolean, plugin?: object): PluginScope => {
  const scope = new PluginScope(ownerId, isCommunity, MINT_, plugin);

  if (!isCommunity) {
    firstPartyScopes_.set(scope, { ownerId, plugin });
  }

  return scope;
};

/**
 * Host only: true when `scope` is a scope the host minted for a first-party plugin instance, it is not disposed, and
 * the plugin registry holds no other instance under its id. A hand-made `new PluginScope(...)`, a community plugin's
 * scope and a destroyed plugin's scope are all false. Not exported from the public entry.
 */
export const isLiveFirstPartyScope = (scope: unknown): boolean => {
  const minted = typeof scope === 'object' && scope !== null ? firstPartyScopes_.get(scope) : undefined;

  if (!minted || (scope as PluginScope).isDisposed) {
    return false;
  }

  return ownerVerifier_ ? ownerVerifier_(minted.plugin, minted.ownerId) : true;
};

/**
 * Host only: the owner id and plugin instance the host recorded when it minted `scope`, when `scope` is a live
 * first-party scope ({@link isLiveFirstPartyScope}); otherwise null. The id comes from the mint record, never from the
 * caller, so a scope cannot claim another plugin's id. Not exported from the public entry.
 */
export const liveFirstPartyScopeOwner = (scope: unknown): { readonly ownerId: string; readonly plugin?: object } | null => {
  if (!isLiveFirstPartyScope(scope)) {
    return null;
  }

  return firstPartyScopes_.get(scope as object) ?? null;
};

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

  /** `isCommunity` is decided by the host before the plugin class is constructed; plugin code cannot change it. */
  constructor(
    readonly ownerId: string,
    private readonly isCommunity = false,
    mint?: symbol,
    private readonly plugin_?: object
  ) {
    this.mayRegister_ = mint === MINT_;
  }

  /** True unless the plugin registry holds a different instance under this scope's id (an impostor of a loaded plugin). */
  private isRegisteredOwner_(): boolean {
    return ownerVerifier_ ? ownerVerifier_(this.plugin_, this.ownerId) : true;
  }

  /** Only a scope the host minted for a plugin may register capabilities; `new PluginScope('UserAccountPlugin')` cannot. */
  private readonly mayRegister_: boolean;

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

  /**
   * Offers a narrow, frozen object to other plugins under `key`. The owner is this plugin: there is no owner argument.
   * A first-party plugin registers only the keys the capability key table declares for it; a community plugin registers
   * only keys that start with its own id and a slash (`my-plugin/stats`). A second registration of a key throws. The
   * provider is deep-frozen; once this plugin is destroyed it is withdrawn and a reference a consumer kept throws
   * `PluginApiUnavailableError`. Released with the scope.
   */
  provideCapability(key: never, provider: object): Disposable {
    if (!this.mayRegister_) {
      throw new Error('Only a plugin scope created by the host can register capabilities');
    }
    if (this.store_.isDisposed) {
      return NOOP_DISPOSABLE;
    }

    if (!capabilityRegistrar_) {
      throw new Error('The capability registry is not installed');
    }

    return this.track(capabilityRegistrar_(this, this.ownerId, this.isCommunity, key as string, provider, this.plugin_));
  }

  /** Records that a user used this plugin (telemetry). The plugin id is this scope's owner; a plugin cannot report for another. */
  reportAction(subject?: PluginActionSubject): void {
    if (this.store_.isDisposed || !this.isRegisteredOwner_()) {
      return;
    }
    if (subject === undefined) {
      EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.ownerId);
    } else {
      EventBus.getInstance().emit(EventBusEvent.pluginActionUsed, this.ownerId, subject);
    }
  }

  /** Records that a form of this plugin was submitted. The plugin id is this scope's owner. */
  reportFormSubmitted(): void {
    if (!this.store_.isDisposed && this.isRegisteredOwner_()) {
      EventBus.getInstance().emit(EventBusEvent.pluginFormSubmitted, this.ownerId);
    }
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
