/**
 * Owned lines (Plugin API 2.0, v14). A plugin that draws lines and wants a "clear mine" button keeps them in one
 * `OwnedLines` set. `clear()` removes exactly the lines the set recorded, so it never touches a line another plugin or
 * the host drew. There is no command that clears the whole overlay.
 *
 * Availability: needs the line manager (after the app has started); before that `createOwnedLines` throws
 * {@link PluginApiUnavailableError}. Stability: stable from Plugin API 2.0.
 */

import { ServiceLocator } from '@app/engine/core/service-locator';
import { PluginApiUnavailableError } from './catalog-commands';
import type { Line } from './line-types';

export interface OwnedLines {
  /**
   * Runs `create` (any line command, such as `keepTrackApi.getLineManager().createSat2Sun(sat)`) and records every line
   * that appeared in the overlay while it ran. Returns what `create` returned. Lines are recorded in the order they were drawn.
   */
  capture<T>(create: () => T): T;
  /** Draws `line` and records it. */
  add(line: Line): void;
  /** How many recorded lines are still drawn. */
  readonly count: number;
  /** Removes every recorded line that is still drawn, and forgets them. Lines this set did not record are left alone. */
  clear(): void;
}

export function createOwnedLines(): OwnedLines {
  const lineManager = ServiceLocator.getLineManager();

  if (!lineManager) {
    throw new PluginApiUnavailableError('createOwnedLines: the line manager is not ready; call it after the app has started.');
  }
  const owned = new Set<unknown>();
  const stillDrawn = (): unknown[] => lineManager.lines.filter((l) => owned.has(l));

  return {
    capture<T>(create: () => T): T {
      const before = new Set<unknown>(lineManager.lines);
      const result = create();

      for (const line of lineManager.lines) {
        if (!before.has(line)) {
          owned.add(line);
        }
      }

      return result;
    },
    add(line: Line): void {
      lineManager.add(line as Parameters<typeof lineManager.add>[0]);
      owned.add(line);
    },
    get count(): number {
      return stillDrawn().length;
    },
    clear(): void {
      for (const line of stillDrawn()) {
        lineManager.removeLine(line as Parameters<typeof lineManager.removeLine>[0]);
      }
      owned.clear();
    },
  };
}
