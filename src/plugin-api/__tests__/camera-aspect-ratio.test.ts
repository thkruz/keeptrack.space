import { ServiceLocator } from '@app/engine/core/service-locator';
import { getCamera, PluginApiUnavailableError } from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { vi } from 'vitest';

describe('CameraView.getAspectRatio', () => {
  beforeEach(() => setupStandardEnvironment());
  afterEach(() => vi.restoreAllMocks());

  it('takes no context and reads the host renderer', () => {
    const camera = ServiceLocator.getMainCamera();

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ graphics: { drawingBufferWidth: 1600, drawingBufferHeight: 800 } } as never);
    vi.spyOn(camera, 'getAspectRatio').mockImplementation((surface) => surface.drawingBufferWidth / surface.drawingBufferHeight);
    expect(getCamera().getAspectRatio.length).toBe(0);
    expect(getCamera().getAspectRatio()).toBe(2);
  });

  it('says so when the renderer is not built', () => {
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue(undefined as never);
    expect(() => getCamera().getAspectRatio()).toThrow(PluginApiUnavailableError);
  });
});
