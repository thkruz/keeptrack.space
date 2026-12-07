import { SatMath } from '@app/app/analysis/sat-math';
import { RicPlot } from '@app/plugins/plot-analysis/ric-plots';
import { vi } from 'vitest';

const state = (position: [number, number, number], velocity: [number, number, number]) => ({
  position: { x: position[0], y: position[1], z: position[2] },
  velocity: { x: velocity[0], y: velocity[1], z: velocity[2] },
});

describe('RicPlot.relativeSpeedKmS', () => {
  const when = new Date(Date.UTC(2026, 4, 31));

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const speed = (primary: unknown, secondary: unknown) => {
    vi.spyOn(SatMath, 'getEci')
      .mockReturnValueOnce(primary as never)
      .mockReturnValueOnce(secondary as never);

    return RicPlot.relativeSpeedKmS({} as never, {} as never, when);
  };

  it('returns the magnitude of the velocity difference', () => {
    expect(speed(state([7000, 0, 0], [0, 7, 0]), state([7000, 10, 0], [0, 7, 4]))).toBe(4);
  });

  it('is undefined when either state has no velocity', () => {
    expect(speed({ position: { x: 1, y: 1, z: 1 } }, state([1, 1, 1], [1, 1, 1]))).toBeUndefined();
    expect(speed(state([1, 1, 1], [1, 1, 1]), { position: { x: 1, y: 1, z: 1 } })).toBeUndefined();
    expect(speed(null, state([1, 1, 1], [1, 1, 1]))).toBeUndefined();
  });

  it('is undefined when either propagation returned a zero position', () => {
    expect(speed(state([0, 0, 0], [1, 2, 3]), state([1, 1, 1], [1, 1, 1]))).toBeUndefined();
    expect(speed(state([1, 1, 1], [1, 1, 1]), state([0, 0, 0], [1, 2, 3]))).toBeUndefined();
  });

  it('treats a position with only some zero components as valid', () => {
    expect(speed(state([0, 1, 0], [0, 0, 0]), state([0, 0, 1], [3, 0, 0]))).toBe(3);
  });

  it('is undefined when the speed is not finite', () => {
    expect(speed(state([1, 1, 1], [NaN, 0, 0]), state([2, 2, 2], [1, 1, 1]))).toBeUndefined();
  });
});
