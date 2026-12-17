import { EventBus as HostEventBus } from '@app/engine/events/event-bus';
import { keepTrackApi as appKeepTrackApi } from '@app/keepTrackApi';
import * as publicApi from '@keeptrack/plugin-api';
import * as analysisApi from '@keeptrack/plugin-api/analysis';
import * as catalogApi from '@keeptrack/plugin-api/catalog';
import * as renderingApi from '@keeptrack/plugin-api/rendering';
import * as storageApi from '@keeptrack/plugin-api/storage';
import * as workerApi from '@keeptrack/plugin-api/worker';
import { vi } from 'vitest';

/** Every member the public `keepTrackApi` has. Adding one is a MINOR API change; removing one is MAJOR. */
const ALLOWED_MEMBERS = [
  'checkIfLoaded',
  'copyTsvToClipboard',
  'emit',
  'emitAsync',
  'getColorSchemeManager',
  'getDotsManager',
  'getHoverManager',
  'getLineManager',
  'getMainCamera',
  'getOrbitManager',
  'getRenderer',
  'getScene',
  'getSoundManager',
  'getTimeManager',
  'getUiManager',
  'isWasmPropagatorActive',
  'loadSgp4Wasm',
  'loadSgp4XpWasm',
  'on',
  'once',
  'saveCsv',
  'saveVariable',
  'saveXlsx',
  'toast',
  'unregister',
];

/** Members of the app's own object that the public one must not have, not even through a prototype. */
const CLOSED_MEMBERS = [
  'getCatalogManager',
  'getSensorManager',
  'getGroupsManager',
  'getInputManager',
  'getPluginByName',
  'getPluginList',
  'unregisterAllPlugins',
  'events',
  'methods',
  'getSensorMath',
  'getSatLabelManager',
  'getMeshManager',
  'getViewportManager',
];

/** Every property name reachable on `obj`: own and inherited, enumerable or not. */
const reachableNames = (obj: object): string[] => {
  const names = new Set<string>();

  for (let o: object | null = obj; o; o = Object.getPrototypeOf(o)) {
    for (const n of Object.getOwnPropertyNames(o)) {
      names.add(n);
    }
  }

  return [...names].sort();
};

describe('public keepTrackApi object', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has exactly the allowed members, no prototype, and is frozen', () => {
    const { keepTrackApi } = publicApi;

    expect(Object.getPrototypeOf(keepTrackApi)).toBeNull();
    expect(reachableNames(keepTrackApi)).toEqual([...ALLOWED_MEMBERS].sort());
    expect(Object.isFrozen(keepTrackApi)).toBe(true);
  });

  it.each(CLOSED_MEMBERS)('%s is undefined at runtime', (name) => {
    const api = publicApi.keepTrackApi as unknown as Record<string, unknown>;

    expect(name in api).toBe(false);
    expect(api[name]).toBeUndefined();
    expect(name in (appKeepTrackApi as unknown as Record<string, unknown>)).toBe(true);
  });

  it('cannot be extended or overwritten by a plugin', () => {
    const api = publicApi.keepTrackApi as unknown as Record<string, unknown>;

    expect(() => {
      api.getCatalogManager = () => 1;
    }).toThrow(TypeError);
    expect(() => {
      api.toast = () => 1;
    }).toThrow(TypeError);
  });

  it('delegates each call to the app object at call time', () => {
    const spy = vi.spyOn(appKeepTrackApi, 'checkIfLoaded').mockReturnValue(true);

    expect(publicApi.keepTrackApi.checkIfLoaded('x')).toBe(true);
    expect(spy).toHaveBeenCalledWith('x');
  });
});

/**
 * Audit of every object (not function or class) exported from the public entry and the supported subpaths. Plain
 * data and enums are fine. An instance of a class is listed here with the reason it may be public; a new one fails
 * until it is reviewed. Raw managers and the app object must never appear.
 */
const ALLOWED_INSTANCES: Record<string, string> = {
  'public:errorManagerInstance': 'ErrorManager: logger and error reporter (log, warn, error); holds no manager or app reference',
  'public:userActionGate': 'UserActionGate: interceptor registry for user-gesture checks; returns Disposables',
  'public:i18next': 'I18n: documented as leaving the public entry before 2.0 (docs/plugin-api.md); no app reference',
  'public:defaultCameraSettings': 'CameraSettings: default values object',
  'public:defaultCoreSettings': 'CoreSettings: default values object',
  'public:defaultOrbitalSettings': 'OrbitalSettings: default values object',
  'public:defaultUiSettings': 'UiSettings: default values object',
  'rendering:KEYBOARD_DRIVEN_CAMERA_TYPES': 'Set of CameraType values',
};

const PLAIN = new Set<unknown>([null, Object.prototype, Array.prototype]);

describe('objects exported from the public entry and supported subpaths', () => {
  const modules = { public: publicApi, analysis: analysisApi, catalog: catalogApi, rendering: renderingApi, storage: storageApi, worker: workerApi };
  const instances = Object.entries(modules).flatMap(([sub, mod]) =>
    Object.entries(mod)
      .filter(([, v]) => v !== null && typeof v === 'object' && !PLAIN.has(Object.getPrototypeOf(v)))
      .map(([name]) => `${sub}:${name}`)
  );

  it('lists every class instance it exports, with a reason', () => {
    expect(instances.sort()).toEqual(Object.keys(ALLOWED_INSTANCES).sort());
  });

  it('never exports the app object, the engine, the plugin manager or a raw catalog, sensor, group or input manager', () => {
    const forbidden = ['KeepTrack', 'Engine', 'PluginManager', 'CatalogManager', 'SensorManager', 'GroupsManager', 'InputManager', 'KeepTrackApi', 'EventBus'];

    for (const mod of Object.values(modules)) {
      for (const value of Object.values(mod)) {
        if (value !== null && typeof value === 'object') {
          expect(forbidden).not.toContain((Object.getPrototypeOf(value) as { constructor?: { name?: string } } | null)?.constructor?.name);
        }
      }
    }
  });
});

describe('public EventBus', () => {
  const PLUGIN_MEMBERS = ['emit', 'emitAsync', 'isSubscribed', 'on', 'once', 'unregister'];
  const HOST_MEMBERS = ['unregisterAllEvents', 'disposeOwner', 'runAs', 'init', 'events', 'methods', 'listenerCount'];

  it('is a frozen entry point whose instance carries only subscribe, unsubscribe, emit and the subscription check', () => {
    const bus = publicApi.EventBus.getInstance();

    expect(Object.isFrozen(publicApi.EventBus)).toBe(true);
    expect(Object.isFrozen(bus)).toBe(true);
    expect(Object.getPrototypeOf(bus)).toBeNull();
    expect(Object.keys(bus).sort()).toEqual(PLUGIN_MEMBERS);
    for (const name of HOST_MEMBERS) {
      expect((bus as unknown as Record<string, unknown>)[name]).toBeUndefined();
      expect(name in HostEventBus.getInstance()).toBe(true);
    }
    expect(bus).not.toBe(HostEventBus.getInstance());
  });

  it('subscribes, emits and unsubscribes on the app bus', () => {
    const bus = publicApi.EventBus.getInstance();
    const cb = vi.fn();
    const before = HostEventBus.getInstance().listenerCount();
    const handle = bus.on(publicApi.EventBusEvent.endOfDraw, cb);

    expect(HostEventBus.getInstance().listenerCount()).toBe(before + 1);
    HostEventBus.getInstance().emit(publicApi.EventBusEvent.endOfDraw, 0 as never);
    expect(cb).toHaveBeenCalledTimes(1);
    handle.dispose();
    // endOfDraw is raised by the host only: the public bus refuses it, and a disposed listener stays silent.
    expect(() => bus.emit(publicApi.EventBusEvent.endOfDraw as never, 0 as never)).toThrow(publicApi.PluginApiHostEventError);
    HostEventBus.getInstance().emit(publicApi.EventBusEvent.endOfDraw, 0 as never);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(HostEventBus.getInstance().listenerCount()).toBe(before);
  });
});

describe('first-party-only exports stay off the public entry', () => {
  it.each(['currentKeepTrack', 'setAnalyticsSink', 'HostEventBus'])('%s is not exported from @keeptrack/plugin-api', (name) => {
    expect(name in publicApi).toBe(false);
  });
});
