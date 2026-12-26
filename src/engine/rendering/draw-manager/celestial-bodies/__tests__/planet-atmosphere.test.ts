import { SolarBody } from '@app/engine/core/interfaces';
import type { Mesh } from '@app/engine/rendering/mesh';
import { mat4, vec3 } from 'gl-matrix';
import { vi } from 'vitest';
import { AnalyticMoon, type PlanetMoonSpec } from '../analytic-moon';
import type { CelestialBody, PlanetAtmosphereSettings } from '../celestial-body';
import { Jupiter } from '../jupiter';
import { PlanetAtmosphere } from '../planet-atmosphere';
import { PHOBOS_ELEMENTS } from '../planet-moon-elements';
import { Pluto } from '../pluto';

const AIR: PlanetAtmosphereSettings = {
  equatorialRadiusKm: 2575,
  polarRadiusKm: 2575,
  scaleHeightKm: 65,
  heightExaggeration: 1,
  verticalOpticalDepth: 0.9,
  dayColor: [0.9, 0.6, 0.3],
  twilightColor: [0.6, 0.4, 0.2],
};

const moonSpec = (air?: PlanetAtmosphereSettings): PlanetMoonSpec => ({
  name: SolarBody.Phobos,
  parent: SolarBody.Mars,
  radiusKm: 2575,
  color: [1, 1, 1, 1],
  texture: 'phobos',
  highQualityTier: '4k',
  air,
});

describe('PlanetAtmosphere', () => {
  it('stands where its body stands, also for a moon that places itself', () => {
    const worldMatrix = mat4.fromTranslation(mat4.create(), [1, 2, 3]);
    const body = { worldMatrix: null as mat4 | null, worldOffset: [-7, -8, -9] };
    const air = new PlanetAtmosphere(body as unknown as CelestialBody, AIR);
    const gl = { uniformMatrix4fv: vi.fn(), uniform3fv: vi.fn() };
    const names = new Proxy({}, { get: (_target, name) => name });

    // Any other call on the graphics context does nothing.
    air['gl_'] = new Proxy(gl, { get: (target, name) => target[name as keyof typeof gl] ?? (() => undefined) }) as unknown as WebGL2RenderingContext;
    air['mesh_'] = { program: { use: () => undefined }, geometry: {}, material: { uniforms: names } } as unknown as Mesh;
    air['isLoaded_'] = true;

    air.draw(vec3.fromValues(1, 0, 0));
    expect(gl.uniformMatrix4fv).not.toHaveBeenCalled();
    body.worldMatrix = worldMatrix;
    air.draw(vec3.fromValues(1, 0, 0));
    expect(gl.uniformMatrix4fv).toHaveBeenCalledWith('modelViewMatrix', false, worldMatrix);
    // A selected satellite moves the body in the view; its air must move with it.
    expect(gl.uniform3fv).toHaveBeenCalledWith('worldOffset', [-7, -8, -9]);
  });

  it('uses every uniform that it sets, or the mesh does not load on plain WebGL', () => {
    const { frag, vert } = new PlanetAtmosphere({} as CelestialBody, AIR)['shaders'];

    for (const name of ['uPole', 'uRadius', 'uStretch', 'uScaleHeight', 'uOpticalDepth', 'uDayColor', 'uTwilightColor', 'uEdgeColor', 'uForward']) {
      expect(`${vert}${frag}`.split(name).length - 1, name).toBeGreaterThan(1);
    }
  });

  it('is drawn around a moon only when the moon has air', () => {
    const draw = vi.spyOn(PlanetAtmosphere.prototype, 'draw').mockImplementation(() => undefined);
    const sun = vec3.fromValues(1, 0, 0);

    new AnalyticMoon(moonSpec(), PHOBOS_ELEMENTS).drawTranslucent(sun);
    expect(draw).not.toHaveBeenCalled();
    new AnalyticMoon(moonSpec(AIR), PHOBOS_ELEMENTS).drawTranslucent(sun);
    expect(draw).toHaveBeenCalledTimes(1);

    for (const body of [new Jupiter(), new Pluto()]) {
      body['isLoaded_'] = true;
      body.drawTranslucent(sun);
    }
    expect(draw).toHaveBeenCalledTimes(3);
    draw.mockRestore();
  });

  it('follows the flattened shape of Jupiter', () => {
    const jupiter = new Jupiter();

    // NASA fact sheet: flattening 0.06487.
    expect(1 - Jupiter.POLAR_RADIUS_KM / Jupiter.EQUATORIAL_RADIUS_KM).toBeCloseTo(0.06487, 4);
    expect(jupiter.zoomFloorRadiusKm).toBe(Jupiter.EQUATORIAL_RADIUS_KM);
    expect(jupiter['atmosphere_']['settings_']).toMatchObject({ equatorialRadiusKm: Jupiter.EQUATORIAL_RADIUS_KM, polarRadiusKm: Jupiter.POLAR_RADIUS_KM });
  });
});
