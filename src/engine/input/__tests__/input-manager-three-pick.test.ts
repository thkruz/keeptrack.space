import { ServiceLocator } from '@app/engine/core/service-locator';
import { InputManager } from '@app/engine/input/input-manager';
import * as dots from '@app/engine/rendering/three/dots';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const SIZE = 3;

/** One picked dot that covers the whole box */
const pixelsOf = (id: number): Uint8Array => {
  const bytes = new Uint8Array(SIZE * SIZE * 4);

  for (let i = 0; i < SIZE * SIZE; i++) {
    bytes[i * 4] = id + 1;
  }

  return bytes;
};

describe('InputManager picks through three.js', () => {
  let im: InputManager;
  let layer: { canPick: boolean; pick: ReturnType<typeof vi.fn> };

  const pick = () =>
    new Promise<number>((resolve) => {
      im.requestSatIdFromCoord(10, 10, resolve, true);
    });

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.isDisableGpuPicking = false;
    im = new InputManager();
    im.isPickingSupported = true;
    layer = { canPick: true, pick: vi.fn(() => Promise.resolve(pixelsOf(7))) };
    vi.spyOn(dots, 'getDotLayer').mockImplementation(() => layer as never);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
      getPickBox: (_gl: unknown, x: number, y: number) => ({ x0: x - 1, y0: y - 1, size: SIZE, cx: x, cy: y }),
    } as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ numObjects: 100, getObject: () => null } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the dot that three.js drew in the box', async () => {
    expect(await pick()).toBe(7);
    expect(layer.pick).toHaveBeenCalledWith({ x0: 9, y0: 9, size: SIZE, cx: 10, cy: 10 });
  });

  it('discards clicks and diagnostic patches from a replaced device', async () => {
    const click = pick();
    const patch = im.getSatIdFromCoordNeighborhood(10, 10, SIZE);
    expect(layer.pick).toHaveBeenCalledTimes(2);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ graphics: {} } as never);
    expect(await click).toBe(-1);
    expect((await patch).id).toBe(-1);
  });

  it('returns -1 when there is nothing to read', async () => {
    layer.pick.mockResolvedValue(null);

    expect(await pick()).toBe(-1);
  });

  it('returns a miss before the Three.js pass is ready', async () => {
    layer.canPick = false;

    expect(await pick()).toBe(-1);
    expect(layer.pick).not.toHaveBeenCalled();
  });

  it('decodes concurrent requests from separate buffers', async () => {
    layer.pick.mockResolvedValueOnce(pixelsOf(9)).mockResolvedValueOnce(pixelsOf(12));

    expect(await Promise.all([pick(), pick()])).toEqual([9, 12]);
  });

  it('reports a disabled picker as a miss without reading', async () => {
    settingsManager.isDisableGpuPicking = true;
    expect(await pick()).toBe(-1);
    expect(layer.pick).not.toHaveBeenCalled();
  });

  it('decodes a mobile diagnostic patch using the clamped cursor position', async () => {
    const result = await im.getSatIdFromCoordNeighborhood(10, 10, SIZE);

    expect(result).toMatchObject({ id: 7, offsetX: 0, offsetY: 0, hitCount: 9 });
  });

  it('stops picking after an error', async () => {
    layer.pick.mockRejectedValue(new Error('lost'));
    im.requestSatIdFromCoord(10, 10, vi.fn(), true);
    await vi.waitFor(() => expect(im.isPickingSupported).toBe(false));
  });
});
