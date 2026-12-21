import { DisposableStore, NOOP_DISPOSABLE, toDisposable } from '@app/engine/core/disposable';
import { FeatureProviders } from '@app/engine/core/feature-providers';
import { KeyboardShortcutRegistry } from '@app/engine/core/keyboard-shortcut-registry';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { PluginScope } from '@app/engine/plugins/plugin-scope';
import { getFirstPartyPlugin, getLoadedPluginInstances, getLoadedPlugins, listPlugins } from '@app/plugin-api/plugins';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('Disposable', () => {
  it('toDisposable runs its release once, however often dispose is called', () => {
    const release = vi.fn();
    const d = toDisposable(release);

    d.dispose();
    d.dispose();
    expect(release).toHaveBeenCalledTimes(1);
    expect(() => NOOP_DISPOSABLE.dispose()).not.toThrow();
  });

  it('DisposableStore releases in reverse order, keeps going past a throw, and releases late additions at once', () => {
    const order: string[] = [];
    const store = new DisposableStore();

    store.add(toDisposable(() => order.push('a')));
    store.add(
      toDisposable(() => {
        order.push('b');
        throw new Error('b failed');
      })
    );
    store.add(toDisposable(() => order.push('c')));
    expect(store.size).toBe(3);
    expect(() => store.dispose()).toThrow('b failed');
    expect(order).toEqual(['c', 'b', 'a']);
    expect(store.isDisposed).toBe(true);

    const late = vi.fn();

    store.add(toDisposable(late));
    expect(late).toHaveBeenCalledTimes(1);
    expect(() => store.dispose()).not.toThrow();
  });
});

describe('EventBus disposables', () => {
  const bus = EventBus.getInstance();

  beforeEach(() => bus.unregisterAllEvents());

  it('on() returns a handle that unsubscribes, and disposing twice is safe', () => {
    const cb = vi.fn();
    const sub = bus.on(EventBusEvent.resize, cb);

    bus.emit(EventBusEvent.resize);
    sub.dispose();
    sub.dispose();
    bus.emit(EventBusEvent.resize);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('disposing one of two registrations of the same callback keeps the other', () => {
    const cb = vi.fn();
    const first = bus.on(EventBusEvent.resize, cb);

    bus.on(EventBusEvent.resize, cb);
    first.dispose();
    bus.emit(EventBusEvent.resize);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('a listener disposed during emit does not make the bus skip the next listener', () => {
    const second = vi.fn();
    const handle = bus.on(EventBusEvent.resize, () => handle.dispose());

    bus.on(EventBusEvent.resize, second);
    bus.emit(EventBusEvent.resize);
    expect(second).toHaveBeenCalledTimes(1);
    expect(bus.events[EventBusEvent.resize]).toHaveLength(1);
  });

  it('once() fires once, and disposing before the event cancels it', async () => {
    const fired = vi.fn();
    const cancelled = vi.fn();

    bus.once(EventBusEvent.resize, fired);
    bus.once(EventBusEvent.resize, cancelled).dispose();
    bus.emit(EventBusEvent.resize);
    bus.emit(EventBusEvent.resize);
    await Promise.resolve();
    expect(fired).toHaveBeenCalledTimes(1);
    expect(cancelled).not.toHaveBeenCalled();
    expect(bus.events[EventBusEvent.resize]).toHaveLength(0);
  });

  it('runAs stamps registrations, including ones made later by those listeners, and disposeOwner removes them', () => {
    bus.on(EventBusEvent.resize, () => undefined);
    bus.runAs('PluginA', () => {
      bus.on(EventBusEvent.uiManagerInit, () => {
        bus.on(EventBusEvent.selectSatData, () => undefined);
      });
    });
    bus.emit(EventBusEvent.uiManagerInit);
    expect(bus.listenerCount('PluginA')).toBe(2);
    expect(bus.listenerCount(null)).toBe(1);
    expect(bus.disposeOwner('PluginA')).toBe(2);
    expect(bus.listenerCount('PluginA')).toBe(0);
    expect(bus.listenerCount()).toBe(1);
  });

  it('unregister(event, cb) still works', () => {
    const cb = vi.fn();

    bus.on(EventBusEvent.resize, cb);
    bus.unregister(EventBusEvent.resize, cb);
    bus.emit(EventBusEvent.resize);
    expect(cb).not.toHaveBeenCalled();
  });
});

describe('PluginScope', () => {
  beforeEach(() => {
    EventBus.getInstance().unregisterAllEvents();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('releases subscriptions, DOM listeners, timers and intervals on dispose', () => {
    const scope = new PluginScope('ScopeTest');
    const onEvent = vi.fn();
    const onClick = vi.fn();
    const onTimeout = vi.fn();
    const onInterval = vi.fn();
    const release = vi.fn();
    const el = document.createElement('button');

    scope.on(EventBusEvent.resize, onEvent);
    scope.listen(el, 'click', onClick);
    scope.setTimeout(onTimeout, 100);
    scope.setInterval(onInterval, 10);
    scope.track(release);
    expect(EventBus.getInstance().listenerCount('ScopeTest')).toBe(1);

    vi.advanceTimersByTime(25);
    expect(onInterval).toHaveBeenCalledTimes(2);

    scope.dispose();
    scope.dispose();
    EventBus.getInstance().emit(EventBusEvent.resize);
    el.click();
    vi.advanceTimersByTime(200);
    expect(onEvent).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
    expect(onTimeout).not.toHaveBeenCalled();
    expect(onInterval).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(1);
    expect(scope.isDisposed).toBe(true);
  });

  it('drops fired timeouts and early-disposed handles, and refuses new work after dispose', () => {
    const scope = new PluginScope('ScopeTest2');
    const sub = scope.on(EventBusEvent.resize, () => undefined);

    scope.setTimeout(() => undefined, 5);
    expect(scope.size).toBe(2);
    vi.advanceTimersByTime(10);
    sub.dispose();
    expect(scope.size).toBe(0);

    scope.dispose();
    const cb = vi.fn();

    scope.on(EventBusEvent.resize, cb);
    scope.setTimeout(cb, 1);
    vi.advanceTimersByTime(5);
    EventBus.getInstance().emit(EventBusEvent.resize);
    expect(cb).not.toHaveBeenCalled();
  });
});

class TeardownPlugin extends KeepTrackPlugin {
  readonly id: string;
  bottomIconLabel = 'Teardown Test';
  onDestroyCalls = 0;
  scopedCalls = 0;

  constructor(
    id = 'TeardownTestPlugin',
    private readonly throwOnDestroy_ = false
  ) {
    super();
    this.id = id;
  }

  addJs(): void {
    super.addJs();
    // Direct subscription (released by owner stamping) and scoped ones.
    EventBus.getInstance().on(EventBusEvent.selectSatData, () => undefined);
    this.scope_.on(EventBusEvent.resize, () => {
      this.scopedCalls++;
    });
    this.scope_.listen(window, 'resize', () => undefined);
    FeatureProviders.setNightToggle({ isNight: () => true } as never);
  }

  protected override onDestroy(): void {
    this.onDestroyCalls++;
    if (this.throwOnDestroy_) {
      throw new Error('boom');
    }
  }
}

describe('plugin destroy (host path)', () => {
  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
    EventBus.getInstance().unregisterAllEvents();
    document.body.innerHTML = '<div id="teardown-test-icon"></div><div id="teardown-test-menu"></div><div id="teardown-test-menu-secondary"></div>';
  });

  it('runs onDestroy once, drops every listener, DOM, shortcut and provider slot, and leaves the registry', () => {
    const plugin = new TeardownPlugin();

    plugin.init();
    // UI names set after init so the test needs no side-menu html; destroy removes these ids.
    Object.assign(plugin, { bottomIconElementName: 'teardown-test-icon', sideMenuElementName: 'teardown-test-menu' });
    KeyboardShortcutRegistry.register(plugin.id, [{ key: 'F9', callback: () => undefined } as never]);
    expect(getFirstPartyPlugin('TeardownTestPlugin')).toBe(plugin);
    expect(EventBus.getInstance().listenerCount(plugin.id)).toBeGreaterThanOrEqual(2);
    expect(FeatureProviders.nightToggle).not.toBeNull();

    expect(PluginRegistry.destroyPlugin(plugin.id)).toBe(true);
    expect(PluginRegistry.destroyPlugin(plugin.id)).toBe(false);
    plugin.destroy();

    expect(plugin.onDestroyCalls).toBe(1);
    expect(plugin.isDestroyed).toBe(true);
    expect(EventBus.getInstance().listenerCount(plugin.id)).toBe(0);
    EventBus.getInstance().emit(EventBusEvent.resize);
    expect(plugin.scopedCalls).toBe(0);
    expect(document.getElementById('teardown-test-icon')).toBeNull();
    expect(document.getElementById('teardown-test-menu')).toBeNull();
    expect(document.getElementById('teardown-test-menu-secondary')).toBeNull();
    expect(KeyboardShortcutRegistry.getForPlugin(plugin.id)).toHaveLength(0);
    expect(FeatureProviders.nightToggle).toBeNull();
    expect(getFirstPartyPlugin('TeardownTestPlugin')).toBeUndefined();
    expect(() => plugin.init()).toThrow(/destroyed/u);
  });

  it('destroyAll destroys every plugin and reports a throwing onDestroy without stopping', () => {
    const a = new TeardownPlugin();
    const b = new TeardownPlugin('ThrowingTeardown', true);

    a.init();
    b.init();
    PluginRegistry.destroyAll();
    expect(a.isDestroyed && b.isDestroyed).toBe(true);
    expect(PluginRegistry.plugins).toHaveLength(0);
    expect(EventBus.getInstance().listenerCount('ThrowingTeardown')).toBe(0);
  });
});

describe('registry read access', () => {
  beforeEach(() => {
    PluginRegistry.unregisterAllPlugins();
    EventBus.getInstance().unregisterAllEvents();
  });

  it('listPlugins describes loaded plugins with a live state; getFirstPartyPlugin returns undefined for absent ids', () => {
    const plugin = new TeardownPlugin();

    plugin.init();
    const list = listPlugins();

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'TeardownTestPlugin', name: 'Teardown Test', state: 'loaded' });
    expect(list[0].version).toBeUndefined();
    expect(Object.isFrozen(list)).toBe(true);
    expect(getLoadedPluginInstances()).toEqual([plugin]);
    expect(getLoadedPlugins().map((d) => d.id)).toEqual(['TeardownTestPlugin']);
    expect(getFirstPartyPlugin('NoSuchPlugin')).toBeUndefined();

    PluginRegistry.destroyPlugin(plugin.id);
    expect(list[0].state).toBe('destroyed');
    expect(listPlugins()).toHaveLength(0);
  });
});

describe('ownedElementIds_', () => {
  it('destroy() removes the listed elements and leaves other elements alone', () => {
    class OwnerPlugin extends KeepTrackPlugin {
      readonly id = 'OwnedElementPlugin';
      protected override readonly ownedElementIds_ = ['owned-a', 'owned-b'];
    }

    document.body.insertAdjacentHTML('beforeend', '<div id="owned-a"><span id="owned-child"></span></div><div id="owned-b"></div><div id="not-owned"></div>');
    const plugin = new OwnerPlugin();

    plugin.init();
    plugin.destroy();

    expect(document.getElementById('owned-a')).toBeNull();
    expect(document.getElementById('owned-child')).toBeNull();
    expect(document.getElementById('owned-b')).toBeNull();
    expect(document.getElementById('not-owned')).not.toBeNull();
    document.getElementById('not-owned')?.remove();
  });
});
