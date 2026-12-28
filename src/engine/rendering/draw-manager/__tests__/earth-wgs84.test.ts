/* eslint-disable dot-notation */

import { ServiceLocator } from '@app/engine/core/service-locator';
import { EARTH_ATMOSPHERE_HEIGHT_KM, Earth, getCameraAltitudeAboveEllipsoid, getEarthEllipsoid } from '@app/engine/rendering/draw-manager/earth';
import { graphicsFor } from '@app/engine/rendering/graphics-device';
import { SphereGeometry } from '@app/engine/rendering/sphere-geometry';
import { WGS84_A_KM, WGS84_B_KM } from '@app/engine/utils/constants';
import { vi } from 'vitest';

const makeGl = () =>
  ({
    createBuffer: vi.fn(() => ({}) as WebGLBuffer),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STATIC_DRAW: 0x88e4,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
  }) as unknown as WebGL2RenderingContext;

describe('Earth WGS84 geometry helpers', () => {
  it('getEarthEllipsoid is WGS84 with the requested geodetic height', () => {
    expect(getEarthEllipsoid()).toEqual({ a: WGS84_A_KM, b: WGS84_B_KM, height: 0 });
    expect(getEarthEllipsoid(120)).toEqual({ a: 6378.137, b: WGS84_B_KM, height: 120 });
  });

  it('keeps the atmosphere shell at 2.5 % of a above the surface (the old 1.025 x radius)', () => {
    expect(EARTH_ATMOSPHERE_HEIGHT_KM).toBeCloseTo(159.453425, 6);
  });

  it('camera altitude is measured from the ellipsoid, not 6371', () => {
    expect(getCameraAltitudeAboveEllipsoid([WGS84_A_KM + 1000, 0, 0])).toBeCloseTo(1000, 9);
    expect(getCameraAltitudeAboveEllipsoid([0, 0, -(WGS84_B_KM + 400)])).toBeCloseTo(400, 9);
    expect(getCameraAltitudeAboveEllipsoid([0, 0, 0])).toBe(0);
  });
});

describe('Earth meshes use the WGS84 ellipsoid', () => {
  let earth: Earth;

  beforeEach(() => {
    settingsManager.earthNumLatSegs = 8;
    settingsManager.earthNumLonSegs = 6;
    earth = new Earth();
    earth['graphics_'] = graphicsFor(makeGl());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('buildEllipsoidGeometry_ makes an ellipsoid SphereGeometry (surface, picking and occlusion mesh)', () => {
    const surface = earth['buildEllipsoidGeometry_'](0);

    expect(surface).toBeInstanceOf(SphereGeometry);
    expect(surface.ellipsoid).toEqual({ a: WGS84_A_KM, b: WGS84_B_KM, height: 0 });
    expect(surface.radius).toBe(WGS84_A_KM);
    expect(surface.widthSegments).toBe(8);
    expect(surface.heightSegments).toBe(6);
  });

  it('builds the aurora shell 120 km above the ellipsoid', () => {
    earth['graphics_'] = graphicsFor(global.mocks.glMock);
    const build = vi.spyOn(earth as never, 'buildEllipsoidGeometry_');

    earth['buildAuroraMesh_']();

    expect(build).toHaveBeenCalledWith(120);
    expect(earth.auroraMesh).not.toHaveProperty('program');
    expect((earth.auroraMesh!.geometry as SphereGeometry).ellipsoid).toEqual({ a: WGS84_A_KM, b: WGS84_B_KM, height: 120 });
  });

  it('builds the atmosphere shell at EARTH_ATMOSPHERE_HEIGHT_KM above the ellipsoid', () => {
    const build = vi.spyOn(earth as never, 'buildEllipsoidGeometry_');

    earth['graphics_'] = graphicsFor(global.mocks.glMock);
    earth.atmosphereScenery = { kind: 'earthShell' };

    earth.buildAtmosphereMesh();

    expect(build).toHaveBeenCalledWith(EARTH_ATMOSPHERE_HEIGHT_KM);
    expect((earth.atmosphereMesh!.geometry as SphereGeometry).ellipsoid).toEqual({
      a: WGS84_A_KM,
      b: WGS84_B_KM,
      height: EARTH_ATMOSPHERE_HEIGHT_KM,
    });
  });

  it('reuses the shell until its height changes and frees replaced look resources', () => {
    const dispose = vi.fn();
    earth.atmosphereScenery = { kind: 'earthScattering', shellHeightKm: 105, dispose };
    const first = earth.atmosphereMesh;
    expect(first?.geometry.ellipsoid?.height).toBe(105);
    expect(first).not.toHaveProperty('program');
    earth.atmosphereScenery = { kind: 'earthScattering', shellHeightKm: 105 };
    expect(earth.atmosphereMesh).toBe(first);
    expect(dispose).toHaveBeenCalledTimes(1);
    earth.atmosphereScenery = { kind: 'earthShell' };
    expect(earth.atmosphereMesh?.geometry.ellipsoid?.height).toBe(EARTH_ATMOSPHERE_HEIGHT_KM);
  });

  it('measures camera altitude from the ellipsoid for Three.js', () => {
    earth['modelViewMatrix_'] = new Float32Array(16) as never;
    vi.spyOn(ServiceLocator, 'getMainCamera').mockReturnValue({
      getCamPosEarthCentered: () => [0, 0, WGS84_B_KM + 2000],
      getForwardVector: () => [0, 0, WGS84_B_KM + 2000],
    } as never);
    expect(earth['atmosphereContext_']().cameraAltitudeKm).toBeCloseTo(2000, 9);
  });
});
