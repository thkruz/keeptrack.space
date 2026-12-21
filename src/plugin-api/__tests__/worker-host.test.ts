import { PluginScope } from '@app/engine/plugins/plugin-scope';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { isPluginWorkerAvailable, PluginApiUnavailableError, startPluginWorker } from '@keeptrack/plugin-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A fake Worker: records posts and lets the test play the worker's side through `reply`. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: Partial<ErrorEvent>) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: { message: unknown; transfer: Transferable[] }[] = [];
  terminated = false;

  constructor(
    readonly url: string,
    readonly options?: WorkerOptions
  ) {
    FakeWorker.instances.push(this);
  }

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    this.posted.push({ message, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(data: unknown): void {
    this.onmessage?.({ data });
  }
}

describe('startPluginWorker', () => {
  const realWorker = globalThis.Worker;
  let scope: PluginScope;

  beforeEach(() => {
    FakeWorker.instances = [];
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    scope = new PluginScope('worker-host-test');
  });

  afterEach(() => {
    globalThis.Worker = realWorker;
    scope.dispose();
  });

  it('starts the script relative to the app with a version token and waits for the ready handshake', () => {
    const w = startPluginWorker(scope, 'js/fooWorker.js');
    const fake = FakeWorker.instances[0];

    expect(fake.url).toMatch(/^\.\/js\/fooWorker\.js\?v=/u);
    expect(w.isReady).toBe(false);
    fake.reply('ready');
    expect(w.isReady).toBe(true);
    expect(w.isTerminated).toBe(false);
  });

  it('round-trips typed messages, passes transferables and hides the ready handshake from listeners', () => {
    const w = startPluginWorker<{ n: number }, { doubled: number }>(scope, 'js/fooWorker.js');
    const fake = FakeWorker.instances[0];
    const seen: number[] = [];

    w.onMessage((m) => seen.push(m.doubled));
    fake.reply('ready');
    const buf = new ArrayBuffer(8);

    expect(w.post({ n: 21 }, [buf])).toBe(true);
    expect(fake.posted.at(-1)).toEqual({ message: { n: 21 }, transfer: [buf] });
    fake.reply({ doubled: (fake.posted.at(-1)!.message as { n: number }).n * 2 });
    expect(seen).toEqual([42]);
  });

  it('stops calling a listener after its handle is disposed', () => {
    const w = startPluginWorker(scope, 'js/fooWorker.js');
    const fake = FakeWorker.instances[0];
    const a: unknown[] = [];
    const b: unknown[] = [];
    const subA = w.onMessage((m) => a.push(m));

    w.onMessage((m) => b.push(m));
    fake.reply(1);
    subA.dispose();
    fake.reply(2);
    expect(a).toEqual([1]);
    expect(b).toEqual([1, 2]);
  });

  it('forwards worker errors and unreadable messages to onError listeners', () => {
    const w = startPluginWorker(scope, 'js/fooWorker.js');
    const fake = FakeWorker.instances[0];
    const errors: string[] = [];

    const report = vi.spyOn(errorManagerInstance, 'reportEvent').mockImplementation(() => undefined);

    w.onError((e) => errors.push(e.message));
    fake.onerror?.({ message: 'boom', filename: 'fooWorker.js', lineno: 3, colno: 1 });
    fake.onmessageerror?.();
    expect(errors[0]).toBe('boom');
    expect(errors[1]).toMatch(/deserialized/u);
    expect(report).toHaveBeenCalledTimes(1);
    report.mockRestore();
  });

  it('terminates the worker when the plugin scope is disposed', () => {
    const w = startPluginWorker(scope, 'js/fooWorker.js');
    const fake = FakeWorker.instances[0];
    const seen: unknown[] = [];

    w.onMessage((m) => seen.push(m));
    scope.dispose();
    expect(fake.terminated).toBe(true);
    expect(w.isTerminated).toBe(true);
    expect(w.isReady).toBe(false);
    expect(w.post({})).toBe(false);
    fake.reply('late');
    expect(seen).toEqual([]);
  });

  it('terminates on dispose of the handle and stays idempotent', () => {
    const w = startPluginWorker(scope, 'js/fooWorker.js');

    w.dispose();
    w.terminate();
    expect(FakeWorker.instances[0].terminated).toBe(true);
    expect(w.isTerminated).toBe(true);
  });

  it('is ready at once with readySignal false and forwards the ready string', () => {
    const w = startPluginWorker(scope, 'js/fooWorker.js', { readySignal: false, type: 'module' });
    const seen: unknown[] = [];

    w.onMessage((m) => seen.push(m));
    FakeWorker.instances[0].reply('ready');
    expect(w.isReady).toBe(true);
    expect(seen).toEqual(['ready']);
    expect(FakeWorker.instances[0].options).toEqual({ type: 'module' });
  });

  it('accepts same-origin and blob: URLs', () => {
    startPluginWorker(scope, new URL('/plugins/my/worker.js', globalThis.location.href));
    startPluginWorker(scope, new URL('blob:https://app.keeptrack.space/1234'));
    expect(FakeWorker.instances.map((f) => f.url)).toEqual([new URL('/plugins/my/worker.js', globalThis.location.href).href, 'blob:https://app.keeptrack.space/1234']);
  });

  it('rejects invalid input with TypeError', () => {
    expect(() => startPluginWorker(null as unknown as PluginScope, 'js/a.js')).toThrow(TypeError);
    expect(() => startPluginWorker(scope, '')).toThrow(TypeError);
    expect(() => startPluginWorker(scope, '../../etc/worker.js')).toThrow(TypeError);
    expect(() => startPluginWorker(scope, 'https://evil.example/worker.js')).toThrow(/cross-origin/u);
    expect(() => startPluginWorker(scope, 'js/a.js', { type: 'shared' as 'module' })).toThrow(TypeError);
    const w = startPluginWorker(scope, 'js/a.js');

    expect(() => w.onMessage('nope' as unknown as () => void)).toThrow(TypeError);
    expect(() => w.post({}, 'x' as unknown as Transferable[])).toThrow(TypeError);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('throws PluginApiUnavailableError without Worker support or after scope disposal', () => {
    globalThis.Worker = undefined as unknown as typeof Worker;
    expect(isPluginWorkerAvailable()).toBe(false);
    expect(() => startPluginWorker(scope, 'js/a.js')).toThrow(PluginApiUnavailableError);
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    expect(isPluginWorkerAvailable()).toBe(true);
    scope.dispose();
    expect(() => startPluginWorker(scope, 'js/a.js')).toThrow(PluginApiUnavailableError);
  });

  it('returns a frozen handle with no worker reference', () => {
    const w = startPluginWorker(scope, 'js/a.js');

    expect(Object.isFrozen(w)).toBe(true);
    expect(Object.getPrototypeOf(w)).toBeNull();
    expect(Object.keys(w).sort()).toEqual(['isReady', 'isTerminated']);
    expect((w as unknown as Record<string, unknown>).worker).toBeUndefined();
  });
});
