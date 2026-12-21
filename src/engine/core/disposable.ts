/**
 * Disposable handles for anything a plugin registers: event subscriptions, registry entries, DOM listeners,
 * timers. Part of the Plugin API 2.0 public surface (re-exported by `@keeptrack/plugin-api`).
 *
 * Contract:
 * - `dispose()` releases the resource. Calling it again does nothing (idempotent).
 * - A handle never throws from `dispose()` because the resource is already gone.
 */
export interface Disposable {
  dispose(): void;
}

/** A Disposable that runs `release` once, on the first `dispose()` call. */
export function toDisposable(release: () => void): Disposable {
  let isDisposed = false;

  return {
    dispose(): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      release();
    },
  };
}

/** A Disposable that holds nothing. Returned when a registration was refused or replaced nothing. */
export const NOOP_DISPOSABLE: Disposable = Object.freeze({
  dispose(): void {
    // Nothing to release.
  },
});

/**
 * A set of Disposables released together. Each plugin owns one (`KeepTrackPlugin.track_`), released when the
 * host destroys the plugin.
 *
 * - `add()` after `dispose()` releases the new item at once, so late registrations cannot leak.
 * - Items are released in reverse order of addition (last registered, first released).
 * - One item that throws does not stop the others; the first error is rethrown after all ran.
 */
export class DisposableStore implements Disposable {
  private readonly items_ = new Set<Disposable>();
  private isDisposed_ = false;

  get isDisposed(): boolean {
    return this.isDisposed_;
  }

  /** Number of items still held. */
  get size(): number {
    return this.items_.size;
  }

  add<T extends Disposable>(item: T): T {
    if (this.isDisposed_) {
      item.dispose();

      return item;
    }
    this.items_.add(item);

    return item;
  }

  /** Stops holding `item` without disposing it (for items that released themselves, such as a fired timeout). */
  delete(item: Disposable): void {
    this.items_.delete(item);
  }

  dispose(): void {
    if (this.isDisposed_) {
      return;
    }
    this.isDisposed_ = true;

    const items = [...this.items_].reverse();

    this.items_.clear();
    let firstError: unknown = null;

    for (const item of items) {
      try {
        item.dispose();
      } catch (e) {
        firstError ??= e;
      }
    }
    if (firstError !== null) {
      throw firstError;
    }
  }
}
