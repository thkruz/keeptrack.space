/**
 * Plugin API 2.0 worker host: start a Web Worker that a plugin owns, post typed messages to it, subscribe to its
 * replies, and have it terminated when the plugin's {@link PluginScope} is disposed.
 *
 * Stability: STABLE, additive only (part of the 2.0 contract). Code that runs inside the worker imports
 * `@keeptrack/plugin-api/worker` instead; this module is for the main thread.
 *
 * Availability: {@link startPluginWorker} throws {@link PluginApiUnavailableError} when the runtime has no `Worker`
 * constructor (a non-browser host, a unit test without a fake Worker) or when the scope is already disposed. Check
 * {@link isPluginWorkerAvailable} first when the plugin has a main-thread fallback.
 *
 * Worker scripts: first-party plugins pass the path of a worker bundle the app build emits (`'js/<name>Worker.js'`,
 * an entry in `build/webpack-manager.ts`). A community plugin cannot add an entry to the app build: it bundles its
 * worker itself and passes a `URL` that is either same-origin with the app or a `blob:` URL (browsers refuse
 * cross-origin worker scripts, so this function rejects them up front).
 *
 * @packageDocumentation
 */

import type { Disposable } from '@app/engine/core/disposable';
import { settingsManager } from '@app/engine/core/engine-settings';
import type { PluginScope } from '@app/engine/plugins/plugin-scope';
import { SGP4_WASM_BACKEND_MSG_TYPE, type Sgp4WasmBackendMsgData } from '@app/engine/threads/sgp4-wasm-backend-messages';
import { WORKER_CACHE_BUST_KEY } from '@app/engine/threads/web-worker-thread';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { PluginApiUnavailableError } from './catalog-commands';

/** Options for {@link startPluginWorker}. */
export interface PluginWorkerOptions {
  /** `'classic'` (default) for a script bundle, `'module'` for an ES module worker. */
  readonly type?: 'classic' | 'module';
  /**
   * When true (default) the handle reports {@link PluginWorker.isReady} only after the worker posts the string
   * `'ready'`, and that message is not passed to {@link PluginWorker.onMessage} listeners. When false the handle is
   * ready as soon as it starts and every message reaches the listeners.
   */
  readonly readySignal?: boolean;
}

/** An error the worker raised: an uncaught exception in the worker script, a failed load, or a message that could not be deserialized. */
export interface PluginWorkerError {
  readonly message: string;
  readonly filename: string;
  readonly lineno: number;
  readonly colno: number;
}

/**
 * Handle to a worker started with {@link startPluginWorker}. `TIn` is the message type the plugin posts, `TOut` the
 * message type the worker posts back. Disposing the handle terminates the worker; so does disposing the scope.
 */
export interface PluginWorker<TIn = unknown, TOut = unknown> extends Disposable {
  /** True once the worker has posted `'ready'` (or at once with `readySignal: false`); false after termination. */
  readonly isReady: boolean;
  /** True after {@link terminate}, {@link dispose} or disposal of the owning scope. */
  readonly isTerminated: boolean;
  /**
   * Post a message, transferring the listed objects (ArrayBuffers, ports). Returns false, and posts nothing, when
   * the worker has been terminated.
   */
  post(message: TIn, transfer?: readonly Transferable[]): boolean;
  /** Call `listener` with each message the worker posts. Dispose the returned handle to unsubscribe. */
  onMessage(listener: (message: TOut) => void): Disposable;
  /** Call `listener` with each error the worker raises. Errors are also reported to the app's error log. */
  onError(listener: (error: PluginWorkerError) => void): Disposable;
  /** Terminate the worker and drop every listener. Safe to call more than once. */
  terminate(): void;
}

/** True when this runtime can start a worker (it has a `Worker` constructor). Never throws. */
export const isPluginWorkerAvailable = (): boolean => typeof globalThis.Worker === 'function';

const FN = 'startPluginWorker';

const resolveScript_ = (script: string | URL): string => {
  if (script instanceof URL) {
    return checkOrigin_(script);
  }
  if (typeof script !== 'string' || script.trim() === '') {
    throw new TypeError(`${FN}: script must be a non-empty path string or a URL`);
  }
  if (/^[a-z][a-z0-9+.-]*:/iu.test(script) || script.startsWith('//')) {
    return checkOrigin_(new URL(script, globalThis.location?.href));
  }
  if (script.split(/[\\/]/u).includes('..')) {
    throw new TypeError(`${FN}: script path ${script} must not climb out of the app directory`);
  }

  let url = `./${script.replace(/^\.?\//u, '')}?v=${encodeURIComponent(String(__VERSION_DATE__))}`;

  try {
    const bust = globalThis.sessionStorage?.getItem(WORKER_CACHE_BUST_KEY);

    if (bust) {
      url += `&cb=${encodeURIComponent(bust)}`;
    }
  } catch {
    // sessionStorage can throw in locked-down contexts; the version token alone is enough.
  }

  return url;
};

const checkOrigin_ = (url: URL): string => {
  const origin = globalThis.location?.origin;

  if (url.protocol === 'blob:' || (origin && url.origin === origin)) {
    return url.href;
  }
  throw new TypeError(`${FN}: ${url.href} is neither same-origin with the app nor a blob: URL; browsers refuse cross-origin worker scripts`);
};

const sgp4BackendMsg_ = (): Sgp4WasmBackendMsgData | null => {
  const backend = settingsManager.propagatorBackend;

  if (backend !== 'sgp4-wasm' && backend !== 'sgp4-xp-wasm') {
    return null;
  }
  const baseUrl = `${settingsManager.installDirectory}wasm/sgp4prop/`;
  const isXp = backend === 'sgp4-xp-wasm';

  return {
    typ: SGP4_WASM_BACKEND_MSG_TYPE,
    backend,
    glueUrl: `${baseUrl}${isXp ? 'Sgp4Prop.xp.js' : 'Sgp4Prop.js'}`,
    wasmUrl: `${baseUrl}${isXp ? 'Sgp4Prop.xp.wasm' : 'Sgp4Prop.wasm'}`,
  };
};

/**
 * Start a Web Worker owned by the plugin whose `scope` is passed (`this.scope_`). The worker is terminated when the
 * scope is disposed (plugin teardown) or when the returned handle is disposed, whichever comes first.
 *
 * When the app runs a wasm SGP4 propagator backend, the host first posts the backend handshake, which a worker that
 * propagates hands to `handleSgp4WasmBackendMsg` from `@keeptrack/plugin-api/worker`; other workers ignore it.
 *
 * @param scope - the plugin's scope (`this.scope_`).
 * @param script - a path relative to the app (first-party bundles such as `'js/myWorker.js'`), or a same-origin or
 *   `blob:` URL.
 * @throws TypeError when `scope` is not a scope, `script` is empty, climbs with `..` or is cross-origin.
 * @throws PluginApiUnavailableError when the runtime has no `Worker` or the scope is already disposed.
 */
export const startPluginWorker = <TIn = unknown, TOut = unknown>(scope: PluginScope, script: string | URL, options: PluginWorkerOptions = {}): PluginWorker<TIn, TOut> => {
  if (!scope || typeof scope.track !== 'function') {
    throw new TypeError(`${FN}: scope must be the plugin's scope (this.scope_)`);
  }
  if (options.type !== undefined && options.type !== 'classic' && options.type !== 'module') {
    throw new TypeError(`${FN}: options.type must be 'classic' or 'module'`);
  }
  const url = resolveScript_(script);

  if (!isPluginWorkerAvailable()) {
    throw new PluginApiUnavailableError(`${FN}: this runtime has no Web Worker support`);
  }
  if (scope.isDisposed) {
    throw new PluginApiUnavailableError(`${FN}: the plugin scope is already disposed`);
  }

  const waitsForReady = options.readySignal !== false;
  const messageListeners = new Set<(message: TOut) => void>();
  const errorListeners = new Set<(error: PluginWorkerError) => void>();
  const label = script instanceof URL ? script.href : script;
  let worker: Worker | null = new Worker(url, options.type === 'module' ? { type: 'module' } : undefined);
  let isReady = !waitsForReady;
  let scopeHandle: Disposable | null = null;

  worker.onmessage = (event: MessageEvent) => {
    if (waitsForReady && event.data === 'ready') {
      isReady = true;

      return;
    }
    for (const listener of [...messageListeners]) {
      listener(event.data as TOut);
    }
  };
  worker.onerror = (event: ErrorEvent) => {
    const isOpaqueEvent = !event.error && (!event.message || event.message.trim() === '') && !event.filename;

    errorManagerInstance.reportEvent({
      error: event.error,
      funcName: `PluginWorker[${label}]`,
      message: event.message,
      source: event.filename,
      line: event.lineno,
      col: event.colno,
      isOpaqueEvent,
    });
    const error: PluginWorkerError = Object.freeze({ message: event.message ?? '', filename: event.filename ?? '', lineno: event.lineno ?? 0, colno: event.colno ?? 0 });

    for (const listener of [...errorListeners]) {
      listener(error);
    }
  };

  worker.onmessageerror = () => {
    const error: PluginWorkerError = Object.freeze({ message: 'The worker sent a message that could not be deserialized', filename: '', lineno: 0, colno: 0 });

    for (const listener of [...errorListeners]) {
      listener(error);
    }
  };

  const terminate = (): void => {
    if (!worker) {
      return;
    }
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
    worker = null;
    isReady = false;
    messageListeners.clear();
    errorListeners.clear();
    const handle = scopeHandle;

    scopeHandle = null;
    handle?.dispose();
  };

  const subscribe_ = <T>(set: Set<T>, listener: T, name: string): Disposable => {
    if (typeof listener !== 'function') {
      throw new TypeError(`PluginWorker.${name}: listener must be a function`);
    }
    if (!worker) {
      return Object.freeze({ dispose: () => undefined });
    }
    set.add(listener);

    return Object.freeze({
      dispose: () => {
        set.delete(listener);
      },
    });
  };

  const handle: PluginWorker<TIn, TOut> = Object.freeze(
    Object.create(null, {
      isReady: { get: () => isReady, enumerable: true },
      isTerminated: { get: () => worker === null, enumerable: true },
      post: {
        value: (message: TIn, transfer: readonly Transferable[] = []): boolean => {
          if (!Array.isArray(transfer)) {
            throw new TypeError('PluginWorker.post: transfer must be an array of Transferable objects');
          }
          if (!worker) {
            return false;
          }
          worker.postMessage(message, [...transfer]);

          return true;
        },
      },
      onMessage: { value: (listener: (message: TOut) => void) => subscribe_(messageListeners, listener, 'onMessage') },
      onError: { value: (listener: (error: PluginWorkerError) => void) => subscribe_(errorListeners, listener, 'onError') },
      terminate: { value: terminate },
      dispose: { value: terminate },
    }) as PluginWorker<TIn, TOut>
  );

  scopeHandle = scope.track(() => terminate());

  const backendMsg = sgp4BackendMsg_();

  if (backendMsg) {
    worker.postMessage(backendMsg);
  }

  return handle;
};
