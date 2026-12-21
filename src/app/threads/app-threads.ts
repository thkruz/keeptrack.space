/**
 * The app's list of web worker thread managers. Every manager registers itself here when it is built, and the boot
 * gate waits on the essential ones. App modules take the list from here instead of from the KeepTrack root, so they do
 * not import keeptrack.ts (which loads the plugin manager and every plugin).
 */
import type { WebWorkerThreadManager } from '@app/engine/threads/web-worker-thread';

const appThreads_: WebWorkerThreadManager[] = [];

/** The live registry list; pass it to a thread manager constructor so the boot gate sees the worker. */
export function getAppThreads(): WebWorkerThreadManager[] {
  return appThreads_;
}
