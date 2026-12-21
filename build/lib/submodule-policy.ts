import { spawnSync } from 'node:child_process';
import { gitExecutable } from '../../scripts/gates/lib/process-tools';

/** Runs `git config --get <key>` and returns stdout ('' when the key is unset). Injectable for tests. */
export type GitConfigReader = (key: string) => string;

const readGitConfig: GitConfigReader = (key) => {
  const res = spawnSync(gitExecutable(), ['config', '--get', key], { encoding: 'utf8' });

  return res.status === 0 ? res.stdout : '';
};

/**
 * True when `git submodule init` (or `update --init`) has registered the submodule in this clone's git config.
 * An unregistered submodule has no URL to fetch from, so updating it is what triggers the network clone.
 */
export const isSubmoduleRegistered = (name: string, read: GitConfigReader = readGitConfig): boolean =>
  read(`submodule.${name}.url`).trim().length > 0;
