/**
 * Disposal proof for every registered plugin (OSS and Pro), plugin API v2 package P6.
 *
 * For each manifest entry: record listeners, timers, animation frames, workers, observers and DOM nodes through
 * instrumented globals, init the plugin (constructor, init, uiManagerInit, uiManagerFinal), destroy it through the
 * host path, and assert the counts return to the pre-init baseline. Then a fresh instance is created and initialised
 * again (a destroyed instance cannot be re-initialised by design) and destroyed once more.
 *
 * Pro plugins are loaded from the Pro submodule when it is checked out; the manifest hides them behind `__IS_PRO__`,
 * so the test reads the manifest source for the module paths and class names.
 */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import type { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { BottomMenu } from '@app/app/ui/bottom-menu';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Plugins the test cannot exercise, each with the concrete reason. Keep sorted by config key. */
const NOT_COVERED: Record<string, string> = {
  'pro:Telemetry': 'Telemetry is not a KeepTrackPlugin: it has no destroy() method to call.',
  'oss:ScenarioManagementMenu': 'init() needs the scenario-management-form-name element, which only the full app shell (index.html) provides.',
  'pro:UserAccountPlugin': 'init() needs the drawer-user-account element, which only the full app shell provides.',
  'pro:ObservationReaderPlugin': 'Bottom icon label comes from the Pro locale bundle, which the unit environment does not load, so init() throws.',
  'pro:Planetarium': 'Bottom icon label comes from the Pro locale bundle, which the unit environment does not load, so init() throws.',
  'pro:Astronomy': 'Bottom icon label comes from the Pro locale bundle, which the unit environment does not load, so init() throws.',
  'pro:ManeuverPlugin': 'Bottom icon label comes from the Pro locale bundle, which the unit environment does not load, so init() throws.',
};

interface Entry {
  configKey: string;
  tier: 'oss' | 'pro';
  modulePath: string;
  className: string;
}

const root = path.resolve(__dirname, '..');
const manifestSource = readFileSync(path.join(root, 'src/plugins/plugin-manifest.ts'), 'utf8');

const entries: Entry[] = [];

for (const block of manifestSource.split(/\n {2}\{\n/u).slice(1)) {
  const configKey = /configKey: '([^']+)'/u.exec(block)?.[1];
  const ossImport = /ossImport: \(\) => import\('\.\/([^']+)'\)/u.exec(block)?.[1];
  const ossClass = /ossClassName: '([^']+)'/u.exec(block)?.[1];
  const proImport = /import\(\/\* @vite-ignore \*\/ '@plugins-pro\/([^']+)'\)/u.exec(block)?.[1];
  const proClass = /proClassName: '([^']+)'/u.exec(block)?.[1] ?? ossClass;

  if (!configKey) {
    continue;
  }
  if (ossImport && ossClass) {
    entries.push({ configKey, tier: 'oss', modulePath: `/src/plugins/${ossImport}.ts`, className: ossClass });
  }
  if (proImport && proClass) {
    entries.push({ configKey, tier: 'pro', modulePath: `/src/plugins-pro/${proImport}.ts`, className: proClass });
  }
}

const loaders: Record<string, () => Promise<Record<string, unknown>>> = {
  ...import.meta.glob('/src/plugins/*/*.ts'),
  ...import.meta.glob('/src/plugins-pro/*/*.ts'),
} as never;

// ---------------------------------------------------------------- instrumentation

type Handle = { kind: string; detail: string; targets?: Set<unknown> };

const sites = new Map<string, string>();
const site = (): string =>
  (new Error().stack ?? "").split("\n").slice(2).find((l) => /src[\\/]/u.test(l) && !/plugin-destroy-all|plugin-scope/u.test(l))?.replace(/^.*src[\\/]/u, "src/").replace(/\)$/u, "") ?? "";

const targetName = (target: EventTarget): string =>
  target === window ? "window" : target === document ? "document" : (target as Element).id ? `#${(target as Element).id}` : target.constructor.name;

const live = new Map<object, Handle>();
const originals: Array<() => void> = [];
let liveTimerIds = new Map<unknown, Handle>();

const isPersistentTarget = (t: unknown): boolean => {
  if (typeof Node !== 'undefined' && t instanceof Node) {
    return t === document || t === document.documentElement || t === document.body || t.isConnected;
  }

  return true; // window, MediaQueryList, other EventTargets outlive the plugin's DOM
};

const listenerKey = (t: EventTarget, type: string, l: unknown, capture: boolean) => `${type}|${capture ? 1 : 0}`;
const listenerTable = new Map<EventTarget, Map<unknown, Set<string>>>();

const wrapAll = () => {
  // jsdom gives `window` its own addEventListener, so patch it as well as the shared prototype.
  const targets: EventTarget[] = [EventTarget.prototype, ...(Object.prototype.hasOwnProperty.call(window, 'addEventListener') ? [window] : [])];

  for (const proto of targets) {
  const add = proto.addEventListener;
  const rem = proto.removeEventListener;

  proto.addEventListener = function (this: EventTarget, type: string, l: never, opts?: boolean | AddEventListenerOptions) {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;
    const once = typeof opts === 'object' && !!opts?.once;
    const signal = typeof opts === 'object' ? opts?.signal : undefined;

    if (l && !once && !signal?.aborted) {
      let byListener = listenerTable.get(this);

      if (!byListener) {
        byListener = new Map();
        listenerTable.set(this, byListener);
      }
      const keys = byListener.get(l) ?? new Set<string>();

      keys.add(listenerKey(this, type, l, capture));
      sites.set(`${targetName(this)}:${type}|${capture ? 1 : 0}`, site());
      byListener.set(l, keys);
      signal?.addEventListener('abort', () => byListener!.get(l)?.delete(listenerKey(this, type, l, capture)), { once: true });
    }

    return add.call(this, type, l, opts);
  } as never;
  proto.removeEventListener = function (this: EventTarget, type: string, l: never, opts?: boolean | EventListenerOptions) {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture;

    listenerTable.get(this)?.get(l)?.delete(listenerKey(this, type, l, capture));

    return rem.call(this, type, l, opts);
  } as never;
  originals.push(() => {
    proto.addEventListener = add;
    proto.removeEventListener = rem;
  });
  }

  const g = globalThis as Record<string, unknown>;
  const wrapTimer = (setName: string, clearName: string, repeating: boolean) => {
    const set = g[setName] as (...a: unknown[]) => unknown;
    const clear = g[clearName] as (id: unknown) => void;

    g[setName] = (cb: (...a: unknown[]) => void, ...rest: unknown[]) => {
      let id: unknown;
      const wrapped = repeating
        ? cb
        : (...a: unknown[]) => {
            liveTimerIds.delete(id);

            return cb(...a);
          };

      id = set(wrapped, ...rest);
      liveTimerIds.set(id, { kind: setName, detail: site() });

      return id;
    };
    g[clearName] = (id: unknown) => {
      liveTimerIds.delete(id);

      return clear(id);
    };
    originals.push(() => {
      g[setName] = set;
      g[clearName] = clear;
    });
  };

  wrapTimer('setTimeout', 'clearTimeout', false);
  wrapTimer('setInterval', 'clearInterval', true);
  if (typeof g.requestAnimationFrame === 'function') {
    wrapTimer('requestAnimationFrame', 'cancelAnimationFrame', false);
  }

  // Workers: jsdom has none; a recording stand-in is installed when absent, and wrapped when present.
  const RealWorker = g.Worker as (new (...a: unknown[]) => { terminate(): void }) | undefined;

  class RecordingWorker {
    private readonly inner_: { terminate(): void } | null;

    constructor(...a: unknown[]) {
      this.inner_ = RealWorker ? new RealWorker(...a) : null;
      live.set(this, { kind: 'worker', detail: `${String(a[0])} ${site()}` });
    }
    terminate() {
      live.delete(this);
      this.inner_?.terminate();
    }
    postMessage() {
      /* recording stand-in */
    }
    addEventListener() {
      /* recording stand-in */
    }
    removeEventListener() {
      /* recording stand-in */
    }
    onmessage: unknown = null;
    onerror: unknown = null;
  }

  g.Worker = RecordingWorker;
  originals.push(() => {
    g.Worker = RealWorker;
  });

  for (const name of ['MutationObserver', 'ResizeObserver', 'IntersectionObserver']) {
    const Real = g[name] as (new (...a: unknown[]) => { disconnect(): void }) | undefined;

    class RecordingObserver {
      private readonly inner_: { disconnect(): void } | null;

      constructor(...a: unknown[]) {
        this.inner_ = Real ? new Real(...a) : null;
        live.set(this, { kind: 'observer', detail: `${name} ${site()}`, targets: new Set() });
      }
      observe(...a: unknown[]) {
        (live.get(this)?.targets)?.add(a[0]);
        (this.inner_ as unknown as { observe?: (...x: unknown[]) => void } | null)?.observe?.(...a);
      }
      unobserve() {
        /* recording stand-in */
      }
      takeRecords() {
        return [];
      }
      disconnect() {
        live.delete(this);
        this.inner_?.disconnect();
      }
    }

    g[name] = RecordingObserver;
    originals.push(() => {
      g[name] = Real;
    });
  }
};

interface Counts {
  listeners: string[];
  timers: string[];
  handles: string[];
  nodes: number;
  anon: string[];
  ids: Set<string>;
}

const snapshot = (): Counts => {
  const listeners: string[] = [];

  for (const [target, byListener] of listenerTable) {
    if (!isPersistentTarget(target)) {
      continue;
    }
    const name = targetName(target);

    for (const keys of byListener.values()) {
      for (const k of keys) {
        listeners.push(`${name}:${k}`);
      }
    }
  }
  const all = document.getElementsByTagName('*');
  const ids = new Set<string>();

  for (const el of Array.from(all)) {
    if (el.id) {
      ids.add(el.id);
    }
  }

  return {
    listeners: listeners.sort(),
    timers: [...liveTimerIds.values()].map((h) => `${h.kind} ${h.detail}`).sort(),
    handles: [...live.values()].filter((h) => !h.targets || [...h.targets].some(isPersistentTarget)).map((h) => `${h.kind}:${h.detail}`).sort(),
    nodes: all.length,
    anon: Array.from(all).filter((el) => !el.id).map((el) => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').replace(/\s+/gu, '.')}<${el.parentElement?.id || el.parentElement?.tagName.toLowerCase()}`).sort(),
    ids,
  };
};

const diff = (before: string[], after: string[]): string[] => {
  const pool = [...before];
  const extra: string[] = [];

  for (const a of after) {
    const i = pool.indexOf(a);

    if (i >= 0) {
      pool.splice(i, 1);
    } else {
      extra.push(a);
    }
  }

  return extra;
};

/**
 * Listeners owned by a process-wide singleton, not by the plugin that happened to trigger them first. Each is added once
 * per document behind a guard and is never added again, so it cannot grow with plugin churn.
 */
const SHARED_SINGLETON_SITES = ['src/engine/ui/material-select.ts'];

const residue = (before: Counts, after: Counts): string[] => [
  ...diff(before.listeners, after.listeners)
    .map((l) => `listener ${l} @ ${sites.get(l) ?? ""}`)
    .filter((l) => !SHARED_SINGLETON_SITES.some((p) => l.includes(`@ ${p}:`))),
  ...diff(before.timers, after.timers).map((t) => `timer ${t}`),
  ...diff(before.handles, after.handles).map((h) => `handle ${h}`),
  ...[...after.ids].filter((id) => !before.ids.has(id)).map((id) => `dom #${id}`),
  ...(after.nodes > before.nodes ? [`dom nodes +${after.nodes - before.nodes}`, ...diff(before.anon, after.anon).map((a) => `dom node ${a}`)] : []),
];

// ---------------------------------------------------------------- lifecycle

/** Emits `event` to this plugin's own listeners only, so a dependency's handlers do not run a second time. */
const emitTo = (id: string, event: EventBusEvent): void => {
  const bus = EventBus.getInstance();

  for (const l of [...(bus.events[event] as { owner?: string | null; cb: () => void }[])]) {
    if (l.owner === id) {
      bus.runAs(id, () => l.cb());
    }
  }
};

const runLifecycle = (Plugin: new () => KeepTrackPlugin): KeepTrackPlugin => {
  const plugin = new Plugin();

  plugin.init();
  emitTo(plugin.id, EventBusEvent.uiManagerInit);
  emitTo(plugin.id, EventBusEvent.uiManagerFinal);

  return plugin;
};

const classes = new Map<string, new () => KeepTrackPlugin>(); // plugin id -> class

const ensureLoaded = async (entry: Entry): Promise<new () => KeepTrackPlugin> => {
  const mod = await loaders[entry.modulePath]();
  const Plugin = mod[entry.className] as new () => KeepTrackPlugin;

  expect(Plugin, `${entry.className} exported from ${entry.modulePath}`).toBeTypeOf('function');

  return Plugin;
};

/** Initialises the plugin's declared dependencies (and theirs) first; they stay alive as part of the baseline. */
const initDependencies = (Plugin: new () => KeepTrackPlugin, seen = new Set<string>()): void => {
  const deps = (new Plugin() as unknown as { dependencies_: readonly string[] }).dependencies_ ?? [];

  for (const id of deps) {
    if (seen.has(id) || PluginRegistry.getPluginById(id)) {
      continue;
    }
    seen.add(id);
    const Dep = classes.get(id);

    expect(Dep, `dependency ${id} is a manifest plugin`).toBeDefined();
    initDependencies(Dep!, seen);
    runLifecycle(Dep!);
  }
};

describe('plugin destroy returns every acquired resource (all manifest plugins)', () => {
  beforeAll(async () => {
    wrapAll();
    for (const e of entries) {
      if (!loaders[e.modulePath]) {
        continue;
      }
      const C = await ensureLoaded(e);

      try {
        classes.set(new C().id, C);
      } catch {
        // not constructible alone, so it cannot be a dependency target either
      }
    }
  }, 120_000);
  afterAll(() => {
    for (const restore of originals.reverse()) {
      restore();
    }
  });

  const uncovered = new Set(Object.keys(NOT_COVERED));

  it('lists every plugin that cannot be covered with a reason', () => {
    for (const [key, reason] of Object.entries(NOT_COVERED)) {
      expect(reason.length, key).toBeGreaterThan(10);
    }
  });

  const proAvailable = Object.keys(loaders).some((p) => p.startsWith('/src/plugins-pro/'));

  it('found plugins to test', () => {
    expect(entries.filter((e) => e.tier === 'oss').length).toBeGreaterThan(40);
    if (proAvailable) {
      expect(entries.filter((e) => e.tier === 'pro').length).toBeGreaterThan(40);
    }
  });

  for (const entry of entries) {
    const title = `${entry.tier}:${entry.configKey}`;

    if (uncovered.has(title)) {
      continue;
    }
    const loader = loaders[entry.modulePath];

    (loader ? it : it.skip)(`${title} destroys clean and re-initialises`, async () => {
      const Plugin = await ensureLoaded(entry);

      PluginRegistry.unregisterAllPlugins();
      EventBus.getInstance().unregisterAllEvents();
      BottomMenu.createBottomMenu();
      vi.clearAllTimers();
      liveTimerIds = new Map();
      initDependencies(Plugin);

      for (let round = 0; round < 2; round++) {
        const before = snapshot();
        const plugin = runLifecycle(Plugin);

        plugin.destroy();
        vi.advanceTimersByTime(250); // one-shot deferred writes may run; anything still pending afterwards is a leak
        if ("isDestroyed" in plugin) {
          expect(plugin.isDestroyed).toBe(true);
        }
        expect(residue(before, snapshot()).join("\n"), `${title} round ${round + 1} leaked`).toBe("");
      }
    }, 30_000);
  }
});
