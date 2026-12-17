import { ServiceLocator } from '@app/engine/core/service-locator';
import * as managers from '@keeptrack/plugin-api';
import { waitForCruncher } from '@keeptrack/plugin-api/analysis';
import { setupStandardEnvironment } from '@test/environment/standard-env';

describe('waiting for the propagation worker without holding it', () => {
  beforeEach(() => setupStandardEnvironment());
  afterEach(() => vi.restoreAllMocks());

  it('the main entry no longer returns the raw worker', () => {
    expect('getPropagationWorker' in managers).toBe(false);
  });

  it('waitForCruncher listens on the host worker and takes no worker argument', () => {
    const worker = new EventTarget();
    const cb = vi.fn();

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ satCruncherThread: { worker } } as never);
    waitForCruncher({ cb, validationFunc: (data) => data.satInSun });
    worker.dispatchEvent(Object.assign(new Event('message'), { data: { satInSun: new Int8Array([1]) } }));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('reports failure through error() when there is no worker', () => {
    const error = vi.fn();
    const cb = vi.fn();

    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ satCruncherThread: {} } as never);
    waitForCruncher({ cb, error, validationFunc: () => true });
    expect(error).toHaveBeenCalledTimes(1);
    expect(cb).not.toHaveBeenCalled();
  });
});
