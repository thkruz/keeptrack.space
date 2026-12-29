import { type mat4, vec3 } from 'gl-matrix';

/** A craft that orbits a world other than the Earth can implement this, so that its model faces that world. */
export interface OwnWorldOrbiter {
  /** Position (km) and velocity (km/s) from the center of its own world, along the scene's axes. Null keeps the usual attitude. */
  aboveOwnWorld?(): { position: ArrayLike<number>; velocity: ArrayLike<number> } | null;
}

/** Earth-pointing asset axes: +Y zenith, -Z forward, +X transverse. Preserve shifted-world translation. */
export function applyEarthPointingAttitude(matrix: mat4, position: ArrayLike<number>, velocity: ArrayLike<number>): boolean {
  const up = vec3.fromValues(position[0], position[1], position[2]);
  if (!Array.from(up).every(Number.isFinite) || vec3.length(up) < 1e-12) {
    return false;
  }
  vec3.normalize(up, up);
  const forward = vec3.fromValues(velocity[0], velocity[1], velocity[2]);
  // Project out radial velocity so zenith remains exact even on an eccentric orbit.
  vec3.scaleAndAdd(forward, forward, up, -vec3.dot(forward, up));
  if (!Array.from(forward).every(Number.isFinite) || vec3.length(forward) < 1e-8) {
    // Deterministic tangent when a catalog has not supplied velocity yet.
    vec3.cross(forward, Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], up);
  }
  vec3.normalize(forward, forward);
  const back = vec3.negate(vec3.create(), forward);
  const right = vec3.normalize(vec3.create(), vec3.cross(vec3.create(), up, back));
  for (let i = 0; i < 3; i++) {
    matrix[i] = right[i];
    matrix[4 + i] = up[i];
    matrix[8 + i] = back[i];
  }
  return true;
}
