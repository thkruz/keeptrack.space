import { errorManagerInstance } from '@app/engine/utils/errorManager';
import type Draggabilly from 'draggabilly';

/**
 * Draggabilly reads the global `window` at import time, so it is loaded lazily: the plugin API facade must import
 * without a DOM (bun and node-env tests). In a browser the load starts as soon as this module is evaluated, and
 * `withDraggabilly` runs its callback synchronously once the constructor is available, or right after it loads.
 */
type DraggabillyCtor = typeof Draggabilly;

let ctor_: DraggabillyCtor | null = null;
let promise_: Promise<DraggabillyCtor> | null = null;

let warned_ = false;

export const loadDraggabilly = (): Promise<DraggabillyCtor> => {
  promise_ ??= import('draggabilly').then(
    (m) => {
      ctor_ = (m as unknown as { default?: DraggabillyCtor }).default ?? (m as unknown as DraggabillyCtor);

      return ctor_;
    },
    (err: unknown) => {
      // Do not cache the rejection: the next call retries the import.
      promise_ = null;
      if (!warned_) {
        warned_ = true;
        errorManagerInstance.warn(`Failed to load draggabilly, windows will not be draggable until it loads: ${String(err)}`);
      }
      throw err;
    }
  );

  return promise_;
};

/**
 * Runs `cb` with the Draggabilly constructor: synchronously when already loaded, otherwise once it has loaded.
 * `onError` runs instead when the load fails (the failure is already reported once).
 */
export const withDraggabilly = (cb: (Ctor: DraggabillyCtor) => void, onError?: () => void): void => {
  if (ctor_) {
    cb(ctor_);
  } else {
    loadDraggabilly().then(cb, () => onError?.());
  }
};

if (typeof window !== 'undefined') {
  loadDraggabilly().catch(() => undefined);
}
