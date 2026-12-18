import type { AccountKvEntry, AccountSyncProvider } from '@app/engine/persistence/account-sync-provider';
import { PersistenceManager } from '@app/engine/persistence/persistence-manager';
import { StorageKey } from '@app/engine/persistence/storage-key';
import { registerAccountMergeHook, resetAccountMergeHooks } from '@app/engine/persistence/storage-scope';

class FakeProvider implements AccountSyncProvider {
  remote = new Map<StorageKey, AccountKvEntry>();
  pushed: Map<StorageKey, AccountKvEntry>[] = [];

  pull(): Promise<Map<StorageKey, AccountKvEntry>> {
    return Promise.resolve(new Map(this.remote));
  }

  push(entries: Map<StorageKey, AccountKvEntry>): Promise<void> {
    this.pushed.push(new Map(entries));
    for (const [key, entry] of entries) {
      this.remote.set(key, entry);
    }

    return Promise.resolve();
  }
}

const ACCOUNT_A = 'account-a';
const ACCOUNT_B = 'account-b';

/**
 * First sign-in of an account on this browser profile: the account's stored values win over local
 * ones regardless of timestamps; keys the account never stored keep the local value and upload it.
 * Later attaches of the same account use newest-wins.
 */
describe('PersistenceManager account sync: first attach of an account (account wins)', () => {
  let pm: PersistenceManager;
  let provider: FakeProvider;

  const seedLocal = (key: StorageKey, value: string, t: number) => {
    localStorage.setItem(key, value);
    const meta = JSON.parse(localStorage.getItem(StorageKey.SYNC_META) ?? '{}') as Record<string, number>;

    meta[key] = t;
    localStorage.setItem(StorageKey.SYNC_META, JSON.stringify(meta));
  };

  beforeEach(() => {
    localStorage.clear();
    PersistenceManager.resetInstance();
    provider = new FakeProvider();
  });

  afterEach(async () => {
    await PersistenceManager.getInstance().detachAccountSyncProvider({ flushPending: false });
    resetAccountMergeHooks();
  });

  it('applies the account value over a newer local guest value on the first attach', async () => {
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    pm = PersistenceManager.getInstance();
    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });

    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toEqual([StorageKey.COLOR_SCHEME]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('CelestrakColorScheme');
    expect(provider.pushed.some((batch) => batch.has(StorageKey.COLOR_SCHEME))).toBe(false);
  });

  it('applies an account tombstone over a newer local value on the first attach', async () => {
    seedLocal(StorageKey.EARTH_PRESET, 'night', 5000);
    pm = PersistenceManager.getInstance();
    provider.remote.set(StorageKey.EARTH_PRESET, { v: null, t: 100 });

    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toEqual([StorageKey.EARTH_PRESET]);
    expect(pm.getItem(StorageKey.EARTH_PRESET)).toBeNull();
  });

  it('keeps and uploads a local value for a key the account never stored', async () => {
    seedLocal(StorageKey.DISPLAY_TIME_ZONE, 'Europe/Warsaw', 300);
    pm = PersistenceManager.getInstance();

    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toEqual([]);
    expect(pm.getItem(StorageKey.DISPLAY_TIME_ZONE)).toBe('Europe/Warsaw');
    expect(provider.remote.get(StorageKey.DISPLAY_TIME_ZONE)).toEqual({ v: 'Europe/Warsaw', t: 300 });
  });

  it('uses newest-wins when the same account attaches again (sign out, sign in)', async () => {
    pm = PersistenceManager.getInstance();
    await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });
    await pm.detachAccountSyncProvider({ flushPending: false });

    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    PersistenceManager.resetInstance();
    pm = PersistenceManager.getInstance();
    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });

    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toEqual([]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('ObjectTypeColorScheme');
    expect(provider.remote.get(StorageKey.COLOR_SCHEME)).toEqual({ v: 'ObjectTypeColorScheme', t: 5000 });
  });

  it('lets a different account win again on its own first attach', async () => {
    pm = PersistenceManager.getInstance();
    await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });
    await pm.detachAccountSyncProvider({ flushPending: false });

    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    PersistenceManager.resetInstance();
    pm = PersistenceManager.getInstance();
    const providerB = new FakeProvider();

    providerB.remote.set(StorageKey.COLOR_SCHEME, { v: 'SunlightColorScheme', t: 100 });

    const changed = await pm.attachAccountSyncProvider(providerB, { accountId: ACCOUNT_B });

    expect(changed).toEqual([StorageKey.COLOR_SCHEME]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('SunlightColorScheme');
    await pm.detachAccountSyncProvider({ flushPending: false });
  });

  it('never touches device-scoped keys, even on the first attach', async () => {
    localStorage.setItem(StorageKey.GRAPHICS_SETTINGS_GODRAYS_SAMPLES, '52');
    pm = PersistenceManager.getInstance();
    provider.remote.set(StorageKey.GRAPHICS_SETTINGS_GODRAYS_SAMPLES, { v: '-1', t: 9999 });

    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toEqual([]);
    expect(pm.getItem(StorageKey.GRAPHICS_SETTINGS_GODRAYS_SAMPLES)).toBe('52');
    expect(provider.pushed.some((batch) => batch.has(StorageKey.GRAPHICS_SETTINGS_GODRAYS_SAMPLES))).toBe(false);
  });

  it('keeps the union merge for achievement counters on the first attach', async () => {
    registerAccountMergeHook(StorageKey.ACHIEVEMENT_COUNTERS, (local, remote) => {
      const l = JSON.parse(local ?? '{"n":0}') as { n: number };
      const r = JSON.parse(remote ?? '{"n":0}') as { n: number };

      return JSON.stringify({ n: Math.max(l.n, r.n) });
    });
    seedLocal(StorageKey.ACHIEVEMENT_COUNTERS, '{"n":9}', 900);
    pm = PersistenceManager.getInstance();
    provider.remote.set(StorageKey.ACHIEVEMENT_COUNTERS, { v: '{"n":4}', t: 100 });

    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toEqual([]);
    expect(pm.getItem(StorageKey.ACHIEVEMENT_COUNTERS)).toBe('{"n":9}');
    expect(provider.remote.get(StorageKey.ACHIEVEMENT_COUNTERS)?.v).toBe('{"n":9}');
  });

  it('remembers the account only after a successful pull, so a failed first attach stays a first attach', async () => {
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    pm = PersistenceManager.getInstance();
    const failing = new FakeProvider();

    failing.pull = () => Promise.reject(new Error('offline'));
    await expect(pm.attachAccountSyncProvider(failing, { accountId: ACCOUNT_A })).rejects.toThrow('offline');
    await pm.detachAccountSyncProvider({ flushPending: false });

    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });
    const changed = await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });

    expect(changed).toEqual([StorageKey.COLOR_SCHEME]);
  });

  it('keeps the account marker on sign-out (detach) and stores it as a device key', async () => {
    pm = PersistenceManager.getInstance();
    await pm.attachAccountSyncProvider(provider, { accountId: ACCOUNT_A });
    await pm.detachAccountSyncProvider({ flushPending: true });

    expect(JSON.parse(localStorage.getItem(StorageKey.SYNC_ACCOUNT_IDS) ?? '{}')).toMatchObject({ ids: [ACCOUNT_A], last: ACCOUNT_A });
  });

  it('keeps newest-wins when no account id is given', async () => {
    seedLocal(StorageKey.COLOR_SCHEME, 'ObjectTypeColorScheme', 5000);
    pm = PersistenceManager.getInstance();
    provider.remote.set(StorageKey.COLOR_SCHEME, { v: 'CelestrakColorScheme', t: 100 });

    const changed = await pm.attachAccountSyncProvider(provider);

    expect(changed).toEqual([]);
    expect(pm.getItem(StorageKey.COLOR_SCHEME)).toBe('ObjectTypeColorScheme');
  });
});
