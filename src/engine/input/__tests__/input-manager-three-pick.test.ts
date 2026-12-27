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
  let staging: Uint8Array;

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
    staging = new Uint8Array(SIZE * SIZE * 4);
    vi.spyOn(dots, 'getDotLayer').mockImplementation(() => layer as never);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
      pickReadPixelBuffer: staging,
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

  it('returns -1 when there is nothing to read', async () => {
    layer.pick.mockResolvedValue(null);

    expect(await pick()).toBe(-1);
  });

  it('uses the picture of the engine while three.js did not draw the dots', async () => {
    layer.canPick = false;
    const old = vi.spyOn(im, 'getSatIdFromCoord').mockReturnValue(3);

    expect(await pick()).toBe(3);
    expect(old).toHaveBeenCalled();
    expect(layer.pick).not.toHaveBeenCalled();
  });

  it('stops picking after an error', async () => {
    layer.pick.mockRejectedValue(new Error('lost'));
    im.requestSatIdFromCoord(10, 10, vi.fn(), true);
    await vi.waitFor(() => expect(im.isPickingSupported).toBe(false));
  });
});
