/**
 * `@keeptrack/plugin-api/three-fx`: the shared base of three.js effects (EXPERIMENTAL).
 *
 * It knows three.js and nothing of the app, so an effect that imports only this and three.js also works in another
 * project. The rules for effects are in `src/engine/rendering/three/fx/README.md`. It loads three.js: import it only
 * in a file that is loaded when three.js draws.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */
export * from '@app/engine/rendering/three/fx';
