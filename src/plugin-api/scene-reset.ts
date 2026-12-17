import { ServiceLocator } from '@app/engine/core/service-locator';

/**
 * Host-only scene resets (`@keeptrack/plugin-api/internal`, kind `scene-reset`). Each one acts on overlays of every
 * plugin, so none of them is on the public entry: a plugin removes the lines it created with `line.remove()` and the
 * orbit overlays it set through the scoped orbit commands.
 */
export const clearAllLines = (): void => {
  ServiceLocator.getLineManager().clear();
};

/** Clears the selected-orbit overlay (`isSecondary` for the secondary selection). */
export const clearSelectOrbit = (isSecondary?: boolean): void => {
  ServiceLocator.getOrbitManager().clearSelectOrbit(isSecondary);
};

/** Clears every in-view orbit overlay. */
export const clearInViewOrbit = (): void => {
  ServiceLocator.getOrbitManager().clearInViewOrbit();
};

/** Clears every in-view orbit colour override. */
export const clearInViewOrbitColors = (): void => {
  ServiceLocator.getOrbitManager().clearInViewOrbitColors();
};
