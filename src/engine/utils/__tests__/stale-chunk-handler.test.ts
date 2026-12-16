import { describe, expect, it, vi } from 'vitest';
import { installStaleChunkHandler, isChunkLoadFailure, isChunkScriptError } from '../stale-chunk-handler';

const chunkError = (message = '') => Object.assign(new Error(message), { name: 'ChunkLoadError', type: 'missing' });

describe('isChunkLoadFailure', () => {
  it('recognizes a ChunkLoadError even with no message', () => {
    expect(isChunkLoadFailure(chunkError())).toBe(true);
  });

  it('recognizes failed dynamic imports in each browser wording', () => {
    expect(isChunkLoadFailure(new TypeError('Failed to fetch dynamically imported module: https://x.test/js/a.js'))).toBe(true);
    expect(isChunkLoadFailure(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadFailure(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadFailure(new Error('Loading chunk 1533 failed.\n(error: https://x.test/js/1533.abc.js)'))).toBe(true);
  });

  it('ignores ordinary network and data failures', () => {
    expect(isChunkLoadFailure(new TypeError('Failed to fetch'))).toBe(false);
    expect(isChunkLoadFailure(new Error('NetworkError when attempting to fetch resource.'))).toBe(false);
    expect(isChunkLoadFailure(new Error('Unexpected token < in JSON'))).toBe(false);
    expect(isChunkLoadFailure(null)).toBe(false);
    expect(isChunkLoadFailure('boom')).toBe(false);
  });
});

describe('isChunkScriptError', () => {
  const script = (src: string) => {
    const el = document.createElement('script');

    el.src = src;

    return { target: el } as unknown as Event;
  };

  it('matches a same-origin hashed script under /js/', () => {
    expect(isChunkScriptError(script(`${location.origin}/js/1533.8eaee52825063704.js`), location.origin)).toBe(true);
  });

  it('ignores other scripts, other origins and non-script elements', () => {
    expect(isChunkScriptError(script('https://ads.example.test/js/1533.8eaee52825063704.js'), location.origin)).toBe(false);
    expect(isChunkScriptError(script(`${location.origin}/settings/settingsOverride.js`), location.origin)).toBe(false);
    expect(isChunkScriptError({ target: document.createElement('img') } as unknown as Event, location.origin)).toBe(false);
    expect(isChunkScriptError({ target: window } as unknown as Event, location.origin)).toBe(false);
  });
});

describe('installStaleChunkHandler', () => {
  const setup = (target: EventTarget = new EventTarget()) => {
    const prompt = vi.fn();
    const reload = vi.fn();

    installStaleChunkHandler({ target, prompt, reload, origin: location.origin });

    return { target, prompt, reload };
  };
  const rejection = (reason: unknown) => Object.assign(new Event('unhandledrejection'), { reason });

  it('prompts once for a failed chunk and never reloads by itself', () => {
    const { target, prompt, reload } = setup();

    target.dispatchEvent(rejection(chunkError()));
    target.dispatchEvent(rejection(chunkError('Loading chunk 2 failed')));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    prompt.mock.calls[0][0]();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not prompt for a data request failure', () => {
    const { target, prompt } = setup();

    target.dispatchEvent(rejection(new TypeError('Failed to fetch')));
    expect(prompt).not.toHaveBeenCalled();
  });

  it('prompts for a failed chunk script load seen as a capture-phase error event', () => {
    const { target, prompt } = setup(document.createElement('div'));
    const el = document.createElement('script');

    el.src = `${location.origin}/js/1533.8eaee52825063704.js`;
    (target as HTMLElement).append(el);
    el.dispatchEvent(new Event('error'));
    el.dispatchEvent(new Event('error'));
    expect(prompt).toHaveBeenCalledTimes(1);
  });
});
