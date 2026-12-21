import { v13SessionJson } from '@test/fixtures/v13-auth-states';
import { describe, expect, it } from 'vitest';
import { AUTH_SESSION_STORAGE_KEY, readStoredSessionUserId } from '../stored-session';

const FLAG_ = 'kt-auth-explicit-logout';

const storageOf_ = (entries: Record<string, string>): Storage => {
  const map = new Map(Object.entries(entries));

  return {
    get length(): number {
      return map.size;
    },
    clear: (): void => map.clear(),
    getItem: (key: string): string | null => map.get(key) ?? null,
    key: (index: number): string | null => [...map.keys()][index] ?? null,
    removeItem: (key: string): void => {
      map.delete(key);
    },
    setItem: (key: string, value: string): void => {
      map.set(key, value);
    },
  };
};

describe('readStoredSessionUserId and the sign-out flag', () => {
  const now = Date.now();
  // The device clock runs 40 s ahead of the auth server; tab B signed in 20 s after tab A signed out.
  const issuedAt = now - 40_000 + 20_000;

  it("a tab's own flag copy older on the server clock but newer on the device clock does not end a later session", () => {
    const local = storageOf_({ [AUTH_SESSION_STORAGE_KEY]: v13SessionJson('b', issuedAt) });
    const tab = storageOf_({ [FLAG_]: String(now) });

    expect(readStoredSessionUserId(local, tab)).toBe('b');
  });

  it('the shared flag newer than the session still marks a copy restored after the sign-out', () => {
    const local = storageOf_({ [AUTH_SESSION_STORAGE_KEY]: v13SessionJson('a', now - 180_000), [FLAG_]: String(now - 60_000) });

    expect(readStoredSessionUserId(local, storageOf_({}))).toBeNull();
  });

  it('a tab flag still blocks the cookie mirror and a tab copy when no shared session exists', () => {
    const tab = storageOf_({ [FLAG_]: String(now), [AUTH_SESSION_STORAGE_KEY]: v13SessionJson('a', now - 180_000) });

    expect(readStoredSessionUserId(storageOf_({}), tab, { cookie: `kt_auth_session=${encodeURIComponent(v13SessionJson('a', now - 180_000))}` })).toBeNull();
  });
});
