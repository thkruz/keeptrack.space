import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The checkout this script lives in (scripts/plugin/lib → ../../..). */
const REAL_REPO_ROOT = resolve(here, '..', '..', '..');

/** Repo root. Reassigned only by {@link useHostRoot}. */
export let REPO_ROOT = REAL_REPO_ROOT;

/** Directory holding installed external-plugin clones. */
export let EXTERNAL_DIR = resolve(REPO_ROOT, 'src', 'plugins-external');

/** Committed lockfile of installed plugins. */
export let LOCKFILE_PATH = resolve(REPO_ROOT, 'external-plugins.json');

/** Committed generated manifest wiring. */
export let GENERATED_MANIFEST_PATH = resolve(REPO_ROOT, 'src', 'plugins', 'plugin-manifest.external.generated.ts');

/** Built-in plugin manifest (scanned for configKey collisions). */
export let BUILTIN_MANIFEST_PATH = resolve(REPO_ROOT, 'src', 'plugins', 'plugin-manifest.ts');

/** Host package.json (source of __VERSION__ / engine-compat truth). */
export let HOST_PACKAGE_JSON_PATH = resolve(REPO_ROOT, 'package.json');

/**
 * Point every host path at another directory laid out like the repo (package.json,
 * external-plugins.json, src/plugins/, src/plugins-external/). In-process only, with no
 * environment-variable form: tests use it to run add/sync/doctor against a staged host
 * without touching the real tree. Pass `null` to go back to the real checkout.
 */
export function useHostRoot(root: string | null): void {
  REPO_ROOT = root === null ? REAL_REPO_ROOT : resolve(root);
  EXTERNAL_DIR = resolve(REPO_ROOT, 'src', 'plugins-external');
  LOCKFILE_PATH = resolve(REPO_ROOT, 'external-plugins.json');
  GENERATED_MANIFEST_PATH = resolve(REPO_ROOT, 'src', 'plugins', 'plugin-manifest.external.generated.ts');
  BUILTIN_MANIFEST_PATH = resolve(REPO_ROOT, 'src', 'plugins', 'plugin-manifest.ts');
  HOST_PACKAGE_JSON_PATH = resolve(REPO_ROOT, 'package.json');
}

/** Absolute path to an installed plugin's clone dir. */
export function pluginDir(name: string): string {
  return resolve(EXTERNAL_DIR, name);
}
