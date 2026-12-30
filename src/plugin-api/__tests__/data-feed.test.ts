import { describe, expect, it, vi } from 'vitest';
import { DataFeed, type FeedState } from '../data-feed';

/** A download that the test finishes by hand. */
const manual = () => {
  let finish!: (items: { id: number }[]) => void;
  let fail!: (e: Error) => void;
  const download = vi.fn(
    () =>
      new Promise<{ id: number }[]>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      })
  );

  return { download, finish: (items: { id: number }[]) => finish(items), fail: () => fail(new Error('offline')) };
};

describe('DataFeed', () => {
  it('goes from not loaded to loading to ready, and tells its listeners', async () => {
    const { download, finish } = manual();
    const { capability } = new DataFeed(download);
    const states: FeedState[] = [];

    capability.onDidChange((state) => states.push(state));
    expect([capability.state, capability.lastLoadedAt, capability.getItems()]).toStrictEqual(['not-loaded', null, []]);

    const loaded = capability.load();

    expect(capability.state).toBe('loading');
    finish([{ id: 1 }]);
    await expect(loaded).resolves.toBe('ready');
    expect(states).toStrictEqual(['loading', 'ready']);
    expect(capability.getItems()).toStrictEqual([{ id: 1 }]);
    expect(capability.lastLoadedAt).toBe(Date.now());
  });

  it('shares a running download', async () => {
    const { download, finish } = manual();
    const { capability } = new DataFeed(download);
    const both = Promise.all([capability.load(), capability.load()]);

    finish([]);
    await expect(both).resolves.toStrictEqual(['ready', 'ready']);
    expect(download).toHaveBeenCalledOnce();
  });

  it('tells a failure from an empty list, and keeps the last good list', async () => {
    const { download, finish, fail } = manual();
    const { capability } = new DataFeed(download);
    let loaded = capability.load();

    fail();
    await expect(loaded).resolves.toBe('failed');
    expect([capability.lastLoadedAt, capability.getItems()]).toStrictEqual([null, []]);

    loaded = capability.load();
    finish([{ id: 1 }]);
    await loaded;
    loaded = capability.load();
    fail();
    await expect(loaded).resolves.toBe('failed');
    expect(capability.getItems()).toStrictEqual([{ id: 1 }]);
    expect(capability.lastLoadedAt).not.toBeNull();
  });

  it('fails without getting stuck when the download throws at once', async () => {
    const { capability } = new DataFeed(() => {
      throw new Error('no address');
    });

    await expect(capability.load()).resolves.toBe('failed');
    await expect(capability.load()).resolves.toBe('failed');
    expect(capability.state).toBe('failed');
  });

  it('stops being quiet when the user joins', async () => {
    const { download, finish } = manual();
    const feed = new DataFeed(download);
    const loaded = feed.capability.load();

    expect(feed.isQuiet).toBe(true);
    feed.load();
    expect(feed.isQuiet).toBe(false);
    feed.capability.load();
    expect(feed.isQuiet).toBe(false);
    finish([]);
    await loaded;
  });

  it('gives frozen copies, stops after dispose, and survives a listener that throws', async () => {
    const { download, finish } = manual();
    const { capability } = new DataFeed(download);
    const source = { id: 1 };
    const gone = vi.fn();
    const later = vi.fn();

    capability.onDidChange(() => {
      throw new Error('broken listener');
    });
    capability.onDidChange(gone).dispose();
    capability.onDidChange(later);
    const loaded = capability.load();

    finish([source]);
    await loaded;
    source.id = 2;
    expect(capability.getItems()[0]).toStrictEqual({ id: 1 });
    expect(Object.isFrozen(capability.getItems()) && Object.isFrozen(capability.getItems()[0])).toBe(true);
    expect(gone).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledTimes(2);
  });
});
