import { ToastMsgType } from '@app/engine/core/interfaces';
import githubIssueUrl, { Options } from 'new-github-issue-url';
import { ServiceLocator } from '../core/service-locator';
import { EventBus } from '../events/event-bus';
import { EventBusEvent } from '../events/event-bus-events';
import { isThisNode } from './isThisNode';

export enum LogLevel {
  DEBUG = 0,
  LOG = 1,
  INFO = 2,
  WARN = 3,
  ERROR = 4,
  NONE = 5,
}

const LOG_LABELS: Record<LogLevel, string> = {
  [LogLevel.DEBUG]: 'DEBUG',
  [LogLevel.LOG]: 'LOG',
  [LogLevel.INFO]: 'INFO',
  [LogLevel.WARN]: 'WARN',
  [LogLevel.ERROR]: 'ERROR',
  [LogLevel.NONE]: '',
};

const SIGNATURE_WINDOW_MS = 5 * 60 * 1000;
const SIGNATURE_MAP_PRUNE_THRESHOLD = 100;

/**
 * True when a stack trace has at least one frame: a V8 line ("    at fn (url:1:2)") or a SpiderMonkey/JSC line
 * ("fn@url:1:2"). Checked line by line with simple patterns so a hostile stack cannot cause slow regex
 * backtracking (stack text comes from whatever script raised the error).
 */
const hasStackFrame_ = (stack: string): boolean =>
  stack.split('\n').some((line) => {
    const trimmed = line.trim();

    return trimmed.startsWith('at ') || (trimmed.includes('@') && /:\d+:\d+$/u.test(trimmed));
  });

export interface ErrorOptions {
  skipAutoFile?: boolean;
  skipToast?: boolean;
}

export interface ErrorContext {
  /** Raw thrown value — may be null/undefined for cross-origin script errors. */
  error: unknown;
  funcName: string;
  /** event.message — preserved even when `error` is null. */
  message?: string;
  /** event.filename */
  source?: string;
  /** event.lineno */
  line?: number;
  /** event.colno */
  col?: number;
  /** True when event.error is null AND message is 'Script error.' (cross-origin). */
  isCrossOrigin?: boolean;
  /**
   * True when an event handler received an opaque payload — null error, no message, no source
   * (e.g. a cross-origin/opaque Web Worker onerror). The source sets this because reportEvent
   * can't distinguish it from a deliberate `error(null)` call after the fact.
   */
  isOpaqueEvent?: boolean;
  isUnhandledRejection?: boolean;
  toastMsg?: string;
  opts?: ErrorOptions;
}

/**
 * True when a window `error` event carries no actionable payload — the browser handed us only the
 * cross-origin/opaque husk of a script error, not the real Error. The spec sentinel is a null
 * `error` with message `'Script error.'`, but some Chromium forks (e.g. the VivoBrowser fork in
 * #1353) leak a non-standard message or drop the filename instead, so the exact-sentinel check
 * alone misses them. Any null-error event without a usable message or source is treated as
 * cross-origin so it's tagged unactionable downstream (no toast, no auto-filed "Unknown error").
 *
 * Guarded by `!e.error`: a genuine same-origin uncaught error always carries the real Error object,
 * so this never swallows actionable bugs that merely happen to lack a message or filename.
 */
export function isOpaqueWindowError(e: Pick<ErrorEvent, 'error' | 'message' | 'filename'>): boolean {
  if (e.error) {
    return false;
  }

  return e.message === 'Script error.' || !e.message || !e.filename;
}

/**
 * Translation proxies (Google Translate serves the app from *.translate.goog) rewrite the
 * document origin, so any service-worker registration lookup rejects with a SecurityError
 * about the documentURL origin not matching. Nothing on our side can fix a proxy (#1437).
 */
const isProxySecurityError_ = (err: Error): boolean => err.name === 'SecurityError' && /ServiceWorkerRegistration|translate\.goog/iu.test(err.message);

/**
 * An unhandled rejection with nothing to debug. First, a stack with no frames at all came from an
 * extension or injected page script sharing the window (e.g. "reading 'M_ID'", #1450): KeepTrack's
 * own errors carry frames, and toError_ captures a stack for non-Error reasons. Match both V8
 * ("    at fn (url:1:2)") and SpiderMonkey/JSC ("fn@url:1:2") frames so a Firefox/Safari stack is
 * never mistaken for empty.
 *
 * Second, a bare reject() with no reason carries nothing to debug, and the frames toError_
 * synthesizes for it point only at the trapper, so the frameless check cannot catch it. Check the
 * raw reason instead (#1453). Rocket Loader rejections also land here (#1371).
 *
 * Third, an AbortError means that KeepTrack or the browser canceled a request on purpose, for
 * example a map tile that left the view (#1736). Nothing failed, so there is nothing to show.
 */
const isNoiseRejection_ = (err: Error, ctx: ErrorContext): boolean =>
  err.name === 'AbortError' || !hasStackFrame_(err.stack ?? '') || ctx.error === null || typeof ctx.error === 'undefined';

export class ErrorManager {
  private minLevel_: LogLevel;
  private signatureWindow_ = new Map<string, number>();
  private newGithubIssueUrl_: (options: Options) => string;

  constructor() {
    if (!isThisNode() && window.location.hostname === 'localhost') {
      this.minLevel_ = LogLevel.LOG;
    } else {
      this.minLevel_ = LogLevel.WARN;
    }

    if (!isThisNode() && window.location.hostname !== 'localhost') {
      this.newGithubIssueUrl_ = githubIssueUrl;
    } else {
      this.newGithubIssueUrl_ = () => '';
    }
  }

  setLogLevel(level: LogLevel): void {
    this.minLevel_ = level;
  }

  private shouldLog_(level: LogLevel): boolean {
    return level >= this.minLevel_;
  }

  private formatMsg_(level: LogLevel, msg: string): string {
    return `[${LOG_LABELS[level]}] ${msg}`;
  }

  /**
   * Describe a non-Error thrown/rejected value. JSON.stringify only copies own enumerable
   * properties, so WebKit host objects (whose name/message/code are prototype getters) and
   * field-less class instances all serialize to "{}" (#1451). Prefix the type tag and fall back to
   * the usual error-ish fields so the report says what was rejected.
   */
  private static describeNonError_(e: unknown): string {
    const tag = Object.prototype.toString.call(e);
    const own = ErrorManager.safeStringify_(e);

    if (own && own !== '{}') {
      return tag === '[object Object]' ? own : `${tag} ${own}`;
    }

    const fields = ErrorManager.collectErrorFields_(e);

    if (Object.keys(fields).length > 0) {
      return `${tag} ${JSON.stringify(fields)}`;
    }

    const str = ErrorManager.safeString_(e);

    return str && str !== tag ? `${tag} ${str}` : tag;
  }

  private static safeStringify_(e: unknown): string | undefined {
    try {
      return JSON.stringify(e);
    } catch {
      return undefined;
    }
  }

  private static safeString_(e: unknown): string {
    try {
      return String(e);
    } catch {
      return '';
    }
  }

  /** Primitive error-ish fields (name, message, code, ...); throwing getters are skipped. */
  private static collectErrorFields_(e: unknown): Record<string, unknown> {
    const fields: Record<string, unknown> = {};

    for (const key of ['name', 'message', 'code', 'type', 'reason']) {
      try {
        const value = (e as Record<string, unknown>)[key];

        if (value !== undefined && value !== null && typeof value !== 'function' && typeof value !== 'object') {
          fields[key] = value;
        }
      } catch {
        // getter threw; skip it
      }
    }

    return fields;
  }

  /** An Error whose stack reflects the captured event fields. */
  private static errorFromEventFields_(message?: string, source?: string, line?: number, col?: number): Error {
    const err = new Error(message ?? 'Unknown error');

    err.stack = `${err.name}: ${err.message}\n    at ${source ?? '<anonymous>'}:${line ?? '?'}:${col ?? '?'}`;

    return err;
  }

  /** Parse errors can arrive without frames. Keep bundle coordinates, never URLs or query data. */
  private static syntaxLocation_(ctx: ErrorContext): string {
    let script = 'unknown';

    if (ctx.source) {
      try {
        const url = new URL(ctx.source, window.location.href);

        script = url.origin === window.location.origin ? 'local' : 'external';
        if (script === 'local' && /^\/js\/(?:main|runtime|vendors|[0-9]+)(?:\.[a-f0-9]+)?\.js$/iu.test(url.pathname)) {
          script = url.pathname.slice(4);
        }
      } catch {
        // Do not forward an unparseable filename.
      }
    }

    return `${ctx.funcName} [${script}:${ctx.line ?? '?'}:${ctx.col ?? '?'}]`;
  }

  private toError_(e: unknown, message?: string, source?: string, line?: number, col?: number): Error {
    if (e instanceof Error) {
      return e;
    }

    // Cross-origin / synthetic case: build an Error whose stack reflects the captured event fields.
    if ((e === null || e === undefined) && (message || source)) {
      return ErrorManager.errorFromEventFields_(message, source, line, col);
    }

    const err = ErrorManager.wrapValue_(e);

    // Re-anchor the stack to the caller of toError_, so reports don't all look like
    // "at ErrorManager.toError_". V8 only — other engines keep the constructor stack.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
    const captureStackTrace = (Error as unknown as { captureStackTrace?: (target: object, constructorOpt: Function) => void }).captureStackTrace;

    if (typeof captureStackTrace === 'function') {
      captureStackTrace(err, this.toError_);
    }

    return err;
  }

  /** An Error for a thrown value that is not one. */
  private static wrapValue_(e: unknown): Error {
    if (e === null || e === undefined) {
      return new Error('Unknown error');
    }
    if (typeof e === 'string') {
      return new Error(e);
    }

    return new Error(ErrorManager.describeNonError_(e));
  }

  /**
   * Structured entry point — preserves ErrorEvent / PromiseRejectionEvent context
   * so reports carry real source locations even when the raw thrown value is null.
   */
  reportEvent(ctx: ErrorContext): void {
    if (!this.shouldLog_(LogLevel.ERROR)) {
      return;
    }

    const err = this.toError_(ctx.error, ctx.message, ctx.source, ctx.line, ctx.col);

    // Cross-origin / opaque / third-party-loader errors are unfixable on our end — Cloudflare
    // Rocket Loader and other CDN-injected scripts trigger these, including via unhandled promise
    // rejections whose reason is null, and opaque Web Worker onerror events carry no payload at all
    // (the window `error` handler flags 'Script error.' with isCrossOrigin, but worker/rejection
    // handlers can't, so we also sniff the event fields and stack). Surface to telemetry and console
    // once, but tag the error as unactionable so telemetry skips the bug-filing POST, and don't toast
    // the user or auto-file a useless "Unknown error" GitHub issue (see #1371).
    if (this.isUnactionableError_(err, ctx)) {
      this.reportUnactionable_(err, ctx);

      return;
    }

    /*
     * Two auto-file channels listen to this one report: the client-side GitHub prefill below,
     * and the Telemetry plugin's bug-filing POST (via EventBusEvent.error). `skipAutoFile` used
     * to gate only the first, so a caller asking for "diagnostic signal, no issue" (e.g. a
     * degraded worker boot, #1429) or a transient network abort (#1434) still got filed by the
     * second. Stamp the decision on the error BEFORE emitting so both channels read it.
     * Dedup is deliberately not stamped: telemetry keeps its own rate limit and must still see
     * repeats.
     */
    const isSuppressedReport = ctx.opts?.skipAutoFile === true || this.isExternalFetchError_(err);

    if (isSuppressedReport) {
      (err as { skipAutoFile?: boolean }).skipAutoFile = true;
    }

    const location = err.name === 'SyntaxError' && ctx.source ? ErrorManager.syntaxLocation_(ctx) : ctx.funcName;

    EventBus.getInstance().emit(EventBusEvent.error, err, location);

    // eslint-disable-next-line no-console
    console.error(this.formatMsg_(LogLevel.ERROR, `${ctx.funcName}: ${err.message}`), err);
    if (!isThisNode()) {
      // eslint-disable-next-line no-console
      console.trace();
    }

    this.notifyUser_(err, ctx, isSuppressedReport);

    if (isThisNode()) {
      throw err;
    }
  }

  private openIssuePrefill_(err: Error, ctx: ErrorContext): void {
    const url = this.getErrorUrl_(err, ctx);

    if (url !== '') {
      window.open(url, '_blank');
    }
  }

  /** Opens the issue prefill (unless suppressed or a duplicate) and toasts the message (unless skipped or a duplicate). */
  private notifyUser_(err: Error, ctx: ErrorContext, isSuppressedReport: boolean): void {
    const toastMsg = ctx.toastMsg ?? err.message ?? 'Unknown error';
    const isDup = this.isDuplicateSuppressed_(this.getSignature_(err));
    const skipAutoFile = isSuppressedReport || isDup;

    if (!skipAutoFile) {
      this.openIssuePrefill_(err, ctx);
    }

    if (ctx.opts?.skipToast !== true && !isDup) {
      ServiceLocator.getUiManager()?.toast(toastMsg, ToastMsgType.error, true);
    }
  }

  /** Surfaces a cross-origin script error to telemetry and the console only, tagged unactionable. */
  private reportUnactionable_(err: Error, ctx: ErrorContext): void {
    (err as { isUnactionable?: boolean }).isUnactionable = true;
    EventBus.getInstance().emit(EventBusEvent.error, err, ctx.funcName);
    // eslint-disable-next-line no-console
    console.warn(this.formatMsg_(LogLevel.WARN, `${ctx.funcName}: suppressed cross-origin script error`), {
      message: ctx.message,
      source: ctx.source,
      line: ctx.line,
      col: ctx.col,
    });
  }

  /**
   * Thin wrapper preserved for the ~28 existing call sites. New code should use
   * {@link reportEvent} directly to pass through ErrorEvent / PromiseRejection fields.
   */
  error(e: Error, funcName: string, toastMsg?: string, opts?: ErrorOptions): void {
    this.reportEvent({ error: e, funcName, toastMsg, opts });
  }

  private getSignature_(err: Error): string {
    const firstFrame =
      (err.stack ?? '')
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.startsWith('at ')) ?? '';

    return `${err.name}::${err.message}::${firstFrame}`;
  }

  private isDuplicateSuppressed_(signature: string): boolean {
    const now = Date.now();
    const last = this.signatureWindow_.get(signature);

    if (last !== undefined && now - last < SIGNATURE_WINDOW_MS) {
      return true;
    }

    this.signatureWindow_.set(signature, now);

    if (this.signatureWindow_.size > SIGNATURE_MAP_PRUNE_THRESHOLD) {
      for (const [sig, t] of this.signatureWindow_) {
        if (now - t > SIGNATURE_WINDOW_MS) {
          this.signatureWindow_.delete(sig);
        }
      }
    }

    return false;
  }

  /**
   * Errors we can't act on: cross-origin script errors, opaque event payloads, and third-party
   * loader noise. These get logged + counted but are never toasted, auto-filed, or POSTed to the
   * bug-filing telemetry endpoint (which would surface them as false-positive GitHub issues).
   *
   * Sources (translation-proxy SecurityErrors are described inline):
   * - Same-origin 'Script error.' from a cross-origin script, flagged upstream with `isCrossOrigin`.
   * - Opaque events (flagged upstream with `isOpaqueEvent`): the raw thrown value is null/undefined
   *   AND the event carried no message and no source. A Web Worker `onerror` for a cross-origin/opaque
   *   worker (e.g. colorCruncher) arrives this way. `toError_` can only synthesize a bare 'Unknown
   *   error' whose stack points back at `reportEvent` — there is nothing to debug. The source flags
   *   this because reportEvent can't tell it apart from a deliberate `error(null)` call after the fact.
   * - Cloudflare Rocket Loader / CDN-injected loaders: null-reason rejections that never get flagged,
   *   so we match their telltale frames (`cdn-cgi`, `rocket-loader`) in the stack or captured source.
   *   Matching the rebuilt synthetic stack works because `toError_` re-anchors a null-reason error to
   *   the synchronous caller, which is the loader itself (#1371).
   * - Frameless unhandled rejections: a stack with no frames is third-party code (#1450).
   */
  private isUnactionableError_(err: Error, ctx: ErrorContext): boolean {
    if (ctx.isCrossOrigin || ctx.isOpaqueEvent) {
      return true;
    }

    /*
     * Translation proxies (Google Translate serves the app from *.translate.goog) rewrite the
     * document origin, so any service-worker registration lookup rejects with a SecurityError
     * about the documentURL origin not matching. Nothing on our side can fix a proxy (#1437).
     */
    if (isProxySecurityError_(err)) {
      return true;
    }

    /*
     * A rejection whose stack has no frames at all came from an extension or injected page script
     * sharing the window (e.g. "reading 'M_ID'", #1450): KeepTrack's own errors carry frames, and
     * toError_ captures a stack for non-Error reasons. Match both V8 ("    at fn (url:1:2)") and
     * SpiderMonkey/JSC ("fn@url:1:2") frames so a Firefox/Safari stack is never mistaken for empty.
     */
    if (ctx.isUnhandledRejection && isNoiseRejection_(err, ctx)) {
      return true;
    }

    /*
     * Browser layout notice, not an exception: the window error event has a message but no Error
     * object, and undelivered resize notifications are retried on the next frame (#1455). The
     * prefix also covers the older "ResizeObserver loop limit exceeded" wording.
     */
    return ErrorManager.isResizeNotice_(err, ctx) || ErrorManager.isInjectedLoader_(err, ctx);
  }

  private static isResizeNotice_(err: Error, ctx: ErrorContext): boolean {
    return !ctx.error && err.message.startsWith('ResizeObserver loop ');
  }

  private static isInjectedLoader_(err: Error, ctx: ErrorContext): boolean {
    return /cdn-cgi|rocket-loader/iu.test(`${ctx.source ?? ''}\n${err.stack ?? ''}`);
  }

  private isExternalFetchError_(err: Error): boolean {
    // HTTP-status-bearing errors (e.g. CelesTrak `err.status = 500`) are server-side, not our bug.
    if (typeof (err as { status?: unknown }).status === 'number') {
      return true;
    }

    /*
     * Network-layer fetch failures (offline, DNS, CORS, dead host) surface with one of these
     * browser-specific messages: 'Failed to fetch' (Chromium), 'NetworkError when attempting
     * to fetch resource.' (Firefox), 'Load failed' (Safari). Match on the MESSAGE regardless of
     * prototype — an error that crosses a Web Worker / structured-clone boundary, or is rebuilt by
     * toError_, arrives as a plain Error and would slip past an `instanceof TypeError` check and
     * get auto-filed as a spurious GitHub issue. The phrases are specific enough that a real app
     * bug is unlikely to collide; a bare 'fetch' or 'abort' is deliberately NOT matched (too
     * broad; app code uses AbortController on purpose).
     *
     * The service worker adds a fourth family: when the user navigates away or reloads while a
     * catalog fetch is in flight, the browser cancels it and the SW reports
     * 'FetchEvent.respondWith received an error: AbortError: Fetch is aborted' (#1434).
     */
    return /failed to fetch|networkerror|load failed|fetch is aborted|respondwith received an error/iu.test(err.message);
  }

  warn(msg: string, ...optionalParams: unknown[]): void {
    if (!this.shouldLog_(LogLevel.WARN)) {
      return;
    }

    ServiceLocator.getUiManager()?.toast(msg, ToastMsgType.serious, true);

    // eslint-disable-next-line no-console
    console.warn(this.formatMsg_(LogLevel.WARN, msg), ...optionalParams);
    if (!isThisNode()) {
      // eslint-disable-next-line no-console
      console.trace();
    }
  }

  warnToast(msg: string): void {
    if (!this.shouldLog_(LogLevel.WARN)) {
      return;
    }

    ServiceLocator.getUiManager()?.toast(msg, ToastMsgType.serious, true);
  }

  info(msg: string, ...optionalParams: unknown[]): void {
    if (!this.shouldLog_(LogLevel.INFO)) {
      return;
    }

    ServiceLocator.getUiManager()?.toast(msg, ToastMsgType.normal, true);

    // eslint-disable-next-line no-console
    console.info(this.formatMsg_(LogLevel.INFO, msg), ...optionalParams);
  }

  log(msg: string, ...optionalParams: unknown[]): void {
    if (!this.shouldLog_(LogLevel.LOG)) {
      return;
    }

    ServiceLocator.getUiManager()?.toast(msg, ToastMsgType.standby, true);

    // eslint-disable-next-line no-console
    console.log(this.formatMsg_(LogLevel.LOG, msg), ...optionalParams);
  }

  debug(msg: string, ...optionalParams: unknown[]): void {
    if (!this.shouldLog_(LogLevel.DEBUG)) {
      return;
    }

    ServiceLocator.getUiManager()?.toast(msg, ToastMsgType.standby, true);

    // eslint-disable-next-line no-console
    console.debug(this.formatMsg_(LogLevel.DEBUG, msg), ...optionalParams);
  }

  private getErrorUrl_(e: Error, ctx: ErrorContext): string {
    const sourceLocation = ctx.source ? `\n#### Source\n${ctx.source}:${ctx.line ?? '?'}:${ctx.col ?? '?'}` : '';
    const rejectionFlag = ctx.isUnhandledRejection ? '\n#### Type\nUnhandled Promise Rejection' : '';

    return this.newGithubIssueUrl_({
      user: 'thkruz',
      repo: 'keeptrack.space',
      title: `${e?.name || 'Unknown'} in ${ctx.funcName}`,
      labels: ['Problems : Bug'],
      body: `#### User Description
Type what you were trying to do here...\n\n\n
#### Version
${__VERSION__} - ${new Date(__VERSION_DATE__).toLocaleString()}
#### Function
${ctx.funcName}${rejectionFlag}${sourceLocation}
#### Error Title
${e.name}
#### Error Message
${e.message}
#### Stack
${e.stack}`,
    });
  }
}

export const errorManagerInstance = new ErrorManager();
