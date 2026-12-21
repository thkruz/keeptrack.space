/**
 * Compile-time contract of the dots and orbit service types (Plugin API 2.0, A10). Checked by `npm run typecheck`;
 * never executed. The types name only the members plugins use; the manager classes stay internal.
 */
import { keepTrackApi } from '@keeptrack/plugin-api';
import type { DotsService, OrbitService } from '@keeptrack/plugin-api/rendering';
// @ts-expect-error -- the DotsManager class is internal
import { DotsManager } from '@keeptrack/plugin-api/rendering';
// @ts-expect-error -- the OrbitManager class is internal
import { OrbitManager, type ReadonlyFloat32Array, type ReadonlyInt8Array } from '@keeptrack/plugin-api/rendering';

// The getters' results satisfy the service types, so a plugin can annotate a parameter with them.
const dots: DotsService = keepTrackApi.getDotsManager();
const orbits: OrbitService = keepTrackApi.getOrbitManager();

export const positions: ReadonlyFloat32Array = dots.positionData;
export const inView: ReadonlyInt8Array = dots.inViewData;
// @ts-expect-error -- the per-frame arrays are read-only views; changes go through commands
dots.positionData.fill(0);
// @ts-expect-error -- read-only member
dots.positionData = new Float32Array(1);
export const position = dots.getCurrentPosition(0);

orbits.updateOrbitBuffer(0);
orbits.drawOrbitsSettingChanged();
orbits.setSelectOrbit(0);
// @ts-expect-error -- clearing the host orbit overlays is not a public command
orbits.clearSelectOrbit();

// @ts-expect-error -- the service types do not replace the buffers
dots.positionData = new Float32Array(3);
// @ts-expect-error -- the orbit worker manager is not part of the service type
export const worker = orbits.orbitThreadMgr;
// @ts-expect-error -- shader providers register through registerDotsShaderProvider, not the service
export const register = dots.registerShaderProvider;

export const unused = [DotsManager, OrbitManager];
