import { EventBusEvent } from '@keeptrack/plugin-api';
import { emitHostEventForTest, setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiTour } from '../src/plugin';

/** A worker that answers like the blob script does. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;

  constructor(readonly url: string) {
    FakeWorker.instances.push(this);
  }

  postMessage(message: { n: number }): void {
    this.onmessage?.({ data: 'ready' });
    this.onmessage?.({ data: { doubled: message.n * 2 } });
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('ApiTour', () => {
  const realWorker = globalThis.Worker;
  let plugin: ApiTour;

  beforeEach(() => {
    setupStandardEnvironment();
    FakeWorker.instances = [];
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    URL.createObjectURL = vi.fn(() => 'blob:http://localhost/tour');
    URL.revokeObjectURL = vi.fn();
    plugin = new ApiTour();
    plugin.init();
  });

  afterEach(() => {
    plugin.destroy();
    globalThis.Worker = realWorker;
    vi.restoreAllMocks();
  });

  it('offers a capability under its own id that another plugin reads, and withdraws it on destroy', () => {
    expect(ApiTour.readStats()).toBe(0);
    emitHostEventForTest(EventBusEvent.selectSatData, null as never, 0);
    expect(ApiTour.readStats()).toBe(1);
    plugin.destroy();
    expect(ApiTour.readStats()).toBeUndefined();
  });

  it('reads the catalog, runs its commands and gets the worker reply', () => {
    const state = plugin.run();

    expect(state.catalogSize).toBeGreaterThan(0);
    expect(state.workerReply).toBe(42);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('runs the tour from the bottom icon callback the host calls on click', () => {
    plugin.bottomIconCallback();

    expect(plugin.state.workerReply).toBe(42);
  });

  it('counts selection events through its scope', () => {
    emitHostEventForTest(EventBusEvent.selectSatData, null as never, 0);
    expect(plugin.state.selections).toBe(1);
  });

  it('leaves no listener, timer or worker after destroy', () => {
    plugin.run();
    const timers = vi.getTimerCount();

    plugin.destroy();
    expect(FakeWorker.instances.every((w) => w.terminated)).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/tour');
    emitHostEventForTest(EventBusEvent.selectSatData, null as never, 0);
    expect(plugin.state.selections).toBe(0);
    expect(vi.getTimerCount()).toBeLessThanOrEqual(timers);
  });
});
