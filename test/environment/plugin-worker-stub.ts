import { PluginScope } from '@app/engine/plugins/plugin-scope';

/** A fresh plugin scope for constructing a worker-owning manager outside a plugin. */
export const testWorkerScope = (): PluginScope => new PluginScope('test-worker-owner');

/**
 * Run `mgr.init()` with `stub` standing in for the Worker that `startPluginWorker` constructs. The public worker host
 * sets `stub.onmessage` and `stub.onerror`, so a test can call `stub.onmessage({ data: 'ready' })` to finish the
 * handshake, or call the manager's `onMessage({ data })` directly for worker replies.
 */
const stubs_ = new WeakMap<object, { onmessage?: ((e: { data: unknown }) => void) | null }>();

export const initWithWorkerStub = <T extends { init(...args: never[]): void }>(mgr: T, stub: unknown): T => {
  const real = globalThis.Worker;

  globalThis.Worker = function StubWorker() {
    return stub;
  } as unknown as typeof Worker;
  try {
    mgr.init();
  } finally {
    globalThis.Worker = real;
  }
  stubs_.set(mgr, stub as { onmessage?: null });

  return mgr;
};

/** Play the worker side of the ready handshake for a manager started with {@link initWithWorkerStub}. */
export const sendWorkerReady = (mgr: object): void => {
  const stub = stubs_.get(mgr);

  if (!stub?.onmessage) {
    throw new Error('sendWorkerReady: start the manager with initWithWorkerStub first');
  }
  stub.onmessage({ data: 'ready' });
};
