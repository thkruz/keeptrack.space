import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { t7e } from '@app/engine/locales/keys';
import { recordAccountKeyDefault, resetAccountKeyDefaults } from '@app/engine/persistence/account-key-defaults';
import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { resetLocalData } from '@app/engine/persistence/local-reset';
import { type LockManagerLike, PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { ACTIVE_PROFILE_KEY, profileAckKey, profileEntryKey, profileMetaKey } from '@app/engine/persistence/profile-store';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { registerAccountMergeHook, resetAccountMergeHooks } from '@app/engine/persistence/storage-scope';
import { AUTH_SESSION_STORAGE_KEY } from '@app/engine/persistence/stored-session';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { applyV13AuthSeed, V13_AUTH_STATES, type V13AuthState, v13AuthSeed } from '@test/fixtures/v13-auth-states';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The manager's real flow over a fake localStorage shared by fake tabs, a fake account server and fake Web Locks.
 * Guest data lives under the flat key names, account data under the account's prefix; these tests read both back.
 */

type Listener = (event: { key: string | null; newValue: string | null; oldValue: string | null; storageArea: unknown }) => void;

/** Fake localStorage; writes notify the other tabs of the group only, as browsers do. */
class FakeStorage {
  data = new Map<string, string>();
  /** Keys whose setItem throws a quota error, as a full browser storage does. */
  failSet: ((key: string) => boolean) | null = null;
  /** Total characters (keys and values) the storage holds before setItem throws a quota error; null = no limit. */
  quota: number | null = null;
  private peers_: FakeStorage[] = [];
  private readonly listeners_: Listener[] = [];

  /** A second tab over the same data. */
  fork(): FakeStorage {
    const other = new FakeStorage();

    other.data = this.data;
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
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    const grows = this.quota !== null && this.size() - (this.data.has(key) ? key.length + (this.data.get(key) ?? '').length : 0) + key.length + value.length > this.quota;

    if (grows || this.failSet?.(key)) {
      const error = new Error('full');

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

    if (index >= 0) {
      this.listeners_.splice(index, 1);
    }
  }

  size(): number {
    let total = 0;

    for (const [key, value] of this.data) {
      total += key.length + value.length;
    }

    return total;
  }

  accountKeys(id: string): string[] {
    return [...this.data.keys()].filter((key) => key.startsWith(`v2-keepTrack-acct:${id}:`));
  }

  private emit_(key: string, newValue: string | null, oldValue: string | null): void {
    for (const peer of this.peers_) {
      for (const listener of [...peer.listeners_]) {
        listener({ key, newValue, oldValue, storageArea: peer });
      }
    }
  }
}

/** Fake Web Locks: exclusive, queued per name, shared by every tab of a test. */
class FakeLocks implements LockManagerLike {
  private readonly tails_ = new Map<string, Promise<unknown>>();

  request(name: string, callback: () => Promise<unknown>): Promise<unknown> {
    const run = (this.tails_.get(name) ?? Promise.resolve()).then(() => callback());

    this.tails_.set(
      name,
      run.catch(() => undefined)
    );

    return run;
  }
}

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });

  return { promise, resolve };
};

/** Fake account server: one kv row per key. */
class FakeServer {
  kv = new Map<StorageKey, AccountKvEntry>();
  pushes: Map<StorageKey, AccountKvEntry>[] = [];
  /** Which provider (tab) sent each push. */
  pushers: string[] = [];
  pulls = 0;
  failPull = false;
  failPush = false;
  pullGate: Promise<void> | null = null;
  pushGate: Promise<void> | null = null;

  provider(tag = 'tab'): AccountSyncProvider {
    return {
      pull: async () => {
        this.pulls++;
        if (this.pullGate) {
          await this.pullGate;
        }
        if (this.failPull) {
          throw new Error('offline');
        }

        return new Map(this.kv);
      },
      push: async (batch) => {
        const copy = new Map(batch);

        if (this.pushGate) {
          await this.pushGate;
        }
        if (this.failPush) {
          throw new Error('offline');
        }
        this.pushes.push(copy);
        this.pushers.push(tag);
        for (const [key, entry] of copy) {
          this.kv.set(key, { ...entry });
        }
      },
    };
  }

  pushedKeys(): StorageKey[] {
    return this.pushes.flatMap((batch) => [...batch.keys()]);
  }
}

const A = 'account-a';
const B = 'account-b';
const THEME = StorageKey.SETTINGS_THEME;
const MAP = StorageKey.LAST_MAP;
const WATCH = StorageKey.WATCHLIST_LIST;
const COUNTERS = StorageKey.ACHIEVEMENT_COUNTERS;
const DEVICE = StorageKey.GRAPHICS_SETTINGS_QUALITY_LEVEL;

let clock = 1_000_000;
const now = () => clock;
const tick = (ms = 1000) => {
  clock += ms;
};

const tab = (storage: FakeStorage, locks: LockManagerLike | null = null) => PersistenceManager.create({ storage, events: storage, locks, now });

const entryOf = (storage: FakeStorage, id: string, key: StorageKey) => JSON.parse(storage.getItem(profileEntryKey(id, key)) ?? 'null') as { v: string | null; t: number } | null;

/** Let queued timers and promises run. */
const settle = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
};

let applied: StorageKey[][] = [];
const onApplied = (keys: StorageKey[]) => {
  applied.push([...keys]);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  clock = 1_000_000;
  applied = [];
  resetAccountKeyDefaults();
  recordAccountKeyDefault(THEME, 'graphite');
  recordAccountKeyDefault(MAP, 'blue-marble');
  EventBus.getInstance().on(EventBusEvent.remoteSettingsApplied, onApplied);
});

afterEach(() => {
  EventBus.getInstance().unregister(EventBusEvent.remoteSettingsApplied, onApplied);
  resetAccountMergeHooks();
  resetAccountKeyDefaults();
  vi.useRealTimers();
});

describe('guest and account data stay apart', () => {
  it('writes guest edits under the flat names and nothing under an account before its first pull', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    server.failPull = true;
    pm.saveItem(THEME, 'light');
    await expect(pm.attachAccountSyncProvider(server.provider(), { accountId: A })).rejects.toThrow('offline');

    expect(storage.getItem(THEME)).toBe('light');
    expect(storage.accountKeys(A)).toEqual([]);
    expect(storage.getItem(ACTIVE_PROFILE_KEY)).toBe('');
    expect(pm.getItem(THEME)).toBe('light');
    expect(server.pushes).toEqual([]);
  });

  it('requires an account id to attach', async () => {
    const pm = tab(new FakeStorage());

    await expect(pm.attachAccountSyncProvider(new FakeServer().provider())).rejects.toThrow('account id');
  });

  it('builds the account profile in one step after the first pull: server values, then guest choices for keys the account never stored', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    server.kv.set(WATCH, { v: '["25544"]', t: 500 });
    pm.saveItem(THEME, 'light');
    pm.saveItem(WATCH, '["1"]');
    // A stored default is not a choice: it is not copied
    storage.setItem(MAP, 'blue-marble');

    const changed = await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(storage.getItem(ACTIVE_PROFILE_KEY)).toBe(A);
    expect(pm.getAppliedProfile()).toBe(A);
    expect(pm.getItem(WATCH)).toBe('["25544"]');
    expect(pm.getItem(THEME)).toBe('light');
    expect(entryOf(storage, A, MAP)).toBeNull();
    expect(changed).toEqual(expect.arrayContaining([WATCH]));
    // The guest namespace is untouched
    expect(storage.getItem(THEME)).toBe('light');
    expect(storage.getItem(WATCH)).toBe('["1"]');
    // The guest choice is the account's now, so it goes up; the server's own value does not
    expect(server.pushedKeys()).toEqual([THEME]);
    expect(storage.getItem(profileMetaKey(A))).toContain('"complete":true');
  });

  it('fills keys from old-format server fields that differ from the default and never uploads them', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    server.kv.set(THEME, { v: 'light', t: 0, seeded: true });
    server.kv.set(MAP, { v: 'blue-marble', t: 0, seeded: true });
    server.kv.set(WATCH, { v: '["7"]', t: 300 });

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(pm.getItem(THEME)).toBe('light');
    expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 0 });
    expect(entryOf(storage, A, MAP)).toBeNull();
    expect(pm.getItem(WATCH)).toBe('["7"]');
    expect(server.pushes).toEqual([]);
  });

  it('prefers a stamped server row over an old-format field and over a guest choice for the same key', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    pm.saveItem(THEME, 'guest-theme');
    server.kv.set(THEME, { v: 'server-theme', t: 10 });

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(pm.getItem(THEME)).toBe('server-theme');
    expect(server.pushes).toEqual([]);
  });

  it('writes nothing for a pull superseded by a detach or by another attach', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();
    const gate = deferred();

    server.pullGate = gate.promise;
    server.kv.set(THEME, { v: 'light', t: 10 });
    const first = pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    await pm.detachAccountSyncProvider({ flushPending: false });
    gate.resolve();
    await expect(first).rejects.toThrow('superseded');
    expect(storage.accountKeys(A)).toEqual([]);
    expect(pm.getItem(THEME)).toBeNull();
  });

  it('keeps an edit made during a pending pull in the guest profile and carries it into the new account profile', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();
    const gate = deferred();

    server.pullGate = gate.promise;
    const attach = pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    pm.saveItem(THEME, 'light');
    expect(storage.getItem(THEME)).toBe('light');
    expect(storage.accountKeys(A)).toEqual([]);
    expect(server.pushes).toEqual([]);
    gate.resolve();
    await attach;

    expect(entryOf(storage, A, THEME)?.v).toBe('light');
    expect(server.pushedKeys()).toEqual([THEME]);
  });

  it('treats a stored default as no choice: saving the default where nothing is stored writes nothing', () => {
    const storage = new FakeStorage();
    const pm = tab(storage);

    pm.saveItem(MAP, 'blue-marble');
    expect(storage.getItem(MAP)).toBeNull();
    pm.saveItem(MAP, 'nasa');
    expect(storage.getItem(MAP)).toBe('nasa');
  });
});

describe('uploads', () => {
  const signedIn = async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    return { storage, pm, server };
  };

  it('uploads an edit once after the debounce and acknowledges the sent stamp', async () => {
    const { storage, pm, server } = await signedIn();

    tick();
    pm.saveItem(THEME, 'light');
    expect(server.pushes).toEqual([]);
    await settle(3000);

    expect(server.pushedKeys()).toEqual([THEME]);
    expect(Number(storage.getItem(profileAckKey(A, THEME)))).toBe(entryOf(storage, A, THEME)?.t);
  });

  it('keeps an edit made while its upload is in flight dirty, and sends it next', async () => {
    const { storage, pm, server } = await signedIn();
    const gate = deferred();

    server.pushGate = gate.promise;
    tick();
    pm.saveItem(THEME, 'light');
    await settle(3000);
    tick();
    pm.saveItem(THEME, 'dark');
    const sentT = entryOf(storage, A, THEME)?.t;

    server.pushGate = null;
    gate.resolve();
    await settle(0);
    expect(Number(storage.getItem(profileAckKey(A, THEME)))).toBeLessThan(sentT ?? 0);
    await settle(3000);

    expect(server.kv.get(THEME)?.v).toBe('dark');
    expect(Number(storage.getItem(profileAckKey(A, THEME)))).toBe(sentT);
  });

  it('keeps a failed upload dirty and retries it on its own', async () => {
    const { storage, pm, server } = await signedIn();

    server.failPush = true;
    tick();
    pm.saveItem(THEME, 'light');
    await settle(3000);
    expect(storage.getItem(profileAckKey(A, THEME))).toBeNull();
    server.failPush = false;
    await settle(5000);

    expect(server.kv.get(THEME)?.v).toBe('light');
  });

  it('uploads a removal as a tombstone', async () => {
    const { pm, server } = await signedIn();

    tick();
    pm.saveItem(THEME, 'light');
    await settle(3000);
    tick();
    pm.removeItem(THEME);
    await settle(3000);

    expect(server.kv.get(THEME)?.v).toBeNull();
  });

  it('merges a newer server value on a later sync and rebases an unsent list edit onto it', async () => {
    const { pm, server } = await signedIn();

    tick();
    pm.saveItem(WATCH, '["1"]');
    await settle(3000);
    server.failPush = true;
    tick();
    pm.saveItem(WATCH, '["1","2"]');
    server.kv.set(WATCH, { v: '["1","3"]', t: clock + 5000 });
    server.failPush = false;
    await pm.syncAccountNow();

    expect(JSON.parse(pm.getItem(WATCH) ?? '[]')).toEqual(expect.arrayContaining(['1', '2', '3']));
  });

  describe('two devices edit colour overrides between syncs: a colour is one value', () => {
    const COLORS = StorageKey.COLOR_SCHEME_OVERRIDES;
    const colours = (raw: string | null | undefined): unknown => JSON.parse(raw ?? 'null');
    const editOffline = async () => {
      const signed = await signedIn();

      tick();
      signed.pm.saveItem(COLORS, JSON.stringify({ s: { a: [1, 0, 0, 1], b: [0, 0, 0, 1] } }));
      await settle(3000);
      const sentAt = clock;

      signed.server.failPush = true;
      tick();
      signed.pm.saveItem(COLORS, JSON.stringify({ s: { a: [0.5, 0, 0, 1], b: [0, 0, 1, 1] } }));
      signed.server.failPush = false;

      return { ...signed, sentAt };
    };

    it('this device edited last: its colour replaces the other device colour whole', async () => {
      const { pm, server, sentAt } = await editOffline();

      server.kv.set(COLORS, { v: JSON.stringify({ s: { a: [0, 1, 0, 1], b: [0, 0, 0, 1], c: [1, 1, 0, 1] } }), t: sentAt + 500 });
      await pm.syncAccountNow();

      const expected = { s: { a: [0.5, 0, 0, 1], b: [0, 0, 1, 1], c: [1, 1, 0, 1] } };

      expect(colours(pm.getItem(COLORS))).toEqual(expected);
      expect(colours(server.kv.get(COLORS)?.v)).toEqual(expected);
    });

    it('the other device edited last: its colour stays whole; a colour only this device changed is kept', async () => {
      const { pm, server } = await editOffline();

      server.kv.set(COLORS, { v: JSON.stringify({ s: { a: [0, 1, 0, 1], b: [0, 0, 0, 1] } }), t: clock + 5000 });
      await pm.syncAccountNow();

      expect(colours(pm.getItem(COLORS))).toEqual({ s: { a: [0, 1, 0, 1], b: [0, 0, 1, 1] } });
    });
  });

  describe('a shortcut set offline on a device that never stored one, while another device sets one later', () => {
    const SHORTCUTS = StorageKey.SHORTCUT_OVERRIDES;
    const bindings = (raw: string | null | undefined): unknown => JSON.parse(raw ?? 'null');
    const bind = (key: string) => ({ key, ctrl: false, shift: false, alt: false });

    it('the binding only this device set survives on both devices beside the other device binding', async () => {
      const { pm, server } = await signedIn();

      server.failPush = true;
      tick();
      pm.saveItem(SHORTCUTS, JSON.stringify({ x: bind('k') }));
      server.failPush = false;
      server.kv.set(SHORTCUTS, { v: JSON.stringify({ y: bind('j') }), t: clock + 5000 });
      await pm.syncAccountNow();
      await settle(3000);

      const expected = { x: bind('k'), y: bind('j') };

      expect(bindings(pm.getItem(SHORTCUTS))).toEqual(expected);
      expect(bindings(server.kv.get(SHORTCUTS)?.v)).toEqual(expected);
    });

    it('a binding both devices set belongs to the later device, whole; the others of this device are kept', async () => {
      const { pm, server } = await signedIn();

      server.failPush = true;
      tick();
      pm.saveItem(SHORTCUTS, JSON.stringify({ x: bind('k'), z: { key: 'z', ctrl: true, shift: false, alt: false } }));
      server.failPush = false;
      server.kv.set(SHORTCUTS, { v: JSON.stringify({ x: { key: 'j', code: 'KeyJ', ctrl: false, shift: true, alt: false } }), t: clock + 5000 });
      await pm.syncAccountNow();
      await settle(3000);

      const expected = { x: { key: 'j', code: 'KeyJ', ctrl: false, shift: true, alt: false }, z: { key: 'z', ctrl: true, shift: false, alt: false } };

      expect(bindings(pm.getItem(SHORTCUTS))).toEqual(expected);
      expect(bindings(server.kv.get(SHORTCUTS)?.v)).toEqual(expected);
    });
  });

  describe('a removed key stays on the server as a null value: it reads as no value', () => {
    const KEYS = [THEME, WATCH, StorageKey.SHORTCUT_OVERRIDES, StorageKey.COLOR_SCHEME_OVERRIDES];
    const run = async (tombstones: boolean, guest: Partial<Record<StorageKey, string>>) => {
      const storage = new FakeStorage();
      const pm = tab(storage);
      const server = new FakeServer();

      if (tombstones) {
        for (const key of KEYS) {
          server.kv.set(key, { v: null, t: clock - 500 });
        }
      }
      for (const [key, value] of Object.entries(guest)) {
        pm.saveItem(key, value as string);
      }
      tick();
      applied = [];
      const changed = await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

      await settle(3000);

      return {
        values: KEYS.map((key) => pm.getItem(key)),
        changed: [...changed].sort(),
        pushed: server.pushes.map((batch) => [...batch.entries()].map(([key, entry]) => [key, entry.v])),
      };
    };

    it('a first sign-in with no guest values: the same as no row', async () => {
      expect(await run(true, {})).toEqual(await run(false, {}));
    });

    it('a first sign-in with guest values: they seed the account as for a key it never stored', async () => {
      const guest = { [THEME]: 'light', [WATCH]: '["1"]', [StorageKey.SHORTCUT_OVERRIDES]: JSON.stringify({ x: { key: 'k', ctrl: false, shift: false, alt: false } }) };

      expect(await run(true, guest)).toEqual(await run(false, guest));
    });

    it('a signed-in device downloads a null value: the key shows its default and nothing is uploaded back', async () => {
      const { pm, server } = await signedIn();

      server.kv.set(THEME, { v: null, t: clock + 1000 });
      server.kv.set(StorageKey.SHORTCUT_OVERRIDES, { v: null, t: clock + 1000 });
      const pushes = server.pushes.length;

      await pm.syncAccountNow();
      await settle(3000);

      expect(pm.getItem(THEME)).toBeNull();
      expect(pm.getItem(StorageKey.SHORTCUT_OVERRIDES)).toBeNull();
      expect(server.pushes.length).toBe(pushes);
    });

    it('a list edited on top of a null value keeps its entries, as on no value', async () => {
      const { pm, server } = await signedIn();

      server.kv.set(StorageKey.SHORTCUT_OVERRIDES, { v: null, t: clock - 100 });
      tick();
      pm.saveItem(StorageKey.SHORTCUT_OVERRIDES, JSON.stringify({ x: { key: 'k', ctrl: false, shift: false, alt: false } }));
      await settle(3000);

      expect(JSON.parse(server.kv.get(StorageKey.SHORTCUT_OVERRIDES)?.v ?? 'null')).toEqual({ x: { key: 'k', ctrl: false, shift: false, alt: false } });
    });

    it('a guest choice older than the null value still seeds: a device holding the null value does not delete it again', async () => {
      const server = new FakeServer();
      const guestDevice = tab(new FakeStorage());

      guestDevice.saveItem(WATCH, '["1"]');
      tick(60_000);
      server.kv.set(WATCH, { v: '["9"]', t: clock - 1000 });
      const other = tab(new FakeStorage());

      await other.attachAccountSyncProvider(server.provider('other'), { accountId: A });
      tick();
      other.removeItem(WATCH);
      await settle(3000);
      expect(server.kv.get(WATCH)?.v ?? null).toBeNull();
      tick();
      await guestDevice.attachAccountSyncProvider(server.provider('guest'), { accountId: A });
      await settle(3000);
      expect(server.kv.get(WATCH)?.v).toBe('["1"]');
      tick();
      await other.syncAccountNow();
      await settle(3000);

      expect(server.kv.get(WATCH)?.v).toBe('["1"]');
      expect(guestDevice.getItem(WATCH)).toBe('["1"]');
      expect(other.getItem(WATCH)).toBe('["1"]');
    });

    describe('guest values seed only the first build of the account on this device: a later delete stays deleted', () => {
      const firstSignIn = async () => {
        const server = new FakeServer();
        const laptop = tab(new FakeStorage());

        laptop.saveItem(THEME, 'light');
        tick();
        await laptop.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);
        expect(server.kv.get(THEME)?.v).toBe('light');

        return { server, laptop };
      };
      const signOutAndIn = async (laptop: PersistenceManager, server: FakeServer) => {
        await laptop.endAccountSession({ flushPending: true });
        await settle(3000);
        // The guest keeps its own value
        expect(laptop.getItem(THEME)).toBe('light');
        tick();
        await laptop.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);
      };

      it('another device deleted the value: signing in again on this device does not bring it back', async () => {
        const { server, laptop } = await firstSignIn();
        const phone = tab(new FakeStorage());

        await phone.attachAccountSyncProvider(server.provider('phone'), { accountId: A });
        tick();
        phone.removeItem(THEME);
        await settle(3000);
        expect(server.kv.get(THEME)?.v ?? null).toBeNull();

        await signOutAndIn(laptop, server);

        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
        expect(laptop.getItem(THEME)).toBeNull();
      });

      it('this device deleted the value while signed in: signing in again does not bring it back', async () => {
        const { server, laptop } = await firstSignIn();

        tick();
        laptop.removeItem(THEME);
        await settle(3000);
        expect(server.kv.get(THEME)?.v ?? null).toBeNull();

        await signOutAndIn(laptop, server);

        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
        expect(laptop.getItem(THEME)).toBeNull();
      });

      it('a profile built before the device kept a build record counts as built once it syncs again', async () => {
        const { server, laptop, storage } = await (async () => {
          const s = new FakeStorage();
          const srv = new FakeServer();
          const pm = tab(s);

          pm.saveItem(THEME, 'light');
          tick();
          await pm.attachAccountSyncProvider(srv.provider('laptop'), { accountId: A });
          await settle(3000);

          return { server: srv, laptop: pm, storage: s };
        })();

        // An earlier version built the profile without writing the record
        storage.removeItem('v2-keepTrack-builtProfiles');
        // A later download goes through the existing profile
        await laptop.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);
        const phone = tab(new FakeStorage());

        await phone.attachAccountSyncProvider(server.provider('phone'), { accountId: A });
        tick();
        phone.removeItem(THEME);
        await settle(3000);

        await signOutAndIn(laptop, server);

        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
        expect(laptop.getItem(THEME)).toBeNull();
      });

      it('a first build that storage could not fit with the guest values seeds them at the next build instead', async () => {
        const server = new FakeServer();
        const storage = new FakeStorage();
        const laptop = tab(storage);

        laptop.saveItem(THEME, 'light');
        tick();
        storage.failSet = (key) => key === profileEntryKey(A, THEME);
        await laptop.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);
        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
        storage.failSet = null;

        await signOutAndIn(laptop, server);

        expect(server.kv.get(THEME)?.v).toBe('light');
      });

      it('an owed build seeds exactly once: a later build after a deletion seeds nothing', async () => {
        const server = new FakeServer();
        const storage = new FakeStorage();
        const laptop = tab(storage);

        laptop.saveItem(THEME, 'light');
        tick();
        storage.failSet = (key) => key === profileEntryKey(A, THEME);
        await laptop.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);
        storage.failSet = null;
        await signOutAndIn(laptop, server);
        expect(server.kv.get(THEME)?.v).toBe('light');

        tick();
        laptop.removeItem(THEME);
        await settle(3000);
        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
        await signOutAndIn(laptop, server);

        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
      });

      it('an owed seed stays owed when the built record could not be written', async () => {
        const server = new FakeServer();
        const storage = new FakeStorage();
        const laptop = tab(storage);

        laptop.saveItem(THEME, 'light');
        tick();
        storage.failSet = (key) => key === profileEntryKey(A, THEME);
        await laptop.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);
        expect(storage.getItem('v2-keepTrack-seedOwedProfiles')).toContain(A);
        storage.failSet = (key) => key === 'v2-keepTrack-builtProfiles';
        await signOutAndIn(laptop, server);

        expect(server.kv.get(THEME)?.v).toBe('light');
        expect(storage.getItem('v2-keepTrack-seedOwedProfiles') ?? '').toContain(A);
      });
    });
  });

  describe('a device that stayed open uploads a map or list after another device changed it', () => {
    const cases: { name: string; key: StorageKey; start: unknown; other: unknown; mine: unknown; both: unknown }[] = [
      {
        name: 'colour overrides',
        key: StorageKey.COLOR_SCHEME_OVERRIDES,
        start: {},
        other: { s: { row1: [0.2, 0.2, 0.2, 1] } },
        mine: { s: { row0: [0.3, 0.3, 0.3, 1] } },
        both: { s: { row0: [0.3, 0.3, 0.3, 1], row1: [0.2, 0.2, 0.2, 1] } },
      },
      {
        name: 'shortcut bindings',
        key: StorageKey.SHORTCUT_OVERRIDES,
        start: {},
        other: { y: { key: 'j', ctrl: false, shift: false, alt: false } },
        mine: { x: { key: 'k', ctrl: false, shift: false, alt: false } },
        both: { x: { key: 'k', ctrl: false, shift: false, alt: false }, y: { key: 'j', ctrl: false, shift: false, alt: false } },
      },
      { name: 'watchlist', key: WATCH, start: ['1'], other: ['1', '2'], mine: ['1', '3'], both: ['1', '2', '3'] },
      {
        name: 'saved searches',
        key: StorageKey.FIND_SAT_PRO_SAVED_SEARCHES,
        start: [{ id: 'a', name: 'A' }],
        other: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' },
        ],
        mine: [{ id: 'a', name: 'A2' }],
        both: [
          { id: 'a', name: 'A2' },
          { id: 'b', name: 'B' },
        ],
      },
      {
        name: 'custom sensors',
        key: StorageKey.CUSTOM_SENSORS,
        start: [],
        other: [{ objName: 'two', lat: 2 }],
        mine: [{ objName: 'one', lat: 1 }],
        both: [
          { objName: 'two', lat: 2 },
          { objName: 'one', lat: 1 },
        ],
      },
    ];

    for (const c of cases) {
      it(`${c.name}: the other device entry is kept on the server and shown here`, async () => {
        const server = new FakeServer();

        server.kv.set(c.key, { v: JSON.stringify(c.start), t: clock - 1000 });
        const one = tab(new FakeStorage());
        const two = tab(new FakeStorage());

        await one.attachAccountSyncProvider(server.provider('one'), { accountId: A });
        await two.attachAccountSyncProvider(server.provider('two'), { accountId: A });
        tick();
        two.saveItem(c.key, JSON.stringify(c.other));
        await settle(3000);
        expect(JSON.parse(server.kv.get(c.key)?.v ?? 'null')).toEqual(c.other);
        tick();
        applied = [];
        one.saveItem(c.key, JSON.stringify(c.mine));
        await settle(3000);

        expect(JSON.parse(server.kv.get(c.key)?.v ?? 'null')).toEqual(c.both);
        expect(JSON.parse(one.getItem(c.key) ?? 'null')).toEqual(c.both);
        expect(applied.flat()).toContain(c.key);
      });
    }

    it('a failed download holds the edit and retries it; nothing is uploaded blind', async () => {
      const server = new FakeServer();
      const COLORS = StorageKey.COLOR_SCHEME_OVERRIDES;
      const one = tab(new FakeStorage());
      const two = tab(new FakeStorage());

      await one.attachAccountSyncProvider(server.provider('one'), { accountId: A });
      await two.attachAccountSyncProvider(server.provider('two'), { accountId: A });
      tick();
      two.saveItem(COLORS, JSON.stringify({ s: { row1: [0.2, 0.2, 0.2, 1] } }));
      await settle(3000);
      const pushes = server.pushes.length;

      server.failPull = true;
      tick();
      one.saveItem(COLORS, JSON.stringify({ s: { row0: [0.3, 0.3, 0.3, 1] } }));
      await settle(3000);
      expect(server.pushes.length).toBe(pushes);
      server.failPull = false;
      await settle(5000);

      expect(JSON.parse(server.kv.get(COLORS)?.v ?? 'null')).toEqual({ s: { row0: [0.3, 0.3, 0.3, 1], row1: [0.2, 0.2, 0.2, 1] } });
    });

    for (const take of ['another account signs in on this device', 'the session is detached'] as const) {
      it(`${take} during the live apply between the download and the upload: the batch is held for its account, not uploaded`, async () => {
        const server = new FakeServer();
        const storage = new FakeStorage();
        const pm = tab(storage);

        await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
        await settle(3000);
        const pushes = server.pushes.length;

        // Another device added an entry, so the download before the upload changes the list and applies it live
        tick();
        server.kv.set(WATCH, { v: '["9"]', t: now() });
        let armed = true;
        const takeOver = () => {
          if (!armed) {
            return;
          }
          armed = false;
          if (take === 'the session is detached') {
            pm.detachAccountSyncProvider({ flushPending: false }).catch(() => undefined);
          } else {
            // Another tab's sign-in is visible in storage before its event reaches this tab
            storage.data.set(profileMetaKey(B), JSON.stringify({ v: 1, complete: true, createdAt: 1, lastPullAt: 1 }));
            storage.data.set(ACTIVE_PROFILE_KEY, B);
          }
        };

        EventBus.getInstance().on(EventBusEvent.remoteSettingsApplied, takeOver);
        try {
          tick();
          pm.saveItem(WATCH, '["7"]');
          await settle(3000);
        } finally {
          EventBus.getInstance().unregister(EventBusEvent.remoteSettingsApplied, takeOver);
        }

        expect(armed).toBe(false);
        expect(server.pushes.length).toBe(pushes);
        expect(JSON.parse(entryOf(storage, A, WATCH)?.v ?? 'null')).toEqual(expect.arrayContaining(['7']));
        expect(entryOf(storage, B, WATCH)).toBeNull();
      });
    }

    it('one download per upload batch, none for a batch of plain settings', async () => {
      const { pm, server } = await signedIn();
      const pulls = server.pulls;

      tick();
      pm.saveItem(THEME, 'light');
      await settle(3000);
      expect(server.pulls).toBe(pulls);
      tick();
      pm.saveItem(WATCH, '["1"]');
      pm.saveItem(StorageKey.SHORTCUT_OVERRIDES, JSON.stringify({ x: { key: 'k', ctrl: false, shift: false, alt: false } }));
      pm.saveItem(MAP, 'other-map');
      await settle(3000);

      expect(server.pulls).toBe(pulls + 1);
      expect(server.pushes.at(-1)?.size).toBe(3);
    });
  });

  it('folds hook keys through their merge hook', async () => {
    registerAccountMergeHook(COUNTERS, (local, remote) => String(Math.max(Number(local ?? 0), Number(remote ?? 0))));
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    pm.saveItem(COUNTERS, '7');
    server.kv.set(COUNTERS, { v: '5', t: 10 });
    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(pm.getItem(COUNTERS)).toBe('7');
    expect(server.kv.get(COUNTERS)?.v).toBe('7');
  });
});

describe('profile switches', () => {
  it('applies every changed key live in one announcement, drops listener re-saves and keeps device keys', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();
    const seen: boolean[] = [];
    const resave = () => {
      seen.push(pm.isApplyingProfileSwitch());
      pm.saveItem(MAP, 'blue-marble');
    };

    pm.saveItem(THEME, 'light');
    pm.saveItem(DEVICE, 'high');
    server.kv.set(MAP, { v: 'nasa', t: 10 });
    EventBus.getInstance().on(EventBusEvent.remoteSettingsApplied, resave);
    try {
      await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
      applied = [];
      await pm.endAccountSession({ flushPending: true });
    } finally {
      EventBus.getInstance().unregister(EventBusEvent.remoteSettingsApplied, resave);
    }

    expect(seen).toEqual([true, true]);
    expect(applied).toEqual([[MAP]]);
    expect(pm.getItem(MAP)).toBeNull();
    expect(pm.getItem(THEME)).toBe('light');
    expect(pm.getItem(DEVICE)).toBe('high');
    expect(storage.getItem(MAP)).toBeNull();
  });

  it('reads a corrupt profile entry as absent and leaves its bytes untouched', async () => {
    const storage = new FakeStorage();

    storage.setItem(ACTIVE_PROFILE_KEY, A);
    storage.setItem(profileMetaKey(A), JSON.stringify({ v: 1, complete: true, createdAt: 1, lastPullAt: 1 }));
    storage.setItem(profileEntryKey(A, THEME), '{not json');
    const pm = tab(storage);

    expect(pm.getAppliedProfile()).toBe(A);
    expect(pm.getItem(THEME)).toBeNull();
    await pm.attachAccountSyncProvider(new FakeServer().provider(), { accountId: A });
    expect(storage.getItem(profileEntryKey(A, THEME))).toBe('{not json');
  });

  it('moves straight from one account to another without carrying values across', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const serverA = new FakeServer();
    const serverB = new FakeServer();

    serverA.kv.set(THEME, { v: 'a-theme', t: 10 });
    await pm.attachAccountSyncProvider(serverA.provider(), { accountId: A });
    await pm.attachAccountSyncProvider(serverB.provider(), { accountId: B });

    expect(pm.getAppliedProfile()).toBe(B);
    expect(pm.getItem(THEME)).toBeNull();
    expect(entryOf(storage, B, THEME)).toBeNull();
    expect(serverB.pushes).toEqual([]);
  });
});

describe('reload at each point of first attach and of a switch', () => {
  it('shows the guest after a reload while the first pull is pending', () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    pm.saveItem(THEME, 'light');
    server.pullGate = new Promise(() => undefined);
    pm.attachAccountSyncProvider(server.provider(), { accountId: A }).catch(() => undefined);
    const reloaded = tab(storage);

    expect(reloaded.getAppliedProfile()).toBe('');
    expect(reloaded.getItem(THEME)).toBe('light');
  });

  it('shows the guest after a reload between writing the profile and the pointer, and the account after the next attach', async () => {
    const storage = new FakeStorage();

    storage.setItem(THEME, 'light');
    storage.setItem(profileEntryKey(A, THEME), JSON.stringify({ v: 'a-theme', t: 10 }));
    storage.setItem(profileAckKey(A, THEME), '10');
    storage.setItem(profileMetaKey(A), JSON.stringify({ v: 1, complete: true, createdAt: 1, lastPullAt: 1 }));
    storage.setItem(ACTIVE_PROFILE_KEY, '');
    const pm = tab(storage);

    expect(pm.getItem(THEME)).toBe('light');
    const server = new FakeServer();

    server.kv.set(THEME, { v: 'a-theme', t: 10 });
    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    expect(pm.getItem(THEME)).toBe('a-theme');
    expect(storage.getItem(THEME)).toBe('light');
  });

  it('shows the account from the first frame after a reload once the pointer is written', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    server.kv.set(THEME, { v: 'a-theme', t: 10 });
    pm.saveItem(THEME, 'light');
    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    const reloaded = tab(storage);

    expect(reloaded.getAppliedProfile()).toBe(A);
    expect(reloaded.getItem(THEME)).toBe('a-theme');
  });

  it('shows the guest after a reload once a sign-out wrote the pointer, even with unsent account edits', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    pm.saveItem(THEME, 'light');
    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    server.failPush = true;
    tick();
    pm.saveItem(THEME, 'a-edit');
    await pm.endAccountSession({ flushPending: false });
    const reloaded = tab(storage);

    expect(reloaded.getAppliedProfile()).toBe('');
    expect(reloaded.getItem(THEME)).toBe('light');
  });
});

describe('sign-out', () => {
  it('uploads pending edits, applies the guest live and compacts the account to nothing', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    pm.saveItem(THEME, 'light');
    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    tick();
    pm.saveItem(THEME, 'a-edit');
    const changed = await pm.endAccountSession({ flushPending: true });

    expect(server.kv.get(THEME)?.v).toBe('a-edit');
    expect(changed).toEqual([THEME]);
    expect(pm.getItem(THEME)).toBe('light');
    expect(pm.hasAccountSyncProvider()).toBe(false);
    await settle(2000);
    expect(storage.accountKeys(A)).toEqual([]);
  });

  it('lets an in-flight upload acknowledge into the account after sign-out and never into the guest', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();
    const gate = deferred();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    tick();
    pm.saveItem(THEME, 'a-edit');
    server.pushGate = gate.promise;
    const end = pm.endAccountSession({ flushPending: true, flushTimeoutMs: 100 });

    await settle(100);
    await end;
    expect(pm.getItem(THEME)).toBeNull();
    await settle(2000);
    // Still unsent: the edit stays in the account's namespace
    expect(entryOf(storage, A, THEME)?.v).toBe('a-edit');
    gate.resolve();
    await settle(0);

    expect(server.kv.get(THEME)?.v).toBe('a-edit');
    expect(storage.accountKeys(A)).toEqual([]);
    expect(storage.getItem(THEME)).toBeNull();
  });

  it('keeps an unsent edit of a sign-out without flush and merges it at the next sign-in', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    server.failPush = true;
    tick();
    pm.saveItem(THEME, 'a-edit');
    await pm.endAccountSession({ flushPending: false });
    await settle(2000);
    expect(entryOf(storage, A, THEME)?.v).toBe('a-edit');

    server.failPush = false;
    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(pm.getItem(THEME)).toBe('a-edit');
    expect(server.kv.get(THEME)?.v).toBe('a-edit');
  });

  for (const slow of ['download', 'upload'] as const) {
    it(`a sign-out whose ${slow} outlasts the 3 s flush keeps the list edit hidden in the account and uploads it at the next sign-in`, async () => {
      const storage = new FakeStorage();
      const server = new FakeServer();
      let pm = tab(storage);

      await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
      await settle(3000);
      tick();
      server.kv.set(WATCH, { v: '["9"]', t: now() });
      tick();
      pm.saveItem(WATCH, '["7"]');
      if (slow === 'download') {
        server.pullGate = new Promise((resolve) => setTimeout(resolve, 10_000));
      } else {
        // The download answers in 2 s, the upload never does (the page closes)
        server.pullGate = new Promise((resolve) => setTimeout(resolve, 2000));
        server.pushGate = new Promise(() => undefined);
      }
      const end = pm.endAccountSession({ flushPending: true, flushTimeoutMs: 3000 });

      await settle(3000);
      await end;
      expect(pm.hasAccountSyncProvider()).toBe(false);
      expect(pm.getItem(WATCH)).toBeNull();
      await settle(10_000);
      expect(server.kv.get(WATCH)?.v).toBe('["9"]');
      expect(JSON.parse(entryOf(storage, A, WATCH)?.v ?? 'null')).toEqual(expect.arrayContaining(['7']));

      // The next page load signs in again
      server.pullGate = null;
      server.pushGate = null;
      pm = tab(storage);
      await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
      await settle(3000);

      expect(JSON.parse(server.kv.get(WATCH)?.v ?? 'null')).toEqual(expect.arrayContaining(['7', '9']));
      expect(JSON.parse(pm.getItem(WATCH) ?? 'null')).toEqual(expect.arrayContaining(['7', '9']));
    });
  }
});

describe('a download before an upload that fails after the sign-out', () => {
  it('does not tell the signed-out user that their changes are not being saved', async () => {
    const storage = new FakeStorage();
    const server = new FakeServer();
    const pm = tab(storage);
    const notifyUploadFailed = vi.fn();
    const provider = { ...server.provider(), notifyUploadFailed };

    await pm.attachAccountSyncProvider(provider, { accountId: A });
    await settle(3000);
    tick();
    server.pullGate = new Promise((resolve) => setTimeout(resolve, 10_000));
    server.failPull = true;
    pm.saveItem(WATCH, '["7"]');
    const end = pm.endAccountSession({ flushPending: true, flushTimeoutMs: 3000 });

    await settle(3000);
    await end;
    await settle(10_000);

    expect(notifyUploadFailed).not.toHaveBeenCalled();
  });
});

describe('two tabs', () => {
  const twoTabs = () => {
    const storage1 = new FakeStorage();
    const storage2 = storage1.fork();
    const locks = new FakeLocks();

    return { storage1, storage2, pm1: tab(storage1, locks), pm2: tab(storage2, locks) };
  };

  it('follows a sign-in and a sign-out made in the other tab', async () => {
    const { storage1, pm1, pm2 } = twoTabs();
    const server = new FakeServer();

    pm1.saveItem(THEME, 'light');
    await settle(0);
    expect(pm2.getItem(THEME)).toBe('light');
    server.kv.set(THEME, { v: 'a-theme', t: 10 });
    await pm1.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(pm2.getAppliedProfile()).toBe(A);
    expect(pm2.getItem(THEME)).toBe('a-theme');

    await pm2.endAccountSession({ flushPending: false });
    await settle(0);
    expect(pm1.getAppliedProfile()).toBe('');
    expect(pm1.getItem(THEME)).toBe('light');
    expect(pm1.hasAccountSyncProvider()).toBe(false);
    expect(storage1.getItem(THEME)).toBe('light');
  });

  it('has a single uploader that also sends the other tab edits', async () => {
    const { pm1, pm2 } = twoTabs();
    const server = new FakeServer();

    await pm1.attachAccountSyncProvider(server.provider('tab1'), { accountId: A });
    await pm2.attachAccountSyncProvider(server.provider('tab2'), { accountId: A });
    tick();
    pm1.saveItem(THEME, 'one');
    tick();
    pm2.saveItem(WATCH, '["2"]');
    await settle(0);
    expect(pm1.getItem(WATCH)).toBe('["2"]');
    expect(pm2.getItem(THEME)).toBe('one');
    // Hold the first upload in flight while every debounce fires
    const gate = deferred();

    server.pushGate = gate.promise;
    await settle(3000);
    server.pushGate = null;
    gate.resolve();
    await settle(0);

    expect(server.kv.get(THEME)?.v).toBe('one');
    expect(server.kv.get(WATCH)?.v).toBe('["2"]');
    // Each key went up once: the second tab waits on the sync lock
    expect(server.pushedKeys().filter((key) => key === THEME)).toHaveLength(1);
    expect(new Set(server.pushers)).toEqual(new Set(['tab1']));
  });

  it('a held merge upload whose value was replaced meanwhile (a newer pull) is dropped, never sent stale', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    tick();
    pm.saveItem(THEME, 'newer');
    await settle(3000);
    expect(server.kv.get(THEME)?.v).toBe('newer');
    // A merge snapshot held while another tab led, from before THEME changed
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (pm as any).pendingMerged_ = { accountId: A, entries: new Map([[THEME, { v: 'stale', t: 1 }]]) };
    const before = server.pushes.length;

    tick();
    pm.saveItem(WATCH, '["w"]');
    await settle(3000);

    const sent = server.pushes.slice(before);

    expect(sent.some((batch) => batch.has(WATCH))).toBe(true);
    expect(sent.some((batch) => batch.get(THEME)?.v === 'stale')).toBe(false);
  });

  it('a tab still starting when the other tab signs in applies the account values before its start-up save: no guest value is uploaded', async () => {
    const { pm1, pm2 } = twoTabs();
    const server = new FakeServer();

    server.kv.set(THEME, { v: 'a-theme', t: 10 });
    // The starting tab's owner read the guest value (the default) before it listened for applied values
    let shown = pm2.getItem(THEME) ?? 'graphite';

    await pm1.attachAccountSyncProvider(server.provider('tab1'), { accountId: A });
    await settle(0);
    expect(pm2.getAppliedProfile()).toBe(A);

    // The owner listens only after the switch, as a plugin that registers later in start-up does
    const owner = (keys: StorageKey[]) => {
      if (keys.includes(THEME)) {
        shown = pm2.getItem(THEME) ?? 'graphite';
      }
    };

    EventBus.getInstance().on(EventBusEvent.remoteSettingsApplied, owner);
    try {
      pm2.completeStartup();
      // Start-up done: the owner saves what it shows, as the settings save at ready does
      tick();
      if (shown !== pm2.getItem(THEME)) {
        pm2.saveItem(THEME, shown);
      }
      await settle(3000);
    } finally {
      EventBus.getInstance().unregister(EventBusEvent.remoteSettingsApplied, owner);
    }

    expect(shown).toBe('a-theme');
    expect(server.pushedKeys()).not.toContain(THEME);
    expect(server.kv.get(THEME)?.v).toBe('a-theme');
  });

  it('a value applied after start-up reaches the owners once, with no second announcement at start-up', async () => {
    const { pm1, pm2 } = twoTabs();
    const server = new FakeServer();

    // Count what this tab tells its owners: the event bus also carries the other tab's announcements
    const told: StorageKey[][] = [];
    const announce = (pm2 as unknown as { announce_: (keys: StorageKey[], isSwitch: boolean) => void }).announce_.bind(pm2);

    (pm2 as unknown as { announce_: (keys: StorageKey[], isSwitch: boolean) => void }).announce_ = (keys, isSwitch) => {
      told.push([...keys]);
      announce(keys, isSwitch);
    };
    pm2.completeStartup();
    server.kv.set(THEME, { v: 'a-theme', t: 10 });
    await pm1.attachAccountSyncProvider(server.provider('tab1'), { accountId: A });
    await settle(0);
    pm2.completeStartup();

    expect(pm2.getItem(THEME)).toBe('a-theme');
    expect(told.filter((keys) => keys.includes(THEME))).toHaveLength(1);
  });

  it('without Web Locks every tab uploads its own edits', async () => {
    const storage1 = new FakeStorage();
    const pm1 = tab(storage1);
    const pm2 = tab(storage1.fork());
    const server = new FakeServer();

    await pm1.attachAccountSyncProvider(server.provider(), { accountId: A });
    await pm2.attachAccountSyncProvider(server.provider(), { accountId: A });
    tick();
    pm2.saveItem(THEME, 'two');
    await settle(3000);

    expect(server.kv.get(THEME)?.v).toBe('two');
  });
});

describe('the one-time move of v13 storage', () => {
  const v13 = (signedIn: boolean) => {
    const storage = new FakeStorage();

    storage.setItem(THEME, 'light');
    storage.setItem(MAP, 'blue-marble');
    storage.setItem(DEVICE, 'high');
    storage.setItem(StorageKey.SYNC_META, JSON.stringify({ [THEME]: 50 }));
    if (signedIn) {
      storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ user: { id: A } }));
    }

    return storage;
  };

  it('keeps the data of a signed-out device as the guest', () => {
    const storage = v13(false);
    const pm = tab(storage);

    expect(pm.getAppliedProfile()).toBe('');
    expect(pm.getItem(THEME)).toBe('light');
    expect(storage.accountKeys(A)).toEqual([]);
  });

  it('moves the data of a signed-in device into its account, leaves the guest empty and keeps device keys', () => {
    const storage = v13(true);
    const pm = tab(storage);

    expect(pm.getAppliedProfile()).toBe(A);
    expect(pm.getItem(THEME)).toBe('light');
    expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 50 });
    expect(storage.getItem(THEME)).toBeNull();
    expect(pm.getItem(DEVICE)).toBe('high');
  });

  it('drops the defaults v13 stored at the first sync and never uploads them', async () => {
    const storage = v13(true);
    const pm = tab(storage);
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(entryOf(storage, A, MAP)).toBeNull();
    expect(server.pushedKeys()).toEqual([THEME]);
    expect(storage.getItem(profileMetaKey(A))).not.toContain('pruneDefaults');
  });

  it('a moved, never-synced account whose meta record is damaged still drops the v13 defaults at its first sync', async () => {
    const storage = v13(true);

    tab(storage);
    storage.setItem(profileMetaKey(A), '{oops');
    const pm = tab(storage);
    const server = new FakeServer();

    expect(pm.getAppliedProfile()).toBe(A);
    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

    expect(entryOf(storage, A, MAP)).toBeNull();
    expect(server.pushedKeys()).toEqual([THEME]);
  });

  it("a move that storage cannot hold stays the account's: another account signing in gets none of it, and a later boot finishes it", async () => {
    const storage = v13(true);
    const set = storage.setItem.bind(storage);

    storage.setItem = (key: string, value: string) => {
      if (key.startsWith('v2-keepTrack-acct:')) {
        const error = new Error('full');

        error.name = 'QuotaExceededError';
        throw error;
      }
      set(key, value);
    };
    const pm = tab(storage);

    storage.setItem = set;
    expect(pm.getAppliedProfile()).toBe('');
    storage.removeItem(AUTH_SESSION_STORAGE_KEY);
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: B });
    expect(pm.getAppliedProfile()).toBe(B);
    expect(entryOf(storage, B, THEME)).toBeNull();
    expect(pm.getItem(THEME)).not.toBe('light');
    expect(server.pushedKeys()).not.toContain(THEME);

    tab(storage);
    expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 50 });
    expect(storage.getItem(THEME)).toBeNull();
    expect(storage.getItem(profileMetaKey(A))).toContain('"complete":false');
  });

  it('a move cut off by a failed remove, then the sign-in of the same boot: the guest keeps its anonymous saved searches', async () => {
    const storage = v13(true);
    const searchesKey = StorageKey.FIND_SAT_PRO_SAVED_SEARCHES;

    storage.setItem(`${searchesKey}-anonymous`, '[{"name":"guest"}]');
    const del = storage.removeItem.bind(storage);

    storage.removeItem = (key: string) => {
      if (key === MAP) {
        throw new Error('locked');
      }
      del(key);
    };
    const pm = tab(storage);

    storage.removeItem = del;
    await pm.attachAccountSyncProvider(new FakeServer().provider(), { accountId: A });
    tab(storage);

    expect(storage.getItem(searchesKey)).toContain('guest');
    expect(storage.getItem(MAP)).toBeNull();
    expect(storage.getItem(THEME)).toBeNull();
  });

  describe('each auth state v13.17.0 can leave', () => {
    const boot = (state: V13AuthState) => {
      const storage = v13(false);
      const session = new FakeStorage();
      const seed = v13AuthSeed(state, A, clock);
      const cookieJar = applyV13AuthSeed(seed, storage, session);
      const pm = PersistenceManager.create({ storage, events: storage, locks: null, now, sessionStorage: session, cookieJar });

      return { storage, session, seed, pm };
    };

    it.each(V13_AUTH_STATES)('%s: the data goes to the account the device is signed in as, or stays the guest', (state) => {
      const { storage, seed, pm } = boot(state);

      expect(pm.getAppliedProfile()).toBe(seed.signedInAs ?? '');
      expect(pm.getItem(THEME)).toBe('light');
      if (seed.signedInAs === null) {
        expect(storage.getItem(THEME)).toBe('light');
        expect(storage.accountKeys(A)).toEqual([]);
      } else {
        expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 50 });
        expect(storage.getItem(THEME)).toBeNull();
      }
    });

    it('signed in after an earlier sign-out: the newer local value survives the first sync and is uploaded', async () => {
      const { pm } = boot('signedInAfterSignOut');
      const server = new FakeServer();

      server.kv.set(THEME, { v: 'dark', t: 10 });
      await pm.attachAccountSyncProvider(server.provider(), { accountId: A });

      expect(pm.getItem(THEME)).toBe('light');
      expect(server.kv.get(THEME)?.v).toBe('light');
    });

    it.each(['signedInNeverSignedOut', 'signedInAfterSignOut'] as const)(
      '%s: the moved profile counts as built, so a guest value set after a sign-out does not refill a key the account deleted',
      async (state) => {
        const { storage, pm } = boot(state);
        const server = new FakeServer();

        await pm.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);
        expect(server.kv.get(THEME)?.v).toBe('light');
        const phone = tab(new FakeStorage());

        await phone.attachAccountSyncProvider(server.provider('phone'), { accountId: A });
        tick();
        phone.removeItem(THEME);
        await settle(3000);
        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
        await pm.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);

        await pm.endAccountSession({ flushPending: true });
        storage.removeItem(AUTH_SESSION_STORAGE_KEY);
        await settle(3000);
        tick();
        pm.saveItem(THEME, 'dark');
        tick();
        await pm.attachAccountSyncProvider(server.provider('laptop'), { accountId: A });
        await settle(3000);

        expect(server.kv.get(THEME)?.v ?? null).toBeNull();
        expect(pm.getItem(THEME)).toBeNull();
        // The guest keeps its own value
        await pm.endAccountSession({ flushPending: true });
        expect(pm.getItem(THEME)).toBe('dark');
      }
    );

    it('signed in after an earlier sign-out: a second account signing in later inherits and uploads none of it', async () => {
      const { storage, pm } = boot('signedInAfterSignOut');

      await pm.attachAccountSyncProvider(new FakeServer().provider(), { accountId: A });
      await pm.endAccountSession({ flushPending: true });
      storage.removeItem(AUTH_SESSION_STORAGE_KEY);
      expect(pm.getItem(THEME)).toBeNull();
      const server = new FakeServer();

      await pm.attachAccountSyncProvider(server.provider(), { accountId: B });

      expect(pm.getItem(THEME)).not.toBe('light');
      expect(entryOf(storage, B, THEME)).toBeNull();
      expect(server.pushedKeys()).not.toContain(THEME);
    });

    it('signed in after an earlier sign-out: a failed first download keeps the account data on the device', async () => {
      const { storage, pm } = boot('signedInAfterSignOut');
      const server = new FakeServer();

      server.failPull = true;
      await pm.attachAccountSyncProvider(server.provider(), { accountId: A }).catch(() => undefined);
      const again = tab(storage);

      expect(again.getAppliedProfile()).toBe(A);
      expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 50 });
      expect(storage.getItem(THEME)).toBeNull();
    });

    /*
     * The order seen in the browser: the watchlist converts the moved v13 list into the new collection key when the
     * app starts, before the first download. That entry is stamped at boot, so it is newer than the account's lists.
     */
    describe('a list collection written at start-up, before the first download', () => {
      const LISTS = StorageKey.SATELLITE_LISTS;
      const collection = (lists: { name: string; sccNums: string[] }[]) => JSON.stringify({ version: '1.4', lists });
      const accountLists = collection([
        { name: 'Default', sccNums: ['58435'] },
        { name: 'Other', sccNums: ['39084'] },
      ]);
      const upgrade = async (deviceLists: string) => {
        const { storage, pm } = boot('signedInAfterSignOut');
        const server = new FakeServer();

        server.kv.set(LISTS, { v: accountLists, t: 10 });
        tick();
        pm.saveItem(LISTS, deviceLists);
        await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
        await settle(5000);

        return { storage, pm, server };
      };
      const namesOf = (raw: string | null | undefined) => (JSON.parse(raw ?? '{"lists":[]}') as { lists: { name: string; sccNums: string[] }[] }).lists;

      it('the same list as the account: the account keeps every list and nothing is uploaded for them', async () => {
        const { pm, server } = await upgrade(collection([{ name: 'Default', sccNums: ['58435'] }]));

        expect(namesOf(server.kv.get(LISTS)?.v)).toEqual(namesOf(accountLists));
        expect(namesOf(pm.getItem(LISTS))).toEqual(namesOf(accountLists));
        expect(server.pushedKeys()).not.toContain(LISTS);
      });

      it('an unsent list made on nothing whose lists the account all holds already: the account value, acknowledged, nothing to upload', () => {
        const pm = tab(new FakeStorage());
        const resolve = (
          pm as unknown as { resolveAgainstRemote_: (key: StorageKey, local: unknown, kv: unknown) => { v: string | null; t: number; ack?: number } }
        ).resolveAgainstRemote_.bind(pm);
        const formatted = JSON.stringify(JSON.parse(accountLists), null, 1);

        expect(resolve(LISTS, { v: collection([{ name: 'Default', sccNums: ['58435'] }]), t: 20, b: null }, { v: formatted, t: 10 })).toEqual({ v: formatted, t: 10, ack: 10 });
      });

      it('a different list of the same name: the account keeps its list and the converted one is kept beside it', async () => {
        const { pm, server } = await upgrade(collection([{ name: 'Default', sccNums: ['25544'] }]));
        const expected = [
          { name: 'Default', sccNums: ['58435'] },
          { name: 'Other', sccNums: ['39084'] },
          { name: 'Default (2)', sccNums: ['25544'] },
        ];

        expect(namesOf(server.kv.get(LISTS)?.v)).toEqual(expected);
        expect(namesOf(pm.getItem(LISTS))).toEqual(expected);
      });

      it('the same list in another order: nothing is added and nothing is uploaded for it', async () => {
        const { pm, server } = await upgrade(
          collection([
            { name: 'Other', sccNums: ['39084'] },
            { name: 'Default', sccNums: ['58435'] },
          ])
        );

        expect(namesOf(server.kv.get(LISTS)?.v)).toEqual(namesOf(accountLists));
        expect(namesOf(pm.getItem(LISTS))).toEqual(namesOf(accountLists));
      });

      it('an empty list of the same name: the account list keeps its entries and no copy is added', async () => {
        const { pm, server } = await upgrade(collection([{ name: 'Default', sccNums: [] }]));

        expect(namesOf(server.kv.get(LISTS)?.v)).toEqual(namesOf(accountLists));
        expect(namesOf(pm.getItem(LISTS))).toEqual(namesOf(accountLists));
      });

      it('a converted list the account lacks is added beside the account lists', async () => {
        const { pm, server } = await upgrade(collection([{ name: 'Mine', sccNums: ['25544'] }]));
        const expected = [...namesOf(accountLists), { name: 'Mine', sccNums: ['25544'] }];

        expect(namesOf(server.kv.get(LISTS)?.v)).toEqual(expected);
        expect(namesOf(pm.getItem(LISTS))).toEqual(expected);
      });

      it('an empty collection moved from v13 survives the first-sync drop of stored defaults, so no old list returns', async () => {
        const storage = v13(true);
        const empty = collection([]);

        storage.setItem(LISTS, empty);
        storage.setItem(WATCH, JSON.stringify(['25544']));
        const pm = tab(storage);

        await pm.attachAccountSyncProvider(new FakeServer().provider(), { accountId: A });

        expect(pm.getItem(LISTS)).toBe(empty);
      });
    });
  });

  it('a session copy that only this tab still holds after an explicit sign-out counts as signed out', () => {
    const storage = v13(false);
    const session = new FakeStorage();

    storage.setItem('kt-auth-explicit-logout', '1');
    session.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ user: { id: A } }));
    const pm = PersistenceManager.create({ storage, events: storage, locks: null, now, sessionStorage: session, cookieJar: null });

    expect(pm.getAppliedProfile()).toBe('');
    expect(pm.getItem(THEME)).toBe('light');
  });

  describe('a session that only the cookie mirror still holds', () => {
    const cookieOf = (id: string): { cookie: string } => ({ cookie: `other=1; kt_auth_session=${encodeURIComponent(JSON.stringify({ user: { id } }))}` });

    it('moves the data of the device into that account', () => {
      const storage = v13(false);
      const pm = PersistenceManager.create({ storage, events: storage, locks: null, now, cookieJar: cookieOf(A) });

      expect(pm.getAppliedProfile()).toBe(A);
      expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 50 });
    });

    it('treats an explicit logout as signed out even when the cookie is still there', () => {
      const storage = v13(false);

      storage.setItem('kt-auth-explicit-logout', '1');
      const pm = PersistenceManager.create({ storage, events: storage, locks: null, now, cookieJar: cookieOf(A) });

      expect(pm.getAppliedProfile()).toBe('');
    });

    it('ignores a cookie that is not a session', () => {
      const storage = v13(false);
      const pm = PersistenceManager.create({ storage, events: storage, locks: null, now, cookieJar: { cookie: 'kt_auth_session=%E0%A4%A' } });

      expect(pm.getAppliedProfile()).toBe('');
    });
  });
});

describe('a damaged profile record', () => {
  it('an account whose meta record is unreadable keeps its unsent edit at the next attach, and the guest does not win over it', async () => {
    const storage = new FakeStorage();
    const first = tab(storage);
    const server = new FakeServer();

    await first.attachAccountSyncProvider(server.provider(), { accountId: A });
    // An edit the server has not got yet
    first.saveItem(THEME, 'account-value');
    await first.detachAccountSyncProvider({ flushPending: false });
    storage.setItem(THEME, 'guest-value');
    storage.setItem(profileMetaKey(A), '{oops');
    server.kv.clear();
    server.pushes.length = 0;

    const second = tab(storage);

    expect(second.getAppliedProfile()).toBe(A);
    await second.attachAccountSyncProvider(server.provider(), { accountId: A });
    await settle(3000);

    expect(second.getItem(THEME)).toBe('account-value');
    expect(storage.getItem(THEME)).toBe('guest-value');
    expect(server.kv.get(THEME)?.v).toBe('account-value');
  });
});

describe('a write that storage refuses', () => {
  it('leaves the cache on the value storage holds, so a reader never sees a value that is not stored', () => {
    const storage = new FakeStorage();
    const pm = tab(storage);

    pm.saveItem(THEME, 'light');
    storage.failSet = (key) => key === THEME;
    pm.saveItem(THEME, 'dark');

    expect(storage.getItem(THEME)).toBe('light');
    expect(pm.getItem(THEME)).toBe('light');
    expect(pm.readStoredItem(THEME)).toBe('light');

    // The same value again is a fresh attempt, not an equal write skipped
    storage.failSet = null;
    pm.saveItem(THEME, 'dark');
    expect(storage.getItem(THEME)).toBe('dark');
  });

  it('a refused first write of a key leaves it absent in the cache too', () => {
    const storage = new FakeStorage();
    const pm = tab(storage);

    storage.failSet = () => true;
    pm.saveItem(THEME, 'dark');

    expect(pm.getItem(THEME)).toBeNull();
  });

  it('tells a signed-in user once per load that an account setting was not saved', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    await pm.attachAccountSyncProvider(new FakeServer().provider(), { accountId: A });
    storage.failSet = (key) => key.startsWith('v2-keepTrack-acct:');
    pm.saveItem(THEME, 'dark');
    pm.saveItem(MAP, 'other');
    pm.saveItem(THEME, 'dark');

    expect(warn.mock.calls.filter(([msg]) => msg === t7e('errorMsgs.Persistence.accountWriteFailed'))).toHaveLength(1);
    warn.mockRestore();
  });

  it('tells a guest once per load that a setting was not saved because storage is full', () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    storage.failSet = () => true;
    pm.saveItem(THEME, 'dark');
    pm.saveItem(MAP, 'other');
    pm.saveItem(DEVICE, '2');

    expect(warn.mock.calls.map(([msg]) => msg)).toEqual([t7e('errorMsgs.Persistence.writeFailed')]);
    warn.mockRestore();
  });

  it('applies the same rule in an account profile', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    pm.saveItem(THEME, 'light');
    storage.failSet = (key) => key.startsWith('v2-keepTrack-acct:');
    pm.saveItem(THEME, 'dark');

    expect(entryOf(storage, A, THEME)?.v).toBe('light');
    expect(pm.getItem(THEME)).toBe('light');
  });
});

describe('the start-up reset while signed in', () => {
  it('keeps an unsent account edit, and the next sign-in of that account uploads it', async () => {
    const storage = new FakeStorage();
    const first = tab(storage);
    const server = new FakeServer();

    server.kv.set(MAP, { v: 'server-map', t: 100 });
    await first.attachAccountSyncProvider(server.provider(), { accountId: A });
    storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ user: { id: A } }));
    server.failPush = true;
    tick();
    first.saveItem(THEME, 'unsent-edit');
    await settle(3000);
    expect(server.kv.get(THEME)).toBeUndefined();
    // The tab dies with the edit unsent; the next start fails and the user takes the reset
    await first.detachAccountSyncProvider({ flushPending: false });

    resetLocalData({ storage, session: null, cookies: null });

    expect(storage.getItem(AUTH_SESSION_STORAGE_KEY)).toBeNull();
    // What the server has leaves the device (the live device went from 144 keys to 2); the unsent edit stays
    expect(entryOf(storage, A, MAP)).toBeNull();
    expect(entryOf(storage, A, THEME)?.v).toBe('unsent-edit');
    const second = tab(storage);

    expect(second.getAppliedProfile()).toBe('');
    expect(second.getItem(THEME)).not.toBe('unsent-edit');
    server.failPush = false;
    tick();
    await second.attachAccountSyncProvider(server.provider(), { accountId: A });
    await settle(3000);

    expect(second.getItem(THEME)).toBe('unsent-edit');
    expect(server.kv.get(THEME)?.v).toBe('unsent-edit');
    expect(second.getItem(MAP)).toBe('server-map');
  });
});

describe('a v13 move whose marker storage cannot hold at first', () => {
  const LEGACY_IDS = 'v2-keepTrack-syncAccountIds';
  const MARKER = 'v2-keepTrack-migratingAccount';
  /** A signed-in v13 device with only a few characters free: the lease and the marker do not fit as they are. */
  const nearlyFull = (withLegacyIds: boolean) => {
    const storage = new FakeStorage();

    storage.setItem(THEME, 'light');
    storage.setItem(StorageKey.SYNC_META, JSON.stringify({ [THEME]: 50 }));
    storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ user: { id: A } }));
    if (withLegacyIds) {
      storage.setItem(LEGACY_IDS, JSON.stringify([A]));
    }
    storage.quota = storage.size() + 30;

    return storage;
  };

  it('frees its own lease and the v13 account-ids key so the marker fits; a reboot as a guest then finishes the move into the owner', async () => {
    const storage = nearlyFull(true);

    tab(storage);
    expect(storage.getItem(MARKER)).toBe(A);
    expect(storage.getItem(LEGACY_IDS)).toBeNull();

    // A signs out (the session goes), the device reboots signed out and storage has room again
    storage.removeItem(AUTH_SESSION_STORAGE_KEY);
    storage.quota = null;
    const guest = tab(storage);

    expect(guest.getAppliedProfile()).toBe('');
    expect(guest.getItem(THEME)).not.toBe('light');
    expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 50 });
    expect(storage.getItem(MARKER)).toBeNull();

    // Another account signs in on the same device: it gets none of it
    const server = new FakeServer();

    await guest.attachAccountSyncProvider(server.provider(), { accountId: B });
    await settle(3000);
    expect(guest.getItem(THEME)).not.toBe('light');
    expect(server.pushedKeys()).not.toContain(THEME);
  });

  it("a reboot as another user while the move still does not fit keeps the data the first account's", async () => {
    const storage = nearlyFull(true);

    tab(storage);
    storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ user: { id: B } }));
    const other = tab(storage);
    const server = new FakeServer();

    storage.quota = null;
    await other.attachAccountSyncProvider(server.provider(), { accountId: B });
    await settle(3000);

    expect(entryOf(storage, B, THEME)).toBeNull();
    expect(other.getItem(THEME)).not.toBe('light');
    expect(server.pushedKeys()).not.toContain(THEME);
    tab(storage);
    expect(entryOf(storage, A, THEME)).toEqual({ v: 'light', t: 50 });
  });

  it("with no marker and no pointer, a sign-in in the same boot runs the move for the boot's account first", async () => {
    const storage = nearlyFull(false);
    const pm = tab(storage);

    expect(storage.getItem(MARKER)).toBeNull();
    expect(storage.getItem(ACTIVE_PROFILE_KEY)).toBeNull();
    storage.quota = null;
    await pm.attachAccountSyncProvider(new FakeServer().provider(), { accountId: A });

    expect(entryOf(storage, A, THEME)?.v).toBe('light');
    expect(storage.getItem(THEME)).toBeNull();
    expect(pm.getItem(THEME)).toBe('light');
  });

  it("with no marker and no pointer, another account signing in in the same boot gets none of the boot account's data", async () => {
    const storage = nearlyFull(false);
    const pm = tab(storage);
    const server = new FakeServer();

    storage.quota = null;
    storage.removeItem(AUTH_SESSION_STORAGE_KEY);
    await pm.attachAccountSyncProvider(server.provider(), { accountId: B });
    await settle(3000);

    expect(entryOf(storage, B, THEME)).toBeNull();
    expect(pm.getItem(THEME)).not.toBe('light');
    expect(server.pushedKeys()).not.toContain(THEME);
    expect(entryOf(storage, A, THEME)?.v).toBe('light');
    // A later boot as a guest shows none of it either
    expect(tab(storage).getItem(THEME)).not.toBe('light');
  });

  it('with no marker and no pointer, a sign-in that still cannot run the move creates no profile', async () => {
    const storage = nearlyFull(false);
    const pm = tab(storage);

    await expect(pm.attachAccountSyncProvider(new FakeServer().provider(), { accountId: A })).rejects.toThrow();

    expect(storage.accountKeys(A)).toEqual([]);
    expect(storage.getItem(ACTIVE_PROFILE_KEY)).toBeNull();
    expect(storage.getItem(THEME)).toBe('light');
  });
});

describe('what a sign-in reports as changed (the restore notice)', () => {
  it('a tab whose pull commits after another tab signed the device in reports what changed on its own screen, before it heard the pointer', async () => {
    const storage = new FakeStorage();
    const first = tab(storage);
    // The second tab has not received the pointer's storage event yet when its own pull commits (browser event lag)
    const second = PersistenceManager.create({ storage: storage.fork(), locks: null, now });
    const server = new FakeServer();

    server.kv.set(THEME, { v: 'light', t: 100 });
    server.kv.set(MAP, { v: 'server-map', t: 100 });

    const signedIn = await first.attachAccountSyncProvider(server.provider('first'), { accountId: A });
    const followed = await second.attachAccountSyncProvider(server.provider('second'), { accountId: A });

    expect(signedIn).toEqual(expect.arrayContaining([THEME, MAP]));
    expect(signedIn).toHaveLength(2);
    // Which tab commits first is a race: the session, not the commit order, picks the tab that tells the user
    expect([...followed].sort()).toEqual([THEME, MAP].sort());
    expect(second.getItem(THEME)).toBe('light');
  });

  it('a tab that already followed the pointer to the account reports those changes with its own pull, once', async () => {
    const storage = new FakeStorage();
    const first = tab(storage);
    const second = tab(storage.fork());
    const server = new FakeServer();

    server.kv.set(THEME, { v: 'light', t: 100 });
    server.kv.set(MAP, { v: 'server-map', t: 100 });

    await first.attachAccountSyncProvider(server.provider('first'), { accountId: A });
    await settle(10);
    expect(second.getItem(THEME)).toBe('light');
    const followed = await second.attachAccountSyncProvider(server.provider('second'), { accountId: A });

    expect([...followed].sort()).toEqual([THEME, MAP].sort());
    await second.detachAccountSyncProvider({ flushPending: false });
    expect(await second.attachAccountSyncProvider(server.provider('second'), { accountId: A })).toEqual([]);
  });

  it('a later pull in an already signed-in tab still reports what the server changed', async () => {
    const storage = new FakeStorage();
    const pm = tab(storage);
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    await pm.detachAccountSyncProvider({ flushPending: false });
    server.kv.set(THEME, { v: 'light', t: 5_000_000 });

    expect(await pm.attachAccountSyncProvider(server.provider(), { accountId: A })).toEqual([THEME]);
  });
});

describe('a paused v13 move', () => {
  const MARKER = 'v2-keepTrack-migratingAccount';
  /** A move that stopped part way for account A: the theme moved, the map did not. */
  const paused = () => {
    const storage = new FakeStorage();

    storage.setItem(MARKER, A);
    storage.setItem(profileMetaKey(A), JSON.stringify({ v: 1, complete: false, createdAt: 1, lastPullAt: 0, pruneDefaults: true }));
    storage.setItem(profileEntryKey(A, THEME), JSON.stringify({ v: 'light', t: 50 }));
    storage.setItem(MAP, 'a-map');
    storage.setItem(DEVICE, 'high');

    return storage;
  };

  it('keeps an edit the user made to a moved key while paused when the move resumes', async () => {
    const storage = paused();

    // The paused app runs on the flat keys: the user sets the theme again
    storage.setItem(THEME, 'edited');
    storage.setItem(StorageKey.SYNC_META, JSON.stringify({ [THEME]: 2_000_000 }));
    storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ user: { id: A } }));
    const pm = tab(storage);

    expect(entryOf(storage, A, THEME)?.v).toBe('edited');
    expect(storage.getItem(THEME)).toBeNull();
    const server = new FakeServer();

    await pm.attachAccountSyncProvider(server.provider(), { accountId: A });
    await settle(3000);
    expect(server.kv.get(THEME)?.v).toBe('edited');
  });

  it('a sign-in that cannot resume the move says so once, however often the sync retries', async () => {
    const storage = paused();
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    storage.quota = storage.size() + 10;
    const pm = tab(storage);
    const server = new FakeServer();

    for (let attempt = 0; attempt < 3; attempt++) {
      await pm.attachAccountSyncProvider(server.provider(), { accountId: A }).catch(() => undefined);
    }

    expect(warn.mock.calls.filter(([msg]) => msg === t7e('errorMsgs.Persistence.migrationPaused'))).toHaveLength(1);
    warn.mockRestore();
  });

  it('keeps a removal the user made to a moved key while paused when the move resumes', () => {
    const storage = paused();

    storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify({ user: { id: A } }));
    storage.failSet = (key) => key === profileEntryKey(A, MAP);
    const pm = tab(storage);

    expect(pm.getAppliedProfile()).toBe('');
    // The paused app runs on the flat keys: the user sets the theme again, then removes it
    tick();
    pm.saveItem(THEME, 'edited');
    tick();
    pm.removeItem(THEME);
    storage.failSet = null;
    const resumed = tab(storage);

    expect(resumed.getAppliedProfile()).toBe(A);
    expect(entryOf(storage, A, MAP)?.v).toBe('a-map');
    expect(entryOf(storage, A, THEME)?.v ?? null).toBeNull();
    expect(resumed.getItem(THEME)).toBeNull();
  });

  it('Clear Local Data finishes the move first, so the account keeps its data', () => {
    const storage = paused();

    storage.quota = storage.size() + 10;
    const pm = tab(storage);

    expect(storage.getItem(MARKER)).toBe(A);
    storage.quota = null;
    pm.clear();

    expect(entryOf(storage, A, MAP)?.v).toBe('a-map');
    expect(storage.getItem(MAP)).toBeNull();
    expect(storage.getItem(DEVICE)).toBeNull();
  });

  it('Clear Local Data that still cannot finish the move leaves the data the move owns', () => {
    const storage = paused();

    storage.quota = storage.size() + 10;
    const pm = tab(storage);

    pm.clear();

    expect(storage.getItem(MAP)).toBe('a-map');
    expect(storage.getItem(MARKER)).toBe(A);
    expect(storage.getItem(DEVICE)).toBeNull();
  });
});
