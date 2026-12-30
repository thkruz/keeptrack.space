/**
 * Review finding 5: every command checks its inputs before it touches the app (RangeError for a number that is not
 * finite or out of range, TypeError for the wrong kind of value), and a helper called before the app is ready throws
 * PluginApiUnavailableError instead of a bare TypeError.
 */
import { ServiceLocator } from '@app/engine/core/service-locator';
import {
  findObjectIdByNorad,
  getEarthScreenPoint,
  getSatByNorad,
  getSensor,
  getSimTime,
  highlightSearchGroup,
  jumpToTime,
  lookAtLatLon,
  moveCamera,
  PluginApiUnavailableError,
  restoreCameraView,
  runSearch,
  searchForIds,
  searchStringForIds,
  selectSat,
  setCameraAutoRotate,
  setCameraFieldOfView,
  setCameraOrientation,
  setCameraZoom,
  showSearchResults,
  zoomCameraToDistance,
} from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { vi } from 'vitest';

describe('Plugin API 2.0 command input checks', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['setCameraZoom NaN', () => setCameraZoom(Number.NaN)],
    ['setCameraZoom 2', () => setCameraZoom(2)],
    ['zoomCameraToDistance Infinity', () => zoomCameraToDistance(Number.POSITIVE_INFINITY as never)],
    ['setCameraOrientation NaN pitch', () => setCameraOrientation(Number.NaN as never, 0 as never)],
    ['moveCamera NaN yaw', () => moveCamera({ yaw: Number.NaN as never })],
    ['moveCamera distance 0', () => moveCamera({ distance: 0 as never })],
    ['moveCamera duration -1', () => moveCamera({}, { duration: -1 })],
    ['lookAtLatLon lat 91', () => lookAtLatLon(91 as never, 0 as never)],
    ['lookAtLatLon lon NaN', () => lookAtLatLon(0 as never, Number.NaN as never)],
    ['lookAtLatLon zoom -1', () => lookAtLatLon(0 as never, 0 as never, -1)],
    ['lookAtLatLon invalid date', () => lookAtLatLon(0 as never, 0 as never, 0.5, new Date(Number.NaN))],
    ['setCameraFieldOfView 0', () => setCameraFieldOfView(0 as never)],
    ['setCameraFieldOfView NaN', () => setCameraFieldOfView(Number.NaN as never)],
    ['restoreCameraView NaN yaw', () => restoreCameraView({ cameraType: 0, zoomTarget: 0.5, camPitchTarget: 0, camYawTarget: Number.NaN } as never)],
    ['selectSat 1.5', () => selectSat(1.5)],
    ['selectSat -2', () => selectSat(-2)],
    ['findObjectIdByNorad NaN', () => findObjectIdByNorad(Number.NaN)],
    ['jumpToTime NaN', () => jumpToTime(Number.NaN)],
    ['jumpToTime invalid date', () => jumpToTime(new Date('not a date'))],
    ['searchForIds -1', () => searchForIds([-1])],
    ['searchStringForIds 0.5', () => searchStringForIds([0.5])],
    ['showSearchResults NaN', () => showSearchResults([Number.NaN])],
    ['getEarthScreenPoint NaN', () => getEarthScreenPoint(Number.NaN, 0)],
  ])('%s throws RangeError', (_name, call) => {
    expect(call).toThrow(RangeError);
  });

  it.each([
    ['setCameraAutoRotate "yes"', () => setCameraAutoRotate('yes' as never)],
    ['restoreCameraView null', () => restoreCameraView(null as never)],
    ['getSatByNorad empty string', () => getSatByNorad('  ')],
    ['runSearch number', () => runSearch(5 as never)],
    ['highlightSearchGroup undefined', () => highlightSearchGroup(undefined as never)],
    ['searchForIds not an array', () => searchForIds('1,2' as never)],
  ])('%s throws TypeError', (_name, call) => {
    expect(call).toThrow(TypeError);
  });

  it.each([
    ['findObjectIdByNorad', 'getCatalogManager', () => findObjectIdByNorad(25544)],
    ['getSatByNorad', 'getCatalogManager', () => getSatByNorad(25544)],
    ['getSimTime', 'getTimeManager', () => getSimTime()],
    ['jumpToTime', 'getTimeManager', () => jumpToTime(0)],
    ['getSensor', 'getSensorManager', () => getSensor()],
    ['setCameraZoom', 'getMainCamera', () => setCameraZoom(0.5)],
  ] as const)('%s throws PluginApiUnavailableError before the app has its service', (_name, getter, call) => {
    vi.spyOn(ServiceLocator, getter).mockReturnValue(null as never);
    expect(call).toThrow(PluginApiUnavailableError);
  });
});
