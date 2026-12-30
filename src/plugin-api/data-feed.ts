/**
 * The state of a list that a plugin downloads, shared by its own menu and by other plugins.
 *
 * A plugin makes one DataFeed around the function that downloads its list, loads the list only through it, and offers
 * {@link DataFeed.capability} to other plugins. Whoever asks while a download is running gets that download, so the same
 * list is not fetched twice at the same time.
 */

import { type Disposable, toDisposable } from '@app/engine/core/disposable';
import { errorManagerInstance } from '@app/engine/utils/errorManager';

/**
 * - `not-loaded`: nobody asked for the list yet.
 * - `loading`: a download is running. `getItems` still gives the list from before, if there is one.
 * - `ready`: the last download worked. An empty list now means that there is nothing to show.
 * - `failed`: the last download failed. `getItems` gives the last good list, or an empty one if there never was one
 *   (`lastLoadedAt` is null then).
 */
export type FeedState = 'not-loaded' | 'loading' | 'ready' | 'failed';

/** The read-only view of a downloaded list that a plugin offers to others. */
export interface FeedCapability<T> {
  readonly state: FeedState;
  /** When the last good download finished, in ms since the Unix epoch, or null when there was none. */
  readonly lastLoadedAt: number | null;
  /** The last good list, frozen. The same array until the next good download. */
  getItems(): readonly Readonly<T>[];
  /**
   * Downloads the list again, or joins the download that is already running. Shows no messages to the user. Resolves with
   * the state afterwards and never rejects. Check `lastLoadedAt` first: some sources allow only a few requests an hour.
   */
  load(): Promise<FeedState>;
  /** Calls `listener` after each change of the state. The list has changed when the state is `ready`. */
  onDidChange(listener: (state: FeedState) => void): Disposable;
}

/** A copy that nobody can change, at any depth. For plain data: objects, lists, text and numbers. */
const frozenCopy = <V>(value: V): V => {
  if (Array.isArray(value)) {
    return Object.freeze(Array.from(value, (entry) => frozenCopy(entry))) as V;
  }
  if (typeof value === 'object' && value !== null) {
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, frozenCopy(entry)]))) as V;
  }

  return value;
};

export class DataFeed<T extends object> {
  private state_: FeedState = 'not-loaded';
  private lastLoadedAt_: number | null = null;
  private items_: readonly Readonly<T>[] = Object.freeze([]);
  private running_: Promise<FeedState> | null = null;
  private isQuiet_ = false;
  private readonly listeners_ = new Set<(state: FeedState) => void>();

  /** For `scope_.provideCapability`. */
  readonly capability: FeedCapability<T>;

  /** @param download Fetches the list, shows it in the plugin's own menu, and returns it. Must throw when it fails. */
  constructor(private readonly download_: () => Promise<readonly T[]>) {
    const state = () => this.state_;
    const lastLoadedAt = () => this.lastLoadedAt_;

    this.capability = {
      get state() {
        return state();
      },
      get lastLoadedAt() {
        return lastLoadedAt();
      },
      getItems: () => this.items_,
      load: () => this.load({ isQuiet: true }),
      onDidChange: (listener) => this.onDidChange(listener),
    };
  }

  get isLoading(): boolean {
    return this.running_ !== null;
  }

  /** True while only other plugins wait for the download, so the plugin should not show messages about it. */
  get isQuiet(): boolean {
    return this.isQuiet_;
  }

  /** Starts a download or joins the running one. A user who joins a quiet download makes it a normal one. */
  load({ isQuiet = false } = {}): Promise<FeedState> {
    if (this.running_) {
      this.isQuiet_ &&= isQuiet;

      return this.running_;
    }
    this.isQuiet_ = isQuiet;
    this.running_ = this.attempt_().then((state) => {
      this.running_ = null;
      this.setState_(state);

      return state;
    });
    this.setState_('loading');

    return this.running_;
  }

  onDidChange(listener: (state: FeedState) => void): Disposable {
    // A wrapper, so that the same function can listen twice and each handle releases only its own
    const entry = (state: FeedState) => listener(state);

    this.listeners_.add(entry);

    return toDisposable(() => this.listeners_.delete(entry));
  }

  private async attempt_(): Promise<FeedState> {
    try {
      const items = await this.download_();

      this.items_ = frozenCopy(items);
      this.lastLoadedAt_ = Date.now();

      return 'ready';
    } catch {
      // The plugin has told its user; other plugins read the state
      return 'failed';
    }
  }

  private setState_(state: FeedState): void {
    this.state_ = state;
    for (const listener of [...this.listeners_]) {
      try {
        listener(state);
      } catch (e) {
        errorManagerInstance.log(`A feed listener failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}
