/**
 * requestIdleCallback / cancelIdleCallback fallback (same behaviour as the requestidlecallback-polyfill package, which
 * reads `window` at import and so cannot load without a DOM). No-op when there is no window.
 */
if (typeof window !== 'undefined') {
  window.requestIdleCallback ??= (cb: IdleRequestCallback): number => {
    const start = Date.now();

    return setTimeout(() => {
      cb({
        didTimeout: false,
        timeRemaining: () => Math.max(0, 50 - (Date.now() - start)),
      });
    }, 1) as unknown as number;
  };

  window.cancelIdleCallback ??= (id: number): void => {
    clearTimeout(id);
  };
}

export {};
