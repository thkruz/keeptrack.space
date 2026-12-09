import type Draggabilly from 'draggabilly';

/**
 * Draggabilly reads the global `window` at import time, so it is loaded lazily: the plugin API facade must import
 * without a DOM (bun and node-env tests). In a browser the load starts as soon as this module is evaluated, and
 * `withDraggabilly` runs its callback synchronously once the constructor is available, or right after it loads.
 */
type DraggabillyCtor = typeof Draggabilly;

let ctor_: DraggabillyCtor | null = null;
let promise_: Promise<DraggabillyCtor> | null = null;

export const loadDraggabilly = (): Promise<DraggabillyCtor> => {
  promise_ ??= import('draggabilly').then((m) => {
    ctor_ = (m as unknown as { default?: DraggabillyCtor }).default ?? (m as unknown as DraggabillyCtor);

    return ctor_;
  });

  return promise_;
};

/** Runs `cb` with the Draggabilly constructor: synchronously when already loaded, otherwise once it has loaded. */
export const withDraggabilly = (cb: (Ctor: DraggabillyCtor) => void): void => {
  if (ctor_) {
    cb(ctor_);
  } else {
    void loadDraggabilly().then(cb);
  }
};

if (typeof window !== 'undefined') {
  void loadDraggabilly();
}
