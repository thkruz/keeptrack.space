/**
 * The shadow of the Moon on a globe: full shadow, half-shadow, and with `?view=ring` a Moon that is too far away to cover
 * the Sun. The page also reads the light back from the GPU and stops with an error when it is not that of `sunlightLeft`.
 */
import { eclipseSunlight, type Float, fromBodyCenter, MOON_RADIUS_KM, passUv, SUN_RADIUS_KM, sunlightLeft, type Vec3, type Vec4 } from '@keeptrack/plugin-api/three-fx';
import { dot, Fn, fract, max, normalize, positionGeometry, sin, smoothstep, uniform, vec3, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { runExample } from './harness';

const EARTH_KM = 6378.137;
const AU_KM = 149_597_870.7;
/** Pixels across the picture that is read back, and half the ground that it covers (km) */
const SAMPLES = 128;
const REACH_KM = 5000;

runExample(async ({ renderer, width, height, param }) => {
  const isRing = param('view') === 'ring';
  const moonKm = isRing ? 404_000 : 363_000;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, width / height, 100, 100_000);
  const toSun = new THREE.Vector3(0.35, 0.3, 1).normalize();
  const sun = uniform(new THREE.Vector4());
  const moon = uniform(new THREE.Vector4());
  const shape = new THREE.SphereGeometry(EARTH_KM, 192, 96);
  const material = new THREE.MeshBasicNodeMaterial();
  /** Moves the Moon across the Sun. The shadow is `asideKm` from the middle of the day side. */
  const placeMoon = (asideKm: number) => {
    const side = new THREE.Vector3(0, 1, 0).cross(toSun).normalize();

    sun.value.set(...toSun.clone().multiplyScalar(AU_KM).toArray(), SUN_RADIUS_KM);
    moon.value.set(...toSun.clone().multiplyScalar(moonKm).addScaledVector(side, asideKm).toArray(), MOON_RADIUS_KM);
  };
  const lightAt = (point: Vec3) => eclipseSunlight({ point, sun: sun as unknown as Vec4, moon: moon as unknown as Vec4 });

  material.fragmentNode = Fn(() => {
    const point = fromBodyCenter();
    const up = normalize(point);
    const day = max(dot(up, vec3(toSun)), 0);
    const land = smoothstep(-0.1, 0.1, sin(positionGeometry.x.mul(0.0011)).add(sin(positionGeometry.y.mul(0.0017))).add(sin(positionGeometry.z.mul(0.0013))));
    const lines = smoothstep(0.97, 1, fract(up.y.mul(9)));

    return vec4(vec3(0.05, 0.16, 0.35).add(vec3(0.3, 0.26, 0.02).mul(land)).add(lines.mul(0.08)).mul(day).mul(lightAt(point)).mul(1.6).add(0.004), 1);
  })() as unknown as Vec4;
  scene.add(new THREE.Mesh(shape, material));
  camera.position.set(4000, 6000, 26_000);
  camera.lookAt(0, 0, 0);

  const check = async () => {
    const target = new THREE.RenderTarget(SAMPLES, 1, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    const probe = new THREE.MeshBasicNodeMaterial({ depthTest: false });
    const x = passUv().x.mul(2).sub(1).mul(REACH_KM);
    // Along a line 6,378 km from the middle, across the shadow
    const point = vec3(toSun).mul(EARTH_KM).add(vec3(new THREE.Vector3(0, 1, 0).cross(toSun).normalize()).mul(x));

    probe.fragmentNode = Fn(() => vec4(lightAt(point as unknown as Vec3) as unknown as Float, x, 0, 1))() as unknown as Vec4;
    const quad = new THREE.QuadMesh(probe);

    placeMoon(0);
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(null);
    const pixels = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, SAMPLES, 1)) as Float32Array;
    const side = new THREE.Vector3(0, 1, 0).cross(toSun).normalize();
    let worst = 0;
    let least = 1;

    for (let i = 0; i < SAMPLES; i++) {
      const place = toSun.clone().multiplyScalar(EARTH_KM).addScaledVector(side, pixels[i * 4 + 1]);
      const left = sunlightLeft(place.toArray(), { sun: sun.value.toArray(), moon: moon.value.toArray(), sunRadiusKm: SUN_RADIUS_KM, moonRadiusKm: MOON_RADIUS_KM });

      worst = Math.max(worst, Math.abs(left - pixels[i * 4]));
      least = Math.min(least, pixels[i * 4]);
    }
    target.dispose();
    probe.dispose();
    console.info(`light: largest difference ${worst.toExponential(2)}, least light ${least.toFixed(4)}`);
    if (!(worst < 1e-3) || least < 0.05 !== !isRing) {
      throw new Error(`The GPU gives other light than sunlightLeft: difference ${worst}, least ${least}`);
    }
  };

  await check();

  return {
    frame(timeS) {
      placeMoon(-1500 + 250 * (timeS % 20));
      renderer.render(scene, camera);
    },
    dispose() {
      shape.dispose();
      material.dispose();
    },
  };
});
