import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { registerAccountMergeHook, resetAccountMergeHooks } from '@app/engine/persistence/storage-scope';
import { vi } from 'vitest';

/** A provider whose pull can fail, hang until released, or answer from `remote` (the account row). */
class ScriptedProvider implements AccountSyncProvider {
  remote = new Map<StorageKey, AccountKvEntry>();
  pushed: Map<StorageKey, AccountKvEntry>[] = [];
  failNextPulls = 0;
  failPushes = false;
  hold = false;
  private release_: (() => void) | null = null;
  private reject_: ((e: Error) => void) | null = null;

  pull(): Promise<Map<StorageKey, AccountKvEntry>> {
    if (this.failNextPulls > 0) {
      this.failNextPulls--;

      return Promise.reject(new Error('offline'));
    }
    if (this.hold) {
      return new Promise((resolve, reject) => {
        this.release_ = () => resolve(new Map(this.remote));
        this.reject_ = reject;
      });
    }

    return Promise.resolve(new Map(this.remote));
  }

  releasePull(): void {
    this.release_?.();
    this.release_ = null;
  }

  failPull(): void {
    this.reject_?.(new Error('server error'));
    this.reject_ = null;
  }

  push(entries: Map<StorageKey, AccountKvEntry>): Promise<void> {
    if (this.failPushes) {
      return Promise.reject(new Error('offline'));
    }
    this.pushed.push(new Map(entries));
    for (const [key, entry] of entries) {
      this.remote.set(key, entry);
    }

    return Promise.resolve();
  }

  /** Every value this provider ever uploaded for `key`. */
  uploaded(key: StorageKey): (string | null)[] {
    return this.pushed.filter((batch) => batch.has(key)).map((batch) => batch.get(key)?.v ?? null);
  }
}

const ACCOUNT_A = 'account-a';
const ACCOUNT_B = 'account-b';

const unionCounters = (local: string | null, remote: string | null): string | null => {
  const l = JSON.parse(local ?? '{}') as Record<string, number>;
  const r = JSON.parse(remote ?? '{}') as Record<string, number>;
  const merged: Record<string, number> = { ...l };

  for (const [k, v] of Object.entries(r)) {
    merged[k] = Math.max(merged[k] ?? 0, v);
  }

  return JSON.stringify(merged);
};

/** A page reload: the singleton is rebuilt from localStorage, nothing is detached. */
const reload = (): PersistenceManager => {
  PersistenceManager.resetInstance();

  return PersistenceManager.getInstance();
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 3));

/** A signs in on this device, syncs completely and signs out cleanly. */
const syncAsA = async (pm: PersistenceManager, remote: [StorageKey, string][]): Promise<ScriptedProvider> => {
  const providerA = new ScriptedProvider();

  for (const [key, v] of remote) {
    providerA.remote.set(key, { v, t: 100 });
  }
  await pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A });

  return providerA;
};

describe('PersistenceManager account sync: edits held while the first merge is pending', () => {
  beforeEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
    resetAccountMergeHooks();
  });

  it("shared device: one satellite added during B's pending pull reaches B alone, never A's leftover list", async () => {
    let pm = PersistenceManager.getInstance();

    await syncAsA(pm, [[StorageKey.WATCHLIST_LIST, '["25544","43013"]']]);
    await pm.detachAccountSyncProvider({ flushPending: true });
    await tick();
    pm = reload();

    const providerB = new ScriptedProvider();

    providerB.hold = true;
    const run = pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    // The watchlist plugin re-serialises the whole list it shows: A's leftovers plus one new satellite
    pm.saveItem(StorageKey.WATCHLIST_LIST, '["25544","43013","90001"]');
    providerB.releasePull();
    await run;

    expect(JSON.parse(pm.getItem(StorageKey.WATCHLIST_LIST) ?? '[]')).toEqual(['90001']);
    expect(providerB.uploaded(StorageKey.WATCHLIST_LIST)).toEqual(['["90001"]']);
  });

  it("first sign-in: an item the guest adds during the pending pull joins the account's list, which is not replaced", async () => {
    localStorage.setItem(StorageKey.CUSTOM_SENSORS, '{"version":1,"sensors":[{"id":"g1","name":"Guest site"}]}');
    const pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.CUSTOM_SENSORS, { v: '{"version":1,"sensors":[{"id":"a1","name":"Account site"}]}', t: 100 });
    provider.hold = true;
    const run = pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    pm.saveItem(StorageKey.CUSTOM_SENSORS, '{"version":1,"sensors":[{"id":"g1","name":"Guest site"},{"id":"g2","name":"New site"}]}');
    provider.releasePull();
    await run;

    const expected = {
      version: 1,
      sensors: [
        { id: 'a1', name: 'Account site' },
        { id: 'g2', name: 'New site' },
      ],
    };

    expect(JSON.parse(pm.getItem(StorageKey.CUSTOM_SENSORS) ?? '{}')).toEqual(expected);
    expect(provider.uploaded(StorageKey.CUSTOM_SENSORS).map((v) => JSON.parse(v ?? 'null'))).toEqual([expected]);
  });

  it('a nested list edit (one satellite into a named list) carries only that satellite', async () => {
    localStorage.setItem(StorageKey.SATELLITE_LISTS, '{"version":2,"lists":[{"name":"Main","satellites":["1","2"]}]}');
    const pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.SATELLITE_LISTS, { v: '{"version":2,"lists":[{"name":"Main","satellites":["7"]}]}', t: 100 });
    provider.hold = true;
    const run = pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    pm.saveItem(StorageKey.SATELLITE_LISTS, '{"version":2,"lists":[{"name":"Main","satellites":["1","2","3"]},{"name":"New","satellites":["9"]}]}');
    provider.releasePull();
    await run;

    expect(JSON.parse(pm.getItem(StorageKey.SATELLITE_LISTS) ?? '{}')).toEqual({
      version: 2,
      lists: [
        { name: 'Main', satellites: ['7', '3'] },
        { name: 'New', satellites: ['9'] },
      ],
    });
  });

  it('achievement counters changed during the pending pull merge by union, never overwrite the account', async () => {
    registerAccountMergeHook(StorageKey.ACHIEVEMENT_COUNTERS, unionCounters);
    localStorage.setItem(StorageKey.ACHIEVEMENT_COUNTERS, '{"n":1}');
    const pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.ACHIEVEMENT_COUNTERS, { v: '{"n":10,"m":4}', t: 100 });
    provider.hold = true;
    const run = pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    pm.saveItem(StorageKey.ACHIEVEMENT_COUNTERS, '{"n":2}');
    provider.releasePull();
    await run;

    expect(JSON.parse(provider.remote.get(StorageKey.ACHIEVEMENT_COUNTERS)?.v ?? '{}')).toEqual({ n: 10, m: 4 });
    expect(JSON.parse(pm.getItem(StorageKey.ACHIEVEMENT_COUNTERS) ?? '{}')).toEqual({ n: 10, m: 4 });
  });

  it('a scalar edit held through a failed first pull and a reload still wins the merge once the pull succeeds', async () => {
    let pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });
    provider.failNextPulls = 1;
    await expect(pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A })).rejects.toThrow('offline');
    pm.saveItem(StorageKey.COLOR_SCHEME, 'SunlightColorScheme');
    expect(provider.pushed).toEqual([]);

    pm = reload();
    await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
    expect(provider.remote.get(StorageKey.COLOR_SCHEME)?.v).toBe('SunlightColorScheme');
    // Applied once: the next attach has nothing held
    expect(JSON.parse(localStorage.getItem(StorageKey.SYNC_ACCOUNT_IDS) ?? '{}').held ?? {}).toEqual({});
  });

  it('an edit made while the marker is being written after the merge is uploaded, not parked', async () => {
    const pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    const run = pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    // The pull resolves at once; the edit lands while the merged values are being persisted
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    pm.saveItem(StorageKey.DISPLAY_TIME_ZONE, 'Europe/Warsaw');
    await run;
    await pm.detachAccountSyncProvider({ flushPending: true });

    expect(provider.uploaded(StorageKey.DISPLAY_TIME_ZONE)).toEqual(['Europe/Warsaw']);
  });
});

describe('PersistenceManager account sync: who owns local data without a clean sign-out', () => {
  beforeEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
    resetAccountMergeHooks();
  });

  /** A synced earlier; on this load A's attach does not complete (pull pending or failed) and A signs out. */
  const aSignsOutBeforeItsPullCompletes = async (how: 'pending' | 'failed'): Promise<PersistenceManager> => {
    let pm = PersistenceManager.getInstance();

    await syncAsA(pm, [
      [StorageKey.COLOR_SCHEME, 'CelestrakColorScheme'],
      [StorageKey.FAVORITES_LIST, '["a-fav"]'],
    ]);
    pm = reload();
    const providerA = new ScriptedProvider();

    if (how === 'failed') {
      providerA.failNextPulls = 1;
      await expect(pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A })).rejects.toThrow('offline');
    } else {
      providerA.hold = true;
      pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A }).catch(() => undefined);
    }
    await pm.detachAccountSyncProvider({ flushPending: false });

    return pm;
  };

  const guestEditsThenBSignsIn = async (pm: PersistenceManager) => {
    await tick();
    pm.saveItem(StorageKey.WATCHLIST_LIST, '["guest-sat"]');
    pm.saveItem(StorageKey.COLOR_SCHEME, 'SunlightColorScheme');
    const providerB = new ScriptedProvider();

    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'ObjectTypeColorScheme', t: 50 });

    return { providerB, run: () => pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B }) };
  };

  const expectGuestKeptAndAOut = (pm: PersistenceManager, providerB: ScriptedProvider) => {
    // The guest's own list stays and seeds B (B has none); B's stored colour scheme wins the first sign-in
    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBe('["guest-sat"]');
    expect(providerB.uploaded(StorageKey.WATCHLIST_LIST)).toEqual(['["guest-sat"]']);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('ObjectTypeColorScheme');
    // A's favourites are A's: removed here, never uploaded to B
    expect(pm.getItem(StorageKey.FAVORITES_LIST)).toBeNull();
    expect(providerB.uploaded(StorageKey.FAVORITES_LIST)).toEqual([]);
  };

  it('sign-out while the pull is still pending', async () => {
    const pm = await aSignsOutBeforeItsPullCompletes('pending');
    const { providerB, run } = await guestEditsThenBSignsIn(pm);

    await run();
    expectGuestKeptAndAOut(pm, providerB);
  });

  it('sign-out after the pull failed', async () => {
    const pm = await aSignsOutBeforeItsPullCompletes('failed');
    const { providerB, run } = await guestEditsThenBSignsIn(pm);

    await run();
    expectGuestKeptAndAOut(pm, providerB);
  });

  it('session expiry with no logout call (the next load simply has no session)', async () => {
    let pm = PersistenceManager.getInstance();

    await syncAsA(pm, [
      [StorageKey.COLOR_SCHEME, 'CelestrakColorScheme'],
      [StorageKey.FAVORITES_LIST, '["a-fav"]'],
    ]);
    pm = reload();
    const { providerB, run } = await guestEditsThenBSignsIn(pm);

    await run();
    expectGuestKeptAndAOut(pm, providerB);
  });

  it('reloads between the sign-out, the guest edits and the next sign-in', async () => {
    let pm = await aSignsOutBeforeItsPullCompletes('pending');

    pm = reload();
    await tick();
    pm.saveItem(StorageKey.WATCHLIST_LIST, '["guest-sat"]');
    pm.saveItem(StorageKey.COLOR_SCHEME, 'SunlightColorScheme');
    pm = reload();
    const providerB = new ScriptedProvider();

    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'ObjectTypeColorScheme', t: 50 });
    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });
    expectGuestKeptAndAOut(pm, providerB);
  });

  it("A's edit held during its failed pull goes to A on its next sign-in, never to B in between", async () => {
    let pm = PersistenceManager.getInstance();

    await syncAsA(pm, [[StorageKey.COLOR_SCHEME, 'CelestrakColorScheme']]);
    pm = reload();
    const providerA = new ScriptedProvider();

    providerA.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });
    providerA.failNextPulls = 1;
    await expect(pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A })).rejects.toThrow('offline');
    pm.saveItem(StorageKey.COLOR_SCHEME, 'SunlightColorScheme');
    await pm.detachAccountSyncProvider({ flushPending: false });

    const providerB = new ScriptedProvider();

    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });
    expect(providerB.uploaded(StorageKey.COLOR_SCHEME)).toEqual([]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBeNull();
    await pm.detachAccountSyncProvider({ flushPending: true });

    pm = reload();
    await pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A });
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
    expect(providerA.remote.get(StorageKey.COLOR_SCHEME)?.v).toBe('SunlightColorScheme');
  });
});

describe('PersistenceManager account sync: held-edit age and expiry, owner tags after the first merge', () => {
  const DAY_MS = 86_400_000;

  beforeEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
    resetAccountMergeHooks();
    vi.useRealTimers();
  });

  /** B's first pull fails and the user picks a colour scheme: the edit is held for B. */
  const heldSchemeForB = async (): Promise<PersistenceManager> => {
    const pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.failNextPulls = 1;
    await expect(pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_B })).rejects.toThrow('offline');
    pm.saveItem(StorageKey.COLOR_SCHEME, 'GroupColorScheme');
    await tick();

    return pm;
  };

  it('a held scalar edit loses to an account change made after it', async () => {
    let pm = await heldSchemeForB();
    const providerB = new ScriptedProvider();

    // Another device of B sets a scheme an hour after the held edit
    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'SunlightColorScheme', t: Date.now() + 3_600_000 });
    pm = reload();
    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
    expect(providerB.uploaded(StorageKey.COLOR_SCHEME)).toEqual([]);
  });

  it('a held scalar edit still beats an account change made before it', async () => {
    let pm = await heldSchemeForB();
    const providerB = new ScriptedProvider();

    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'SunlightColorScheme', t: Date.now() - 3_600_000 });
    pm = reload();
    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('GroupColorScheme');
    expect(providerB.uploaded(StorageKey.COLOR_SCHEME)).toEqual(['GroupColorScheme']);
  });

  it('held edits of an account not signed in on this device for 30 days are dropped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    let pm = await heldSchemeForB();
    const providerB = new ScriptedProvider();

    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'SunlightColorScheme', t: 100 });
    vi.setSystemTime(new Date(Date.now() + 31 * DAY_MS));
    pm = reload();
    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
    expect(providerB.uploaded(StorageKey.COLOR_SCHEME)).toEqual([]);
    expect(JSON.parse(localStorage.getItem(StorageKey.SYNC_ACCOUNT_IDS) ?? '{}').held?.[ACCOUNT_B]).toBeUndefined();
  });

  it('held edits of an account signed in within 30 days are kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    let pm = await heldSchemeForB();
    const providerB = new ScriptedProvider();

    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'SunlightColorScheme', t: 100 });
    vi.setSystemTime(new Date(Date.now() + 29 * DAY_MS));
    pm = reload();
    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('GroupColorScheme');
  });

  it('a key a later merge brings in is tagged to the account, so a skewed stamp never makes it guest data', async () => {
    let pm = PersistenceManager.getInstance();
    const providerA = await syncAsA(pm, [[StorageKey.COLOR_SCHEME, 'CelestrakColorScheme']]);

    // Another device of A, with a clock an hour fast, adds a favourite; this device's next sync brings it in
    providerA.remote.set(StorageKey.FAVORITES_LIST, { v: '["a-fav"]', t: Date.now() + 3_600_000 });
    await pm.syncAccountNow();
    expect(pm.getItem(StorageKey.FAVORITES_LIST)).toBe('["a-fav"]');
    await pm.detachAccountSyncProvider({ flushPending: true });
    await tick();
    pm = reload();

    const providerB = new ScriptedProvider();

    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.FAVORITES_LIST)).toBeNull();
    expect(providerB.uploaded(StorageKey.FAVORITES_LIST)).toEqual([]);
  });

  it("untagged counters of the previous account edited during B's pending pull are never united into B", async () => {
    registerAccountMergeHook(StorageKey.ACHIEVEMENT_COUNTERS, unionCounters);
    let pm = PersistenceManager.getInstance();

    await syncAsA(pm, [[StorageKey.ACHIEVEMENT_COUNTERS, '{"n":50}']]);
    // Data written before owner tags existed: drop the tags, and A's session lapses with no sign-out
    const marker = JSON.parse(localStorage.getItem(StorageKey.SYNC_ACCOUNT_IDS) ?? '{}');

    delete marker.owners;
    localStorage.setItem(StorageKey.SYNC_ACCOUNT_IDS, JSON.stringify(marker));
    pm = reload();

    const providerB = new ScriptedProvider();

    providerB.remote.set(StorageKey.ACHIEVEMENT_COUNTERS, { v: '{"n":1}', t: 100 });
    providerB.hold = true;
    const run = pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    pm.saveItem(StorageKey.ACHIEVEMENT_COUNTERS, '{"n":51}');
    providerB.releasePull();
    await run;

    expect(JSON.parse(providerB.remote.get(StorageKey.ACHIEVEMENT_COUNTERS)?.v ?? '{}')).toEqual({ n: 1 });
  });
});

describe('PersistenceManager account sync: sign-out removes the account data from the device', () => {
  beforeEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
    resetAccountMergeHooks();
  });

  const guestThenA = async (): Promise<{ pm: PersistenceManager; providerA: ScriptedProvider }> => {
    const pm = PersistenceManager.getInstance();

    pm.saveItem(StorageKey.WATCHLIST_LIST, '["guest-1"]');
    pm.saveItem(StorageKey.SETTINGS_SEARCH_LIMIT, '50');
    await tick();
    const providerA = new ScriptedProvider();

    providerA.remote.set(StorageKey.WATCHLIST_LIST, { v: '["25544","43013"]', t: 100 });
    providerA.remote.set(StorageKey.FAVORITES_LIST, { v: '["a-fav"]', t: 100 });
    await pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A });

    return { pm, providerA };
  };

  it('sign-out restores the guest values live and removes every key the guest never set', async () => {
    const { pm } = await guestThenA();

    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBe('["25544","43013"]');
    const changed = await pm.endAccountSession({ flushPending: true });

    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBe('["guest-1"]');
    expect(pm.getItem(StorageKey.SETTINGS_SEARCH_LIMIT)).toBe('50');
    expect(pm.getItem(StorageKey.FAVORITES_LIST)).toBeNull();
    expect(localStorage.getItem(StorageKey.FAVORITES_LIST)).toBeNull();
    expect(changed).toEqual(expect.arrayContaining([StorageKey.WATCHLIST_LIST, StorageKey.FAVORITES_LIST]));
  });

  it('a guest editing a list after sign-out edits only the guest list; the next account never sees the first account data', async () => {
    let { pm } = await guestThenA();

    await pm.endAccountSession({ flushPending: true });
    pm.saveItem(StorageKey.WATCHLIST_LIST, '["guest-1","90001"]');
    await tick();
    pm = reload();
    const providerB = new ScriptedProvider();

    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBe('["guest-1","90001"]');
    expect(providerB.uploaded(StorageKey.WATCHLIST_LIST)).toEqual(['["guest-1","90001"]']);
    expect(providerB.uploaded(StorageKey.FAVORITES_LIST)).toEqual([]);
    expect(pm.getItem(StorageKey.FAVORITES_LIST)).toBeNull();
  });

  it('the same account signing in again gets its account values back, not the guest values', async () => {
    const { pm, providerA } = await guestThenA();

    await pm.endAccountSession({ flushPending: true });
    pm.saveItem(StorageKey.SETTINGS_SEARCH_LIMIT, '70');
    await tick();
    providerA.remote.set(StorageKey.SETTINGS_SEARCH_LIMIT, { v: '90', t: 100 });
    await pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A });

    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBe('["25544","43013"]');
    expect(pm.getItem(StorageKey.FAVORITES_LIST)).toBe('["a-fav"]');
    expect(pm.getItem(StorageKey.SETTINGS_SEARCH_LIMIT)).toBe('90');
  });

  it('an edit that could not be uploaded at sign-out is held for the account and applied at its next sign-in', async () => {
    const { pm, providerA } = await guestThenA();

    providerA.failPushes = true;
    pm.saveItem(StorageKey.FAVORITES_LIST, '["a-fav","a-fav-2"]');
    await pm.endAccountSession({ flushPending: true, flushTimeoutMs: 50 });

    expect(pm.getItem(StorageKey.FAVORITES_LIST)).toBeNull();
    providerA.failPushes = false;
    await pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A });

    expect(JSON.parse(pm.getItem(StorageKey.FAVORITES_LIST) ?? '[]')).toEqual(['a-fav', 'a-fav-2']);
    expect(providerA.remote.get(StorageKey.FAVORITES_LIST)?.v).toBe('["a-fav","a-fav-2"]');
  });

  it('sign-out while the first pull is pending keeps the guest data and holds the edit for the account', async () => {
    const pm = PersistenceManager.getInstance();

    pm.saveItem(StorageKey.WATCHLIST_LIST, '["guest-1"]');
    await tick();
    const providerA = new ScriptedProvider();

    providerA.hold = true;
    pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A }).catch(() => undefined);
    pm.saveItem(StorageKey.COLOR_SCHEME, 'GroupColorScheme');
    await pm.endAccountSession({ flushPending: true, flushTimeoutMs: 50 });

    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBe('["guest-1"]');
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBeNull();
    expect(Object.keys(JSON.parse(localStorage.getItem(StorageKey.SYNC_ACCOUNT_IDS) ?? '{}').held?.[ACCOUNT_A] ?? {})).toEqual([StorageKey.COLOR_SCHEME]);
  });

  it('a second tab reloads the values the signing-out tab restored', async () => {
    const { pm } = await guestThenA();
    const signingOutTab = pm;

    await signingOutTab.endAccountSession({ flushPending: true });
    // The other tab still holds A's values in its cache
    const otherTab = reload();

    (otherTab as unknown as { cache_: Map<string, string> }).cache_.set(StorageKey.FAVORITES_LIST, '["a-fav"]');
    const changed = await otherTab.endAccountSession({ flushPending: false, accountId: ACCOUNT_A });

    expect(otherTab.getItem(StorageKey.FAVORITES_LIST)).toBeNull();
    expect(changed).toContain(StorageKey.FAVORITES_LIST);
  });
});
