/* eslint-disable dot-notation */

import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { WorldMarkers } from '@app/engine/rendering/draw-manager/world-markers';
import { vi } from 'vitest';

const selectSat = (sel: unknown) => vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue(sel as never);
const camera = (cameraType: CameraType | undefined) => vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType } as never);

describe('WorldMarkers.selectionGlowMarker_', () => {
  const sat = { id: 5, position: { x: 1, y: 2, z: 3 } };
  let markers: WorldMarkers;

  beforeEach(() => {
    markers = new WorldMarkers();
    settingsManager.isDrawSelectionGlow = true;
    camera(CameraType.DEFAULT);
    selectSat(sat);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDrawSelectionGlow = false;
  });

  it('returns a red glow at the satellite position, sized and faded by the pulse', () => {
    const low = markers['selectionGlowMarker_'](0);
    const high = markers['selectionGlowMarker_'](1);

    expect(low).toEqual({ x: 1, y: 2, z: 3, size: 26, r: 1, g: 0, b: 0, a: 0.35, shape: 0 });
    expect(high?.size).toBeCloseTo(46, 9);
    expect(high?.a).toBeCloseTo(0.7, 9);
  });

  it('returns null when the glow setting is off', () => {
    settingsManager.isDrawSelectionGlow = false;
    expect(markers['selectionGlowMarker_'](0.5)).toBeNull();
  });

  it.each([CameraType.FIXED_TO_SAT_LVLH, CameraType.FIXED_TO_SAT_ECI, CameraType.SATELLITE_FIRST_PERSON])('returns null in ride-along camera %s', (type) => {
    camera(type);
    expect(markers['selectionGlowMarker_'](0.5)).toBeNull();
  });

  it('still draws when the camera is missing', () => {
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(undefined as never);
    expect(markers['selectionGlowMarker_'](0)?.x).toBe(1);
  });

  it('returns null without a selected satellite, with id -1, a non-numeric id or no position', () => {
    selectSat(undefined);
    expect(markers['selectionGlowMarker_'](0)).toBeNull();
    selectSat({ ...sat, id: -1 });
    expect(markers['selectionGlowMarker_'](0)).toBeNull();
    selectSat({ ...sat, id: 'abc' });
    expect(markers['selectionGlowMarker_'](0)).toBeNull();
    selectSat({ id: 5 });
    expect(markers['selectionGlowMarker_'](0)).toBeNull();
  });

  it('accepts id 0 (a valid first satellite)', () => {
    selectSat({ ...sat, id: 0 });
    expect(markers['selectionGlowMarker_'](0)).not.toBeNull();
  });

  it('returns null when nothing is focused', () => {
    vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue(null);
    expect(markers['selectionGlowMarker_'](0)).toBeNull();
  });
});
