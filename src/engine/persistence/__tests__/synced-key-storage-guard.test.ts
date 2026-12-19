import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { StorageKey } from '../storage-key';
import { ACCOUNT_STORAGE_KEYS } from '../storage-scope';

/**
 * Account-synced keys are stored per profile (guest or account). Code outside the persistence layer that touches their
 * storage names directly reads or writes outside the active profile: the guest's flat key while an account is applied,
 * or a key no profile owns. This guard fails when a synced key's storage name, a name derived from it, or a prefix of
 * it is used outside the persistence layer.
 *
 * Caught: string literals and prefixes of the names, template and `+` derivations, `getItem`/`setItem`/`removeItem`
 * and bracket access on `localStorage`, `sessionStorage`, the deprecated `.storage` getter and local aliases of them,
 * in .ts, .tsx, .js and .mjs sources. Not catchable by reading text: aliases passed through functions or objects, names
 * built at run time from other strings, IndexedDB or Cache storage, and code in `scripts/` (test seeding of old flat
 * data, which is meant to bypass the layer).
 */
const ROOT_ = join(__dirname, '..', '..', '..');
const SKIPPED_DIRS_ = new Set(['__tests__', 'node_modules', 'ootk', 'scripts', 'locales']);
const ALLOWED_DIRS_ = [join(ROOT_, 'engine', 'persistence')];

/** Another test file running in parallel may create or remove a file under src while this scan walks it; a file that vanished cannot hold a bypass. */
const ifPresent_ = <T>(read: () => T): T | null => {
  try {
    return read();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
};

const listSources_ = (dir: string, out: string[] = []): string[] => {
  for (const name of ifPresent_(() => readdirSync(dir)) ?? []) {
    const full = join(dir, name);
    const stat = ifPresent_(() => statSync(full));

    if (stat === null) {
      continue;
    }
    if (stat.isDirectory()) {
      if (!SKIPPED_DIRS_.has(name) && !ALLOWED_DIRS_.includes(full)) {
        listSources_(full, out);
      }
    } else if (/\.(?:[cm]?[jt]s|tsx|jsx)$/u.test(name) && !/\.(?:test|spec)\.[jt]sx?$/u.test(name) && !name.endsWith('.d.ts')) {
      out.push(full);
    }
  }

  return out;
};

const accountNames_ = ACCOUNT_STORAGE_KEYS.map((key) => String(key));
const accountMembers_ = new Set(
  Object.entries(StorageKey)
    .filter(([, value]) => accountNames_.includes(value))
    .map(([member]) => member)
);

/** Every violation in one source text, as short descriptions. */
export const findSyncedKeyBypasses = (text: string): string[] => {
  const found: string[] = [];

  for (const match of text.matchAll(/(['"`])(v2-[A-Za-z0-9_-]+)\1?/gu)) {
    const literal = match[2];

    if (accountNames_.some((name) => name === literal || name.startsWith(literal) || literal.startsWith(`${name}-`))) {
      found.push(`storage name literal '${literal}'`);
    }
  }
  for (const match of text.matchAll(/\$\{StorageKey\.([A-Z0-9_]+)\}/gu)) {
    if (accountMembers_.has(match[1])) {
      found.push(`derived name from StorageKey.${match[1]}`);
    }
  }
  for (const match of text.matchAll(/StorageKey\.([A-Z0-9_]+)\s*\+\s*['"`]|['"`]\s*\+\s*StorageKey\.([A-Z0-9_]+)/gu)) {
    const member = match[1] ?? match[2];

    if (accountMembers_.has(member)) {
      found.push(`derived name from StorageKey.${member}`);
    }
  }
  // Web storage under its own names, the deprecated `.storage` getter, and local aliases of either
  const receivers = ['localStorage', 'sessionStorage', 'storage'];

  for (const match of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:window\.|globalThis\.)?(?:localStorage|sessionStorage)\b(?!\s*\.)/gu)) {
    receivers.push(match[1]);
  }
  const names = receivers.map((r) => r.replace(/\$/gu, '\\$')).join('|');
  const access = new RegExp(`(?:^|[^\\w$])(?:${names})\\??\\s*(?:\\.\\s*(?:getItem|setItem|removeItem)\\(\\s*|\\[\\s*)StorageKey\\.([A-Z0-9_]+)`, 'gu');

  for (const match of text.matchAll(access)) {
    if (accountMembers_.has(match[1])) {
      found.push(`direct storage access to StorageKey.${match[1]}`);
    }
  }

  return found;
};

describe('synced keys are stored only through the persistence layer', () => {
  it('a file that vanishes during the scan is skipped, not a failure', () => {
    expect(ifPresent_(() => readFileSync(join(ROOT_, 'does-not-exist-guard-probe.ts'), 'utf8'))).toBeNull();
    expect(() => ifPresent_(() => readdirSync(join(ROOT_, 'engine', 'persistence', 'storage-key.ts')))).toThrow();
  });

  it('the checker catches each form of bypass', () => {
    const name = accountNames_[0];
    const member = [...accountMembers_][0];

    expect(findSyncedKeyBypasses(`localStorage.getItem('${name}')`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`const k = \`\${StorageKey.${member}}-anonymous\`;`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`localStorage.setItem(StorageKey.${member}, v)`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`const prefixes = ['${name.slice(0, name.length - 2)}'];`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`localStorage[StorageKey.${member}]`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`sessionStorage.getItem(StorageKey.${member})`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`PersistenceManager.getInstance().storage.getItem(StorageKey.${member})`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`const s = window.localStorage;\ns.removeItem(StorageKey.${member});`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`const k = StorageKey.${member} + '-anon';`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`PersistenceManager.getInstance().getItem(StorageKey.${member})`)).toEqual([]);
    expect(findSyncedKeyBypasses(`localStorage.getItem(StorageKey.NOT_A_SYNCED_KEY)`)).toEqual([]);
  });

  // The scan reads every source file synchronously: 0.25 s alone, 0.74 s at worst beside three other full test runs. The
  // default 5 s limit is kept far from the measured time, so a loaded machine cannot fail it.
  it("no source outside the persistence layer names a synced key's storage directly", { timeout: 30_000 }, () => {
    const violations: string[] = [];

    for (const file of listSources_(ROOT_)) {
      for (const finding of findSyncedKeyBypasses(ifPresent_(() => readFileSync(file, 'utf8')) ?? '')) {
        violations.push(`${relative(ROOT_, file).split(sep).join('/')}: ${finding}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
