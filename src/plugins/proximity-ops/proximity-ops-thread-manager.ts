/**
 * Thread manager for the Proximity Ops web worker.
 *
 * Provides typed start/cancel methods and routes streamed progress, the single
 * completion result, or an error back through callbacks. Mirrors the overflight
 * thread manager's request/response pattern, with a runId guard so a superseded
 * run's late messages are discarded.
 */

import { type PluginScope, type PluginWorker, startPluginWorker } from '@keeptrack/plugin-api';
import type { ProximityOpsEvent, ProxSatData, RpoSearchMode, RpoSearchParams } from './proximity-ops-core';
import {
  type RpoMsgStart,
  type RpoOutComplete,
  type RpoOutError,
  type RpoOutProgress,
  RpoWorkerMsgType,
  type RpoWorkerOutMsg,
  RpoWorkerOutMsgType,
} from './proximity-ops-messages';

export interface ProximityOpsCallbacks {
  onProgress: (done: number, total: number) => void;
  onComplete: (events: ProximityOpsEvent[]) => void;
  onError: (message: string) => void;
  /** The worker script never started (blocked or failed download), so nothing was searched. */
  onLoadFailed: () => void;
}

export interface ProximityOpsThreadParams {
  mode: RpoSearchMode;
  sats: ProxSatData[];
  params: RpoSearchParams;
}

export class ProximityOpsThreadManager {
  readonly WEB_WORKER_CODE: string = 'js/proximityOpsWorker.js';

  private worker_: PluginWorker | null = null;

  /** @param scope_ - the owning plugin's scope; the worker is terminated when it is disposed. */
  constructor(private readonly scope_: PluginScope) {}

  /** True once the worker has started and posted 'ready'. */
  get isReady(): boolean {
    return this.worker_?.isReady ?? false;
  }

  /** The browser queues posts while downloading the worker script, so a search may start before {@link isReady}. */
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
      const hadStarted = this.isReady;

      this.terminate();
      if (hadStarted) {
        pending?.onError(message);
      } else {
        pending?.onLoadFailed();
      }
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
  private callbacks_: ProximityOpsCallbacks | null = null;

  protected onMessage(event: { data: unknown }): void {
    const data = event.data as RpoWorkerOutMsg;

    // Discard stale messages from cancelled/superseded runs.
    if (data.runId !== this.currentRunId_ || !this.callbacks_) {
      return;
    }

    switch (data.typ) {
      case RpoWorkerOutMsgType.PROGRESS:
        this.callbacks_.onProgress((data as RpoOutProgress).done, (data as RpoOutProgress).total);
        break;
      case RpoWorkerOutMsgType.COMPLETE:
        this.callbacks_.onComplete((data as RpoOutComplete).events);
        this.callbacks_ = null;
        break;
      case RpoWorkerOutMsgType.ERROR:
        this.callbacks_.onError((data as RpoOutError).message);
        this.callbacks_ = null;
        break;
      default:
        break;
    }
  }

  /** Start a new survey, superseding any in-progress run. Returns the new runId. */
  startSurvey(params: ProximityOpsThreadParams, callbacks: ProximityOpsCallbacks): number {
    this.currentRunId_++;
    this.callbacks_ = callbacks;

    const msg: RpoMsgStart = {
      typ: RpoWorkerMsgType.START,
      runId: this.currentRunId_,
      mode: params.mode,
      sats: params.sats,
      params: params.params,
    };

    this.postMessage(msg);

    return this.currentRunId_;
  }

  /** Cancel the current run (its result, if any, will be discarded). */
  cancelSurvey(): void {
    this.postMessage({
      typ: RpoWorkerMsgType.CANCEL,
      runId: this.currentRunId_,
    });
    this.callbacks_ = null;
  }
}
