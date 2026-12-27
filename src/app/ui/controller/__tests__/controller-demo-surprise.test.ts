import { ServiceLocator } from '@app/engine/core/service-locator';
import { SpaceObjectType } from '@ootk/src/main';
import { vi } from 'vitest';
import { ControllerDemo } from '../controller-demo';

/** `x` 0 puts the satellite at 0,0,0: decayed or no valid orbit, so it cannot be selected. */
const payload = (id: number, x: number) => ({ id, sccNum: String(id), type: SpaceObjectType.PAYLOAD, active: true, position: { x, y: 0, z: 0 } });

describe('Controller satellite jumps skip satellites that cannot be selected', () => {
  afterEach(() => vi.restoreAllMocks());

  const setup = (sats: ReturnType<typeof payload>[], selected = -1) => {
    vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({
      getActiveSats: () => [...sats],
      getSat: (id: number) => sats.find((sat) => sat.id === id) ?? null,
    } as never);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const demo = new ControllerDemo(() => undefined);

    vi.spyOn(demo, 'showAll').mockImplementation(() => undefined);
    vi.spyOn(demo, 'selected', 'get').mockReturnValue(selected);

    return { demo, track: vi.spyOn(demo, 'track').mockImplementation(() => undefined) };
  };

  it('"Surprise me" picks another one', () => {
    const { demo, track } = setup([payload(1, 0), payload(2, 0), payload(3, 7000)]);

    demo.surprise();
    expect(track.mock.calls).toEqual([[3]]);
  });

  it('"Surprise me" does nothing when none can be selected', () => {
    const { demo, track } = setup([payload(1, 0)]);

    demo.surprise();
    expect(track).not.toHaveBeenCalled();
  });

  it.each([
    [1, 1, 3],
    [-1, 1, 3],
    [1, 3, 1],
    [1, -1, 1],
    [-1, -1, 3],
  ])('stepping %i from satellite %i goes to %i', (direction, from, to) => {
    const { demo, track } = setup([payload(1, 7000), payload(2, 0), payload(3, 7000)], from);

    demo.setResults([1, 2, 3]);
    demo.cycle(direction);
    expect(track.mock.calls).toEqual([[to]]);
  });
});
