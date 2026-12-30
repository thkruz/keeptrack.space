import { settingsManager } from '@app/engine/core/engine-settings';
import { FocusTarget } from '@app/engine/core/focus-target';
/* eslint-disable dot-notation */
import { SolarBody } from '@app/engine/core/interfaces';
import { Scene } from '@app/engine/core/scene';
import { ServiceLocator } from '@app/engine/core/service-locator';
import type { IrregularBodyShape } from '@app/engine/rendering/irregular-body-shape';
import { StaticImages } from '@app/engine/rendering/three/static-images';
import { registerWorldLook } from '@app/engine/rendering/three/world-looks';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { mat4, vec3 } from 'gl-matrix';
import { vi } from 'vitest';
import { Asteroid } from '../asteroid';
import { Moon, nearSideRotation } from '../moon';
import type { Venus } from '../venus';
import { VenusAtmosphere } from '../venus-atmosphere';

describe('Asteroid.zoomFloorRadiusKm', () => {
  class TestAsteroid extends Asteroid {
    readonly RADIUS = 100;
    get shape(): IrregularBodyShape {
      return { semiAxesKm: [143, 112, 89], roughnessKm: 7 } as unknown as IrregularBodyShape;
    }
    protected get poleRaDeg() {
      return 0;
    }
    protected get poleDecDeg() {
      return 0;
    }
    protected get primeMeridianAtEpochDeg() {
      return 0;
    }
    protected get spinRateDegPerDay() {
      return 0;
    }
    protected get textureSlug() {
      return 'test';
    }
    getName(): SolarBody {
      return 'TestRock' as SolarBody;
    }
  }

  it('falls back to the longest semi-axis plus roughness before init', () => {
    const rock = new TestAsteroid();

    expect(rock.zoomFloorRadiusKm).toBe(150);
  });

  it('reports the generated geometry bound once the mesh exists', () => {
    const rock = new TestAsteroid();

    rock['geometry_'] = { maxRadiusKm: 163 } as never;

    expect(rock.zoomFloorRadiusKm).toBe(163);
  });

  it('falls back to the shape bound when the geometry states no maximum', () => {
    const rock = new TestAsteroid();

    rock['geometry_'] = {} as never;

    expect(rock.zoomFloorRadiusKm).toBe(150);
  });
});

describe('Moon relief', () => {
  it('is lit from real slopes, in the picture and in the tiles', () => {
    const moon = new Moon();
    expect(moon['getBumpTexturePath_']()).toMatch(/slopes/u);
    expect(moon['hasSlopeMap_']).toBe(true);
    expect(moon['canStreamMap_']).toBe(true);
    expect(moon['surfaceFinish_']).toBe('moon');
  });
});

describe('Moon.update', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.centerBody = SolarBody.Earth;
  });

  const make = (selectedSat: string | undefined) => {
    const moon = new Moon();

    moon['isLoaded_'] = true;
    moon['geometry_'] = { localMvMatrix: mat4.create() } as never;
    moon.position = [384400, 0, 0];
    vi.spyOn(moon, 'updatePosition').mockImplementation(() => undefined);
    vi.spyOn(Scene, 'getInstance').mockReturnValue({ worldShift: [-1000, 0, 0], isCenteredOn: (body: string) => settingsManager.centerBody === body } as never);
    vi.spyOn(FocusTarget.getInstance(), 'primaryId', 'get').mockReturnValue(selectedSat === undefined ? -1 : Number(selectedSat));

    return moon;
  };

  it('does nothing before load', () => {
    const moon = make('-1');

    moon['isLoaded_'] = false;
    moon.update(new Date());

    expect(moon.updatePosition).not.toHaveBeenCalled();
    expect(moon['modelViewMatrix_']).toBeNull();
  });

  it('translates by position plus world shift when another body is the centre', () => {
    const moon = make('-1');

    settingsManager.centerBody = SolarBody.Earth;
    moon.update(new Date());

    expect(moon['modelViewMatrix_'][12]).toBeCloseTo(383400, 0);
  });

  it('skips the translation when the Moon is the centre body and no satellite is selected', () => {
    const moon = make(undefined);

    settingsManager.centerBody = SolarBody.Moon;
    moon.update(new Date());

    expect(moon['modelViewMatrix_'][12]).toBe(0);
  });

  it('still translates for the centre body while a satellite is selected', () => {
    const moon = make('25544');

    settingsManager.centerBody = SolarBody.Moon;
    moon.update(new Date());

    expect(moon['modelViewMatrix_'][12]).toBeCloseTo(383400, 0);
  });

  it('draw is a no-op before load', () => {
    const moon = make('-1');
    const use = vi.spyOn(moon as never, 'drawWithThree_');

    moon['isLoaded_'] = false;
    moon.draw(vec3.create(), null);

    expect(use).not.toHaveBeenCalled();
  });
});

describe('VenusAtmosphere draw and texture loading', () => {
  const makeGl = () => ({ drawElements: vi.fn() }) as unknown as WebGL2RenderingContext;

  let atmosphere: VenusAtmosphere;
  let gl: ReturnType<typeof makeGl>;
  const use = vi.fn();

  beforeEach(() => {
    gl = makeGl();
    atmosphere = new VenusAtmosphere({ position: [0, 0, 0], rotation: [0, 0, 0] } as unknown as Venus);
    atmosphere['graphics_'] = gl;
    atmosphere['isLoaded_'] = true;
    atmosphere['modelViewMatrix_'] = mat4.create();
    atmosphere['geometry_'] = { sceneryShape: { vertices: new Float32Array(8), indices: new Uint16Array([0]) } } as never;
    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { scenery: { add: use } } } as never);
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({ getForwardVector: () => [1, 2, 3] } as never);
    settingsManager.isDisablePlanets = false;
    settingsManager.isDrawAtmosphere = true;
    use.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.isDisablePlanets = false;
    settingsManager.isDrawAtmosphere = true;
  });

  it('draws the clouds with the look of a plugin', () => {
    const scenery = { add: use, prepare: () => true, remove: vi.fn() };

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { scenery } } as never);
    atmosphere['map_'] = 'TEX' as never;
    const look = registerWorldLook(({ layer }) => (layer === 'clouds' ? { kind: 'storm', values: { seconds: 3 } } : null));

    use.mockReturnValueOnce(true);
    atmosphere.draw(vec3.create());
    look.dispose();
    atmosphere.draw(vec3.create());
    expect(use.mock.calls.map(([part]) => part.kind)).toEqual(['storm', 'clouds']);
    expect(use.mock.calls[0][0].values).toMatchObject({ seconds: 3, opacity: atmosphere.opacity });
  });

  it('does not draw or fetch the texture while planets or the atmosphere are disabled', () => {
    const init = vi.spyOn(StaticImages, 'load').mockResolvedValue('TEX' as never);

    settingsManager.isDrawAtmosphere = false;
    atmosphere.draw(vec3.create(), null);
    settingsManager.isDrawAtmosphere = true;
    settingsManager.isDisablePlanets = true;
    atmosphere.draw(vec3.create(), null);
    atmosphere['isLoaded_'] = false;
    settingsManager.isDisablePlanets = false;
    atmosphere.draw(vec3.create(), null);

    expect(init).not.toHaveBeenCalled();
    expect(use).not.toHaveBeenCalled();
  });

  it('requests the cloud texture once and skips drawing until it arrives', () => {
    const init = vi.spyOn(StaticImages, 'load').mockReturnValue(new Promise(() => undefined));

    atmosphere.draw(vec3.create(), null);
    atmosphere.draw(vec3.create(), null);

    expect(init).toHaveBeenCalledTimes(1);
    expect(use).not.toHaveBeenCalled();
    expect(gl.drawElements).not.toHaveBeenCalled();
  });

  it('stores the texture when the fetch resolves, then submits the cloud shell to Three.js', async () => {
    vi.spyOn(StaticImages, 'load').mockResolvedValue('TEX' as never);

    atmosphere.draw(vec3.create(), null);
    await Promise.resolve();
    await Promise.resolve();

    expect(atmosphere['map_']).toBe('TEX');

    atmosphere.draw(vec3.create(), null);

    expect(use).toHaveBeenCalledTimes(1);
    expect(use.mock.calls[0][0]).toMatchObject({ kind: 'clouds', pictures: { map: { source: 'TEX' } } });
    expect(gl.drawElements).not.toHaveBeenCalled();
  });

  it('does not draw when the model view matrix has not been built yet', () => {
    vi.spyOn(StaticImages, 'load').mockReturnValue(new Promise(() => undefined));
    atmosphere['map_'] = 'TEX' as never;
    atmosphere['modelViewMatrix_'] = null as never;
    atmosphere.draw(vec3.create(), null);

    expect(use).not.toHaveBeenCalled();
  });

  it('retries a failed fetch up to three attempts and warns each time', async () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);
    const init = vi.spyOn(StaticImages, 'load').mockRejectedValue(new Error('net'));

    for (let i = 0; i < 5; i++) {
      atmosphere.draw(vec3.create(), null);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }

    expect(init).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(3);
  });
});

describe('nearSideRotation', () => {
  const OBLIQUITY = (23.4393 * Math.PI) / 180;
  /** Equatorial position of a Moon at an ecliptic longitude and latitude (deg). */
  const moonAt = (longitudeDeg: number, latitudeDeg: number) => {
    const lon = (longitudeDeg * Math.PI) / 180;
    const lat = (latitudeDeg * Math.PI) / 180;
    const x = Math.cos(lat) * Math.cos(lon);
    const y = Math.cos(lat) * Math.sin(lon);
    const z = Math.sin(lat);

    return vec3.fromValues(384400 * x, 384400 * (y * Math.cos(OBLIQUITY) - z * Math.sin(OBLIQUITY)), 384400 * (y * Math.sin(OBLIQUITY) + z * Math.cos(OBLIQUITY)));
  };

  /** Angle (deg) between the middle of the near side (body +x) and the way back to Earth, rotated as Moon.update does. */
  const offEarthDeg = (position: vec3) => {
    const [rx, ry, rz] = nearSideRotation(position);
    const model = mat4.create();

    mat4.rotateX(model, model, rx);
    mat4.rotateY(model, model, ry);
    mat4.rotateZ(model, model, rz);
    const face = vec3.transformMat4(vec3.create(), [1, 0, 0], model);

    return (vec3.angle(face, vec3.negate(vec3.create(), position)) * 180) / Math.PI;
  };

  it.each([0, 45, 90, 135, 180, 225, 270, 315])('faces the Earth at ecliptic longitude %i', (longitude) => {
    expect(offEarthDeg(moonAt(longitude, 0))).toBeLessThan(0.1);
  });

  it.each([
    [30, 5.1],
    [210, -5.1],
  ])('is off by no more than the latitude of the orbit at longitude %i, latitude %f', (longitude, latitude) => {
    expect(offEarthDeg(moonAt(longitude, latitude))).toBeLessThan(5.2);
  });
});
