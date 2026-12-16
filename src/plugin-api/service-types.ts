/**
 * Type-only views of the dots and orbit services: the members plugins use, without the manager classes. A plugin
 * annotates a parameter or field with these instead of `ReturnType<typeof keepTrackApi.getDotsManager>`. Nothing here
 * exists at run time; the manager classes stay internal.
 */
import type { OrbitManager } from '@app/app/rendering/orbit-manager';
import type { DotsManager } from '@app/engine/rendering/dots-manager';

/**
 * The dot buffers and position lookup. `positionData` holds ECI positions in km, three floats per catalog id;
 * `inViewData` and `inSunData` hold one flag per id. The buffers are shared with the GPU upload: read them, and write
 * positions only for objects your plugin propagates itself.
 */
export type DotsService = Readonly<Pick<DotsManager, 'positionData' | 'inViewData' | 'inSunData' | 'getCurrentPosition'>>;

/** The orbit line operations: rebuild one orbit, select and in-view orbits, colours and the settings-change hooks. */
export type OrbitService = Pick<
  OrbitManager,
  | 'updateOrbitBuffer'
  | 'updateOrbitType'
  | 'changeOrbitBufferData'
  | 'setSelectOrbit'
  | 'clearSelectOrbit'
  | 'removeInViewOrbit'
  | 'clearInViewOrbit'
  | 'setInViewOrbitColor'
  | 'clearInViewOrbitColors'
  | 'drawOrbitsSettingChanged'
  | 'orbitFadeSettingChanged'
  | 'orbitEclipseSettingChanged'
>;
