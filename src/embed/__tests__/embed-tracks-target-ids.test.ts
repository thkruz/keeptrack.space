import type { EmbedCatalog } from '@app/embed/embed-catalog';
import type { EmbedEngine } from '@app/embed/embed-engine';
import { EmbedTracks } from '@app/embed/embed-tracks';
import { describe, expect, it } from 'vitest';

interface Fake {
  host: Array<{ hostId?: string }>;
  resolve: (ref: unknown) => number | null;
}

const build = (fake: Fake) => {
  const catalog = { listHostObjects: () => fake.host, resolveRef: (ref: unknown) => fake.resolve(ref) } as unknown as EmbedCatalog;
  const tracks = new EmbedTracks({} as EmbedEngine, catalog);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const priv = tracks as any;

  return {
    ids: () => priv.targetIds_() as number[],
    target: (t: unknown, opts = { pastMin: 10, futureMin: 10, stepSec: 30 }) => {
      priv.target_ = t;
      priv.options_ = opts;
    },
  };
};

describe('EmbedTracks.targetIds_', () => {
  it('is empty when nothing is targeted', () => {
    const { ids } = build({ host: [], resolve: () => 1 });

    expect(ids()).toEqual([]);
  });

  it('resolves host objects by hostId and skips those without an id or an engine object', () => {
    const { ids, target } = build({
      host: [{ hostId: 'a' }, { hostId: undefined }, { hostId: 'gone' }, { hostId: 'b' }],
      resolve: (ref) => ({ a: 10, b: 20 })[(ref as { hostId: string }).hostId] ?? null,
    });

    target('host');

    expect(ids()).toEqual([10, 20]);
  });

  it('resolves explicit refs, de-duplicating ids and dropping unresolved refs', () => {
    const { ids, target } = build({ host: [], resolve: (ref) => ({ iss: 5, hubble: 6, dup: 5 })[(ref as { norad: string }).norad] ?? null });

    target({ refs: [{ norad: 'iss' }, { norad: 'dup' }, { norad: 'hubble' }, { norad: 'nope' }] });

    expect(ids()).toEqual([5, 6]);
  });

  it('keeps every id while the total sample count fits the cap', () => {
    const { ids, target } = build({ host: [], resolve: (ref) => (ref as { id: number }).id });

    target({ refs: [1, 2, 3, 4, 5].map((id) => ({ id })) });

    expect(ids()).toEqual([1, 2, 3, 4, 5]);
  });

  it('truncates to as many objects as fit under the total sample cap', () => {
    const { ids, target } = build({ host: [], resolve: (ref) => (ref as { id: number }).id });

    // 10000 min past at 30 s = 20000 samples per object; the 60000 cap fits three.
    target({ refs: [1, 2, 3, 4, 5].map((id) => ({ id })) }, { pastMin: 10000, futureMin: 0, stepSec: 30 });

    expect(ids()).toEqual([1, 2, 3]);
  });

  it('always tracks at least one object even when a single track exceeds the cap', () => {
    const { ids, target } = build({ host: [], resolve: (ref) => (ref as { id: number }).id });

    target({ refs: [{ id: 1 }, { id: 2 }] }, { pastMin: 100000, futureMin: 0, stepSec: 30 });

    expect(ids()).toEqual([1]);
  });
});
