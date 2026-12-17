/**
 * Contributing celestial bodies to the scene, typed on the body classes a first-party plugin builds.
 *
 * The host registry accepts any `CelestialBody`; this narrows that to the subclasses `/internal` exports
 * (`Asteroid`, `PlanetMoon`, `GalileanMoon`, `AnalyticMoon`). The bodies are engine objects that carry the
 * WebGL context, so registration lives on `/internal` (graphics-hook pairs), not on the public `/rendering` entry.
 */
import type { Disposable } from '@app/engine/core/disposable';
import type { SolarBody } from '@app/engine/core/interfaces';
import type { AnalyticMoon } from '@app/engine/rendering/draw-manager/celestial-bodies/analytic-moon';
import type { Asteroid } from '@app/engine/rendering/draw-manager/celestial-bodies/asteroid';
import { type RegisteredBodyKind, registerBodyProvider as registerHostBodyProvider } from '@app/engine/rendering/draw-manager/celestial-bodies/body-registry';
import type { GalileanMoon } from '@app/engine/rendering/draw-manager/celestial-bodies/galilean-moon';
import type { PlanetMoon } from '@app/engine/rendering/draw-manager/celestial-bodies/planet-moon';

/** A body a plugin may contribute: one of the extendable body classes `/rendering` exports. */
export type ProvidedBody = Asteroid | PlanetMoon | GalileanMoon | AnalyticMoon;

/** Builds the bodies of one group, keyed by id. Called when the scene loads its bodies. */
export type BodyProviderBuild = () => Partial<Record<SolarBody, ProvidedBody>>;

/**
 * Contribute a group of bodies.
 *
 * @param kind Which scene bucket the bodies belong in.
 * @param ids Every id the group may build; the scene treats them as registered from this call on.
 * @param build Builds the bodies.
 * @returns A Disposable that unregisters the group.
 */
export function registerBodyProvider(kind: RegisteredBodyKind, ids: readonly SolarBody[], build: BodyProviderBuild): Disposable {
  return registerHostBodyProvider(kind, ids, build);
}
