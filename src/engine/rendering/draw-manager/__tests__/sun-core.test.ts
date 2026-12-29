/* eslint-disable dot-notation */
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { mat4 } from 'gl-matrix';
import { vi } from 'vitest';
import { Sun } from '../sun';

const restoreSettings = () => {
  settingsManager.centerBody = SolarBody.Earth;
};

describe('Sun.update', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    restoreSettings();
  });

  const make = () => {
    const sun = new Sun();

    sun['isLoaded_'] = true;
    sun.eci = { x: 1000, y: 2000, z: 3000 } as never;
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-100, -200, -300] } as never);
    vi.spyOn(ServiceLocator, 'getTimeManager').mockReturnValue({ simulationTimeObj: new Date(Date.UTC(2026, 5, 1)) } as never);

    return sun;
  };

  it('does nothing before load', () => {
    const sun = make();

    sun['isLoaded_'] = false;
    sun.update();

    expect(sun['modelViewMatrix_']).toEqual(mat4.create());
  });

  it('places the sun at eci plus world shift when Earth is the centre', () => {
    const sun = make();

    settingsManager.centerBody = SolarBody.Earth;
    sun.update();

    expect(Array.from(sun.position)).toEqual([900, 1800, 2700]);
    const mv = sun['modelViewMatrix_'];

    // The Earth-axis tilt is a rotation about Y, so the Y translation and the XZ radius are preserved.
    expect(mv[13]).toBeCloseTo(1800, 3);
    expect(Math.hypot(mv[12], mv[14])).toBeCloseTo(Math.hypot(900, 2700), 3);
  });

  it('also tilts for the Moon as centre body', () => {
    const sun = make();

    settingsManager.centerBody = SolarBody.Moon;
    sun.update();

    expect(sun['modelViewMatrix_'][13]).toBeCloseTo(1800, 3);
    expect(Math.hypot(sun['modelViewMatrix_'][12], sun['modelViewMatrix_'][14])).toBeCloseTo(Math.hypot(900, 2700), 3);
  });

  it('applies no tilt and no wobble for another centre body', () => {
    const sun = make();

    settingsManager.centerBody = SolarBody.Mars;
    sun.update();

    expect(Array.from(sun['modelViewMatrix_'].slice(12, 15))).toEqual([900, 1800, 2700]);
    expect(sun.rotation).toEqual([0, 0, 0]);
  });

  it('wobbles within 15 degrees and decays towards zero when the Sun is the centre body', () => {
    const sun = make();
    const limit = (15 * Math.PI) / 180;

    settingsManager.centerBody = SolarBody.Sun;
    vi.spyOn(Math, 'random').mockReturnValue(1);
    sun.update();

    expect(sun.rotation[0]).toBeCloseTo(0.0005 * 0.99, 8);

    sun.rotation = [10, -10, 10] as never;
    sun.update();

    expect(sun.rotation[0]).toBeCloseTo(limit, 8);
    expect(sun.rotation[1]).toBeCloseTo(-limit, 8);
    expect(sun.rotation[2]).toBeCloseTo(limit, 8);
  });
});

describe('Sun surface parameters', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    restoreSettings();
    settingsManager.isUseSunTexture = false;
  });

  const make = (zoom: number, distance: number) => {
    const sun = new Sun();
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ zoomLevel: () => zoom, getDistFromEntity: () => distance } as never);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ sun: { eci: { x: 1, y: 2, z: 3 } } } as never);
    settingsManager.sizeOfSun = 10;

    return sun;
  };

  it('passes time and lighting to the Three.js look', () => {
    const sun = make(1, 1e6);
    expect(sun['frameNumbers_']([0.1, 0.2, 0.3])).toMatchObject({ lightDirection: [0.1, 0.2, 0.3], time: expect.any(Number), textureBlend: 0 });
  });

  it('scales the size by the random factor, or by 1.5 with the sun texture', () => {
    const a = make(1, 1e6);

    vi.spyOn(Math, 'random').mockReturnValue(1);
    expect(a['frameNumbers_']([0, 0, 0]).size).toBeCloseTo(8.5, 6);

    const b = make(1, 1e6);

    settingsManager.isUseSunTexture = true;
    expect(b['frameNumbers_']([0, 0, 0])).toMatchObject({ size: 15, isTexture: true });
  });

  it('clamps the random size factor to 0.85..1.15', () => {
    const sun = make(1, 1e6);

    sun.sizeRandomFactor_ = 5;
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(sun['frameNumbers_']([0, 0, 0]).size).toBeCloseTo(11.5, 6);
  });

  it('keeps the size steady when centred on the Sun and zoomed in close, and blends the texture', () => {
    const sun = make(0.1, 1e6);

    settingsManager.centerBody = SolarBody.Sun;
    expect(sun['frameNumbers_']([0, 0, 0])).toMatchObject({ size: 10, textureBlend: 0.001 });
    expect(sun.sizeRandomFactor_).toBe(0);
  });

  it('enlarges the sun when the camera is far away', () => {
    const sun = make(1, 3e9);

    sun.sizeRandomFactor_ = 1;
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(sun['frameNumbers_']([0, 0, 0]).size).toBeCloseTo(30, 6);
  });
});
