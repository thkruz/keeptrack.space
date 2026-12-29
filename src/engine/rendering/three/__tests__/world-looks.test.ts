import { ServiceLocator } from '@app/engine/core/service-locator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SceneryLayer } from '../scenery-layer';
import type { SceneryPart } from '../scenery-types';
import { drawWorldLook, registerWorldLook, type WorldLookChooser } from '../world-looks';

const RADIUS_KM = 3000;
const partOf = (kind = 'body', owner: object = {}): SceneryPart => ({
  owner,
  kind,
  options: { finish: 'mars', relief: 'heights' },
  shape: null,
  values: { camera: [0, 3000, 4000], sun: [1, 0, 0], radius: RADIUS_KM },
  pictures: { map: { source: null } },
});

describe('looks of worlds', () => {
  const registered: { dispose(): void }[] = [];
  const register = (choose: WorldLookChooser) => {
    const registration = registerWorldLook(choose);

    registered.push(registration);

    return registration;
  };
  const setup = (isReady = true) => {
    const layer = { prepare: vi.fn(() => isReady), add: vi.fn((_part: SceneryPart) => true), remove: vi.fn() };

    vi.spyOn(ServiceLocator, 'getRenderer').mockReturnValue({ threeHost: { scenery: layer } } as never);
    const draw = (part = partOf(), name = 'Mars') => drawWorldLook(name, RADIUS_KM, part, layer as unknown as SceneryLayer);

    return { layer, draw };
  };

  afterEach(() => {
    registered.splice(0).forEach((registration) => registration.dispose());
    vi.restoreAllMocks();
  });

  it('leaves the world to the engine without a look', () => {
    const { draw, layer } = setup();

    expect(draw()).toBe(false);
    register(() => null);
    expect(draw()).toBe(false);
    expect(layer.prepare).not.toHaveBeenCalled();
  });

  it('tells the plugin which world it is and how close the camera is', () => {
    const { draw } = setup();
    const choose = vi.fn(() => null);

    register(choose);
    draw();
    draw(partOf('clouds'), 'Venus');
    expect(choose.mock.calls).toEqual([
      [{ name: 'Mars', radiusKm: RADIUS_KM, cameraRadii: 5000 / RADIUS_KM, layer: 'ground' }],
      [{ name: 'Venus', radiusKm: RADIUS_KM, cameraRadii: 5000 / RADIUS_KM, layer: 'clouds' }],
    ]);
  });

  it('draws the look with the maps, light and place of the world', () => {
    const { draw, layer } = setup();
    const part = partOf();

    register(() => ({ kind: 'craters', values: { mapPixel: 7 }, choices: { depth: 2 } }));
    expect(draw(part)).toBe(true);
    const drawn = layer.add.mock.calls[0][0];

    expect(drawn).toMatchObject({ kind: 'craters', options: { finish: 'mars', relief: 'heights', choices: { depth: 2 } }, values: { ...part.values, mapPixel: 7 } });
    expect(drawn.pictures).toBe(part.pictures);
    expect(part.kind).toBe('body');
    expect(part.values).not.toHaveProperty('mapPixel');
  });

  it('leaves the world to the engine until the shader is ready', () => {
    const { draw, layer } = setup(false);

    register(() => ({ kind: 'craters' }));
    expect(draw()).toBe(false);
    expect(layer.prepare).toHaveBeenCalledOnce();
    expect(layer.add).not.toHaveBeenCalled();
  });

  it('keeps one shader for each world and look, apart from that of the engine', () => {
    const { draw, layer } = setup();
    const [mars, moon] = [partOf(), partOf()];
    let kind = 'craters';

    register(() => ({ kind }));
    draw(mars);
    draw(mars);
    draw(moon, 'Moon');
    kind = 'dunes';
    draw(mars);
    const [first, again, other, dunes] = layer.add.mock.calls.map(([part]) => part.owner);

    expect(again).toBe(first);
    expect(new Set([mars.owner, first, other, dunes]).size).toBe(4);
  });

  it('asks the newest plugin first, and the next one when it has no look', () => {
    const { draw, layer } = setup();

    register(() => ({ kind: 'old' }));
    register(({ name }) => (name === 'Mars' ? { kind: 'new' } : null));
    draw();
    draw(partOf(), 'Moon');
    expect(layer.add.mock.calls.map(([part]) => part.kind)).toEqual(['new', 'old']);
  });

  it('gives the world back and frees the shaders when the plugin stops', () => {
    const { draw, layer } = setup();
    const registration = register(() => ({ kind: 'craters' }));

    draw();
    registration.dispose();
    registration.dispose();
    expect(layer.remove).toHaveBeenCalledExactlyOnceWith(layer.add.mock.calls[0][0].owner);
    expect(draw()).toBe(false);
  });

  it('does not offer rings, air or shaders of a body that has its own', () => {
    const { draw } = setup();
    const choose = vi.fn(() => ({ kind: 'craters' }));

    register(choose);
    expect(draw(partOf('air'))).toBe(false);
    expect(choose).not.toHaveBeenCalled();
  });
});
