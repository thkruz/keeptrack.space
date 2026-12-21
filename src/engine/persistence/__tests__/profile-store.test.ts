import {
  ACTIVE_PROFILE_KEY,
  classifyStorageKey,
  GUEST_PROFILE,
  type ProfileChange,
  ProfileStore,
  profileAckKey,
  profileEntryKey,
  profileMetaKey,
} from '@app/engine/persistence/profile-store';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { describe, expect, it, vi } from 'vitest';

type Listener = (event: { key: string | null; newValue: string | null; oldValue: string | null; storageArea: unknown }) => void;

/** Fake localStorage. Writes notify the other members of the group only, as browsers do. */
class FakeStorage {
  readonly data = new Map<string, string>();
  quotaBytes = Number.POSITIVE_INFINITY;
  throwOnRead = false;
  private readonly peers_: FakeStorage[] = [];
  private readonly listeners_: Listener[] = [];

  /** Make a second view onto the same data, standing for another tab. */
  fork(): FakeStorage {
    const other = new FakeStorage();

    (other as { data: Map<string, string> }).data = this.data;
    other.peers_.push(this, ...this.peers_);
    for (const peer of [this, ...this.peers_]) {
      peer.peers_.push(other);
    }

    return other;
  }

  get length(): number {
    return this.data.size;
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    if (this.throwOnRead) {
      throw new Error('SecurityError');
    }

    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    let used = 0;

    for (const [k, v] of this.data) {
      if (k !== key) {
        used += k.length + v.length;
      }
    }
    if (used + key.length + value.length > this.quotaBytes) {
      const error = new Error('quota');

      error.name = 'QuotaExceededError';
      throw error;
    }
    const oldValue = this.data.get(key) ?? null;

    this.data.set(key, value);
    this.emit_(key, value, oldValue);
  }

  removeItem(key: string): void {
    const oldValue = this.data.get(key) ?? null;

    this.data.delete(key);
    this.emit_(key, null, oldValue);
  }

  addEventListener(type: string, listener: Listener): void {
    if (type === 'storage') {
      this.listeners_.push(listener);
    }
  }

  removeEventListener(type: string, listener: Listener): void {
    const index = this.listeners_.indexOf(listener);

    if (type === 'storage' && index >= 0) {
      this.listeners_.splice(index, 1);
    }
  }

  private emit_(key: string, newValue: string | null, oldValue: string | null): void {
    for (const peer of this.peers_) {
      for (const listener of [...peer.listeners_]) {
        listener({ key, newValue, oldValue, storageArea: peer });
      }
    }
  }
}

const WATCH = StorageKey.WATCHLIST_LIST;
const THEME = StorageKey.SETTINGS_THEME;
const DEVICE_KEY = StorageKey.SYNC_META;

const makeStore = (storage: FakeStorage, now = () => 1000) => new ProfileStore({ storage, events: storage, now });

describe('key naming', () => {
  it('builds entry, ack and meta keys under the account prefix', () => {
    expect(profileEntryKey('u1', WATCH)).toBe(`v2-keepTrack-acct:u1:${WATCH}`);
    expect(profileAckKey('u1', WATCH)).toBe(`v2-keepTrack-acct:u1:#ack:${WATCH}`);
    expect(profileMetaKey('u1')).toBe('v2-keepTrack-acct:u1:#profile');
  });

  it('classifies keys by what they are', () => {
    expect(classifyStorageKey(ACTIVE_PROFILE_KEY)).toEqual({ kind: 'pointer' });
    expect(classifyStorageKey(profileEntryKey('u1', WATCH))).toEqual({ kind: 'entry', profile: 'u1', storageKey: WATCH });
    expect(classifyStorageKey(profileAckKey('u1', WATCH))).toEqual({ kind: 'ack', profile: 'u1', storageKey: WATCH });
    expect(classifyStorageKey(profileMetaKey('u1'))).toEqual({ kind: 'meta', profile: 'u1' });
    expect(classifyStorageKey(WATCH)).toEqual({ kind: 'guest', storageKey: WATCH });
    expect(classifyStorageKey(StorageKey.SYNC_META)).toEqual({ kind: 'guest-stamps' });
    expect(classifyStorageKey(StorageKey.VERSION)).toBeNull();
    expect(classifyStorageKey('something-else')).toBeNull();
  });
});

describe('pointer and applied profile', () => {
  it('starts on the guest profile with no pointer', () => {
    const store = makeStore(new FakeStorage());

    expect(store.getPointer()).toBe(GUEST_PROFILE);
    expect(store.getAppliedProfile()).toBe(GUEST_PROFILE);
  });

  it('switches the pointer and the applied profile together', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1');
    expect(store.switchTo('u1')).toBe(true);
    expect(storage.data.get(ACTIVE_PROFILE_KEY)).toBe('u1');
    expect(store.getAppliedProfile()).toBe('u1');
    expect(store.switchTo(GUEST_PROFILE)).toBe(true);
    expect(storage.data.get(ACTIVE_PROFILE_KEY)).toBe('');
    expect(store.getAppliedProfile()).toBe(GUEST_PROFILE);
  });

  it('refuses to point at a profile that does not exist', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    expect(store.switchTo('ghost')).toBe(false);
    expect(store.getPointer()).toBe(GUEST_PROFILE);
  });

  it('refuses account ids that would break the key format', () => {
    const store = makeStore(new FakeStorage());

    expect(store.createProfile('a:b')).toBe(false);
    expect(store.createProfile('')).toBe(false);
    expect(store.createProfile('#x')).toBe(false);
  });

  it('boots from the stored pointer', () => {
    const storage = new FakeStorage();

    makeStore(storage).createProfile('u1');
    storage.data.set(ACTIVE_PROFILE_KEY, 'u1');
    expect(makeStore(storage).getAppliedProfile()).toBe('u1');
  });

  it('writes into the applied profile even when the pointer has moved (I2)', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1');
    store.switchTo('u1');
    storage.data.set(ACTIVE_PROFILE_KEY, '');
    expect(store.getPointer()).toBe('');
    store.writeValue(WATCH, '[1]');
    expect(storage.data.has(profileEntryKey('u1', WATCH))).toBe(true);
    expect(storage.data.has(WATCH)).toBe(false);
  });
});

describe('guest and account isolation', () => {
  it('keeps guest values out of an account profile and the reverse', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.writeValue(WATCH, '["guest"]');
    store.createProfile('u1');
    store.switchTo('u1');
    expect(store.readValue(WATCH)).toBeNull();
    store.writeValue(WATCH, '["acct"]');
    expect(store.readValue(WATCH)).toBe('["acct"]');
    expect(store.readValue(WATCH, GUEST_PROFILE)).toBe('["guest"]');
    store.switchTo(GUEST_PROFILE);
    expect(store.readValue(WATCH)).toBe('["guest"]');
    expect(store.readValue(WATCH, 'u1')).toBe('["acct"]');
  });

  it('keeps one account from seeing another', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1');
    store.createProfile('u2');
    store.switchTo('u1');
    store.writeValue(WATCH, '["one"]');
    expect(store.readValue(WATCH, 'u2')).toBeNull();
  });

  it('stores guest values under the flat key, unwrapped', () => {
    const storage = new FakeStorage();

    makeStore(storage).writeValue(THEME, 'dark');
    expect(storage.data.get(THEME)).toBe('dark');
  });

  it('leaves the guest namespace byte for byte unchanged by every account operation', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.writeValue(WATCH, '["guest"]');
    const guestKeys = (): string[] =>
      [...storage.data.entries()].filter(([k]) => !k.startsWith('v2-keepTrack-acct:') && k !== ACTIVE_PROFILE_KEY && k !== StorageKey.SYNC_META).map(([k, v]) => `${k}=${v}`);
    const before = guestKeys();

    store.createProfile('u1', { [WATCH]: { v: '["x"]', t: 5 } });
    store.switchTo('u1');
    store.writeValue(WATCH, '["y"]');
    store.writeValue(THEME, null);
    store.writeAck(WATCH, 99);
    store.switchTo(GUEST_PROFILE);
    store.compact('u1');
    store.removeProfile('u1');
    expect(guestKeys()).toEqual(before);
  });

  it('returns null reads for an unknown profile', () => {
    expect(makeStore(new FakeStorage()).readValue(WATCH, 'nobody')).toBeNull();
  });
});

describe('account profile creation', () => {
  it('creates an account profile empty', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.writeValue(WATCH, '["guest"]');
    expect(store.createProfile('u1')).toBe(true);
    expect(store.readValue(WATCH, 'u1')).toBeNull();
    expect(store.readMeta('u1')).toMatchObject({ v: 1, complete: true });
    expect([...storage.data.keys()].filter((k) => k.includes('acct:u1:'))).toEqual([profileMetaKey('u1')]);
  });

  it('creates a profile in one step from supplied entries, with acks', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [WATCH]: { v: '["a"]', t: 50, ack: 50 }, [THEME]: { v: 'dark', t: 60 } });
    expect(store.readEntry(WATCH, 'u1')).toEqual({ v: '["a"]', t: 50 });
    expect(store.readAck(WATCH, 'u1')).toBe(50);
    expect(store.isDirty(WATCH, 'u1')).toBe(false);
    expect(store.isDirty(THEME, 'u1')).toBe(true);
  });

  it('writes the profile meta last, so a crash leaves no profile', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);
    const order: string[] = [];
    const original = storage.setItem.bind(storage);

    storage.setItem = (k: string, v: string) => {
      order.push(k);
      original(k, v);
    };
    store.createProfile('u1', { [WATCH]: { v: 'a', t: 1 }, [THEME]: { v: 'b', t: 1 } });
    expect(order[order.length - 1]).toBe(profileMetaKey('u1'));
  });

  it('ignores entries for device-scoped keys', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [DEVICE_KEY]: { v: 'x', t: 1 } });
    expect(store.readEntry(DEVICE_KEY, 'u1')).toBeNull();
  });
});

describe('stamps, acknowledgements and the dirty rule', () => {
  it('stamps with the clock and never lets a key go backwards', () => {
    let clock = 1000;
    const store = new ProfileStore({ storage: new FakeStorage(), now: () => clock });

    store.createProfile('u1');
    store.switchTo('u1');
    store.writeValue(WATCH, 'a');
    expect(store.readEntry(WATCH)?.t).toBe(1000);
    store.writeValue(WATCH, 'b');
    expect(store.readEntry(WATCH)?.t).toBe(1001);
    clock = 900;
    store.writeValue(WATCH, 'c');
    expect(store.readEntry(WATCH)?.t).toBe(1002);
    clock = 5000;
    store.writeValue(WATCH, 'd');
    expect(store.readEntry(WATCH)?.t).toBe(5000);
  });

  it('stamps guest writes in the guest stamp map', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.writeValue(WATCH, 'a');
    expect(JSON.parse(storage.data.get(StorageKey.SYNC_META) as string)).toEqual({ [WATCH]: 1000 });
    expect(store.readEntry(WATCH)).toEqual({ v: 'a', t: 1000 });
  });

  it('calls an entry dirty only while its stamp is above the acknowledgement', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1');
    store.switchTo('u1');
    store.writeValue(WATCH, 'a');
    expect(store.isDirty(WATCH)).toBe(true);
    expect(store.listDirtyKeys()).toEqual([WATCH]);
    store.writeAck(WATCH, 1000);
    expect(store.isDirty(WATCH)).toBe(false);
    expect(store.listDirtyKeys()).toEqual([]);
    store.writeValue(WATCH, 'b');
    expect(store.isDirty(WATCH)).toBe(true);
  });

  it('never lowers an acknowledgement, so a late upload cannot hide a newer one', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1');
    store.writeAck(WATCH, 500, 'u1');
    store.writeAck(WATCH, 100, 'u1');
    expect(store.readAck(WATCH, 'u1')).toBe(500);
  });

  it('keeps an edit made after the acknowledged stamp dirty when the ack lands late', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1');
    store.switchTo('u1');
    store.writeValue(WATCH, 'a');
    store.writeValue(WATCH, 'b');
    store.writeAck(WATCH, 1000);
    expect(store.isDirty(WATCH)).toBe(true);
  });

  it('never calls a seed (t = 0) dirty', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [THEME]: { v: 'dark', t: 0 } });
    expect(store.isDirty(THEME, 'u1')).toBe(false);
  });

  it('keeps dirty entries across a new store instance (reload)', () => {
    const storage = new FakeStorage();
    const first = makeStore(storage);

    first.createProfile('u1');
    first.switchTo('u1');
    first.writeValue(WATCH, 'a');
    expect(makeStore(storage).listDirtyKeys('u1')).toEqual([WATCH]);
  });

  it('records a base for a collection key when a clean entry becomes dirty, and clears it on ack', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [WATCH]: { v: '["a"]', t: 10, ack: 10 } });
    store.switchTo('u1');
    store.writeValue(WATCH, '["a","b"]');
    expect(store.readEntry(WATCH)?.b).toBe('["a"]');
    store.writeValue(WATCH, '["a","b","c"]');
    expect(store.readEntry(WATCH)?.b).toBe('["a"]');
    store.writeAck(WATCH, store.readEntry(WATCH)?.t as number);
    expect(store.readEntry(WATCH)?.b).toBeUndefined();
  });

  it('records no base for a scalar key', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [THEME]: { v: 'light', t: 10, ack: 10 } });
    store.switchTo('u1');
    store.writeValue(THEME, 'dark');
    expect(store.readEntry(THEME)?.b).toBeUndefined();
  });

  it('stores a removal as a tombstone that is dirty and reads as null', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [THEME]: { v: 'light', t: 10, ack: 10 } });
    store.switchTo('u1');
    store.writeValue(THEME, null);
    expect(store.readEntry(THEME)).toMatchObject({ v: null });
    expect(store.readValue(THEME)).toBeNull();
    expect(store.isDirty(THEME)).toBe(true);
  });

  it('removes a guest value and its stamp on null', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.writeValue(WATCH, 'a');
    store.writeValue(WATCH, null);
    expect(storage.data.has(WATCH)).toBe(false);
    expect(JSON.parse(storage.data.get(StorageKey.SYNC_META) as string)).toEqual({});
  });

  it('has no acknowledgements for the guest profile', () => {
    const store = makeStore(new FakeStorage());

    store.writeValue(WATCH, 'a');
    expect(store.writeAck(WATCH, 5, GUEST_PROFILE)).toBe(false);
    expect(store.isDirty(WATCH, GUEST_PROFILE)).toBe(false);
  });
});

describe('device-scoped keys', () => {
  it('stays shared and unwrapped across every profile and switch', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.writeValue(StorageKey.VERSION, '14.0.0');
    store.createProfile('u1');
    store.switchTo('u1');
    expect(store.readValue(StorageKey.VERSION)).toBe('14.0.0');
    store.writeValue(StorageKey.VERSION, '14.0.1');
    store.switchTo(GUEST_PROFILE);
    expect(store.readValue(StorageKey.VERSION)).toBe('14.0.1');
    expect(storage.data.get(StorageKey.VERSION)).toBe('14.0.1');
    expect([...storage.data.keys()].some((k) => k.includes(`acct:u1:${StorageKey.VERSION}`))).toBe(false);
  });

  it('is not touched by compaction or by removing a profile', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.writeValue(StorageKey.VERSION, '14.0.0');
    store.createProfile('u1');
    store.compact('u1');
    store.removeProfile('u1');
    expect(storage.data.get(StorageKey.VERSION)).toBe('14.0.0');
  });
});

describe('listing, compaction and removal', () => {
  it('lists account profiles with their counts, never the guest', () => {
    const store = makeStore(new FakeStorage());

    store.writeValue(WATCH, 'g');
    store.createProfile('u1', { [WATCH]: { v: 'a', t: 5 }, [THEME]: { v: 'x', t: 5, ack: 5 } });
    store.createProfile('u2');
    const list = store.listProfiles().sort((a, b) => a.id.localeCompare(b.id));

    expect(list).toEqual([
      { id: 'u1', complete: true, entryCount: 2, dirtyCount: 1 },
      { id: 'u2', complete: true, entryCount: 0, dirtyCount: 0 },
    ]);
  });

  it('removes a profile with every key it owns', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1', { [WATCH]: { v: 'a', t: 5, ack: 5 } });
    store.createProfile('u10', { [WATCH]: { v: 'b', t: 5 } });
    expect(store.removeProfile('u1')).toBe(true);
    expect([...storage.data.keys()].filter((k) => k.startsWith('v2-keepTrack-acct:u1:'))).toEqual([]);
    expect(store.readValue(WATCH, 'u10')).toBe('b');
  });

  it('refuses to remove the profile the pointer names, or the guest', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1');
    store.switchTo('u1');
    expect(store.removeProfile('u1')).toBe(false);
    expect(store.removeProfile(GUEST_PROFILE)).toBe(false);
    expect(store.listProfiles().map((p) => p.id)).toEqual(['u1']);
  });

  it('compacts to the unsent edits: acked entries and their acks go, the profile becomes incomplete', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1', { [WATCH]: { v: 'a', t: 5, ack: 5 }, [THEME]: { v: 'x', t: 9, ack: 5 } });
    expect(store.compact('u1')).toEqual({ removed: 1, skipped: false });
    expect(store.readEntry(WATCH, 'u1')).toBeNull();
    expect(storage.data.has(profileAckKey('u1', WATCH))).toBe(false);
    expect(store.listDirtyKeys('u1')).toEqual([THEME]);
    expect(store.readMeta('u1')?.complete).toBe(false);
  });

  it('deletes the profile meta when compaction leaves nothing', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1', { [WATCH]: { v: 'a', t: 5, ack: 5 } });
    store.compact('u1');
    expect(store.listProfiles()).toEqual([]);
    expect([...storage.data.keys()].filter((k) => k.includes('acct:u1:'))).toEqual([]);
  });

  it('leaves the pointer profile alone', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [WATCH]: { v: 'a', t: 5, ack: 5 } });
    store.switchTo('u1');
    expect(store.compact('u1')).toEqual({ removed: 0, skipped: true });
    expect(store.readValue(WATCH, 'u1')).toBe('a');
  });

  it('keeps an entry whose upload completed late and was acked by then (U-ack-3)', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1');
    store.switchTo('u1');
    store.writeValue(WATCH, 'a');
    store.switchTo(GUEST_PROFILE);
    store.writeAck(WATCH, 1000, 'u1');
    store.compact('u1');
    expect(store.listProfiles()).toEqual([]);
  });

  it('keeps the entry of a push that never completes (residual profile)', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1');
    store.switchTo('u1');
    store.writeValue(WATCH, 'a');
    store.switchTo(GUEST_PROFILE);
    store.compact('u1');
    expect(store.listDirtyKeys('u1')).toEqual([WATCH]);
  });

  it('prunes entries equal to supplied defaults and clears the prune flag', () => {
    const store = makeStore(new FakeStorage());

    store.createProfile('u1', { [THEME]: { v: 'dark', t: 5 }, [WATCH]: { v: '["a"]', t: 5 } }, { pruneDefaults: true });
    expect(store.readMeta('u1')?.pruneDefaults).toBe(true);
    expect(store.pruneDefaultEntries('u1', { [THEME]: 'dark', [WATCH]: '[]' })).toBe(1);
    expect(store.readEntry(THEME, 'u1')).toBeNull();
    expect(store.readEntry(WATCH, 'u1')).not.toBeNull();
    expect(store.readMeta('u1')?.pruneDefaults).toBeUndefined();
  });
});

describe('storage failures', () => {
  it('reports a quota error on an account write and keeps the earlier value', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1');
    store.switchTo('u1');
    expect(store.writeValue(WATCH, 'a').ok).toBe(true);
    storage.quotaBytes = 10;
    const result = store.writeValue(WATCH, 'a-much-longer-value');

    expect(result).toMatchObject({ ok: false, reason: 'quota' });
    expect(store.readValue(WATCH)).toBe('a');
  });

  it('reports a quota error on a guest write without throwing', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    storage.quotaBytes = 3;
    expect(store.writeValue(WATCH, 'aaaaaaaaaaaaaaaaaa')).toMatchObject({ ok: false, reason: 'quota' });
    expect(storage.data.has(WATCH)).toBe(false);
  });

  it('reports a quota error on a device write', () => {
    const storage = new FakeStorage();

    storage.quotaBytes = 3;
    expect(makeStore(storage).writeValue(StorageKey.VERSION, '14.0.0')).toMatchObject({ ok: false, reason: 'quota' });
  });

  it('reports other write errors as failed', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    storage.setItem = () => {
      throw new Error('denied');
    };
    expect(store.writeValue(WATCH, 'a')).toMatchObject({ ok: false, reason: 'error' });
  });

  it('fails createProfile quietly when the quota is exhausted, leaving no profile', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    storage.quotaBytes = 60;
    expect(store.createProfile('u1', { [WATCH]: { v: 'x'.repeat(200), t: 5 } })).toBe(false);
    expect(store.listProfiles()).toEqual([]);
  });

  it('starts on the guest profile when storage cannot be read', () => {
    const storage = new FakeStorage();

    storage.throwOnRead = true;
    const store = makeStore(storage);

    expect(store.getAppliedProfile()).toBe(GUEST_PROFILE);
    expect(store.readValue(WATCH)).toBeNull();
    expect(store.listProfiles()).toEqual([]);
  });
});

describe('corrupted data', () => {
  it('falls back to the guest profile for a pointer naming a profile that is not there', () => {
    const storage = new FakeStorage();

    storage.data.set(ACTIVE_PROFILE_KEY, 'u1');
    expect(makeStore(storage).getAppliedProfile()).toBe(GUEST_PROFILE);
  });

  it('falls back to the guest profile for a malformed pointer', () => {
    for (const bad of ['a:b', '#x', '{"x":1}', ' ', 'x'.repeat(300)]) {
      const storage = new FakeStorage();

      storage.data.set(ACTIVE_PROFILE_KEY, bad);
      expect(makeStore(storage).getAppliedProfile()).toBe(GUEST_PROFILE);
    }
  });

  it('treats corrupt entry JSON as absent and reports it', () => {
    const storage = new FakeStorage();
    const onCorrupt = vi.fn();
    const store = new ProfileStore({ storage, onCorrupt });

    store.createProfile('u1');
    storage.data.set(profileEntryKey('u1', WATCH), '{not json');
    expect(store.readEntry(WATCH, 'u1')).toBeNull();
    expect(store.readValue(WATCH, 'u1')).toBeNull();
    expect(onCorrupt).toHaveBeenCalledWith(profileEntryKey('u1', WATCH));
  });

  it('treats an entry of the wrong shape as absent', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1');
    for (const bad of ['[]', '{"v":5,"t":1}', '{"v":"a"}', '{"v":"a","t":"x"}', '{"v":"a","t":-1}', 'null', '"s"']) {
      storage.data.set(profileEntryKey('u1', WATCH), bad);
      expect(store.readEntry(WATCH, 'u1')).toBeNull();
    }
  });

  it('treats a corrupt ack as 0 and a corrupt profile meta as absent', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1');
    storage.data.set(profileAckKey('u1', WATCH), 'abc');
    expect(store.readAck(WATCH, 'u1')).toBe(0);
    storage.data.set(profileMetaKey('u1'), '{oops');
    expect(store.readMeta('u1')).toBeNull();
  });

  it('keeps the account of the pointer when its meta is unreadable, and marks the profile incomplete so the next attach pulls', () => {
    const storage = new FakeStorage();
    const first = makeStore(storage);

    first.createProfile('u1', { [WATCH]: { v: 'mine', t: 5 } });
    first.switchTo('u1');
    storage.data.set(profileMetaKey('u1'), '{oops');

    const second = makeStore(storage);

    expect(second.getAppliedProfile()).toBe('u1');
    expect(second.readValue(WATCH)).toBe('mine');
    expect(second.readMeta('u1')?.complete).toBe(false);
  });

  it('survives corrupt guest stamps', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    storage.data.set(StorageKey.SYNC_META, '{oops');
    storage.data.set(WATCH, 'a');
    expect(store.readEntry(WATCH)).toEqual({ v: 'a', t: 0 });
    expect(store.writeValue(WATCH, 'b').ok).toBe(true);
  });

  it('skips corrupt entries when listing and compacting', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    store.createProfile('u1', { [THEME]: { v: 'x', t: 9 } });
    storage.data.set(profileEntryKey('u1', WATCH), '{bad');
    expect(store.listProfiles()).toEqual([{ id: 'u1', complete: true, entryCount: 1, dirtyCount: 1 }]);
    expect(() => store.compact('u1')).not.toThrow();
  });
});

describe('two tabs over the same storage', () => {
  const twoTabs = () => {
    const storage = new FakeStorage();
    const tabA = makeStore(storage);
    const tabB = makeStore(storage.fork());

    return { storage, tabA, tabB };
  };

  it('delivers a pointer change to the other tab, which adopts it', () => {
    const { tabA, tabB } = twoTabs();
    const changes: ProfileChange[] = [];

    tabA.createProfile('u1');
    tabB.onChange((c) => changes.push(c));
    tabA.switchTo('u1');
    expect(tabB.getAppliedProfile()).toBe('u1');
    expect(changes).toEqual([{ kind: 'pointer', profile: 'u1', previous: GUEST_PROFILE }]);
  });

  it('does not deliver a tab its own writes', () => {
    const { tabA } = twoTabs();
    const changes: ProfileChange[] = [];

    tabA.onChange((c) => changes.push(c));
    tabA.createProfile('u1');
    tabA.switchTo('u1');
    tabA.writeValue(WATCH, 'a');
    expect(changes).toEqual([]);
  });

  it('shows an entry written in one tab to the other, flagged for the applied profile', () => {
    const { tabA, tabB } = twoTabs();
    const changes: ProfileChange[] = [];

    tabA.createProfile('u1');
    tabA.switchTo('u1');
    tabB.onChange((c) => changes.push(c));
    tabA.writeValue(WATCH, '["x"]');
    expect(tabB.readValue(WATCH)).toBe('["x"]');
    expect(changes).toContainEqual({ kind: 'entry', profile: 'u1', storageKey: WATCH, forApplied: true });
  });

  it('flags an entry of another profile as not for the applied one', () => {
    const { tabA, tabB } = twoTabs();
    const changes: ProfileChange[] = [];

    tabB.onChange((c) => changes.push(c));
    tabA.createProfile('u2', { [THEME]: { v: 'dark', t: 5 } });
    expect(changes).toContainEqual({ kind: 'entry', profile: 'u2', storageKey: THEME, forApplied: false });
    expect(tabB.getAppliedProfile()).toBe(GUEST_PROFILE);
  });

  it('reports guest writes and guest stamps from the other tab', () => {
    const { tabA, tabB } = twoTabs();
    const changes: ProfileChange[] = [];

    tabB.onChange((c) => changes.push(c));
    tabA.writeValue(THEME, 'dark');
    expect(changes).toContainEqual({ kind: 'guest', storageKey: THEME, forApplied: true });
    expect(tabB.readValue(THEME)).toBe('dark');
  });

  it('reports acks and meta from the other tab', () => {
    const { tabA, tabB } = twoTabs();
    const changes: ProfileChange[] = [];

    tabB.onChange((c) => changes.push(c));
    tabA.createProfile('u1');
    tabA.writeAck(WATCH, 5, 'u1');
    expect(changes).toContainEqual({ kind: 'meta', profile: 'u1', forApplied: false });
    expect(changes).toContainEqual({ kind: 'ack', profile: 'u1', storageKey: WATCH, forApplied: false });
    expect(tabB.readAck(WATCH, 'u1')).toBe(5);
  });

  it('keeps a tab that has not seen the sign-out writing into the old account, not the guest (F-5 leak)', () => {
    const { storage, tabA, tabB } = twoTabs();

    tabA.createProfile('u1');
    tabA.switchTo('u1');
    // tab B applied u1, tab A signs out; B writes before its event is delivered.
    const detached = new ProfileStore({ storage: storage.fork(), now: () => 1000 });

    expect(detached.getAppliedProfile()).toBe('u1');
    tabA.switchTo(GUEST_PROFILE);
    detached.writeValue(WATCH, '["late"]');
    expect(storage.data.has(WATCH)).toBe(false);
    expect(tabA.readValue(WATCH, 'u1')).toBe('["late"]');
    expect(tabB.getAppliedProfile()).toBe(GUEST_PROFILE);
  });

  it('stops delivering after dispose or unsubscribe', () => {
    const { tabA, tabB } = twoTabs();
    const listener = vi.fn();
    const off = tabB.onChange(listener);

    off();
    tabA.createProfile('u1');
    tabA.switchTo('u1');
    expect(listener).not.toHaveBeenCalled();
    expect(tabB.getAppliedProfile()).toBe('u1');
    tabB.dispose();
    tabA.switchTo(GUEST_PROFILE);
    expect(tabB.getAppliedProfile()).toBe('u1');
  });

  it('adopts a guest fallback when the other tab moves the pointer to a missing profile', () => {
    const { storage, tabB } = twoTabs();
    const other = storage.fork();

    other.setItem(ACTIVE_PROFILE_KEY, 'ghost');
    expect(tabB.getAppliedProfile()).toBe(GUEST_PROFILE);
  });

  it('survives a throwing listener', () => {
    const { tabA, tabB } = twoTabs();
    const good = vi.fn();

    tabB.onChange(() => {
      throw new Error('boom');
    });
    tabB.onChange(good);
    tabA.createProfile('u1');
    expect(good).toHaveBeenCalled();
  });
});

describe('v13 migration', () => {
  const ANON = `${StorageKey.FIND_SAT_PRO_SAVED_SEARCHES}-anonymous`;
  const SEARCHES = StorageKey.FIND_SAT_PRO_SAVED_SEARCHES;

  it('M1 signed out: keeps the flat keys as the guest, moves the anonymous searches in, writes the pointer', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    storage.data.set(WATCH, '["g"]');
    storage.data.set(SEARCHES, '["old account list"]');
    storage.data.set(ANON, '["anon"]');
    storage.data.set('v2-keepTrack-syncAccountIds', '["u9"]');
    expect(store.migrateFromV13({ sessionUserId: null })).toBe(true);
    expect(storage.data.get(ACTIVE_PROFILE_KEY)).toBe('');
    expect(storage.data.get(WATCH)).toBe('["g"]');
    expect(storage.data.get(SEARCHES)).toBe('["anon"]');
    expect(storage.data.has(ANON)).toBe(false);
    expect(storage.data.has('v2-keepTrack-syncAccountIds')).toBe(false);
    expect(store.listProfiles()).toEqual([]);
  });

  it('M1 keeps the flat searches when there are no anonymous ones', () => {
    const storage = new FakeStorage();

    storage.data.set(SEARCHES, '["flat"]');
    makeStore(storage).migrateFromV13({ sessionUserId: null });
    expect(storage.data.get(SEARCHES)).toBe('["flat"]');
  });

  it('a tab that finishes a move another tab already finished and pruned does not ask for the prune again', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    // What a lagging tab reads after the first tab moved the data and ran the default prune, before the marker went
    storage.data.set('v2-keepTrack-migratingAccount', 'u1');
    storage.data.set(profileMetaKey('u1'), JSON.stringify({ v: 1, complete: true, createdAt: 1, lastPullAt: 0 }));
    storage.data.set(profileEntryKey('u1', THEME), JSON.stringify({ v: 'dark', t: 5 }));
    expect(store.migrateFromV13({ sessionUserId: 'u1' })).toBe(true);
    expect(store.readMeta('u1')?.pruneDefaults).toBeUndefined();
  });

  it('M2 signed in: copies account keys into a complete profile with their stamps, empties the guest, points at the user', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    storage.data.set(WATCH, '["w"]');
    storage.data.set(THEME, 'dark');
    storage.data.set(StorageKey.VERSION, '13.17.0');
    storage.data.set(StorageKey.SYNC_META, JSON.stringify({ [WATCH]: 777 }));
    storage.data.set(ANON, '["anon"]');
    expect(store.migrateFromV13({ sessionUserId: 'u1' })).toBe(true);
    expect(store.readEntry(WATCH, 'u1')).toEqual({ v: '["w"]', t: 777 });
    expect(store.readEntry(THEME, 'u1')).toEqual({ v: 'dark', t: 1 });
    expect(store.readAck(WATCH, 'u1')).toBe(0);
    expect(store.isDirty(WATCH, 'u1')).toBe(true);
    expect(store.readMeta('u1')).toMatchObject({ complete: true, pruneDefaults: true });
    expect(storage.data.has(WATCH)).toBe(false);
    expect(storage.data.has(THEME)).toBe(false);
    expect(storage.data.has(StorageKey.SYNC_META)).toBe(false);
    expect(storage.data.get(StorageKey.VERSION)).toBe('13.17.0');
    expect(storage.data.get(SEARCHES)).toBe('["anon"]');
    expect(storage.data.has(ANON)).toBe(false);
    expect(storage.data.get(ACTIVE_PROFILE_KEY)).toBe('u1');
    expect(store.getAppliedProfile()).toBe('u1');
    expect(store.readValue(WATCH, GUEST_PROFILE)).toBeNull();
  });

  it('a search saved under the anonymous key after the move (a v13 tab still open) joins the guest list and is not lost', () => {
    const storage = new FakeStorage();

    storage.data.set(ACTIVE_PROFILE_KEY, 'u1');
    storage.data.set(SEARCHES, '[{"name":"kept"}]');
    storage.data.set(ANON, '[{"name":"late"}]');
    makeStore(storage).migrateFromV13({ sessionUserId: 'u1' });

    expect(JSON.parse(storage.data.get(SEARCHES) ?? '[]')).toEqual([{ name: 'kept' }, { name: 'late' }]);
    expect(storage.data.has(ANON)).toBe(false);
  });

  it('a move cut off by a failed remove leaves no complete profile to adopt, keeps the anonymous searches, and finishes on the rerun', () => {
    const storage = new FakeStorage();

    storage.data.set(StorageKey.LAST_MAP, 'blue');
    storage.data.set(THEME, 'dark');
    storage.data.set(ANON, '[{"name":"guest"}]');
    const del = storage.removeItem.bind(storage);

    storage.removeItem = (k) => {
      if (k === StorageKey.LAST_MAP) {
        throw new Error('locked');
      }
      del(k);
    };
    const store = makeStore(storage);

    expect(store.migrateFromV13({ sessionUserId: 'u1' })).toBe(false);
    expect(store.readMeta('u1')?.complete).toBe(false);
    expect(store.pendingMigrationOwner()).toBe('u1');
    expect(storage.data.get(ANON)).toBe('[{"name":"guest"}]');
    storage.removeItem = del;
    expect(makeStore(storage).migrateFromV13({ sessionUserId: 'u1' })).toBe(true);
    expect(storage.data.get(SEARCHES)).toBe('[{"name":"guest"}]');
    expect(store.readValue(THEME, 'u1')).toBe('dark');
  });

  it('two tabs opened at once: whichever storage step the second tab runs between, the move ends with the same data', () => {
    const seed = () => {
      const storage = new FakeStorage();

      storage.data.set(THEME, 'dark');
      storage.data.set(SEARCHES, '[{"name":"acct"}]');
      storage.data.set(ANON, '[{"name":"guest"}]');

      return storage;
    };
    // Count the first tab's storage steps (reads and writes) when it runs alone
    const alone = seed();
    let steps = 0;
    const countGet = alone.getItem.bind(alone);
    const countSet = alone.setItem.bind(alone);

    alone.getItem = (k) => {
      steps++;

      return countGet(k);
    };
    alone.setItem = (k, v) => {
      steps++;
      countSet(k, v);
    };
    makeStore(alone).migrateFromV13({ sessionUserId: 'u1' });
    expect(steps).toBeGreaterThan(10);

    for (let at = 1; at <= steps; at++) {
      const first = seed();
      const second = first.fork();
      let n = 0;
      const hook = () => {
        if (++n === at) {
          // The other tab runs its whole boot between two of this tab's storage steps (the check-then-set race included)
          makeStore(second).migrateFromV13({ sessionUserId: 'u1' });
        }
      };
      const get = first.getItem.bind(first);
      const set = first.setItem.bind(first);

      first.getItem = (k) => {
        hook();

        return get(k);
      };
      first.setItem = (k, v) => {
        hook();
        set(k, v);
      };
      makeStore(first).migrateFromV13({ sessionUserId: 'u1' });
      // Whatever either tab skipped, the next boot finishes
      makeStore(second).migrateFromV13({ sessionUserId: 'u1' });
      const after = makeStore(second);

      expect([at, after.readValue(THEME, 'u1')]).toEqual([at, 'dark']);
      expect([at, after.readValue(SEARCHES, 'u1')]).toEqual([at, '[{"name":"acct"}]']);
      expect([at, first.data.get(SEARCHES)]).toEqual([at, '[{"name":"guest"}]']);
      expect([at, first.data.has(THEME), first.data.has(ANON)]).toEqual([at, false, false]);
      expect([at, after.isMigrationUnfinished(), first.data.has('v2-keepTrack-migrationLease')]).toEqual([at, false, false]);
    }
  });

  it('a lease left by a tab that closed mid-move expires, and the next boot finishes the move', () => {
    const storage = new FakeStorage();

    storage.data.set(THEME, 'dark');
    storage.data.set('v2-keepTrack-migrationLease', 'gone|900');

    expect(makeStore(storage).migrateFromV13({ sessionUserId: 'u1' })).toBe(true);
    expect(makeStore(storage).readValue(THEME, 'u1')).toBe('dark');
  });

  it('does nothing when a pointer already exists', () => {
    const storage = new FakeStorage();
    const store = makeStore(storage);

    storage.data.set(ACTIVE_PROFILE_KEY, '');
    storage.data.set(WATCH, '["w"]');
    expect(store.migrateFromV13({ sessionUserId: 'u1' })).toBe(false);
    expect(storage.data.get(WATCH)).toBe('["w"]');
  });

  it('M2 converges when it crashes after each write and is rerun', () => {
    const build = () => {
      const storage = new FakeStorage();

      storage.data.set(WATCH, '["w"]');
      storage.data.set(THEME, 'dark');
      storage.data.set(SEARCHES, '["account searches"]');
      storage.data.set(ANON, '["anon"]');
      storage.data.set(StorageKey.SYNC_META, JSON.stringify({ [WATCH]: 777 }));

      return storage;
    };
    const reference = build();

    makeStore(reference).migrateFromV13({ sessionUserId: 'u1' });
    const expected = JSON.stringify([...reference.data.entries()].sort());
    let writes = 0;

    {
      const counter = build();
      const store = makeStore(counter);
      const set = counter.setItem.bind(counter);
      const del = counter.removeItem.bind(counter);

      counter.setItem = (k, v) => {
        writes++;
        set(k, v);
      };
      counter.removeItem = (k) => {
        writes++;
        del(k);
      };
      store.migrateFromV13({ sessionUserId: 'u1' });
    }
    expect(writes).toBeGreaterThan(5);

    for (let crashAt = 1; crashAt <= writes; crashAt++) {
      const storage = build();
      let count = 0;
      const set = storage.setItem.bind(storage);
      const del = storage.removeItem.bind(storage);

      storage.setItem = (k, v) => {
        if (++count > crashAt) {
          throw new Error('crash');
        }
        set(k, v);
      };
      storage.removeItem = (k) => {
        if (++count > crashAt) {
          throw new Error('crash');
        }
        del(k);
      };
      try {
        makeStore(storage).migrateFromV13({ sessionUserId: 'u1' });
      } catch {
        // The module is meant to swallow storage errors; either way the rerun must converge.
      }
      storage.setItem = set;
      storage.removeItem = del;
      // A crash leaves its lease behind; the rerun is a later boot, after the lease has expired
      storage.data.delete('v2-keepTrack-migrationLease');
      makeStore(storage).migrateFromV13({ sessionUserId: 'u1' });
      expect([...storage.data.entries()].sort(), `crash after write ${crashAt}`).toEqual(JSON.parse(expected));
    }
  });

  it("M2 cut off after any write, then rebooted as a guest or as another user: the data stays the first account's", () => {
    const build = () => {
      const storage = new FakeStorage();

      storage.data.set(WATCH, '["w"]');
      storage.data.set(THEME, 'dark');
      storage.data.set(SEARCHES, '["account searches"]');
      storage.data.set(ANON, '["anon"]');
      storage.data.set(StorageKey.SYNC_META, JSON.stringify({ [WATCH]: 777 }));

      return storage;
    };
    const reference = build();

    makeStore(reference).migrateFromV13({ sessionUserId: 'u1' });
    const owned = [WATCH, THEME, SEARCHES].map((key) => [key, reference.data.get(profileEntryKey('u1', key))] as const);

    for (const rebootAs of [null, 'u2']) {
      for (let crashAt = 1; crashAt <= 12; crashAt++) {
        const storage = build();
        let count = 0;
        const set = storage.setItem.bind(storage);
        const del = storage.removeItem.bind(storage);

        storage.setItem = (k, v) => {
          if (++count > crashAt) {
            throw new Error('crash');
          }
          set(k, v);
        };
        storage.removeItem = (k) => {
          if (++count > crashAt) {
            throw new Error('crash');
          }
          del(k);
        };
        try {
          makeStore(storage).migrateFromV13({ sessionUserId: 'u1' });
        } catch {
          // Either way the reboot must keep the owner
        }
        storage.setItem = set;
        storage.removeItem = del;
        storage.data.delete('v2-keepTrack-migrationLease');
        makeStore(storage).migrateFromV13({ sessionUserId: rebootAs });
        const label = `crash after write ${crashAt}, reboot as ${rebootAs ?? 'guest'}`;

        for (const [key, entry] of owned) {
          expect(storage.data.get(profileEntryKey('u1', key)), label).toBe(entry);
        }
        expect(storage.data.has(WATCH), label).toBe(false);
        expect(storage.data.has(THEME), label).toBe(false);
        expect(storage.data.get(SEARCHES), label).toBe('["anon"]');
        expect(
          [...storage.data.keys()].filter((key) => key.includes(':u2:')),
          label
        ).toEqual([]);
      }
    }
  });

  it('M1 converges when it crashes after each write and is rerun', () => {
    const build = () => {
      const storage = new FakeStorage();

      storage.data.set(SEARCHES, '["account searches"]');
      storage.data.set(ANON, '["anon"]');
      storage.data.set(WATCH, 'w');

      return storage;
    };
    const reference = build();

    makeStore(reference).migrateFromV13({ sessionUserId: null });
    const expected = JSON.stringify([...reference.data.entries()].sort());

    for (let crashAt = 1; crashAt <= 3; crashAt++) {
      const storage = build();
      let count = 0;
      const set = storage.setItem.bind(storage);
      const del = storage.removeItem.bind(storage);

      storage.setItem = (k, v) => {
        if (++count > crashAt) {
          throw new Error('crash');
        }
        set(k, v);
      };
      storage.removeItem = (k) => {
        if (++count > crashAt) {
          throw new Error('crash');
        }
        del(k);
      };
      makeStore(storage).migrateFromV13({ sessionUserId: null });
      storage.setItem = set;
      storage.removeItem = del;
      storage.data.delete('v2-keepTrack-migrationLease');
      makeStore(storage).migrateFromV13({ sessionUserId: null });
      expect([...storage.data.entries()].sort(), `crash after write ${crashAt}`).toEqual(JSON.parse(expected));
    }
  });

  describe('near the storage quota', () => {
    const build = (): FakeStorage => {
      const storage = new FakeStorage();

      storage.data.set(WATCH, `["${'w'.repeat(400)}"]`);
      storage.data.set(THEME, 'dark');
      storage.data.set(SEARCHES, '["account searches"]');
      storage.data.set(ANON, '["anon"]');
      storage.data.set(StorageKey.SYNC_META, JSON.stringify({ [WATCH]: 777 }));

      return storage;
    };
    const originals = { [WATCH]: `["${'w'.repeat(400)}"]`, [THEME]: 'dark' };
    const accountKeysIn = (storage: FakeStorage): string[] => [...storage.data.keys()].filter((k) => k.startsWith('v2-keepTrack-acct:'));

    it("a quota error at any write loses no value, keeps the data the account's, and a rerun finishes the move", () => {
      let writes = 0;

      {
        const counter = build();
        const set = counter.setItem.bind(counter);

        counter.setItem = (k, v) => {
          writes++;
          set(k, v);
        };
        makeStore(counter).migrateFromV13({ sessionUserId: 'u1' });
      }
      for (let failAt = 1; failAt <= writes; failAt++) {
        const storage = build();
        const set = storage.setItem.bind(storage);
        let count = 0;

        storage.setItem = (k, v) => {
          if (++count === failAt) {
            const error = new Error('quota');

            error.name = 'QuotaExceededError';
            throw error;
          }
          set(k, v);
        };
        const store = makeStore(storage);

        store.migrateFromV13({ sessionUserId: 'u1' });
        storage.setItem = set;
        const label = `quota error at write ${failAt}`;
        const pointer = storage.data.get(ACTIVE_PROFILE_KEY);

        // Either finished, or paused with the marker naming the account (a failed marker write leaves the v13 data untouched)
        expect(pointer === 'u1' || pointer === undefined, label).toBe(true);
        expect(pointer === 'u1' || store.pendingMigrationOwner() === 'u1' || storage.data.get(WATCH) === originals[WATCH], label).toBe(true);
        for (const [key, value] of Object.entries(originals)) {
          expect(store.readValue(key as StorageKey, 'u1') ?? storage.data.get(key), `${label}: ${key}`).toBe(value);
        }
        makeStore(storage).migrateFromV13({ sessionUserId: 'u1' });
        const after = makeStore(storage);

        expect(storage.data.get(ACTIVE_PROFILE_KEY), label).toBe('u1');
        for (const [key, value] of Object.entries(originals)) {
          expect(after.readValue(key as StorageKey, 'u1'), `${label}: ${key}`).toBe(value);
          expect(storage.data.has(key), `${label}: flat ${key}`).toBe(false);
        }
        expect(after.readValue(SEARCHES, GUEST_PROFILE), label).toBe('["anon"]');
      }
    });

    it('with room for one value at a time, the move frees each flat copy first and finishes into the account', () => {
      const storage = build();
      const size = [...storage.data.entries()].reduce((sum, [k, v]) => sum + k.length + v.length, 0);

      // room for one value at a time plus the move's lease
      storage.quotaBytes = size + 340;
      const store = makeStore(storage);

      expect(store.migrateFromV13({ sessionUserId: 'u1' })).toBe(true);
      expect(storage.data.get(ACTIVE_PROFILE_KEY)).toBe('u1');
      expect(store.readValue(WATCH, 'u1')).toBe(originals[WATCH]);
      expect(store.readValue(THEME, 'u1')).toBe('dark');
      expect(store.readValue(WATCH, GUEST_PROFILE)).toBeNull();
      expect(store.readValue(SEARCHES, GUEST_PROFILE)).toBe('["anon"]');
    });

    it("when even one value does not fit, the data stays the account's, never the guest's, and a later boot moves it", () => {
      const storage = build();
      const size = [...storage.data.entries()].reduce((sum, [k, v]) => sum + k.length + v.length, 0);

      storage.quotaBytes = size + 40;
      const store = makeStore(storage);

      expect(store.migrateFromV13({ sessionUserId: 'u1' })).toBe(false);
      expect(store.didMigrationFallBack()).toBe(true);
      expect(storage.data.has(ACTIVE_PROFILE_KEY)).toBe(false);
      expect(store.pendingMigrationOwner()).toBe('u1');
      expect(storage.data.get(WATCH)).toBe(originals[WATCH]);

      // Signed out at the next boot, with room again: the data still goes to its account, as a leftover for its next sign-in
      storage.quotaBytes = Number.POSITIVE_INFINITY;
      const later = makeStore(storage);

      expect(later.migrateFromV13({ sessionUserId: null })).toBe(true);
      expect(storage.data.get(ACTIVE_PROFILE_KEY)).toBe('');
      expect(later.readValue(WATCH, 'u1')).toBe(originals[WATCH]);
      expect(later.readMeta('u1')?.complete).toBe(false);
      expect(later.readValue(WATCH, GUEST_PROFILE)).toBeNull();
      expect(later.readValue(THEME, GUEST_PROFILE)).toBeNull();
      expect(later.readValue(SEARCHES, GUEST_PROFILE)).toBe('["anon"]');
      expect(later.pendingMigrationOwner()).toBeNull();
    });
  });

  it('does not throw when storage fails during migration', () => {
    const storage = new FakeStorage();

    storage.data.set(WATCH, 'w');
    storage.setItem = () => {
      throw new Error('denied');
    };
    expect(() => makeStore(storage).migrateFromV13({ sessionUserId: 'u1' })).not.toThrow();
  });
});
