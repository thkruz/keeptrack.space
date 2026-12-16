import { getAppThreads } from '@app/app/threads/app-threads';
import { KeepTrack } from '@app/keeptrack';
import { describe, expect, it } from 'vitest';

describe('app threads registry', () => {
  it('is the list KeepTrack boots and gates on', () => {
    expect(KeepTrack.getInstance().threads).toBe(getAppThreads());
  });

  it('returns the same list on every call', () => {
    expect(getAppThreads()).toBe(getAppThreads());
  });
});
