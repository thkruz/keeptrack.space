import { CatalogManager } from '@app/app/data/catalog-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrack } from '@app/keeptrack';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SatCruncherThreadManager } from '../sat-cruncher-thread-manager';

/**
 * F-020: a profile with isDisablePropagationWorkers (Solar System) starts no position, color or orbit worker,
 * and the boot gate does not wait for one.
 */
describe('isDisablePropagationWorkers', () => {
  const workerSpy = vi.fn();

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.isDisablePropagationWorkers = true;
    settingsManager.cruncherReady = false;
    vi.stubGlobal(
      'Worker',
      class {
        constructor(...args: unknown[]) {
          workerSpy(...args);
        }
      }
    );
  });

  afterEach(() => {
    settingsManager.isDisablePropagationWorkers = false;
    settingsManager.cruncherReady = false;
    workerSpy.mockClear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('CatalogManager.init constructs no Worker and registers nothing the boot gate waits on', () => {
    const threads = KeepTrack.getInstance().threads;
    const before = threads.length;
    const catalog = new CatalogManager();

    catalog.init();

    expect(workerSpy).not.toHaveBeenCalled();
    expect(threads.length).toBe(before);
    expect(catalog.satCruncherThread.worker).toBeNull();
    // Sends stay safe no-ops.
    expect(() => catalog.satCruncherThread.sendTimeSync(0, 0, 1)).not.toThrow();
  });

  it('markReadyWithoutWorker reports the cruncher ready once and emits onCruncherReady', () => {
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ updateSizeBuffer: vi.fn() } as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ objectCache: [], buildOrbitDensityMatrix_: vi.fn() } as never);
    const ready = vi.fn();

    EventBus.getInstance().on(EventBusEvent.onCruncherReady, ready);
    const mgr = new SatCruncherThreadManager([]);

    mgr.markReadyWithoutWorker();
    mgr.markReadyWithoutWorker();

    expect(settingsManager.cruncherReady).toBe(true);
    expect(ready).toHaveBeenCalledTimes(1);
  });
});
