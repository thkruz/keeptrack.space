import { singularValues } from '../singular-values';

const sorted = (values: number[]) => [...values].sort((a, b) => b - a);

describe('singularValues', () => {
  it('matches a matrix worked out by hand', () => {
    // transpose(A) * A = [[25, 20], [20, 25]]: eigenvalues 45 and 5, inverse diagonal 25 / 225
    const { values, normalInverseDiagonal } = singularValues([
      [3, 0],
      [4, 5],
    ]);

    expect(sorted(values)[0]).toBeCloseTo(Math.sqrt(45), 12);
    expect(sorted(values)[1]).toBeCloseTo(Math.sqrt(5), 12);
    expect(normalInverseDiagonal[0]).toBeCloseTo(1 / 9, 12);
    expect(normalInverseDiagonal[1]).toBeCloseTo(1 / 9, 12);
  });

  it('handles more rows than columns', () => {
    const { values, normalInverseDiagonal } = singularValues([
      [1, 0],
      [0, 2],
      [1, 0],
      [0, 2],
    ]);

    expect(sorted(values)[0]).toBeCloseTo(Math.sqrt(8), 12);
    expect(sorted(values)[1]).toBeCloseTo(Math.sqrt(2), 12);
    expect(normalInverseDiagonal[0]).toBeCloseTo(1 / 2, 12);
    expect(normalInverseDiagonal[1]).toBeCloseTo(1 / 8, 12);
  });

  it('finds the zero of a matrix whose columns depend on each other', () => {
    const { values } = singularValues([
      [1, 2, 3],
      [4, 5, 9],
      [7, 8, 15],
      [2, 1, 3],
    ]);

    expect(Math.min(...values) / Math.max(...values)).toBeLessThan(1e-14);
  });
});
