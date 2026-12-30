import { mat4, vec3 } from 'gl-matrix';
import type { MeshModel } from '../mesh-manager';
import { hasModelGeometry } from './mesh-layout';

/**
 * Whether the line of sight from `eye` through `point` meets a face of the model, from either side.
 * @param toWorld model to world, a rotation and a translation
 */
export const isModelHit = (model: MeshModel, toWorld: mat4, eye: vec3, point: vec3): boolean => {
  const toModel = mat4.invert(mat4.create(), toWorld);

  if (!toModel || !hasModelGeometry(model)) {
    return false;
  }
  const [ox, oy, oz] = vec3.transformMat4(vec3.create(), eye, toModel);
  const through = vec3.transformMat4(vec3.create(), point, toModel);
  const [dx, dy, dz] = vec3.normalize(through, vec3.subtract(through, through, [ox, oy, oz]));
  const vertices = model.geometry!.vertices!;
  const { indices } = model.geometry!;
  const stride = model.layout!.stride / Float32Array.BYTES_PER_ELEMENT;
  const first = model.layout!.attributeMap.position.offset / Float32Array.BYTES_PER_ELEMENT;

  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i] * stride + first;
    const b = indices[i + 1] * stride + first;
    const c = indices[i + 2] * stride + first;
    const [ax, ay, az] = [vertices[a], vertices[a + 1], vertices[a + 2]];
    const [ux, uy, uz] = [vertices[b] - ax, vertices[b + 1] - ay, vertices[b + 2] - az];
    const [vx, vy, vz] = [vertices[c] - ax, vertices[c + 1] - ay, vertices[c + 2] - az];
    // Moeller and Trumbore's test: where the line meets the plane of the face, in shares of its two sides
    const [px, py, pz] = [dy * vz - dz * vy, dz * vx - dx * vz, dx * vy - dy * vx];
    const scale = 1 / (ux * px + uy * py + uz * pz);
    const [tx, ty, tz] = [ox - ax, oy - ay, oz - az];
    const u = (tx * px + ty * py + tz * pz) * scale;

    if (!(u >= 0 && u <= 1)) {
      continue;
    }
    const [qx, qy, qz] = [ty * uz - tz * uy, tz * ux - tx * uz, tx * uy - ty * ux];
    const v = (dx * qx + dy * qy + dz * qz) * scale;

    if (v >= 0 && u + v <= 1 && (vx * qx + vy * qy + vz * qz) * scale > 0) {
      return true;
    }
  }

  return false;
};
