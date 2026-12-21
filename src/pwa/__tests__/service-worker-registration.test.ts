import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { isTranslationProxyHost, registerServiceWorker } from '@app/pwa/service-worker-registration';
import { vi } from 'vitest';

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

type Handler_ = () => void;

/** Minimal ServiceWorkerContainer: records listeners so a test can fire controllerchange. */
const makeContainer_ = (base: { register: unknown; controller: unknown }) => {
  const handlers = new Map<string, Handler_[]>();

  return {
    ...base,
    addEventListener: (type: string, cb: Handler_) => {
      handlers.set(type, [...(handlers.get(type) ?? []), cb]);
    },
    fire: (type: string) => {
      (handlers.get(type) ?? []).forEach((cb) => {
        cb();
      });
    },
  };
};

/** Minimal registration whose installNewWorker() mimics the browser finding a new worker. */
const makeRegistration_ = () => {
  const updatefound: Handler_[] = [];
  const registration = {
    installing: null as unknown,
    waiting: null as null | { postMessage: ReturnType<typeof vi.fn> },
    update: vi.fn(() => Promise.resolve()),
    addEventListener: vi.fn((_e: string, cb: Handler_) => {
      updatefound.push(cb);
    }),
    installNewWorker: (state: string) => {
      const statechange: Handler_[] = [];
      const worker = {
        state,
        postMessage: vi.fn(),
        addEventListener: (_e: string, cb: Handler_) => {
          statechange.push(cb);
        },
        setState: (next: string) => {
          worker.state = next;
          if (next === 'installed') {
            registration.waiting = worker;
          }
          statechange.forEach((cb) => {
            cb();
          });
        },
      };

      registration.installing = worker;
      updatefound.forEach((cb) => {
        cb();
      });

      return worker;
    },
  };

  return registration;
};

describe('registerServiceWorker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns early when serviceWorker is unsupported', () => {
    vi.stubGlobal('navigator', {}); // no serviceWorker key -> 'serviceWorker' in navigator === false

    expect(() => registerServiceWorker()).not.toThrow();
  });

  it('returns early on non-https protocols', () => {
    const register = vi.fn();

    vi.stubGlobal('navigator', { serviceWorker: { register } });
    // jsdom's URL is https and window.location is non-configurable; stub the whole window.
    vi.stubGlobal('window', { location: { protocol: 'http:' } });

    registerServiceWorker();

    expect(register).not.toHaveBeenCalled();
  });

  it('returns early on a Google Translate proxy host (#1437)', () => {
    const register = vi.fn();
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    vi.stubGlobal('navigator', { serviceWorker: { register } });
    vi.stubGlobal('window', { location: { protocol: 'https:', hostname: 'app-keeptrack-space.translate.goog' } });

    registerServiceWorker();

    expect(register).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('recognises only *.translate.goog as a translation proxy', () => {
    expect(isTranslationProxyHost('app-keeptrack-space.translate.goog')).toBe(true);
    expect(isTranslationProxyHost('app.keeptrack.space')).toBe(false);
    expect(isTranslationProxyHost('translate.goog.example.com')).toBe(false);
  });

  it('registers the worker and wires update detection on https', async () => {
    const registration = makeRegistration_();
    const register = vi.fn(() => Promise.resolve(registration));

    vi.stubGlobal('navigator', { serviceWorker: makeContainer_({ register, controller: {} }) });
    vi.stubGlobal('location', new URL('https://example.test/'));

    registerServiceWorker({ prompt: vi.fn(), reload: vi.fn() });
    await flush();

    expect(register).toHaveBeenCalledWith('./serviceWorker.js');
    expect(registration.addEventListener).toHaveBeenCalledWith('updatefound', expect.any(Function));
  });

  it('checks for an update every hour and ignores a failed check', async () => {
    vi.useFakeTimers();
    const registration = makeRegistration_();

    registration.update = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('navigator', { serviceWorker: makeContainer_({ register: vi.fn(() => Promise.resolve(registration)), controller: {} }) });
    vi.stubGlobal('location', new URL('https://example.test/'));

    registerServiceWorker({ prompt: vi.fn(), reload: vi.fn() });
    await flush();
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(registration.update).toHaveBeenCalled();
    await flush();
    vi.useRealTimers();
  });

  it('does not announce a worker already waiting at load, and never activates or reloads it', async () => {
    const registration = makeRegistration_();

    registration.waiting = { postMessage: vi.fn() };
    const container = makeContainer_({ register: vi.fn(() => Promise.resolve(registration)), controller: {} });
    const prompt = vi.fn();
    const reload = vi.fn();

    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('location', new URL('https://example.test/'));

    registerServiceWorker({ prompt, reload });
    await flush();
    container.fire('controllerchange');

    expect(prompt).not.toHaveBeenCalled();
    expect(registration.waiting.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not announce a worker the load-time check finds shortly after start', async () => {
    const registration = makeRegistration_();
    const container = makeContainer_({ register: vi.fn(() => Promise.resolve(registration)), controller: {} });
    const prompt = vi.fn();

    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('location', new URL('https://example.test/'));

    registerServiceWorker({ prompt, reload: vi.fn() });
    await flush();
    registration.installNewWorker('installing').setState('installed');

    expect(prompt).not.toHaveBeenCalled();
  });

  it('announces nothing on the first install (no controller), even with a waiting or installed worker', async () => {
    const registration = makeRegistration_();

    registration.waiting = { postMessage: vi.fn() };
    const container = makeContainer_({ register: vi.fn(() => Promise.resolve(registration)), controller: null });
    const prompt = vi.fn();
    const reload = vi.fn();

    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('location', new URL('https://example.test/'));

    registerServiceWorker({ prompt, reload });
    await flush();
    registration.installNewWorker('installed');
    container.fire('controllerchange'); // clients.claim() on first install

    expect(prompt).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('announces a worker found later by the hourly check once, with no SKIP_WAITING and no reload', async () => {
    const registration = makeRegistration_();
    const container = makeContainer_({ register: vi.fn(() => Promise.resolve(registration)), controller: {} });
    const prompt = vi.fn();
    const reload = vi.fn();

    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('location', new URL('https://example.test/'));

    vi.useFakeTimers();
    registerServiceWorker({ prompt, reload });
    await flush();
    vi.advanceTimersByTime(60 * 60 * 1000);
    const worker = registration.installNewWorker('installing');

    expect(prompt).not.toHaveBeenCalled();
    worker.setState('installed');
    worker.setState('installed');

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(registration.waiting?.postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('on the action posts SKIP_WAITING, then reloads exactly once after controllerchange', async () => {
    const registration = makeRegistration_();

    const container = makeContainer_({ register: vi.fn(() => Promise.resolve(registration)), controller: {} });
    const prompt = vi.fn();
    const reload = vi.fn();

    vi.stubGlobal('navigator', { serviceWorker: container });
    vi.stubGlobal('location', new URL('https://example.test/'));

    vi.useFakeTimers();
    registerServiceWorker({ prompt, reload });
    await flush();
    vi.advanceTimersByTime(2 * 60 * 60 * 1000);
    registration.installNewWorker('installing').setState('installed');
    const action = prompt.mock.calls[0][0] as () => void;

    action();
    expect(registration.waiting?.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload).not.toHaveBeenCalled();

    container.fire('controllerchange');
    container.fire('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('warns when registration fails', async () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    vi.stubGlobal('navigator', { serviceWorker: { register: vi.fn(() => Promise.reject(new Error('nope'))) } });

    registerServiceWorker();
    await flush();

    expect(warn).toHaveBeenCalledWith('Service worker registration failed:', expect.any(Error));
  });

  it('ignores updatefound when there is no installing worker', async () => {
    const updatefoundHandlers: Array<() => void> = [];
    const registration = {
      installing: null,
      update: vi.fn(() => Promise.resolve()),
      addEventListener: vi.fn((_e: string, cb: () => void) => updatefoundHandlers.push(cb)),
    };

    vi.stubGlobal('navigator', { serviceWorker: { register: vi.fn(() => Promise.resolve(registration)), controller: null } });
    vi.stubGlobal('location', new URL('https://example.test/'));

    registerServiceWorker();
    await flush();

    expect(() =>
      updatefoundHandlers.forEach((cb) => {
        cb();
      })
    ).not.toThrow();
  });
});
