import { setCurrentStack, stack, texture, uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import {
  PLANET_FINISHES,
  type PlanetFinish,
  type PlanetPicture,
  type PlanetRingShadow,
  type PlanetSurfaceInput,
  planetAir,
  planetCloudDeck,
  planetRings,
  planetSurface,
  ringOpticalDepth,
  thinPlanetRings,
} from '..';

const vec = () => uniform(new THREE.Vector3(1, 0, 0)) as never;
const pair = () => uniform(new THREE.Vector2(2, 1)) as never;
const number = (value = 1) => uniform(value) as never;
const picture = () => texture(new THREE.Texture()) as unknown as PlanetPicture;
const tiles = () => ({ tiles: texture(new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1)) as unknown as PlanetPicture, table: picture(), gutter: number(0) });
const rings = (): PlanetRingShadow => ({ pole: vec(), radiiKm: pair(), ringRadiiKm: pair(), opacity: picture(), hasRings: number() });
const surface = (more: Partial<PlanetSurfaceInput> = {}): PlanetSurfaceInput => ({ map: picture(), toSun: vec(), camera: vec(), tint: vec(), ...more });

type Body = { jsFunc?: () => THREE.Node | undefined };

/** Runs the body of a shader function as the renderer does, also what is inside `If`, and returns every node that it reaches. */
const nodesOf = (color: unknown): Set<unknown> => {
  const all = new Set<unknown>();
  const run = (body: Body): void => {
    const statements = stack();

    setCurrentStack(statements);
    const result = body.jsFunc?.();

    setCurrentStack(null);
    for (const root of [statements as unknown as THREE.Node, result]) {
      root?.traverse((node: unknown) => {
        const isNew = !all.has(node);

        all.add(node);
        if (isNew && (node as Body).jsFunc) {
          run(node as Body);
        }
      });
    }
  };

  run((color as { shaderNode: Body }).shaderNode);

  return all;
};

/** Pictures that the shader reads. `sample()` copies the node, so the texture is what counts. */
const picturesIn = (nodes: Set<unknown>): Set<unknown> =>
  new Set([...nodes].map((node) => (node as { isTextureNode?: boolean; value: unknown }).isTextureNode && (node as { value: unknown }).value).filter(Boolean));
const textureOf = (node: PlanetPicture): unknown => (node as unknown as { value: unknown }).value;

describe('planetSurface', () => {
  it.each(Object.keys(PLANET_FINISHES) as PlanetFinish[])('uses its map and its Sun with the finish "%s"', (finish) => {
    const input = surface({ finish, rings: rings() });
    const nodes = nodesOf(planetSurface(input));

    expect(picturesIn(nodes).has(textureOf(input.map))).toBe(true);
    expect(nodes.has(input.toSun)).toBe(true);
    expect(picturesIn(nodes).has(textureOf((input.rings as PlanetRingShadow).opacity))).toBe(finish === 'saturn');
  });

  it('says so when Saturn has no rings', () => {
    expect(() => nodesOf(planetSurface(surface({ finish: 'saturn' })))).toThrow('needs the rings');
  });

  it('reads tiles of the map and of the slopes', () => {
    const mapTiles = tiles();
    const slopeTiles = { ...tiles(), layersUp: number(4) };
    const pictures = picturesIn(nodesOf(planetSurface(surface({ mapTiles, relief: { kind: 'slopes', picture: picture(), scale: number(), pole: vec(), tiles: slopeTiles } }))));

    for (const part of [mapTiles.tiles, mapTiles.table, slopeTiles.tiles, slopeTiles.table]) {
      expect(pictures.has(textureOf(part))).toBe(true);
    }
  });

  it.each(['potato', 'low', 'ultra'] as const)('leaves the relief out only at the lowest quality: %s', (quality) => {
    const heights = picture();
    const nodes = nodesOf(planetSurface(surface({ quality, relief: { kind: 'heights', picture: heights, scaleKm: number(), radiusKm: number(1737) } })));

    expect(picturesIn(nodes).has(textureOf(heights))).toBe(quality !== 'potato');
  });
});

describe('Every part of a planet', () => {
  const parts: [string, () => { color: unknown; given: unknown[] }][] = [
    [
      'surface',
      () => {
        const input = surface();

        return { color: planetSurface(input), given: [input.toSun, input.camera, input.tint] };
      },
    ],
    [
      'clouds',
      () => {
        const input = { map: picture(), toSun: vec(), camera: vec(), tint: vec(), opacity: number() };

        return { color: planetCloudDeck(input), given: [input.toSun, input.camera, input.tint, input.opacity] };
      },
    ],
    [
      'broad rings',
      () => {
        const input = { map: picture(), opacity: picture(), toSun: vec(), camera: vec(), pole: vec(), radiiKm: pair() };

        return { color: planetRings(input), given: [input.toSun, input.camera, input.pole, input.radiiKm] };
      },
    ],
    [
      'thin rings',
      () => {
        const input = { rings: [[42_000, 80, 0.5]] as const, toSun: vec(), planetRadiusKm: number() };

        return { color: thinPlanetRings(input), given: [input.toSun, input.planetRadiusKm] };
      },
    ],
    [
      'air',
      () => {
        const input = {
          toSun: vec(),
          camera: vec(),
          pole: vec(),
          radiusKm: number(),
          stretch: number(),
          scaleHeightKm: number(),
          opticalDepth: number(),
          dayColor: vec(),
          twilightColor: vec(),
          edgeColor: vec(),
          forward: number(),
        };

        return { color: planetAir(input), given: Object.values(input) };
      },
    ],
  ];

  it.each(parts)('uses all of its input, and two on a page do not share it: %s', (_name, make) => {
    const one = make();
    const other = make();
    const nodes = nodesOf(one.color);

    for (const node of one.given) {
      expect(nodes.has(node)).toBe(true);
    }
    for (const node of other.given) {
      expect(nodes.has(node)).toBe(false);
    }
  });
});

describe('ringOpticalDepth', () => {
  it('is a function of one node', () => {
    const opacity = number(0.5);
    let isUsed = false;

    ringOpticalDepth(opacity).traverse((node: unknown) => {
      isUsed ||= node === opacity;
    });
    expect(isUsed).toBe(true);
  });
});
