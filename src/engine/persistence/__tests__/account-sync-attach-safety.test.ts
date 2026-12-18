import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { registerAccountMergeHook, resetAccountMergeHooks } from '@app/engine/persistence/storage-scope';
import { vi } from 'vitest';

/** A provider whose pull can fail, hang until released, or answer from `remote`. */
class ScriptedProvider implements AccountSyncProvider {
  remote = new Map<StorageKey, AccountKvEntry>();
  pushed: Map<StorageKey, AccountKvEntry>[] = [];
  failNextPulls = 0;
  private release_: (() => void) | null = null;
  hold = false;

  pull(): Promise<Map<StorageKey, AccountKvEntry>> {
    if (this.failNextPulls > 0) {
      this.failNextPulls--;

      return Promise.reject(new Error('offline'));
    }
    if (this.hold) {
      return new Promise((resolve) => {
        this.release_ = () => resolve(new Map(this.remote));
      });
    }

    return Promise.resolve(new Map(this.remote));
  }

  releasePull(): void {
    this.release_?.();
    this.release_ = null;
  }

  push(entries: Map<StorageKey, AccountKvEntry>): Promise<void> {
    this.pushed.push(new Map(entries));
    for (const [key, entry] of entries) {
      this.remote.set(key, entry);
    }

    return Promise.resolve();
  }

  pushedKey(key: StorageKey): boolean {
    return this.pushed.some((batch) => batch.has(key));
  }
}

const ACCOUNT_A = 'account-a';
const ACCOUNT_B = 'account-b';

const seedLocal = (key: StorageKey, value: string, t: number) => {
  localStorage.setItem(key, value);
  const meta = JSON.parse(localStorage.getItem(StorageKey.SYNC_META) ?? '{}') as Record<string, number>;

  meta[key] = t;
  localStorage.setItem(StorageKey.SYNC_META, JSON.stringify(meta));
};

const flushMicrotasks = async () => {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
};

/** Reads the marker the way any tab would: straight from localStorage. */
const readMarker = (): { ids: string[]; last?: string; detachedAt?: number } => {
  const parsed: unknown = JSON.parse(localStorage.getItem(StorageKey.SYNC_ACCOUNT_IDS) ?? '{"ids":[]}');

  return Array.isArray(parsed) ? { ids: parsed as string[] } : (parsed as { ids: string[]; last?: string; detachedAt?: number });
};

describe('PersistenceManager account sync: no upload before the first complete merge', () => {
  let pm: PersistenceManager;

  beforeEach(() => {
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
    resetAccountMergeHooks();
  });

  it('a failed first pull leaves no upload path: edits, retries and "Sync now" never push guest values over the account', async () => {
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', Date.now());
    pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });
    provider.failNextPulls = 1;

    // The app does not detach after a failed attach: the provider stays registered
    await expect(pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A })).rejects.toThrow('offline');

    vi.useFakeTimers();
    pm.saveItem(StorageKey.DISPLAY_TIME_ZONE, 'Europe/Warsaw');
    vi.advanceTimersByTime(120_000);
    await flushMicrotasks();
    vi.useRealTimers();

    // The automatic retry / "Sync now" path
    const retried = await pm.syncAccountNow();

    expect(retried).toBeNull();
    expect(provider.pushed).toEqual([]);
    expect(provider.remote.get(StorageKey.COLOR_SCHEME)?.v).toBe('CelestrakColorScheme');
    expect(readMarker().ids).toEqual([]);

    // The caller re-attaches when syncAccountNow returns null: the account wins
    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toContain(StorageKey.COLOR_SCHEME);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('CelestrakColorScheme');
    expect(provider.pushedKey(StorageKey.COLOR_SCHEME)).toBe(false);
    expect(readMarker().ids).toEqual([ACCOUNT_A]);
  });

  it('drops a superseded pull: an attach re-run mid-pull (token refresh, second sign-in event) never pushes from the old run', async () => {
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', Date.now());
    pm = PersistenceManager.getInstance();
    const first = new ScriptedProvider();
    const second = new ScriptedProvider();

    first.hold = true;
    second.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });

    const firstRun = pm.attachAccountSyncProvider(first, { accountId: ACCOUNT_A });
    const secondRun = pm.attachAccountSyncProvider(second, { accountId: ACCOUNT_A });

    await expect(secondRun).resolves.toContain(StorageKey.COLOR_SCHEME);
    // The stale pull answers late with an empty account
    first.releasePull();
    await expect(firstRun).rejects.toThrow();

    expect(first.pushed).toEqual([]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('CelestrakColorScheme');
    expect(readMarker().ids).toEqual([ACCOUNT_A]);
  });

  it('drops the pull when the user signs out while it is in flight: no merge, no push, no marker', async () => {
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', Date.now());
    pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.hold = true;
    const run = pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    await pm.detachAccountSyncProvider({ flushPending: false });
    provider.releasePull();
    await expect(run).rejects.toThrow();

    expect(provider.pushed).toEqual([]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('ObjectTypeColorScheme');
    expect(readMarker().ids).toEqual([]);
  });

  it('keeps an edit made while the first pull is pending: no revert, uploaded after the merge, no flip on the next sync', async () => {
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });
    provider.remote.set(StorageKey.EARTH_PRESET, { v: 'night', t: 100 });
    provider.hold = true;

    vi.useFakeTimers();
    const run = pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    pm.saveItem(StorageKey.COLOR_SCHEME, 'SunlightColorScheme');
    vi.advanceTimersByTime(5000);
    await flushMicrotasks();

    // Nothing leaves the device before the merge
    expect(provider.pushed).toEqual([]);
    vi.useRealTimers();

    provider.releasePull();
    const changed = await run;

    // The user's latest choice survives; the untouched key follows the account
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
    expect(pm.getItem(StorageKey.EARTH_PRESET)).toBe('night');
    expect(changed).not.toContain(StorageKey.COLOR_SCHEME);
    expect(provider.remote.get(StorageKey.COLOR_SCHEME)?.v).toBe('SunlightColorScheme');

    provider.hold = false;
    const next = await pm.syncAccountNow();

    expect(next).toEqual([]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
  });
});

describe('PersistenceManager account sync: upgrade from the previous sync implementation', () => {
  beforeEach(() => {
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
  });

  it('treats a restored session with a previous successful sync (USER_LAST_SYNCED, no marker yet) as already attached', async () => {
    localStorage.setItem(StorageKey.USER_LAST_SYNCED, '1700000000000');
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    const pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });

    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A, isRestoredSession: true });

    // Newest wins: the newer local value stays and is uploaded
    expect(changed).toEqual([]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('ObjectTypeColorScheme');
    expect(provider.remote.get(StorageKey.COLOR_SCHEME)?.v).toBe('ObjectTypeColorScheme');
    expect(readMarker()).toMatchObject({ ids: [ACCOUNT_A], last: ACCOUNT_A });
  });

  /** Attaches account A against an older account value, with or without the upgrade proof; returns the value kept. */
  const attachUpgrade = async (options: { lastSynced: boolean; isRestoredSession: boolean }): Promise<string | null> => {
    localStorage.clear();
    PersistenceManager.resetInstance();
    if (options.lastSynced) {
      localStorage.setItem(StorageKey.USER_LAST_SYNCED, '1700000000000');
    }
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    const pm = PersistenceManager.getInstance();
    const provider = new ScriptedProvider();

    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });
    await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A, isRestoredSession: options.isRestoredSession });
    const kept = pm.getItem(StorageKey.COLOR_SCHEME);

    await pm.detachAccountSyncProvider({ flushPending: false });

    return kept;
  };

  it('a session without proof of a prior sync follows the first-attach rule, while the same session with proof keeps the newer local value', async () => {
    // Control: the proof is honoured, so the newer local value stays
    expect(await attachUpgrade({ lastSynced: true, isRestoredSession: true })).toBe('ObjectTypeColorScheme');
    // Same restored session without USER_LAST_SYNCED: the account wins
    expect(await attachUpgrade({ lastSynced: false, isRestoredSession: true })).toBe('CelestrakColorScheme');
    expect(readMarker()).toMatchObject({ ids: [ACCOUNT_A], last: ACCOUNT_A });
  });

  it('a fresh sign-in (not a restored session) never counts USER_LAST_SYNCED as proof, while a restored session does', async () => {
    expect(await attachUpgrade({ lastSynced: true, isRestoredSession: true })).toBe('ObjectTypeColorScheme');
    expect(await attachUpgrade({ lastSynced: true, isRestoredSession: false })).toBe('CelestrakColorScheme');
  });
});

describe('PersistenceManager account sync: shared device (a different account was attached last)', () => {
  let pm: PersistenceManager;

  beforeEach(() => {
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
    resetAccountMergeHooks();
  });

  const signInAndOutAsA = async () => {
    const providerA = new ScriptedProvider();

    providerA.remote.set(StorageKey.WATCHLIST_LIST, { v: '["25544"]', t: 100 });
    providerA.remote.set(StorageKey.CUSTOM_SENSORS, { v: '[{"name":"A-site"}]', t: 100 });
    providerA.remote.set(StorageKey.ACHIEVEMENT_COUNTERS, { v: '{"n":7}', t: 100 });
    pm = PersistenceManager.getInstance();
    await pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A });
    await pm.detachAccountSyncProvider({ flushPending: true });
  };

  it("never uploads the previous account's leftovers into a new account; keys the new account never stored reset", async () => {
    registerAccountMergeHook(StorageKey.ACHIEVEMENT_COUNTERS, (local, remote) => {
      const l = JSON.parse(local ?? '{"n":0}') as { n: number };
      const r = JSON.parse(remote ?? '{"n":0}') as { n: number };

      return JSON.stringify({ n: Math.max(l.n, r.n) });
    });
    await signInAndOutAsA();
    const providerB = new ScriptedProvider();

    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'SunlightColorScheme', t: 100 });

    const changed = await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBeNull();
    expect(pm.getItem(StorageKey.CUSTOM_SENSORS)).toBeNull();
    expect(pm.getItem(StorageKey.ACHIEVEMENT_COUNTERS)).toBeNull();
    expect(changed).toEqual(expect.arrayContaining([StorageKey.COLOR_SCHEME, StorageKey.WATCHLIST_LIST, StorageKey.CUSTOM_SENSORS]));
    expect(providerB.pushed).toEqual([]);
    expect(readMarker()).toMatchObject({ last: ACCOUNT_B });
  });

  it('a guest edit made after the previous account signed out still seeds the new account', async () => {
    await signInAndOutAsA();
    await new Promise((resolve) => setTimeout(resolve, 5));
    pm.saveItem(StorageKey.DISPLAY_TIME_ZONE, 'Europe/Warsaw');
    const providerB = new ScriptedProvider();

    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(pm.getItem(StorageKey.DISPLAY_TIME_ZONE)).toBe('Europe/Warsaw');
    expect(providerB.remote.get(StorageKey.DISPLAY_TIME_ZONE)?.v).toBe('Europe/Warsaw');
    expect(providerB.pushedKey(StorageKey.WATCHLIST_LIST)).toBe(false);
  });

  it('switching back to an account seen before on this device still keeps the other account out of it', async () => {
    await signInAndOutAsA();
    const providerB = new ScriptedProvider();

    await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });
    pm.saveItem(StorageKey.CUSTOM_SENSORS, '[{"name":"B-site"}]');
    await pm.detachAccountSyncProvider({ flushPending: true });

    const providerA = new ScriptedProvider();

    providerA.remote.set(StorageKey.WATCHLIST_LIST, { v: '["25544"]', t: 100 });
    await pm.attachAccountSyncProvider(providerA, { accountId: ACCOUNT_A });

    expect(pm.getItem(StorageKey.WATCHLIST_LIST)).toBe('["25544"]');
    expect(pm.getItem(StorageKey.CUSTOM_SENSORS)).toBeNull();
    expect(providerA.pushedKey(StorageKey.CUSTOM_SENSORS)).toBe(false);
  });
});

describe('PersistenceManager account sync: marker shared by two tabs', () => {
  beforeEach(() => {
    localStorage.clear();
    PersistenceManager.resetInstance();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
  });

  it('keeps an account id another tab recorded after this tab loaded', async () => {
    const pm = PersistenceManager.getInstance();

    // Another tab completes account B's first sync after this tab hydrated its cache
    localStorage.setItem(StorageKey.SYNC_ACCOUNT_IDS, JSON.stringify({ ids: [ACCOUNT_B], last: ACCOUNT_B }));

    await pm.attachAccountSyncProvider(new ScriptedProvider(), { accountId: ACCOUNT_A });

    expect(readMarker().ids.sort()).toEqual([ACCOUNT_A, ACCOUNT_B]);
  });
});
