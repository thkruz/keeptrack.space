import { CameraType } from '@app/engine/camera/camera-type';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { LineManager } from '@app/engine/rendering/line-manager';
import { defaultSat, defaultSensor } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('LineManager.init selectSatData handler', () => {
  let lm: LineManager;
  let fov: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    setupStandardEnvironment();
    lm = new LineManager();
    fov = vi.spyOn(lm, 'createSensorToSatFovAndSelectedOnly').mockImplementation(() => undefined);
    vi.spyOn(ServiceLocator.getSensorManager(), 'getSensor').mockReturnValue(defaultSensor);
    lm.init();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const select = (sat: unknown, camType: CameraType) => {
    ServiceLocator.getMainCamera().cameraType = camType;
    EventBus.getInstance().emit(EventBusEvent.selectSatData, sat as never, 0);
  };

  it('looks up the polar-view uniforms from the linked program', () => {
    const gl = ServiceLocator.getRenderer().gl;
    const spy = vi.spyOn(gl, 'getUniformLocation');
    const other = new LineManager();

    other.init();

    const names = spy.mock.calls.map((c) => c[1]);

    expect(names).toEqual(expect.arrayContaining(['u_polarViewMode', 'u_sensorEcef', 'u_ecefToEnu', 'u_polarRadius']));
  });

  it('draws the sensor-to-satellite fov for a selected satellite in a normal camera mode', () => {
    select(defaultSat, CameraType.FIXED_TO_SAT);

    expect(fov).toHaveBeenCalledWith(defaultSensor, defaultSat);
  });

  it.each([CameraType.POLAR_VIEW, CameraType.PLANETARIUM, CameraType.ASTRONOMY])('skips the fov in camera mode %s', (camType) => {
    select(defaultSat, camType);

    expect(fov).not.toHaveBeenCalled();
  });

  it('skips the fov when the selection is cleared', () => {
    select(null, CameraType.FIXED_TO_SAT);

    expect(fov).not.toHaveBeenCalled();
  });
});
