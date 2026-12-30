/**
 * `@keeptrack/plugin-api/three`: connects three.js graphics to the app (EXPERIMENTAL).
 *
 * A plugin registers a kind of effect, scenery look or dot extension together with a function that loads it. The app
 * calls that function only when three.js draws, so the plugin's main file must not import `three/webgpu` or `three/tsl`:
 * import them in the file that the function loads. The app supplies the only copy of three.js.
 *
 * This entry point follows the renderer and may change in a minor release. Graphics code that other projects should be
 * able to use belongs in files that import only three.js and `@keeptrack/plugin-api/three-fx`.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */
import type { Disposable } from '@app/engine/core/disposable';
import { registerDotExtension as engineRegisterDotExtension } from '@app/engine/rendering/three/dots';
import { getEffectLayer as engineEffectLayer, registerThreeEffect as engineRegisterThreeEffect } from '@app/engine/rendering/three/effects';
import { registerSceneryLook as engineRegisterSceneryLook, getSceneryLayer as engineSceneryLayer } from '@app/engine/rendering/three/scenery';
import { getSurfaceLayer as engineSurfaceLayer } from '@app/engine/rendering/three/surfaces';
import { registerWorldLook as engineRegisterWorldLook } from '@app/engine/rendering/three/world-looks';
import type { DotExtension, EffectLayer, EffectMaker, SceneryLayer, SceneryLookMaker, SurfaceLayer, WorldLookChooser } from './three-types';

export type * from './three-types';

/** Null until three.js runs, and in tests: draw nothing then. */
export const getSceneryLayer = (): SceneryLayer | null => engineSceneryLayer();

/** Null until three.js runs, and in tests: draw nothing then. */
export const getEffectLayer = (): EffectLayer | null => engineEffectLayer();

/** Null until three.js runs, and in tests: draw nothing then. */
export const getSurfaceLayer = (): SurfaceLayer | null => engineSurfaceLayer();

/** Registers a kind of scenery. `load` runs only when three.js draws it, so it can import three.js code. */
export const registerSceneryLook = (kind: string, load: () => Promise<SceneryLookMaker>): Disposable => engineRegisterSceneryLook(kind, load);

/**
 * Changes how planets, moons and asteroids are drawn (not the Earth or the Sun). `choose` runs in every frame for every
 * world, and names a look from `registerSceneryLook` or returns null. The look gets the maps, light and place of the world,
 * and can build on `tools.worldGround()` or `tools.worldClouds()`. The engine's own look shows until the shader is ready,
 * and if it fails. When two plugins have a look for one world, the plugin that registered last gets it.
 */
export const registerWorldLook = (choose: WorldLookChooser): Disposable => engineRegisterWorldLook(choose);

/** Registers a kind of effect. `load` runs only when three.js draws it, so it can import three.js code. */
export const registerThreeEffect = <Input>(kind: string, load: () => Promise<EffectMaker<Input>>): Disposable => engineRegisterThreeEffect(kind, load);

/** Registers the one extension of the dots. `load` runs only when three.js draws them, so it can import three.js code. */
export const registerDotExtension = (load: () => Promise<DotExtension>): Disposable => engineRegisterDotExtension(load);
