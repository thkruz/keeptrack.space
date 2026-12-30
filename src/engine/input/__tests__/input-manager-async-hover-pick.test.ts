import { ServiceLocator } from '@app/engine/core/service-locator';
import { InputManager } from '@app/engine/input/input-manager';
import * as dots from '@app/engine/rendering/three/dots';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('Three.js hover readback', () => {
  let im: InputManager;
  let resolve: (pixels: Uint8Array | null) => void;
  const pick = vi.fn(
    () =>
      new Promise<Uint8Array | null>((done) => {
        resolve = done;
      })
  );
  const graphics = { drawingBufferWidth: 100, drawingBufferHeight: 100 };
  const cam = { state: { mouseX: 10, mouseY: 10, isDragging: false } };
  const issue = () => {
    im['lastUpdateTime'] = 0;
    im['updateMouseSat_'](cam as never);
  };

  beforeEach(() => {
    setupStandardEnvironment();
    pick.mockClear();
    im = new InputManager();
    graphics.drawingBufferWidth = 100;
    cam.state = { mouseX: 10, mouseY: 10, isDragging: false };
    settingsManager.isDisableGpuPicking = false;
    settingsManager.isMobileModeEnabled = false;
    im.isPointerOverCanvas = true;
    im.mouse.mouseSat = 25;
    vi.spyOn(dots, 'getDotLayer').mockReturnValue({ canPick: true, pick } as never);
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({
      graphics,
      get gl() {
        throw new Error('compatibility lookup');
      },
    } as never);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({
      getPickBox: (_gl: unknown, x: number, y: number) => ({ x0: x - 1, y0: y - 1, size: 3, cx: x, cy: y }),
    } as never);
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ numObjects: 50, getObject: () => null } as never);
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ searchHoverSatId: -1 } as never);
    vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue(null as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue(cam as never);
  });

  afterEach(() => vi.restoreAllMocks());

  const finish = async (bytes: Uint8Array | null = new Uint8Array(36)) => {
    if (bytes) {
      bytes[16] = 8;
    }
    resolve(bytes);
    await vi.waitFor(() => expect(im['isThreeHoverPickPending_']).toBe(false));
  };

  it('allows only one outstanding hover and delivers its ID', async () => {
    issue();
    issue();
    expect(pick).toHaveBeenCalledOnce();
    expect(im.mouse.mouseSat).toBe(25);
    await finish();
    expect(im.mouse.mouseSat).toBe(7);
    expect(im.asyncHoverPickStats.delivered).toBe(1);
  });

  it.each([
    [
      'left canvas',
      () => {
        im.isPointerOverCanvas = false;
      },
    ],
    [
      'drag',
      () => {
        cam.state.isDragging = true;
      },
    ],
    [
      'same-size device replacement',
      () => {
        vi.mocked(ServiceLocator.getRenderer).mockReturnValue({ graphics: { ...graphics } } as never);
      },
    ],
    [
      'resize',
      () => {
        graphics.drawingBufferWidth++;
      },
    ],
    [
      'moved beyond crop',
      () => {
        cam.state.mouseX += 4;
      },
    ],
    [
      'disabled picking',
      () => {
        settingsManager.isDisableGpuPicking = true;
      },
    ],
    [
      'search result',
      () => {
        ServiceLocator.getUiManager().searchHoverSatId = 3;
      },
    ],
    [
      'rotation',
      () => {
        im['rotationSkipped_'].add(cam as never);
      },
    ],
    [
      'pane boundary',
      () => {
        cam.state.mouseX++;
        vi.spyOn(ServiceLocator, 'getViewportManager').mockReturnValue({
          isMultiViewActive: () => true,
          getInputCamera: () => cam,
          viewportAt: (x: number) => (x > 10 ? 1 : 0),
        } as never);
      },
    ],
  ] as const)('ignores a stale read after %s', async (_name, change) => {
    issue();
    change();
    await finish();
    expect(im.mouse.mouseSat).toBe(25);
    expect(im.asyncHoverPickStats.dropped).toBe(1);
  });

  it('clears the previous hover for an empty view', async () => {
    issue();
    await finish(null);
    expect(im.mouse.mouseSat).toBe(-1);
  });
});
