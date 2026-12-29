/**
 * The worlds of the solar system this build knows, and going to one of them. Stable.
 *
 * The Planets menu answers both, so a plugin's own list or search never disagrees with the menu. Without that menu
 * the list is empty and {@link goToWorld} says `unavailable`.
 */
import { FeatureProviders, type WorldInfo, type WorldVisitResult } from '@app/engine/core/feature-providers';
import { requireString } from './validate';

export type { WorldInfo, WorldKind, WorldRefusal, WorldVisitResult } from '@app/engine/core/feature-providers';

/**
 * Every world of this build, as a new array: the sun, planets, dwarf planets, asteroids and moons. Names follow the
 * current language. Call it again rather than keeping it: bodies are contributed while the app starts.
 */
export function listWorlds(): readonly WorldInfo[] {
  return FeatureProviders.worlds?.list() ?? [];
}

/**
 * Center the view on a world, as its row in the Planets menu does: the selection is cleared and open side menus close.
 * Shows no message of its own when it does not go; the result says why.
 */
export function goToWorld(id: string): WorldVisitResult {
  requireString('goToWorld', 'id', id);

  return FeatureProviders.worlds?.goTo(id) ?? { went: false, reason: 'unavailable' };
}
