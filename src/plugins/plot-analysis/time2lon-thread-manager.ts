/**
 * Thread manager for the Time2Lon (Waterfall) web worker.
 * Provides typed start/cancel methods and routes per-satellite line chunks,
 * progress, completion, and errors back through callbacks. The runId discards
 * stale messages from a superseded run, which is what keeps rapid filter changes
 * from rendering out-of-order results. Mirrors the overflight thread manager.
 */

import { type PluginScope, type PluginWorker, startPluginWorker } from '@keeptrack/plugin-api';
import type { Time2LonSatLine } from './time2lon-core';
import {
  type T2lMsgStart,
  type T2lOutChunk,
  type T2lOutError,
  type T2lOutProgress,
  type T2lSatData,
  T2lWorkerMsgType,
  type T2lWorkerOutMsg,
  T2lWorkerOutMsgType,
} from './time2lon-messages';

export interface Time2LonCallbacks {
  onChunk: (line: Time2LonSatLine | null) => void;
  onProgress: (processed: number, total: number) => void;
  onComplete: () => void;
  onError: (message: string) => void;
}

export interface Time2LonParams {
  sats: T2lSatData[];
  nowMs: number;
  samplePoints: number;
  maxTimeMin: number;
}

export class Time2LonThreadManager {
  readonly WEB_WORKER_CODE: string = 'js/time2lonWorker.js';

  private worker_: PluginWorker | null = null;

  /** @param scope_ - the owning plugin's scope; the worker is terminated when it is disposed. */
  constructor(private readonly scope_: PluginScope) {}

  /** True once the worker has started and posted 'ready'. */
  get isReady(): boolean {
    return this.worker_?.isReady ?? false;
  }

  /** The browser queues posts while downloading the worker script. */
  get canPost(): boolean {
    return !!this.worker_ && !this.worker_.isTerminated;
  }

  /** Start the worker unless it is running. Throws PluginApiUnavailableError when the runtime has no Web Worker. */
  init(): void {
    if (this.canPost) {
      return;
    }
    this.worker_ = startPluginWorker(this.scope_, this.WEB_WORKER_CODE);
    this.worker_.onMessage((data) => this.onMessage({ data }));
    this.worker_.onError(({ message }) => {
      const pending = this.callbacks_;

      this.terminate();
      pending?.onError(message);
    });
  }

  /** Terminate the worker; init() starts a new one. */
  terminate(): void {
    this.callbacks_ = null;
    this.worker_?.terminate();
    this.worker_ = null;
  }

  protected postMessage(message: unknown, transfer: Transferable[] = []): void {
    this.worker_?.post(message, transfer);
  }

  private currentRunId_ = 0;
  private callbacks_: Time2LonCallbacks | null = null;

  protected onMessage(event: { data: unknown }): void {
    const data = event.data as T2lWorkerOutMsg;

    // Discard stale messages from cancelled/superseded runs.
    if (data.runId !== this.currentRunId_ || !this.callbacks_) {
      return;
    }

    switch (data.typ) {
      case T2lWorkerOutMsgType.CHUNK:
        this.callbacks_.onChunk((data as T2lOutChunk).line);
        break;
      case T2lWorkerOutMsgType.PROGRESS:
        this.callbacks_.onProgress((data as T2lOutProgress).processed, (data as T2lOutProgress).total);
        break;
      case T2lWorkerOutMsgType.COMPLETE:
        this.callbacks_.onComplete();
        this.callbacks_ = null;
        break;
      case T2lWorkerOutMsgType.ERROR:
        this.callbacks_.onError((data as T2lOutError).message);
        this.callbacks_ = null;
        break;
      default:
        break;
    }
  }

  /** Start a new computation, cancelling any in-progress run. Returns the new runId. */
  startTime2Lon(params: Time2LonParams, callbacks: Time2LonCallbacks): number {
    this.currentRunId_++;
    this.callbacks_ = callbacks;

    const msg: T2lMsgStart = {
      typ: T2lWorkerMsgType.START,
      runId: this.currentRunId_,
      sats: params.sats,
      nowMs: params.nowMs,
      samplePoints: params.samplePoints,
      maxTimeMin: params.maxTimeMin,
    };

    this.postMessage(msg);

    return this.currentRunId_;
  }

  /** Cancel the current run. */
  cancelTime2Lon(): void {
    this.postMessage({
      typ: T2lWorkerMsgType.CANCEL,
      runId: this.currentRunId_,
    });
    this.callbacks_ = null;
  }
}
