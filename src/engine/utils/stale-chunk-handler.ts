import { ToastMsgType } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';

/** Hashed bundle chunks the build writes: `/js/<name>.<contenthash>.js`. */
const CHUNK_SCRIPT_PATH_ = /\/js\/[^/]+\.[0-9a-f]{8,}\.js$/u;

/** Browser wordings for a failed dynamic import (Chromium, Firefox, Safari) and the bundler's own message. */
const CHUNK_MESSAGE_ = /Loading (?:CSS )?chunk [^\s]+ failed|dynamically imported module|Importing a module script failed/iu;

/** How long the reload prompt stays up. The user may be looking at the globe, so it outlasts a normal toast. */
const PROMPT_MS_ = 60_000;

/**
 * True when a rejection reason is a failed lazy chunk: the bundler's ChunkLoadError (which can
 * carry no message at all) or the browser's failed dynamic import. A plain fetch failure
 * ("Failed to fetch") is a data request, not a chunk, and never matches.
 */
export const isChunkLoadFailure = (reason: unknown): boolean => {
  if (!reason || typeof reason !== 'object') {
    return false;
  }
  const { name, message } = reason as { name?: unknown; message?: unknown };

  return name === 'ChunkLoadError' || (typeof message === 'string' && CHUNK_MESSAGE_.test(message));
};

/** True when a capture-phase `error` event is a hashed chunk script of this origin failing to load. */
export const isChunkScriptError = (event: Event, origin: string = globalThis.location?.origin): boolean => {
  const el = event.target;

  if (typeof HTMLScriptElement === 'undefined' || !(el instanceof HTMLScriptElement) || !el.src) {
    return false;
  }
  try {
    const url = new URL(el.src, origin);

    return url.origin === origin && CHUNK_SCRIPT_PATH_.test(url.pathname);
  } catch {
    return false;
  }
};

export interface StaleChunkHandlerOptions {
  /** Where `unhandledrejection` and capture-phase `error` events arrive. Defaults to `window`. */
  target?: EventTarget;
  /** Shows the "new version, reload" prompt; `reload` is the button's callback. */
  prompt?: (reload: () => void) => void;
  reload?: () => void;
  origin?: string;
}

const showPrompt_ = (reload: () => void): void => {
  const ui = ServiceLocator.getUiManager();

  ui?.toast(t7e('staleVersion.message'), ToastMsgType.serious, true, { label: t7e('staleVersion.reload'), callback: reload, durationMs: PROMPT_MS_ });
};

/**
 * One central handler for a lazy chunk that will not load, which is what an open tab sees after a
 * deploy changed the chunk hashes. It tells the user a new version is available and offers a
 * reload. It never reloads by itself, so it cannot loop, and it prompts once per page load.
 * Covers both paths: the chunk `<script>` failing (404) and the rejection that follows a chunk
 * the host answered with something that is not script.
 */
export const installStaleChunkHandler = (options: StaleChunkHandlerOptions = {}): void => {
  const target = options.target ?? globalThis.window;
  const origin = options.origin ?? globalThis.location?.origin;
  const reload = options.reload ?? (() => globalThis.location.reload());
  const prompt = options.prompt ?? showPrompt_;
  let isPrompted = false;
  const notify = (): void => {
    if (isPrompted) {
      return;
    }
    isPrompted = true;
    prompt(reload);
  };

  target?.addEventListener('unhandledrejection', (e) => {
    if (isChunkLoadFailure((e as PromiseRejectionEvent).reason)) {
      notify();
    }
  });
  // Resource errors do not bubble, so the script element's failure is only visible in the capture phase.
  target?.addEventListener('error', (e) => isChunkScriptError(e, origin) && notify(), true);
};
