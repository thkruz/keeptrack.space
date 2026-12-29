/**
 * `@keeptrack/plugin-api/worker`: pure helpers for code that runs inside a Web Worker.
 *
 * Stability: STABLE, additive only (part of the 2.0 contract). Every export is a pure function, class or type.
 * Importing this subpath loads no DOM, reads no `window` or `document`, and pulls in no ServiceLocator, app
 * singleton, EventBus or plugin class, so a worker bundle that imports it stays small. The graph is pinned by
 * `src/plugin-api/__tests__/worker-subpath.test.ts`. Do not import the main `@keeptrack/plugin-api` entry or the
 * other subpaths from worker code: they are barrels that load DOM modules.
 *
 * Versioned together with `@keeptrack/plugin-api` (`PLUGIN_API_VERSION`).
 *
 * @packageDocumentation
 */

/** Pass finding: `findPassesForSat(satId, satrec, sensor, options, deps)` and its option, dependency and result types. */
export { type BestPassDeps, type BestPassOptions, type BestPassResult, DEFAULT_MAX_RESULTS, findPassesForSat } from '@app/app/analysis/best-pass-calculator';
/** Time of closest approach: `findTca(distFn, startMs, endMs, stepMs, tolMs)` and `findApproachMinima(distFn, windowMs, stepMs, tolMs?)`. */
export { type ApproachMinimum, type DistanceFn, findApproachMinima, findTca, type TcaResult } from '@app/engine/conjunction/conjunction-tca';
/** Position of the Sun in TEME (km), the frame of SGP4 positions and GMST. ootk's `Sun.eci` gives J2000. */
export { sunTeme } from '@app/engine/math/sun-teme';
/** Sensor model with field of view, elevation mask and `llaRad()`; build it in the worker from serialised sensor data. */
export { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
/** Julian date of a UTC calendar time. */
export { jday } from '@app/engine/utils/transforms';
/** Worker-side look angle and masked field-of-regard test (mirror `SatMath.getRae` and `SatMath.checkIsInView`). */
export { workerCheckIsInViewMasked, workerGetRae } from '@app/webworker/shared/pass-worker-helpers';
/**
 * Astro Standards SGP4 backend handshake. A worker that propagates with `Sgp4` passes each incoming message to
 * `isSgp4WasmBackendMsg(data)` first and, when true, hands it to `handleSgp4WasmBackendMsg(data)` and stops; the host
 * thread sends it only when a wasm propagator backend is configured.
 */
export { handleSgp4WasmBackendMsg, isSgp4WasmBackendMsg } from '@app/webworker/shared/sgp4-wasm-backend-handler';
