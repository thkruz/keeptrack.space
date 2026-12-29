import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { ErrorManager, isOpaqueWindowError } from '@app/engine/utils/errorManager';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('isOpaqueWindowError (Global Error Trapper cross-origin gate)', () => {
  const makeEvent = (over: Partial<Pick<ErrorEvent, 'error' | 'message' | 'filename'>>) => ({
    error: null,
    message: 'Script error.',
    filename: '',
    ...over,
  });

  it('flags the spec cross-origin sentinel (null error, "Script error.")', () => {
    expect(isOpaqueWindowError(makeEvent({ message: 'Script error.', filename: 'https://cdn.example/lib.js' }))).toBe(true);
  });

  it('flags a Chromium-fork leak with a non-standard message and no filename (#1353)', () => {
    // VivoBrowser (Chromium 131 fork) does not always honour the 'Script error.' sentinel; it
    // leaks a vendor-specific message and drops the filename, so the exact-sentinel check missed it.
    expect(isOpaqueWindowError(makeEvent({ message: 'unknown', filename: '' }))).toBe(true);
  });

  it('flags a null-error event with an empty message', () => {
    expect(isOpaqueWindowError(makeEvent({ message: '', filename: 'https://app.keeptrack.space/js/main.js' }))).toBe(true);
  });

  it('flags a null-error event that dropped its filename', () => {
    expect(isOpaqueWindowError(makeEvent({ message: 'ReferenceError: x', filename: '' }))).toBe(true);
  });

  it('does NOT flag a genuine same-origin error (real Error object present)', () => {
    // A real uncaught error always carries the Error object, message, and filename — must surface.
    expect(
      isOpaqueWindowError({
        error: new Error('real bug'),
        message: 'Uncaught Error: real bug',
        filename: 'https://app.keeptrack.space/js/main.js',
      })
    ).toBe(false);
  });

  it('does NOT flag a null-error event that still has both a message and a source', () => {
    // Null error but full context (some legacy reporting paths): leave it actionable.
    expect(
      isOpaqueWindowError({
        error: null,
        message: 'TypeError: undefined is not a function',
        filename: 'https://app.keeptrack.space/js/main.js',
      })
    ).toBe(false);
  });
});

describe('ErrorManager.error', () => {
  let errorManager: ErrorManager;
  let captured: { err: Error; funcName: string }[];
  const listener = (err: Error, funcName: string): void => {
    captured.push({ err, funcName });
  };

  beforeEach(() => {
    errorManager = new ErrorManager();
    captured = [];
    EventBus.getInstance().on(EventBusEvent.error, listener);
    vi.spyOn(console, 'error').mockImplementation(() => {
      /* silence */
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {
      /* silence */
    });
  });

  afterEach(() => {
    EventBus.getInstance().unregister(EventBusEvent.error, listener);
    vi.restoreAllMocks();
  });

  it('normalizes null into a real Error (no TypeError on .name access)', () => {
    expect(() => errorManager.error(null as unknown as Error, 'fn')).toThrow('Unknown error');
    expect(captured).toHaveLength(1);
    expect(captured[0].err).toBeInstanceOf(Error);
    expect(captured[0].err.message).toBe('Unknown error');
    expect(captured[0].funcName).toBe('fn');
  });

  it('normalizes undefined into a real Error', () => {
    expect(() => errorManager.error(undefined as unknown as Error, 'fn')).toThrow('Unknown error');
    expect(captured[0].err).toBeInstanceOf(Error);
    expect(captured[0].err.message).toBe('Unknown error');
  });

  it('wraps a string into Error(string)', () => {
    expect(() => errorManager.error('boom' as unknown as Error, 'fn')).toThrow('boom');
    expect(captured[0].err).toBeInstanceOf(Error);
    expect(captured[0].err.message).toBe('boom');
  });

  it('wraps a plain object via JSON.stringify', () => {
    expect(() => errorManager.error({ foo: 'bar' } as unknown as Error, 'fn')).toThrow(/foo/u);
    expect(captured[0].err).toBeInstanceOf(Error);
    expect(captured[0].err.message).toContain('foo');
    expect(captured[0].err.message).toContain('bar');
  });

  it('passes a real Error through by identity', () => {
    const original = new Error('original');

    expect(() => errorManager.error(original, 'fn')).toThrow(original);
    expect(captured[0].err).toBe(original);
  });

  it('emits an Error instance to the EventBus regardless of input', () => {
    expect(() => errorManager.error(null as unknown as Error, 'a')).toThrow();
    expect(() => errorManager.error('s' as unknown as Error, 'b')).toThrow();
    expect(() => errorManager.error({ k: 1 } as unknown as Error, 'c')).toThrow();
    for (const entry of captured) {
      expect(entry.err).toBeInstanceOf(Error);
      expect(typeof entry.err.message).toBe('string');
    }
  });

  it('re-anchors stack so wrapped non-Error values do not point at toError_', () => {
    let captured: Error | undefined;

    try {
      errorManager.error('boom' as unknown as Error, 'fn');
    } catch (e) {
      captured = e as Error;
    }
    expect(captured).toBeInstanceOf(Error);
    // Stack must not include the internal wrapping frame (only true on V8/Node).
    expect(captured!.stack ?? '').not.toContain('toError_');
  });
});

describe('ErrorManager.reportEvent', () => {
  let errorManager: ErrorManager;
  let captured: { err: Error; funcName: string }[];
  const listener = (err: Error, funcName: string): void => {
    captured.push({ err, funcName });
  };

  beforeEach(() => {
    errorManager = new ErrorManager();
    captured = [];
    EventBus.getInstance().on(EventBusEvent.error, listener);
    vi.spyOn(console, 'error').mockImplementation(() => {
      /* silence */
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {
      /* silence */
    });
  });

  afterEach(() => {
    EventBus.getInstance().unregister(EventBusEvent.error, listener);
    vi.restoreAllMocks();
  });

  it.each([
    ['/js/123.abcd.js?private=1', '123.abcd.js'],
    ['/custom/private.js', 'local'],
    ['https://example.invalid/js/main.js', 'external'],
  ])('limits syntax error attribution for %s', (source, label) => {
    const error = new SyntaxError('unexpected token');

    expect(() => errorManager.reportEvent({ error, source, line: 7, col: 12, funcName: 'trap' })).toThrow(error);
    expect(captured[0].funcName).toBe(`trap [${label}:7:12]`);
  });

  it('suppresses cross-origin script errors (no throw, no toast, just warn)', () => {
    expect(() =>
      errorManager.reportEvent({
        error: null,
        funcName: 'Global Error Trapper',
        message: 'Script error.',
        isCrossOrigin: true,
      })
    ).not.toThrow();

    // Cross-origin still surfaces to EventBus for telemetry, but is not loud.
    expect(captured).toHaveLength(1);
    expect(captured[0].err.message).toBe('Script error.');
    // eslint-disable-next-line no-console
    expect(console.warn).toHaveBeenCalled();
  });

  it('suppresses an opaque Web Worker onerror (null error, no message, no source)', () => {
    // colorCruncher worker onerror for an opaque/cross-origin worker: event.error is null and
    // message/filename are empty, so toError_ can only build a bare "Unknown error". Must not
    // throw or be loud, and must be tagged unactionable so telemetry skips the bug-filing POST.
    expect(() =>
      errorManager.reportEvent({
        error: null,
        funcName: 'Worker[js/colorCruncher.js]',
        message: '',
        source: '',
        isOpaqueEvent: true,
      })
    ).not.toThrow();

    expect(captured).toHaveLength(1);
    expect((captured[0].err as { isUnactionable?: boolean }).isUnactionable).toBe(true);
    // eslint-disable-next-line no-console
    expect(console.warn).toHaveBeenCalled();
    // eslint-disable-next-line no-console
    expect(console.error).not.toHaveBeenCalled();
  });

  it('suppresses a Rocket Loader rejection (null reason, loader frame in stack) — #1371', () => {
    // Reproduces the unhandledrejection from Cloudflare Rocket Loader: reason is null and
    // the only signal is the loader frame in the synthesized stack. Must not throw or auto-file.
    const err = new Error('Unknown error');

    err.stack = 'Error: Unknown error\n    at c (https://app.keeptrack.space/cdn-cgi/scripts/7d0fa10a/cloudflare-static/rocket-loader.min.js:1:9405)';

    expect(() =>
      errorManager.reportEvent({
        error: err,
        funcName: 'Unhandled Promise Rejection',
        isUnhandledRejection: true,
      })
    ).not.toThrow();

    // Still surfaces to EventBus for telemetry, but quietly (warn, not error).
    expect(captured).toHaveLength(1);
    // eslint-disable-next-line no-console
    expect(console.warn).toHaveBeenCalled();
    // eslint-disable-next-line no-console
    expect(console.error).not.toHaveBeenCalled();
  });

  it('does not suppress a normal app rejection whose stack has no loader frame', () => {
    expect(() =>
      errorManager.reportEvent({
        error: new Error('real bug'),
        funcName: 'Unhandled Promise Rejection',
        isUnhandledRejection: true,
      })
    ).toThrow('real bug');

    expect(captured).toHaveLength(1);
    // eslint-disable-next-line no-console
    expect(console.error).toHaveBeenCalled();
  });

  it('synthesizes a stack from ErrorEvent fields when raw error is null', () => {
    expect(() =>
      errorManager.reportEvent({
        error: null,
        funcName: 'Global Error Trapper',
        message: 'ReferenceError: x is not defined',
        source: 'https://example.com/app.js',
        line: 42,
        col: 17,
      })
    ).toThrow('ReferenceError: x is not defined');

    expect(captured).toHaveLength(1);
    const stack = captured[0].err.stack ?? '';

    expect(stack).toContain('https://example.com/app.js:42:17');
    expect(stack).toContain('ReferenceError: x is not defined');
  });

  it('wraps an unhandled rejection of a string into Error(string)', () => {
    expect(() =>
      errorManager.reportEvent({
        error: 'rejected!',
        funcName: 'Unhandled Promise Rejection',
        isUnhandledRejection: true,
      })
    ).toThrow('rejected!');

    expect(captured[0].err).toBeInstanceOf(Error);
    expect(captured[0].err.message).toBe('rejected!');
    expect(captured[0].funcName).toBe('Unhandled Promise Rejection');
  });

  it('dedups identical signatures within the 5-min window (auto-file opens once)', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const err = new Error('repeat me');

    // Skip the auto-file gate (isThisNode disables newGithubIssueUrl_ to ''), so we
    // can't check window.open directly here — instead verify via spy that the toast
    // dedup path is hit. Easier: inspect signatureWindow_ via a second call returning early.
    expect(() => errorManager.reportEvent({ error: err, funcName: 'fn' })).toThrow(err);
    expect(() => errorManager.reportEvent({ error: err, funcName: 'fn' })).toThrow(err);

    // EventBus emit happens both times (telemetry must see all errors), but
    // window.open should not fire on the dedup (in node it's a no-op anyway).
    expect(captured).toHaveLength(2);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('uses captured message as toast text when toastMsg is not provided', () => {
    // No direct toast assertion (UI manager isn't registered in this test), but
    // the call should not throw on the toastMsg fallback path.
    expect(() =>
      errorManager.reportEvent({
        error: null,
        funcName: 'fn',
        message: 'real-world message',
        source: 'x.js',
        line: 1,
        col: 1,
      })
    ).toThrow('real-world message');
  });
});

describe('ErrorManager.isExternalFetchError_ (auto-file suppression)', () => {
  let errorManager: ErrorManager;
  let openSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorManager = new ErrorManager();
    vi.spyOn(console, 'error').mockImplementation(() => {
      /* silence */
    });
    openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    // Force the real auto-file gate to be reachable (isThisNode would otherwise stub the URL to '').
    (errorManager as unknown as { newGithubIssueUrl_: () => string }).newGithubIssueUrl_ = () => 'https://github.com/issue';
    (errorManager as unknown as { minLevel_: number }).minLevel_ = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const reportInNode = (err: Error): void => {
    // reportEvent rethrows under node; swallow it so we can assert on the auto-file spy.
    try {
      errorManager.reportEvent({ error: err, funcName: 'CatalogBrowserPlugin' });
    } catch {
      /* expected node rethrow */
    }
  };

  it('suppresses a genuine TypeError "Failed to fetch"', () => {
    reportInNode(new TypeError('Failed to fetch'));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('suppresses a worker-boundary network error that lost its TypeError prototype', () => {
    // Structured-clone across a Worker boundary downgrades TypeError -> plain Error.
    reportInNode(new Error('Failed to fetch'));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('suppresses Firefox/Safari network phrasings regardless of prototype', () => {
    reportInNode(new Error('NetworkError when attempting to fetch resource.'));
    reportInNode(new Error('Load failed'));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('suppresses status-bearing HTTP errors (server-side, not our bug)', () => {
    const err = new Error('CelesTrak returned HTTP 500') as Error & { status: number };

    err.status = 500;
    reportInNode(err);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('still auto-files a real bug whose message merely contains "fetch"', () => {
    reportInNode(new TypeError("Cannot read properties of undefined (reading 'fetchData')"));
    expect(openSpy).toHaveBeenCalledTimes(1);
  });
});

describe('ErrorManager service-worker fetch aborts (#1434)', () => {
  let errorManager: ErrorManager;
  let openSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorManager = new ErrorManager();
    vi.spyOn(console, 'error').mockImplementation(() => {
      /* silence */
    });
    openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    (errorManager as unknown as { newGithubIssueUrl_: () => string }).newGithubIssueUrl_ = () => 'https://github.com/issue';
    (errorManager as unknown as { minLevel_: number }).minLevel_ = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const reportInNode = (err: Error): void => {
    try {
      errorManager.reportEvent({ error: err, funcName: 'tleManagerInstance.loadCatalog' });
    } catch {
      /* expected node rethrow */
    }
  };

  it('suppresses the service-worker "Fetch is aborted" report (user navigated mid-load)', () => {
    reportInNode(new TypeError('FetchEvent.respondWith received an error: AbortError: Fetch is aborted'));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('suppresses the same report after a structured-clone downgrade to plain Error', () => {
    reportInNode(new Error('FetchEvent.respondWith received an error: AbortError: Fetch is aborted'));
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('still auto-files an app error that merely mentions an abort', () => {
    // A bare 'abort' must not be matched: AbortController is used deliberately in app code.
    reportInNode(new TypeError("Cannot read properties of undefined (reading 'abortController')"));
    expect(openSpy).toHaveBeenCalledTimes(1);
  });
});

describe('ErrorManager skipAutoFile reaches the EventBus (#1429)', () => {
  let errorManager: ErrorManager;
  let captured: Error[];
  const listener = (err: Error): void => {
    captured.push(err);
  };
  const flagOf = (err: Error): boolean | undefined => (err as { skipAutoFile?: boolean }).skipAutoFile;

  beforeEach(() => {
    errorManager = new ErrorManager();
    captured = [];
    EventBus.getInstance().on(EventBusEvent.error, listener);
    vi.spyOn(console, 'error').mockImplementation(() => {
      /* silence */
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {
      /* silence */
    });
    vi.spyOn(window, 'open').mockImplementation(() => null);
    (errorManager as unknown as { minLevel_: number }).minLevel_ = 0;
  });

  afterEach(() => {
    EventBus.getInstance().unregister(EventBusEvent.error, listener);
    vi.restoreAllMocks();
  });

  const report = (ctx: Parameters<ErrorManager['reportEvent']>[0]): void => {
    try {
      errorManager.reportEvent(ctx);
    } catch {
      /* expected node rethrow */
    }
  };

  it('stamps skipAutoFile on the emitted error when the caller opted out of auto-filing', () => {
    // Mirrors KeepTrack.reportWorkerBootFailure_ for a degraded (non-essential worker) boot.
    const err = new Error('Worker boot failure [degraded]: {"outcome":"degraded"}');

    err.name = 'WorkerBootFailure';
    report({ error: err, funcName: 'KeepTrack.postStart_', opts: { skipToast: true, skipAutoFile: true } });

    expect(captured).toHaveLength(1);
    expect(captured[0]).toBe(err);
    expect(flagOf(captured[0])).toBe(true);
  });

  it('stamps skipAutoFile on transient network errors', () => {
    report({ error: new Error('Failed to fetch'), funcName: 'loadCatalog' });

    expect(flagOf(captured[0])).toBe(true);
  });

  it('does not stamp a genuine app error', () => {
    report({ error: new TypeError("Cannot read properties of null (reading 'interpolate')"), funcName: 'Global Error Trapper' });

    expect(flagOf(captured[0])).toBeUndefined();
  });

  it('does not stamp a within-window duplicate (telemetry keeps its own rate limit)', () => {
    const make = () => {
      const err = new Error('same bug');

      err.stack = 'Error: same bug\n    at someModule (https://app.keeptrack.space/main.js:10:5)';

      return err;
    };

    report({ error: make(), funcName: 'fn' });
    report({ error: make(), funcName: 'fn' });

    expect(captured).toHaveLength(2);
    expect(flagOf(captured[1])).toBeUndefined();
  });
});

describe('ErrorManager translation-proxy SecurityError (#1437)', () => {
  let errorManager: ErrorManager;
  let captured: Error[];
  const listener = (err: Error): void => {
    captured.push(err);
  };

  beforeEach(() => {
    errorManager = new ErrorManager();
    captured = [];
    EventBus.getInstance().on(EventBusEvent.error, listener);
    vi.spyOn(console, 'warn').mockImplementation(() => {
      /* silence */
    });
    vi.spyOn(console, 'error').mockImplementation(() => {
      /* silence */
    });
    (errorManager as unknown as { minLevel_: number }).minLevel_ = 0;
  });

  afterEach(() => {
    EventBus.getInstance().unregister(EventBusEvent.error, listener);
    vi.restoreAllMocks();
  });

  it('tags the getRegistration origin mismatch as unactionable and does not rethrow', () => {
    const err = new Error(
      "Failed to get a ServiceWorkerRegistration: The origin of the provided documentURL ('https://app.keeptrack.space') does not match the current origin ('https://app-keeptrack-space.translate.goog')."
    );

    err.name = 'SecurityError';

    expect(() => errorManager.reportEvent({ error: err, funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true })).not.toThrow();
    expect(captured).toHaveLength(1);
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBe(true);
  });

  it('leaves an unrelated SecurityError actionable', () => {
    const err = new Error('Blocked a frame with origin from accessing a cross-origin frame.');

    err.name = 'SecurityError';

    expect(() => errorManager.reportEvent({ error: err, funcName: 'fn' })).toThrow();
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBeUndefined();
  });

  /** A rejection reason with the given stack, as a third-party script or KeepTrack would raise it. */
  const rejectionWithStack = (stack: string) => {
    const err = new TypeError("Cannot read properties of undefined (reading 'M_ID')");

    err.stack = stack;

    return err;
  };

  it('tags a frameless unhandled rejection as unactionable (#1450)', () => {
    const err = rejectionWithStack("TypeError: Cannot read properties of undefined (reading 'M_ID')");

    expect(() => errorManager.reportEvent({ error: err, funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true })).not.toThrow();
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBe(true);
  });

  it('leaves a frameless error actionable when it is not an unhandled rejection', () => {
    const err = rejectionWithStack("TypeError: Cannot read properties of undefined (reading 'M_ID')");

    expect(() => errorManager.reportEvent({ error: err, funcName: 'fn' })).toThrow();
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBeUndefined();
  });

  it.each([
    ['V8', 'TypeError: boom\n    at KeepTrack.postStart_ (https://app.keeptrack.space/js/main.885565ca1866a3f4.js:26230:3166)'],
    ['V8 async', 'TypeError: boom\n    at async https://app.keeptrack.space/js/main.js:1:2'],
    ['SpiderMonkey', 'postStart_@https://app.keeptrack.space/js/main.885565ca1866a3f4.js:26230:3166\n'],
    ['JavaScriptCore', '@https://app.keeptrack.space/js/main.js:1:2'],
  ])('leaves an unhandled rejection with %s frames actionable', (_engine, stack) => {
    const err = rejectionWithStack(stack);

    expect(() => errorManager.reportEvent({ error: err, funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true })).toThrow();
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBeUndefined();
  });

  describe('a canceled request (#1736)', () => {
    const makeAbort = () => {
      const err = rejectionWithStack('AbortError: signal is aborted without reason\n    at TileQueue.update (https://app.keeptrack.space/js/main.js:1:2)');

      err.name = 'AbortError';

      return err;
    };

    it('is not shown or filed when its rejection was not handled', () => {
      expect(() => errorManager.reportEvent({ error: makeAbort(), funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true })).not.toThrow();
      expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBe(true);
    });

    it('is still shown when code reports it directly', () => {
      expect(() => errorManager.reportEvent({ error: makeAbort(), funcName: 'loadCatalog' })).toThrow();
      expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBeUndefined();
    });
  });

  it('leaves a non-Error rejection reason actionable (toError_ captures frames for it)', () => {
    expect(() => errorManager.reportEvent({ error: 'plain string reason', funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true })).toThrow();
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBeUndefined();
  });

  it.each([null, undefined])('tags a bare reject(%s) as unactionable (#1453)', (reason) => {
    expect(() => errorManager.reportEvent({ error: reason, funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true })).not.toThrow();
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBe(true);
    // eslint-disable-next-line no-console
    expect(console.warn).toHaveBeenCalled();
  });

  it.each(['ResizeObserver loop completed with undelivered notifications.', 'ResizeObserver loop limit exceeded'])(
    'tags the window-level "%s" notice as unactionable (#1455)',
    (message) => {
      expect(() => errorManager.reportEvent({ error: null, funcName: 'Global Error Trapper', message, source: 'https://app.keeptrack.space/', line: 0, col: 0 })).not.toThrow();
      expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBe(true);
    }
  );

  it('leaves a real thrown Error that quotes the ResizeObserver text actionable', () => {
    const err = new Error('ResizeObserver loop completed with undelivered notifications.');

    expect(() => errorManager.reportEvent({ error: err, funcName: 'fn' })).toThrow();
    expect((captured[0] as { isUnactionable?: boolean }).isUnactionable).toBeUndefined();
  });

  it('names a getter-only host object instead of reporting "{}" (#1451)', () => {
    class FakePositionError {
      get code(): number {
        return 1;
      }

      get message(): string {
        return 'User denied Geolocation';
      }

      get [Symbol.toStringTag](): string {
        return 'GeolocationPositionError';
      }
    }

    expect(() => errorManager.reportEvent({ error: new FakePositionError(), funcName: 'Unhandled Promise Rejection', isUnhandledRejection: true })).toThrow();
    const msg = captured[0].message;

    expect(msg).toContain('[object GeolocationPositionError]');
    expect(msg).toContain('"code":1');
    expect(msg).toContain('User denied Geolocation');
  });

  it('still reports a field-less object with its type tag', () => {
    expect(() => errorManager.error({} as unknown as Error, 'fn')).toThrow(/\[object Object\]/u);
  });
});
