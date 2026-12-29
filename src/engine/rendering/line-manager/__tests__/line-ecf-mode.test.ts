import { RefToRefLine } from '@app/engine/rendering/line-manager/ref-to-ref-line';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('straight lines while orbits are drawn in ECF', () => {
  it('keeps straight segments inertial while orbits rotate with Earth', () => {
    setupStandardEnvironment();
    settingsManager.isOrbitCruncherInEcf = true;
    const line = new RefToRefLine([1, 2, 3], [4, 5, 6], [1, 1, 1, 1]);
    const layer = { path: vi.fn(), segments: vi.fn(), triangles: vi.fn() };

    line.request(layer, { passWorldOffset: [1, 0, 0], cameraAnchorWorldOffset: [2, 0, 0] });
    expect(layer.segments).toHaveBeenCalledOnce();
    expect(layer.segments.mock.calls[0][1].isEarthFixed).toBeFalsy();
    expect(layer.segments.mock.calls[0][1].offset).toEqual([1, 0, 0]);
  });
});
