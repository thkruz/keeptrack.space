/** A planet like Saturn with broad rings, thin air, relief and a thin outer ring. `?view=night` looks from behind the Sun line. */
import {
  type Float,
  type PlanetPicture,
  planetAir,
  planetCloudDeck,
  planetRings,
  planetSurface,
  type ThinRing,
  thinPlanetRings,
  type Vec2,
  type Vec3,
  type Vec4,
} from '@keeptrack/plugin-api/three-fx';
import { texture, uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { runExample } from './harness';

const RADII_KM = new THREE.Vector2(60_268, 54_364);
const RINGS_KM = new THREE.Vector2(74_500, 136_800);
const THIN_RINGS: readonly ThinRing[] = [
  [150_000, 500, 1.2],
  [158_000, 300, 0.6],
];

const picture = (width: number, height: number, colorAt: (u: number, v: number) => [number, number, number]): THREE.DataTexture => {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colorAt((x + 0.5) / width, (y + 0.5) / height);

      data.set([r * 255, g * 255, b * 255, 255], (y * width + x) * 4);
    }
  }
  const map = new THREE.DataTexture(data, width, height);

  map.wrapS = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;

  return map;
};

/** Longitude and latitude ball with the north pole at z. v = 0 is the north pole. */
const ball = (heightKm: number): THREE.BufferGeometry => {
  const shape = new THREE.SphereGeometry(1, 192, 96).rotateX(Math.PI / 2);
  const place = shape.getAttribute('position');
  const normal = shape.getAttribute('normal');
  const uv = shape.getAttribute('uv');
  const [a, c] = [RADII_KM.x + heightKm, RADII_KM.y + heightKm];
  const n = new THREE.Vector3();

  for (let i = 0; i < place.count; i++) {
    n.set(place.getX(i) / a, place.getY(i) / a, place.getZ(i) / c).normalize();
    place.setXYZ(i, place.getX(i) * a, place.getY(i) * a, place.getZ(i) * c);
    normal.setXYZ(i, n.x, n.y, n.z);
    uv.setY(i, 1 - uv.getY(i));
  }

  return shape;
};

/** Flat ring; u runs outward */
const ring = (inner: number, outer: number): THREE.BufferGeometry => {
  const shape = new THREE.RingGeometry(inner, outer, 256, 1);
  const place = shape.getAttribute('position');
  const uv = shape.getAttribute('uv');

  for (let i = 0; i < place.count; i++) {
    uv.setXY(i, (Math.hypot(place.getX(i), place.getY(i)) - inner) / (outer - inner), 0.5);
  }

  return shape;
};

runExample(async ({ renderer, quality, width, height, param }) => {
  const isNight = param('view') === 'night';
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, width / height, 1000, 2_000_000);
  const bands = (v: number) => 0.62 + 0.12 * Math.sin(v * 41) + 0.06 * Math.sin(v * 97 + 1);
  const maps = {
    ground: picture(256, 256, (_u, v) => [bands(v), bands(v) * 0.86, bands(v) * 0.6]),
    heights: picture(512, 256, (u, v) => [0.5 + 0.5 * Math.sin(u * 150) * Math.sin(v * 80), 0, 0]),
    haze: picture(128, 64, () => [0.9, 0.85, 0.75]),
    ringColor: picture(512, 1, (u) => [0.85 - 0.2 * u, 0.78 - 0.2 * u, 0.66 - 0.2 * u]),
    // From the outer edge inward: A ring, Cassini Division, B ring, C ring
    ringOpacity: picture(512, 1, (u) => [u < 0.02 ? 0 : u < 0.24 ? 0.5 : u < 0.31 ? 0.06 : u < 0.72 ? 0.85 + 0.1 * Math.sin(u * 200) : 0.12, 0, 0]),
  };
  const read = (map: THREE.Texture) => texture(map) as unknown as PlanetPicture;
  const vec = (x = 0, y = 0, z = 0) => uniform(new THREE.Vector3(x, y, z));
  const toSun = vec();
  const eye = vec();
  const pole = vec();
  const as3 = (node: unknown) => node as Vec3;
  const number = (value: number) => uniform(value) as unknown as Float;
  const radiiKm = uniform(RADII_KM) as unknown as Vec2;
  const tilted = new THREE.Group();
  const shapes: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const add = (shape: THREE.BufferGeometry, color: Vec4, order: number, isSolid = false, isWeighted = false) => {
    const material = new THREE.MeshBasicNodeMaterial({ transparent: !isSolid, depthWrite: isSolid, side: THREE.DoubleSide });

    material.fragmentNode = color;
    if (isWeighted) {
      material.blending = THREE.CustomBlending;
      material.blendSrc = THREE.OneFactor;
      material.blendDst = THREE.OneMinusSrcAlphaFactor;
    }
    const mesh = new THREE.Mesh(shape, material);

    mesh.renderOrder = order;
    shapes.push(shape);
    materials.push(material);
    tilted.add(mesh);
  };
  const place = { toSun: as3(toSun), camera: as3(eye) };

  add(
    ball(0),
    planetSurface({
      ...place,
      map: read(maps.ground),
      tint: as3(vec(1, 1, 1)),
      finish: 'saturn',
      rings: { pole: as3(pole), radiiKm, ringRadiiKm: uniform(RINGS_KM) as unknown as Vec2, opacity: read(maps.ringOpacity), hasRings: number(1) },
      relief: { kind: 'heights', picture: read(maps.heights), scaleKm: number(120), radiusKm: number(RADII_KM.x) },
      quality,
    }),
    0,
    true
  );
  add(ball(300), planetCloudDeck({ ...place, map: read(maps.haze), tint: as3(vec(1, 1, 1)), opacity: number(0.05) }), 1);
  add(
    ball(1500),
    planetAir({
      ...place,
      pole: as3(pole),
      radiusKm: number(RADII_KM.x),
      stretch: number(RADII_KM.x / RADII_KM.y - 1),
      scaleHeightKm: number(200),
      opticalDepth: number(0.05),
      dayColor: as3(vec(0.9, 0.8, 0.55)),
      twilightColor: as3(vec(0.9, 0.5, 0.25)),
      edgeColor: as3(vec(0.5, 0.6, 0.9)),
      forward: number(2),
    }),
    2,
    false,
    true
  );
  add(ring(RINGS_KM.x, RINGS_KM.y), planetRings({ ...place, map: read(maps.ringColor), opacity: read(maps.ringOpacity), pole: as3(pole), radiiKm }), 3, false, true);
  add(ring(145_000, 162_000), thinPlanetRings({ rings: THIN_RINGS, toSun: as3(toSun), planetRadiusKm: number(RADII_KM.x) }), 4);
  tilted.rotation.set(-1.15, 0.35, 0);
  tilted.updateMatrixWorld();
  scene.add(tilted);
  pole.value.set(0, 0, 1).applyQuaternion(tilted.quaternion);
  toSun.value.set(isNight ? -0.55 : 0.75, 0.45, isNight ? -0.7 : 0.6).normalize();

  return {
    frame(timeS) {
      const angle = timeS * 0.02;

      camera.position.set(Math.sin(angle) * 480_000, 40_000, Math.cos(angle) * 480_000);
      camera.lookAt(0, 0, 0);
      eye.value.copy(camera.position);
      renderer.render(scene, camera);
    },
    dispose() {
      for (const item of [...shapes, ...materials, ...Object.values(maps)]) {
        item.dispose();
      }
    },
  };
});
