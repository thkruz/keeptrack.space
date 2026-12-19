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
 */
const ROOT_ = join(__dirname, '..', '..', '..');
const SKIPPED_DIRS_ = new Set(['__tests__', 'node_modules', 'ootk', 'scripts', 'locales']);
const ALLOWED_DIRS_ = [join(ROOT_, 'engine', 'persistence')];

const listSources_ = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);

    if (statSync(full).isDirectory()) {
      if (!SKIPPED_DIRS_.has(name) && !ALLOWED_DIRS_.includes(full)) {
        listSources_(full, out);
      }
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) {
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
  for (const match of text.matchAll(/localStorage\??\.(?:getItem|setItem|removeItem)\(\s*StorageKey\.([A-Z0-9_]+)/gu)) {
    if (accountMembers_.has(match[1])) {
      found.push(`direct localStorage access to StorageKey.${match[1]}`);
    }
  }

  return found;
};

describe('synced keys are stored only through the persistence layer', () => {
  it('the checker catches each form of bypass', () => {
    const name = accountNames_[0];
    const member = [...accountMembers_][0];

    expect(findSyncedKeyBypasses(`localStorage.getItem('${name}')`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`const k = \`\${StorageKey.${member}}-anonymous\`;`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`localStorage.setItem(StorageKey.${member}, v)`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`const prefixes = ['${name.slice(0, name.length - 2)}'];`)).toHaveLength(1);
    expect(findSyncedKeyBypasses(`PersistenceManager.getInstance().getItem(StorageKey.${member})`)).toEqual([]);
  });

  it("no source outside the persistence layer names a synced key's storage directly", () => {
    const violations: string[] = [];

    for (const file of listSources_(ROOT_)) {
      for (const finding of findSyncedKeyBypasses(readFileSync(file, 'utf8'))) {
        violations.push(`${relative(ROOT_, file).split(sep).join('/')}: ${finding}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
