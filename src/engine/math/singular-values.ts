const MAX_SWEEPS = 30;
const ORTHOGONAL_TOLERANCE = 1e-15;

export interface SingularValues {
  /** Singular values of A, in no particular order. */
  values: number[];
  /** The diagonal of inverse(transpose(A) * A). Not finite when A is singular. */
  normalInverseDiagonal: number[];
}

/**
 * Singular values of a tall matrix (one-sided Jacobi: rotate pairs of columns until all are orthogonal).
 *
 * This is plain arithmetic on purpose. The `numeric` package it replaced builds its functions with `eval`,
 * which a Content-Security-Policy without `unsafe-eval` blocks.
 */
export function singularValues(rows: readonly (readonly number[])[]): SingularValues {
  const size = rows[0]?.length ?? 0;
  const columns = Array.from({ length: size }, (_, c) => rows.map((row) => row[c]));
  // The same rotations applied to an identity matrix give the right singular vectors.
  const vectors = Array.from({ length: size }, (_, c) => Array.from({ length: size }, (__, r) => (r === c ? 1 : 0)));

  for (let sweep = 0, isRotated = true; isRotated && sweep < MAX_SWEEPS; sweep++) {
    isRotated = false;
    for (let p = 0; p < size - 1; p++) {
      for (let q = p + 1; q < size; q++) {
        const pp = dot(columns[p], columns[p]);
        const qq = dot(columns[q], columns[q]);
        const pq = dot(columns[p], columns[q]);

        if (Math.abs(pq) <= ORTHOGONAL_TOLERANCE * Math.sqrt(pp * qq)) {
          continue;
        }
        isRotated = true;
        const zeta = (qq - pp) / (2 * pq);
        const tan = (zeta < 0 ? -1 : 1) / (Math.abs(zeta) + Math.hypot(1, zeta));
        const cos = 1 / Math.hypot(1, tan);

        rotate(columns[p], columns[q], cos, cos * tan);
        rotate(vectors[p], vectors[q], cos, cos * tan);
      }
    }
  }

  const values = columns.map((column) => Math.sqrt(dot(column, column)));

  return {
    values,
    normalInverseDiagonal: values.map((_, i) => vectors.reduce((sum, vector, k) => sum + (vector[i] / values[k]) ** 2, 0)),
  };
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a.reduce((sum, value, i) => sum + value * b[i], 0);
}

function rotate(a: number[], b: number[], cos: number, sin: number): void {
  for (let i = 0; i < a.length; i++) {
    const x = a[i];

    a[i] = cos * x - sin * b[i];
    b[i] = sin * x + cos * b[i];
  }
}
