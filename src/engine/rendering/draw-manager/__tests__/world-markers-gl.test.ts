/* eslint-disable dot-notation */
import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { WorldMarkers } from '@app/engine/rendering/draw-manager/world-markers';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';

describe('WorldMarkers.draw', () => {
  const sat = { id: 5, position: { x: 1, y: 2, z: 3 } };

  const batch = { anchor: vi.fn(), tint: vi.fn(), quad: vi.fn() };
  const begin = vi.fn(() => batch);
  const make = () => {
    const markers = new WorldMarkers();
    markers.init({ drawingBufferWidth: 800, drawingBufferHeight: 400 });
    return markers;
  };
  beforeEach(() => {
    settingsManager.isDrawSelectionGlow = true;
    settingsManager.observerMarkerLla = undefined as never;
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ cameraType: CameraType.DEFAULT } as never);
    vi.spyOn(FocusTarget.getInstance(), 'getPrimaryObject').mockReturnValue(sat as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ gmst: 0 } as never);
    vi.clearAllMocks();
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { sprites: { begin } } } as never);
    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({ activePane: null } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDrawSelectionGlow = false;
    settingsManager.observerMarkerLla = undefined as never;
  });

  it('draws nothing before init', () => {
    const markers = new WorldMarkers();

    markers.draw(mat4.create(), [0, 0, 0], null);

    expect(markers['isLoaded_']).toBe(false);
  });

  it('skips an empty batch', () => {
    settingsManager.isDrawSelectionGlow = false;
    make().draw(mat4.create(), [0, 0, 0], null);
    expect(begin).not.toHaveBeenCalled();
  });
  it('shifts the selection glow and preserves its pixel aspect', () => {
    make().draw(mat4.create(), [4, 5, 6], null);
    expect(begin).toHaveBeenCalledExactlyOnceWith({ look: 'glow', depth: 'test' });
    expect(batch.anchor).toHaveBeenCalledWith(5, 7, 9, 0);
    const [x, y, w, h] = batch.quad.mock.calls[0];
    expect(w).toBeGreaterThan(0);
    expect([x, y, h]).toEqual([-w / 2, -h / 2, 2 * w]);
  });
  it('sizes the observer pin using the active pane', () => {
    vi.mocked(ServiceLocator.getViewportManager).mockReturnValue({ activePane: { width: 400, height: 200 } } as never);
    settingsManager.observerMarkerLla = { lat: 10, lon: 20 } as never;
    make().draw(mat4.create(), [0, 0, 0], null);
    expect(begin).toHaveBeenNthCalledWith(2, { look: 'pin', depth: 'test' });
    expect(batch.quad).toHaveBeenLastCalledWith(-26 / 400, -26 / 200, 52 / 400, 52 / 200);
  });
  it('defaults to zero world shift', () => {
    make().draw(mat4.create(), undefined as never, null);
    expect(batch.anchor).toHaveBeenCalledWith(1, 2, 3, 0);
  });
});
